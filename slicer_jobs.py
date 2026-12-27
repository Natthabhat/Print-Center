"""Slicing projects: models, printer slots and presets, handed to the slicer container through a shared folder.

The container has no network and sees only data/slicer. This module writes job.json there and reads back
state.json, model.json and the finished files; everything it accepts from the browser is checked here.
"""
import gzip, json, math, os, pathlib, re, secrets, shutil, threading, time

PRESETS = pathlib.Path(__file__).parent / 'slicer' / 'presets.json.gz'
SOURCES = ('.stl', '.obj', '.step', '.stp', '.3mf')
LIMIT = 200 * 1024 * 1024
MAX_SOURCES, MAX_COPIES, MAX_ITEMS = 10, 50, 100
KEEP, KEEP_SECONDS = 12, 14 * 86400
PROJECT = re.compile(r'[0-9a-f]{32}')
EXTERNAL = 16  # Qidi's external spool; it cannot be mixed with box slots
PLATES = {'qidi-q2': ['High Temp Plate'], 'snapmaker-u1': ['Textured PEI Plate'], 'bambu-x2d': ['Textured PEI Plate', 'High Temp Plate']}
PLATE_NAMES = {'High Temp Plate': 'Smooth PEI', 'Textured PEI Plate': 'Textured PEI'}
PATTERNS = {'grid': 'Grid', 'gyroid': 'Gyroid', 'crosshatch': 'Cross hatch', 'cubic': 'Cubic', 'adaptivecubic': 'Adaptive cubic', 'honeycomb': 'Honeycomb', 'triangles': 'Triangles', 'lightning': 'Lightning'}
SUPPORTS = {'off': None, 'tree': 'tree(auto)', 'normal': 'normal(auto)'}
BRIMS = {'auto': 'auto_brim', 'outer': 'outer_only', 'off': 'no_brim'}
FILES = {'mesh': ('mesh.bin', 'application/octet-stream'), 'preview': ('preview.bin', 'application/octet-stream'), 'image': ('plate.png', 'image/png')}
SPARE = ['#0F52BA', '#F57C00', '#43A047', '#D81B60']


def hex_color(value):
    match = re.fullmatch(r'#?([0-9A-Fa-f]{6})(?:[0-9A-Fa-f]{2})?', str(value or ''))
    return '#' + match[1].upper() if match else None


