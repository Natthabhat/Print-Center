"""Parametric tools: OpenSCAD files whose settings become a form. The slicer container builds the models."""
import hashlib, json, math, os, pathlib, re, secrets, shutil, threading, time

SOURCE_LIMIT = 1024 * 1024
MAX_TOOLS = 100
WAIT = 80
KEY = re.compile(r'[0-9a-f]{32}')
NAME = re.compile(r'[$A-Za-z_][A-Za-z0-9_]*')
FILES = {'mesh': ('.bin', 'application/octet-stream'), 'download': ('.stl', 'model/stl'), 'colored': ('.3mf', 'model/3mf')}
FORMAT = 'v2'  # change when the container's answers change, so old ones are built again
COLOR = re.compile(r'#[0-9A-Fa-f]{6}')


def number(value):
    return type(value) in (int, float) and math.isfinite(value) and abs(value) <= 1e9


def read_hints(text):
    """MakerWorld marks text settings with "// color" or "// font"; OpenSCAD's list leaves that out."""
    return dict(re.findall(r'^[ \t]*([A-Za-z_]\w*)[ \t]*=[ \t]*"[^"\n]*"[ \t]*;[ \t]*//[ \t]*(color|font)[ \t]*\r?$', text, re.M))


def clean_parameters(rows, hints={}):
    """OpenSCAD's own list of a file's settings, reduced to what the form can show."""
    result = []
    for row in rows if isinstance(rows, list) else []:
        name, kind, initial = row.get('name'), row.get('type'), row.get('initial')
        if not isinstance(name, str) or not NAME.fullmatch(name) or str(row.get('group')).lower() == 'hidden': continue
        item = {'name': name, 'type': kind, 'initial': initial, 'group': str(row.get('group') or ''), 'caption': str(row.get('caption') or '')[:400]}
        options = [{'name': str(o.get('name')), 'value': o.get('value')} for o in row.get('options') or [] if isinstance(o, dict)]
        if kind == 'boolean' and isinstance(initial, bool): pass
        elif kind == 'number' and isinstance(initial, list) and initial and all(number(v) for v in initial): item['type'] = 'vector'
        elif kind == 'number' and number(initial): pass
        elif kind == 'string' and isinstance(initial, str):
            if type(row.get('maxLength')) is int and row['maxLength'] > 0: item['max_length'] = min(row['maxLength'], 500)
            if hints.get(name) == 'font' or hints.get(name) == 'color' and COLOR.fullmatch(initial): item['kind'] = hints[name]
        else: continue
        if options and item['type'] in ('number', 'string'): item['options'] = options
        if item['type'] in ('number', 'vector'):
            for key in ('min', 'max', 'step'):
                if number(row.get(key)): item[key] = row[key]
            if item.get('step', 1) <= 0: del item['step']
        result.append(item)
    return result


def check_values(parameters, values):
    """The form's values, checked against the file's own limits. Only these ever reach OpenSCAD."""
    if not isinstance(values, dict): raise ValueError('Invalid settings')
    known = {p['name']: p for p in parameters}
    if unknown := [k for k in values if k not in known]: raise ValueError('Unknown setting: ' + str(unknown[0])[:60])
    result = {}
    for name, item in known.items():
        value = values.get(name, item['initial'])
        label = name.strip('$_').replace('_', ' ').capitalize()
        if item.get('options'):
            # The file's own default may be missing from its list; keep it usable.
            if not any(type(value) is type(o) and value == o or number(value) and number(o) and value == o for o in [item['initial'], *(o['value'] for o in item['options'])]): raise ValueError(label + ': choose one of the options')
        elif item['type'] == 'boolean':
            if not isinstance(value, bool): raise ValueError(label + ' must be on or off')
        elif item['type'] == 'string':
            if not isinstance(value, str) or len(value) > item.get('max_length', 500): raise ValueError('%s can have up to %d characters' % (label, item.get('max_length', 500)))
            if item.get('kind') == 'color' and not COLOR.fullmatch(value): raise ValueError(label + ' must be a colour')
            if any(ord(c) < 32 or 0xD800 <= ord(c) <= 0xDFFF for c in value): raise ValueError(label + ' contains characters that cannot be used')
        else:
            rows = value if item['type'] == 'vector' else [value]
            if not isinstance(rows, list) or len(rows) != (len(item['initial']) if item['type'] == 'vector' else 1) or not all(number(v) for v in rows): raise ValueError(label + ' must be a number')
            if rows != (item['initial'] if item['type'] == 'vector' else [item['initial']]):
                if any(v < item.get('min', v) - 1e-9 for v in rows): raise ValueError('%s must be at least %g' % (label, item['min']))
                if any(v > item.get('max', v) + 1e-9 for v in rows): raise ValueError('%s must be at most %g' % (label, item['max']))
        result[name] = value
    return result


def literal(value):
    """A checked value written as OpenSCAD source."""
    if isinstance(value, bool): return 'true' if value else 'false'
    if isinstance(value, str): return '"' + value.replace('\\', '\\\\').replace('"', '\\"') + '"'
    if isinstance(value, list): return '[' + ','.join(literal(v) for v in value) + ']'
    return repr(value)