def printer_slots(profile, status, u1_rows=()):
    """Filaments loaded in a printer as [{id, label, material, name, vendor, color, loaded, external}]."""
    rows = []
    if profile == 'qidi-q2':
        box = status.get('multi_color_controller') or {}
        materials = (box.get('slots') or {}).get('materials') or {}
        hardware = box.get('hardware') or {}
        if hardware.get('connected'):
            for n in range(min(4, int(hardware.get('box_count') or 0)) * 4):
                item = materials.get('slot%d' % n) or {}
                filament = item.get('filament') or {}
                present = (status.get('box_stepper slot%d' % n) or {}).get('runout_button') == 0
                rows.append({'id': n, 'label': 'ABCD'[n // 4] + str(n % 4 + 1), 'material': str(filament.get('type') or ''), 'name': str(filament.get('filament') or ''),
                             'vendor': str(item.get('vendor') or ''), 'color': hex_color(item.get('color')), 'loaded': present, 'external': False})
        item = materials.get('slot%d' % EXTERNAL) or {}
        filament = item.get('filament') or {}
        rows.append({'id': EXTERNAL, 'label': 'Ext', 'material': '', 'name': str(filament.get('filament') or 'PLA Basic'), 'vendor': 'QIDI', 'color': hex_color(item.get('color')), 'loaded': True, 'external': True})
    elif profile == 'snapmaker-u1':
        for row in u1_rows:
            rows.append({'id': row['index'], 'label': row['name'], 'material': row.get('material') or '', 'name': ' '.join(x for x in (row.get('material'), row.get('sub_type')) if x),
                         'vendor': row.get('vendor') or '', 'color': hex_color(row.get('color')), 'loaded': bool(row.get('material')) and (row.get('detected') or row.get('state') == 'load_finish'), 'external': False})
    elif profile == 'bambu-x2d':
        for unit in (status.get('bambu') or {}).get('ams') or []:
            for slot in unit.get('slots') or []:
                if not (str(unit.get('id')).isdigit() and str(slot.get('id')).isdigit()) or int(unit['id']) > 3: continue
                n, material = int(unit['id']) * 4 + int(slot['id']), str(slot.get('material') or 'Empty')
                rows.append({'id': n, 'label': 'ABCD'[n // 4] + str(n % 4 + 1), 'material': '' if material == 'Empty' else material, 'name': material, 'vendor': 'Bambu',
                             'color': hex_color(slot.get('color')), 'loaded': material != 'Empty', 'external': False})
    return rows


def spare_slots():
    """Stand-ins used when the printer is offline: the user picks each material, and can slice and download."""
    return [{'id': n, 'label': str(n + 1), 'material': '', 'name': 'PLA', 'vendor': 'Generic', 'color': SPARE[n], 'loaded': True, 'external': False} for n in range(4)]


class Slicer:
    def __init__(self, root):
        self.root = pathlib.Path(root) / 'slicer'
        self.lock = threading.RLock()
        self.sends = {}
        self.presets = None

    # ---- presets ----
    def catalog(self, profile):
        with self.lock:
            if self.presets is None:
                raw, self.presets = json.loads(gzip.decompress(PRESETS.read_bytes())), {}
                for name, entry in raw.items(): self.presets[name] = self.summary(name, entry)
        if profile not in self.presets: raise ValueError('Slicing supports the Qidi Q2, Snapmaker U1 and Bambu Lab X2D')
        return self.presets[profile]

    @staticmethod
    def summary(profile, entry):
        machine = entry['machine']
        area = [[float(v) for v in p.strip().split('x')] for p in machine['printable_area']]
        exclude = [[float(v) for v in p.split('x')] for p in ','.join(machine.get('bed_exclude_area') or []).split(',') if 'x' in p]
        first = lambda preset, key, default='': (preset.get(key) or [default])[0] if isinstance(preset.get(key), list) else preset.get(key) or default
        processes = [{'id': name, 'name': name.split(' @')[0].strip(), 'height': float(p.get('layer_height') or 0.2), 'walls': int(p.get('wall_loops') or 2),
                      'infill': int(float(str(p.get('sparse_infill_density') or '15').rstrip('%'))), 'pattern': p.get('sparse_infill_pattern') if p.get('sparse_infill_pattern') in PATTERNS else 'grid',
                      'support': 'off' if p.get('enable_support') != '1' else 'tree' if 'tree' in str(p.get('support_type')) else 'normal'} for name, p in entry['process'].items()]
        filaments = [{'id': name, 'name': name.split(' @')[0].strip(), 'type': first(f, 'filament_type'), 'vendor': first(f, 'filament_vendor')} for name, f in entry['filament'].items()]
        standard = next((p['id'] for p in processes if '0.20' in p['name'] and 'Standard' in p['name']), processes[0]['id'])
        return {'bed': {'x': min(p[0] for p in area), 'y': min(p[1] for p in area), 'width': max(p[0] for p in area) - min(p[0] for p in area), 'depth': max(p[1] for p in area) - min(p[1] for p in area),
                        'height': float(machine.get('printable_height') or 250), 'exclude': exclude if len(exclude) > 2 else []},
                'processes': sorted(processes, key=lambda p: (p['height'], p['name'])), 'default_process': standard, 'filaments': sorted(filaments, key=lambda f: f['name'].lower()),
                'plates': [{'id': p, 'name': PLATE_NAMES[p]} for p in PLATES[profile]], 'patterns': [{'id': k, 'name': v} for k, v in PATTERNS.items()]}

    def suggest(self, profile, slot):
        """The preset that best matches what a slot reports: exact product, then the generic of its material."""
        rows = self.catalog(profile)['filaments']
        kind = slot['material'].upper()
        rows = [r for r in rows if r['type'].upper() == kind] if kind else rows
        names = {r['name'].lower(): r['id'] for r in rows}
        base = slot['name'] or slot['material'] or 'PLA'
        wanted = ['%s %s' % (slot['vendor'], base), base, 'Generic ' + base, '%s %s Basic' % (slot['vendor'], slot['material'] or 'PLA'), 'Generic ' + (slot['material'] or 'PLA')]
        return next((names[w.strip().lower()] for w in wanted if w.strip().lower() in names), rows[0]['id'] if rows else None)

    def options(self, profile, slots, offline):
        value = dict(self.catalog(profile))
        value['slots'] = [{**s, 'preset': self.suggest(profile, s)} for s in slots]
        value['offline'] = offline
        value['ready'] = self.worker_ready()
        return value

    def worker_ready(self):
        try: return time.time() - json.loads((self.root / 'worker.json').read_text())['time'] < 30
        except (OSError, ValueError, KeyError, TypeError): return False

    # ---- projects ----
    def folder(self, key):
        if not isinstance(key, str) or not PROJECT.fullmatch(key) or not (self.root / key / 'project.json').is_file():
            raise ValueError('This slicing project has expired. Add the model again.')
        return self.root / key

    @staticmethod
    def read(path):
        try: return json.loads(path.read_text())
        except (OSError, ValueError): return None

    @staticmethod
    def write(path, value):
        temporary = path.with_suffix('.tmp')
        temporary.write_text(json.dumps(value))
        os.replace(temporary, path)

    @staticmethod
    def source_name(value):
        if not isinstance(value, str) or not value or len(value.encode()) > 200 or value.startswith('.') or any(ord(c) < 32 for c in value) or any(c in value for c in '/\\"') or not value.lower().endswith(SOURCES):
            raise ValueError('Choose an STL, OBJ, STEP or 3MF model')
        return value

    def cleanup(self):
        rows = sorted((p for p in self.root.iterdir() if PROJECT.fullmatch(p.name)), key=lambda p: p.stat().st_mtime, reverse=True)
        for index, path in enumerate(rows):
            busy = (self.sends.get(path.name) or {}).get('state') == 'sending'
            if not busy and (index >= KEEP or time.time() - path.stat().st_mtime > KEEP_SECONDS): shutil.rmtree(path, ignore_errors=True)

    def submit(self, folder, project, kind, **values):
        project['seq'] += 1
        self.write(folder / 'project.json', project)
        self.write(folder / 'job.json', {'seq': project['seq'], 'kind': kind, **values})

    def add(self, key, name, source, length, library_model=''):
        """Add a model to a project (or a new one) and start reading it."""
        name = self.source_name(name)
        if not 0 < length <= LIMIT: raise ValueError('Models can be up to 200 MB')
        with self.lock:
            self.root.mkdir(parents=True, exist_ok=True, mode=0o700)
            if shutil.disk_usage(self.root).free < length * 6 + 1024 ** 3: raise ValueError('Not enough server storage')
            if key:
                folder = self.folder(key)
                project = self.read(folder / 'project.json')
                if len(project['sources']) >= MAX_SOURCES: raise ValueError('Up to %d models fit in one project' % MAX_SOURCES)
            else:
                self.cleanup()
                key = secrets.token_hex(16)
                folder = self.root / key
                (folder / 'sources').mkdir(parents=True, mode=0o700)
                project = {'name': name.rpartition('.')[0], 'sources': [], 'seq': 0, 'next': 0, 'library_model': library_model, 'plan': None}
            file = '%d%s' % (project['next'], pathlib.PurePosixPath(name).suffix.lower())
            project['next'] += 1
            self.write(folder / 'project.json', project)
        remaining = length
        with (folder / 'sources' / file).open('wb') as target:
            while remaining:
                chunk = source.read(min(1024 * 1024, remaining))
                if not chunk: raise ValueError('Incomplete upload')
                target.write(chunk)
                remaining -= len(chunk)
        with self.lock:
            project = self.read(folder / 'project.json')
            project['sources'].append({'file': file, 'name': name})
            self.submit(folder, project, 'inspect', sources=project['sources'])
        return {'project': key}

    def remove(self, key, file):
        with self.lock:
            folder = self.folder(key)
            project = self.read(folder / 'project.json')
            if file not in [s['file'] for s in project['sources']]: raise ValueError('Model not found')
            project['sources'] = [s for s in project['sources'] if s['file'] != file]
            (folder / 'sources' / file).unlink(missing_ok=True)
            if project['sources']: self.submit(folder, project, 'inspect', sources=project['sources'])
            else: shutil.rmtree(folder, ignore_errors=True)
        return {'project': key if project['sources'] else None}

    def cancel(self, key):
        with self.lock:
            folder = self.folder(key)
            job = self.read(folder / 'job.json')
            if job: self.write(folder / 'job.json', {**job, 'cancel': True})
        return self.state(key)

    def state(self, key):
        folder = self.folder(key)
        project, job, state = (self.read(folder / n) or {} for n in ('project.json', 'job.json', 'state.json'))
        if state.get('seq') != job.get('seq'):
            state = {'seq': job.get('seq'), 'kind': job.get('kind'), 'state': 'cancelled' if job.get('cancel') else 'queued', 'progress': 0, 'message': 'Waiting for the slicer…' if self.worker_ready() else 'The slicer service is not running'}
        elif job.get('cancel') and state.get('state') == 'running': state = {**state, 'state': 'cancelled'}
        return {'project': key, 'name': project['name'], 'sources': project['sources'], 'library_model': project.get('library_model') or '', 'job': state, 'plan': project.get('plan'), 'send': self.sends.get(key)}

    def model(self, key):
        value = self.read(self.folder(key) / 'model.json')
        if value is None: raise ValueError('This model is still being read')
        return value

    def file(self, key, kind):
        name, mime = FILES[kind]
        path = self.folder(key) / name
        if not path.is_file(): raise ValueError('Slice this model first')
        return path, mime

    # ---- slicing ----
    def slice(self, key, data, profile, printer, slots):
        """Check the browser's choices against the printer's real slots, then queue the job."""
        catalog, model = self.catalog(profile), self.model(key)
        if data.get('process') not in {p['id'] for p in catalog['processes']}: raise ValueError('Choose a print quality')
        if data.get('plate') not in PLATES[profile]: raise ValueError('Choose a build plate')
        settings = self.settings(data.get('settings'))
        by_id = {o['id']: o for o in model['objects']}
        objects, total = [], 0
        for item in data.get('objects') or []:
            source = by_id.get(item.get('id')) if isinstance(item, dict) else None
            matrix, copies = (item.get('matrix'), item.get('copies')) if source else (None, None)
            if source is None: raise ValueError('This model changed. Reload the page and slice again.')
            if not (isinstance(matrix, list) and len(matrix) == 3 and all(isinstance(r, list) and len(r) == 3 and all(type(v) in (int, float) and math.isfinite(v) and abs(v) <= 1000 for v in r) for r in matrix)):
                raise ValueError('Invalid rotation or scale')
            a, b, c = matrix
            if abs(a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) < 1e-9: raise ValueError('Invalid rotation or scale')
            if type(copies) is not int or not 1 <= copies <= MAX_COPIES: raise ValueError('Choose 1 to %d copies' % MAX_COPIES)
            total += copies
            objects.append({'id': source['id'], 'matrix': matrix, 'copies': copies})
        if not objects: raise ValueError('Choose at least one object to slice')
        if total > MAX_ITEMS or len({o['id'] for o in objects}) != len(objects): raise ValueError('Slice up to %d objects at a time' % MAX_ITEMS)
        needed = set()
        for item in objects:
            for part in by_id[item['id']]['parts']:
                if part['subtype'] == 'normal_part': needed |= {part['color']} | {g[0] for g in part['groups']}
        available = {s['id']: s for s in slots}
        colors, chosen = data.get('colors') or {}, data.get('filaments') or {}
        if not isinstance(colors, dict) or not isinstance(chosen, dict): raise ValueError('Choose a filament for each colour')
        mapping = {}
        for color in needed:
            slot = available.get(colors.get(str(color)))
            if slot is None or not slot['loaded']: raise ValueError('Choose a loaded filament for each colour')
            mapping[color] = slot['id']
        used = sorted(set(mapping.values()))
        if EXTERNAL in used and available[EXTERNAL]['external'] and len(used) > 1: raise ValueError('The external spool cannot be combined with box slots in one print')
        presets = {f['id']: f for f in catalog['filaments']}
        picked = {}
        for slot in used:
            preset = presets.get(chosen.get(str(slot)))
            if preset is None: raise ValueError('Choose a filament profile for ' + available[slot]['label'])
            material = available[slot]['material']
            if material and preset['type'].upper() != material.upper(): raise ValueError('%s holds %s. Choose a %s profile.' % (available[slot]['label'], material, material))
            picked[slot] = preset
        external = available[used[0]]['external']
        # Filament number = printer slot, so the G-code's tools already point at the right spools.
        index = {used[0]: 0} if external else {slot: slot for slot in used}
        count = 1 if external else max(used) + 1
        rows = []
        for number in range(count):
            slot = used[0] if external else number
            preset = picked.get(slot) or picked[used[0]]
            rows.append({'preset': preset['id'], 'color': (available.get(slot) or {}).get('color') or '#888888'})
        plan = {'printer': printer['id'], 'printer_name': printer['name'], 'profile': profile, 'external': external, 'process': data['process'],
                'slots': [{'slot': s, 'tool': index[s], 'label': available[s]['label'], 'material': picked[s]['type'], 'color': available[s]['color'], 'preset': picked[s]['name']} for s in used]}
        with self.lock:
            folder = self.folder(key)
            project = self.read(folder / 'project.json')
            project['plan'] = {**plan, 'seq': project['seq'] + 1}
            self.sends.pop(key, None)
            self.submit(folder, project, 'slice', profile=profile, process=data['process'], plate=data['plate'], settings=settings, colors={str(c): index[s] for c, s in mapping.items()}, filaments=rows, objects=objects)
        return self.state(key)

    @staticmethod
    def settings(data):
        data = data if isinstance(data, dict) else {}
        infill, walls, support, brim = data.get('infill'), data.get('walls'), data.get('support'), data.get('brim')
        if type(infill) is not int or not 0 <= infill <= 100: raise ValueError('Choose an infill between 0 and 100%')
        if type(walls) is not int or not 1 <= walls <= 20: raise ValueError('Choose between 1 and 20 walls')
        if data.get('pattern') not in PATTERNS: raise ValueError('Choose an infill pattern')
        if support not in SUPPORTS: raise ValueError('Choose a support type')
        if brim not in BRIMS: raise ValueError('Choose a brim type')
        pattern = 'rectilinear' if infill == 100 else data['pattern']  # the other patterns cannot fill solid
        value = {'sparse_infill_density': '%d%%' % infill, 'sparse_infill_pattern': pattern, 'wall_loops': str(walls), 'brim_type': BRIMS[brim], 'enable_support': '0'}
        if SUPPORTS[support]: value.update(enable_support='1', support_type=SUPPORTS[support], support_style='default', support_on_build_plate_only='1' if data.get('plate_only') is True else '0')
        return value

    # ---- results ----
    def result(self, key):
        """The finished print file for the current settings: (path, download name, plan)."""
        folder, state = self.folder(key), self.state(key)
        job = state['job']
        if job.get('kind') != 'slice' or job.get('state') != 'done' or not state['plan']: raise ValueError('Slice this model first')
        path = folder / job['result']['file']
        if job['result']['file'] not in ('print.gcode', 'print.gcode.3mf') or not path.is_file(): raise ValueError('The sliced file is missing. Slice again.')
        return path, self.print_name(state['name'], path.name[len('print'):]), state['plan']

    @staticmethod
    def print_name(name, suffix):
        stem = re.sub(r'[\x00-\x1f/\\"#%?*:<>|;\']+', '_', str(name or '')).strip(' ._')
        while len((stem + suffix).encode()) > 150: stem = stem[:-1]
        return (stem.strip(' ._') or 'print') + suffix

    def rename(self, key, name):
        name = str(name or '').strip()
        if not 1 <= len(name) <= 120: raise ValueError('Enter a name up to 120 characters')
        with self.lock:
            folder = self.folder(key)
            project = self.read(folder / 'project.json')
            project['name'] = name
            self.write(folder / 'project.json', project)

    def send(self, key, upload):
        """Copy the sliced file to its printer in the background: upload(source, bytes, filename) -> {'filename'}."""
        path, name, plan = self.result(key)
        seq = plan['seq']
        with self.lock:
            if (self.sends.get(key) or {}).get('state') == 'sending': raise ValueError('This file is already being sent')
            source = path.open('rb')  # stays readable even if the project is sliced again meanwhile
            self.sends[key] = {'state': 'sending', 'seq': seq}

        def work():
            try:
                with source: value = {'state': 'done', 'filename': upload(source, os.fstat(source.fileno()).st_size, name)['filename']}
            except TimeoutError: value = {'state': 'error', 'error': 'The printer did not respond in time. Check that it is online, then try again.'}
            except Exception as error: value = {'state': 'error', 'error': str(error) or 'Could not send the file to the printer'}
            with self.lock: self.sends[key] = {**value, 'seq': seq}
        threading.Thread(target=work, daemon=True, name='slice-send').start()
        return self.state(key)