class Parametric:
    def __init__(self, root, worker_ready):
        self.root, self.worker_ready, self.lock = pathlib.Path(root), worker_ready, threading.Lock()

    def fonts(self): return self.read(self.root / 'fonts.json') or []

    def folder(self, tool):
        if not isinstance(tool, str) or not KEY.fullmatch(tool) or not (self.root / tool / 'tool.json').is_file(): raise ValueError('Tool not found')
        return self.root / tool

    @staticmethod
    def read(path):
        try: return json.loads(path.read_text())
        except (OSError, ValueError): return None

    @staticmethod
    def write(path, value):
        temporary = path.with_name(path.name + '.' + secrets.token_hex(4) + '.tmp')
        temporary.write_text(json.dumps(value))
        os.replace(temporary, path)

    def public(self, tool, full=False):
        folder = self.folder(tool)
        data = self.read(folder / 'tool.json') or {}
        picture = folder / 'picture.webp'
        value = {'id': tool, 'title': data.get('title') or 'Tool', 'filename': data.get('filename'), 'description': data.get('description') or '', 'settings': len(data.get('parameters') or []),
                 'picture': picture.stat().st_mtime_ns // 1000 if picture.is_file() else None}
        if not full: return value
        parameters = data.get('parameters') or []
        return {**value, 'parameters': parameters, 'fonts': self.fonts() if any(p.get('kind') == 'font' for p in parameters) else []}

    def list(self):
        rows = []
        for path in self.root.iterdir() if self.root.is_dir() else ():
            if KEY.fullmatch(path.name) and (path / 'tool.json').is_file(): rows.append((path.joinpath('tool.json').stat().st_mtime, path.name))
        return {'tools': [self.public(name) for _, name in sorted(rows)], 'ready': self.worker_ready()}

    def ask(self, tool, key, **job):
        """Have the container do one job and wait for its answer."""
        answer, request = self.root / tool / 'out' / (key + '.json'), self.root / 'requests' / ('%s-%s.json' % (tool, key))
        if (value := self.read(answer)) is not None and 'error' not in value:
            try: os.utime(answer)  # recently used answers are kept longest
            except OSError: pass
            return value
        if not self.worker_ready(): raise ValueError('The slicer service is not running')
        with self.lock:
            (self.root / 'requests').mkdir(parents=True, exist_ok=True, mode=0o700)
            running = request.with_name(request.name + '.running')
            if not request.exists() and not running.exists():
                answer.unlink(missing_ok=True)
                self.write(request, job)
        deadline = time.monotonic() + WAIT
        while (value := self.read(answer)) is None:
            if time.monotonic() > deadline:
                request.unlink(missing_ok=True)
                raise ValueError('The model builder is busy. Try again in a moment.')
            time.sleep(0.03)
        if 'error' in value: raise ValueError(value['error'])
        return value

    def add(self, filename, text):
        if not isinstance(filename, str) or not filename.lower().endswith('.scad') or len(filename) > 160 or any(ord(c) < 32 or c in '/\\"' for c in filename): raise ValueError('Choose an OpenSCAD file (.scad)')
        if not isinstance(text, str) or not text.strip() or '\0' in text: raise ValueError('This file is empty or is not a text file')
        try: raw = text.encode()
        except UnicodeEncodeError: raise ValueError('This file is not a text file')
        if len(raw) > SOURCE_LIMIT: raise ValueError('OpenSCAD files can be up to 1 MB')
        if len(self.list()['tools']) >= MAX_TOOLS: raise ValueError('Up to %d tools can be stored. Remove one first.' % MAX_TOOLS)
        tool = secrets.token_hex(16)
        folder = self.root / tool
        folder.mkdir(parents=True, mode=0o700)
        try:
            (folder / 'source.scad').write_bytes(raw)
            stem = re.sub(r'[\s_]+', ' ', filename[:-5]).strip(' .') or 'Tool'
            parameters = clean_parameters(self.ask(tool, 'info').get('parameters'), read_hints(text))
            first = re.match(r'\s*(?://+\s*(.+)|/\*+\s*([^\[\s*][^\n*]*))', text)
            description = ((first[1] or first[2]) if first else '').strip(' =-*/')[:200]
            data = {'title': stem[:1].upper() + stem[1:], 'filename': filename, 'description': description, 'hash': hashlib.sha256(raw).hexdigest(), 'parameters': parameters}
            # Built once with the file's own values: proves it works and makes the picture for the list.
            self.ask(tool, self.key(data, check_values(parameters, {})), set=self.assignments(check_values(parameters, {})), name=data['title'], picture=True)
            self.write(folder / 'tool.json', data)
        except BaseException:
            shutil.rmtree(folder, ignore_errors=True)
            raise
        return self.public(tool, full=True)

    @staticmethod
    def key(data, values): return hashlib.sha256((FORMAT + data['hash'] + json.dumps(values, sort_keys=True)).encode()).hexdigest()[:32]

    @staticmethod
    def assignments(values): return ['%s=%s' % (name, literal(value)) for name, value in values.items()]

    def render(self, tool, values):
        folder = self.folder(tool)
        data = self.read(folder / 'tool.json')
        values = check_values(data['parameters'], values)
        key = self.key(data, values)
        return {**self.ask(tool, key, set=self.assignments(values), name=data['title']), 'key': key}

    def remove(self, tool):
        shutil.rmtree(self.folder(tool))
        return {'removed': tool}

    def file(self, tool, kind, key):
        folder = self.folder(tool)
        if kind == 'image': path, mime = folder / 'picture.webp', 'image/webp'
        else:
            if not isinstance(key, str) or not KEY.fullmatch(key): raise ValueError('Model not found')
            path, mime = folder / 'out' / (key + FILES[kind][0]), FILES[kind][1]
        if not path.is_file(): raise ValueError('Model not found')
        return path, mime, self.public(tool)['title'] + FILES[kind][0] if kind in ('download', 'colored') else None

    def send(self, tool, values, add):
        """Hand the finished model to the slicer as a new project."""
        made = self.render(tool, values)
        path, _, name = self.file(tool, 'colored' if made.get('colored') else 'download', made['key'])
        with path.open('rb') as source: return add(None, name, source, path.stat().st_size)
