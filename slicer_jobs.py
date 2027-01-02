"""Slicing projects: models, printer slots and presets, handed to the slicer container through a shared folder.

The container has no network and sees only data/slicer. This module writes job.json there and reads back
state.json, model.json and the finished files; everything it accepts from the browser is checked here.
"""
import gzip, html, json, math, os, pathlib, re, secrets, shutil, threading, time, zipfile

PRESETS = pathlib.Path(__file__).parent / 'slicer' / 'presets.json.gz'
SETTINGS = PRESETS.with_name('settings.json.gz')
SOURCES = ('.stl', '.obj', '.step', '.stp', '.3mf')
LIMIT = 200 * 1024 * 1024
MAX_SOURCES, MAX_ITEMS, MAX_PRESETS = 10, 100, 60
MAX_MADE = 40  # modelling steps kept before the ones nothing needs any more are cleared
MADE = re.compile(r'\d+\.made')
PART_TYPES = ('normal_part', 'negative_part', 'modifier_part', 'support_blocker', 'support_enforcer')
SHAPES = {'cube': ('x', 'y', 'z'), 'cylinder': ('d', 'z'), 'cone': ('d', 'z'), 'sphere': ('d',), 'torus': ('d', 'tube'), 'disc': ('d', 'z'), 'prism': ('d', 'z'), 'text': ('size', 'depth'), 'svg': ('width', 'depth')}
KEEP, KEEP_SECONDS = 12, 14 * 86400
PROJECT = re.compile(r'[0-9a-f]{32}')
PAINT_CODE = re.compile(r'[0-9A-F]+')
PAINT_FACES = 800_000
LAST_COLOR = 63  # 1-32 come from the files, the rest are spools picked on the page
EXTERNAL = 16  # Qidi's external spool; it cannot be mixed with box slots
DEFAULT_FILAMENT = {'qidi-q2': 'R3D PETG @Qidi Q2 0.4 nozzle'}
PLATES = {'qidi-q2': ['Textured PEI Plate', 'High Temp Plate'], 'snapmaker-u1': ['Textured PEI Plate'], 'bambu-x2d': ['Textured PEI Plate', 'High Temp Plate']}
PLATE_NAMES = {'High Temp Plate': 'Smooth PEI', 'Textured PEI Plate': 'Textured PEI'}
SOLID_PATTERNS = {'rectilinear', 'monotonic', 'monotonicline', 'alignedrectilinear', 'concentric', 'hilbertcurve', 'archimedeanchords', 'octagramspiral', 'spiralinset', 'zig-zag'}
# Hottest settings offered per printer; the firmware keeps its own limits as well.
CAPS = {'qidi-q2': {'nozzle': 370, 'bed': 120, 'chamber': 65}, 'snapmaker-u1': {'nozzle': 300, 'bed': 100, 'chamber': 65}, 'bambu-x2d': {'nozzle': 300, 'bed': 120, 'chamber': 65}}
LIMITED = {**dict.fromkeys(('nozzle_temperature', 'nozzle_temperature_initial_layer', 'idle_temperature', 'filament_tower_interface_print_temp'), 'nozzle'),
           **{p + s: 'bed' for p in ('supertack_plate_temp', 'cool_plate_temp', 'textured_cool_plate_temp', 'eng_plate_temp', 'hot_plate_temp', 'textured_plate_temp') for s in ('', '_initial_layer')},
           'chamber_temperature': 'chamber', 'chamber_minimal_temperature': 'chamber'}
FILES = {'mesh': ('mesh.bin', 'application/octet-stream'), 'preview': ('preview.bin', 'application/octet-stream'), 'image': ('plate.png', 'image/png')}
SPARE = ['#0F52BA', '#F57C00', '#43A047', '#D81B60']

# How a 3MF names its printer. Only a profile made for the same printer is used in full.
PRINTER_NAMES = {'qidi-q2': r'(?:qidi\s+)?q2', 'snapmaker-u1': r'(?:snapmaker\s+)?u1', 'bambu-x2d': r'(?:bambu lab\s+)?x2d'}
# Basics that suit any printer, used when a 3MF was saved for another one.
COMMON = {'layer_height', 'wall_loops', 'top_shell_layers', 'bottom_shell_layers', 'sparse_infill_density', 'sparse_infill_pattern', 'enable_support', 'support_type', 'support_threshold_angle',
          'support_on_build_plate_only', 'brim_type', 'brim_width', 'seam_position'}
# Names Bambu Studio and QIDI Studio use for the same choice.
RENAMED = {'ensure_vertical_shell_thickness': {'enabled': 'ensure_all', '1': 'ensure_all', 'partial': 'ensure_moderate', '0': 'ensure_moderate', 'disabled': 'none'}, 'enable_arc_fitting': {'0': 'disabled', '1': 'enabled'}}


def link_file(project): return project['library']['file']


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
        self.names = {}  # plate names already read from uploaded 3MF files
        self.presets = self.presets_raw = self.settings_schema = None
        self.pages = {}

    # ---- presets ----
    def catalog(self, profile):
        with self.lock:
            if self.presets is None:
                self.presets_raw = json.loads(gzip.decompress(PRESETS.read_bytes()))
                self.presets = {name: self.summary(name, entry) for name, entry in self.presets_raw.items()}
        if profile not in self.presets: raise ValueError('Slicing supports the Qidi Q2, Snapmaker U1 and Bambu Lab X2D')
        return self.presets[profile]

    def raw(self, profile):
        self.catalog(profile)
        return self.presets_raw[profile]

    def schema(self):
        with self.lock:
            if self.settings_schema is None:
                value = json.loads(gzip.decompress(SETTINGS.read_bytes()))
                value['keys'] = {group: {k for page in value[group] for g in page['groups'] for row in g['lines'] for k in row['keys']} for group in ('process', 'filament')}
                self.settings_schema = value
            return self.settings_schema

    def settings_page(self, profile):
        """Everything the browser needs to draw the settings tabs: layout, options, defaults and each preset's values."""
        raw, schema = self.raw(profile), self.schema()
        if profile not in self.pages:
            def plain(key, value):
                value = value[0] if isinstance(value, list) and value else value
                option = schema['options'].get(key) or {}
                if not isinstance(value, str) or value == 'nil': return None
                if key == 'enable_arc_fitting': value = {'0': 'disabled', '1': 'enabled'}.get(value, value)
                if value == 'zig-zag' and value not in [c[0] for c in option.get('choices') or []]: value = 'rectilinear'
                return None if value.endswith('%') and option.get('type') in ('float', 'int') else value
            def values(preset, keys): return {k: v for k in keys if k in preset and (v := plain(k, preset[k])) is not None}
            bases = {o['from'] for o in schema['options'].values() if o.get('from')}
            machine = raw['machine']
            defaults = {**values(schema['defaults'][profile], schema['defaults'][profile]), **values(machine, bases)}
            self.pages[profile] = {'process': schema['process'], 'filament': schema['filament'], 'options': schema['options'], 'defaults': defaults, 'caps': {k: CAPS[profile][v] for k, v in LIMITED.items()},
                                   'machine': {'klipper': machine.get('gcode_flavor') == 'klipper', 'bambu': profile == 'bambu-x2d', 'single': machine.get('single_extruder_multi_material') == '1',
                                               'tower2': profile != 'bambu-x2d' and machine.get('wipe_tower_type', 'type2') == 'type2', 'purge': machine.get('purge_in_prime_tower', '1') == '1',
                                               'clearance': float(machine.get('extruder_clearance_radius') or machine.get('extruder_clearance_max_radius') or 65),
                                               'layer': [float((machine.get(k) or [d])[0]) for k, d in (('min_layer_height', 0.08), ('max_layer_height', 0.32))]},
                                   'presets': {group: {name: values(p, schema['keys'][group]) for name, p in raw[group].items()} for group in ('process', 'filament')}}
        return self.pages[profile]

    @staticmethod
    def summary(profile, entry):
        machine = entry['machine']
        area = [[float(v) for v in p.strip().split('x')] for p in machine['printable_area']]
        exclude = [[float(v) for v in p.split('x')] for p in ','.join(machine.get('bed_exclude_area') or []).split(',') if 'x' in p]
        first = lambda preset, key, default='': (preset.get(key) or [default])[0] if isinstance(preset.get(key), list) else preset.get(key) or default
        processes = [{'id': name, 'name': name.split(' @')[0].strip(), 'height': float(p.get('layer_height') or 0.2)} for name, p in entry['process'].items()]
        filaments = [{'id': name, 'name': name.split(' @')[0].strip(), 'type': first(f, 'filament_type'), 'vendor': first(f, 'filament_vendor')} for name, f in entry['filament'].items()]
        standard = next((p['id'] for p in processes if '0.20' in p['name'] and 'Standard' in p['name']), processes[0]['id'])
        return {'bed': {'x': min(p[0] for p in area), 'y': min(p[1] for p in area), 'width': max(p[0] for p in area) - min(p[0] for p in area), 'depth': max(p[1] for p in area) - min(p[1] for p in area),
                        'height': float(machine.get('printable_height') or 250), 'exclude': exclude if len(exclude) > 2 else []},
                'processes': sorted(processes, key=lambda p: (p['height'], p['name'])), 'default_process': standard, 'filaments': sorted(filaments, key=lambda f: f['name'].lower()),
                'plates': [{'id': p, 'name': PLATE_NAMES[p]} for p in PLATES[profile]]}

    def suggest(self, profile, slot):
        """The preset that best matches what a slot reports: exact product, our default filament, then the generic of its material."""
        rows = self.catalog(profile)['filaments']
        kind = slot['material'].upper()
        usual = next((r for r in rows if r['id'] == DEFAULT_FILAMENT.get(profile)), None)
        branded = slot['vendor'].lower() != 'generic' and any(r['name'].lower() == ('%s %s' % (slot['vendor'], slot['name'])).strip().lower() for r in rows)
        if usual and not branded and kind in ('', usual['type'].upper()): return usual['id']
        rows = [r for r in rows if r['type'].upper() == kind] if kind else rows
        names = {r['name'].lower(): r['id'] for r in rows}
        base = slot['name'] or slot['material'] or 'PLA'
        wanted = ['%s %s' % (slot['vendor'], base), base, 'Generic ' + base, '%s %s Basic' % (slot['vendor'], slot['material'] or 'PLA'), 'Generic ' + (slot['material'] or 'PLA')]
        return next((names[w.strip().lower()] for w in wanted if w.strip().lower() in names), rows[0]['id'] if rows else None)

    def options(self, profile, slots, offline):
        value = dict(self.catalog(profile))
        value['slots'] = [{**s, 'preset': self.suggest(profile, s)} for s in slots]
        value['offline'] = offline
        value['saved'] = [p for p in self.saved() if p['profile'] == profile]
        value['ready'] = self.worker_ready()
        default = (self.read(self.root / 'default-presets.json') or {}).get(profile)
        value['default_preset'] = default if any(p['id'] == default for p in value['saved']) else ''
        if default in self.raw(profile)['process']: value['default_process'] = default
        return value

    def worker_ready(self):
        try: return time.time() - json.loads((self.root / 'worker.json').read_text())['time'] < 30
        except (OSError, ValueError, KeyError, TypeError): return False

    # ---- the user's own presets ----
    def saved(self): return self.read(self.root / 'saved-presets.json') or []

    def save_preset(self, profile, name, base, settings):
        name = str(name or '').strip()
        if not 1 <= len(name) <= 80 or any(ord(c) < 32 for c in name): raise ValueError('Enter a preset name up to 80 characters')
        preset = self.raw(profile)['process'].get(base) if isinstance(base, str) else None
        if preset is None: raise ValueError('Choose a print quality')
        self.checked(profile, 'process', settings, preset)
        with self.lock:
            self.root.mkdir(parents=True, exist_ok=True, mode=0o700)
            rows = [p for p in self.saved() if not (p['profile'] == profile and p['name'].lower() == name.lower())]
            if len(rows) >= MAX_PRESETS: raise ValueError('Delete a saved preset first; up to %d can be kept' % MAX_PRESETS)
            row = {'id': secrets.token_hex(8), 'profile': profile, 'name': name, 'base': base, 'settings': settings or {}}
            replaced = {p['id'] for p in self.saved()} - {p['id'] for p in rows}
            self.write(self.root / 'saved-presets.json', [*rows, row])
            defaults = self.read(self.root / 'default-presets.json') or {}
            if defaults.get(profile) in replaced: self.write(self.root / 'default-presets.json', {**defaults, profile: row['id']})
        return row

    def delete_preset(self, key):
        with self.lock: self.write(self.root / 'saved-presets.json', [p for p in self.saved() if p['id'] != key])

    def set_default(self, profile, preset):
        """The print profile new projects start with: a saved preset or one of the printer's own."""
        if not isinstance(preset, str) or preset not in self.raw(profile)['process'] and not any(p['id'] == preset and p['profile'] == profile for p in self.saved()): raise ValueError('Choose a print profile')
        with self.lock: self.write(self.root / 'default-presets.json', {**(self.read(self.root / 'default-presets.json') or {}), profile: preset})
        return {'default': preset}

    # ---- print profiles inside 3MF files ----
    def file_profiles(self, key, profile):
        """The print profile saved in each 3MF of a project, as presets for this kind of printer."""
        folder, rows = self.folder(key), []
        for source in (self.read(folder / 'project.json') or {}).get('sources', []):
            if not source['file'].endswith('.3mf'): continue
            try: found = self.file_profile(folder / 'sources' / source['file'], profile)
            except Exception: found = None  # a damaged profile must not stop the model from opening
            if found: rows.append({'id': 'file:' + source['file'], 'file': source['name'], **found})
        return rows

    @staticmethod
    def made_for(values, profile):
        """Whether a 3MF's own settings are for this kind of printer with its usual nozzle."""
        first = lambda key: str((values[key][0] if isinstance(values.get(key), list) and values[key] else values.get(key)) or '')
        printer = re.sub(r'\s*\(?0?\.\d+ nozzle\)?.*', '', first('printer_model') or first('printer_settings_id')).strip()
        return bool(re.fullmatch(PRINTER_NAMES[profile], printer, re.I)) and float(first('nozzle_diameter') or 0.4) == 0.4

    def file_profile(self, path, profile):
        with zipfile.ZipFile(path) as archive:
            name = 'Metadata/project_settings.config'
            if name not in archive.namelist() or archive.getinfo(name).file_size > 8 * 1024 ** 2: return None
            values = json.loads(archive.read(name))
        first = lambda key: str((values[key][0] if isinstance(values.get(key), list) and values[key] else values.get(key)) or '')
        if not first('layer_height'): return None
        printer = first('printer_model') or first('printer_settings_id')
        exact = self.made_for(values, profile)
        page, raw, catalog = self.settings_page(profile), self.raw(profile), self.catalog(profile)
        # Start from this printer's own preset of the same name, otherwise the closest layer height.
        stem, height = (first('inherits_group') or first('print_settings_id')).split(' @')[0].strip().lower(), float(first('layer_height'))
        processes = catalog['processes']
        base = next((p['id'] for p in processes if exact and p['name'].lower() == stem), None) or min(processes, key=lambda p: (abs(p['height'] - height), p['id'] != catalog['default_process'], 'standard' not in p['name'].lower()))['id']
        pages = {t['title']: {k for g in t['groups'] if g['title'] != 'G-code output' for line in g['lines'] for k in line['keys']} for t in page['process']}
        keys = set().union(*pages.values())
        if not exact: keys &= COMMON | ({k for k in first('different_settings_to_system').split(';')} & (pages['Strength'] | pages['Support']))
        now, settings = {**page['defaults'], **page['presets']['process'][base]}, {}
        for key in sorted(keys & set(values)):
            if key.endswith('_filament'): continue  # filament numbers of that project, not this printer's spools
            option, value, usual = page['options'][key], values[key], raw['process'][base].get(key)
            if isinstance(value, list):
                if value == usual or not value or len(set(map(str, value))) > 1: continue
                value = value[0]
            if value == '-1' and not key.startswith('xy_'): continue  # "automatic" in QIDI and Bambu Studio; OrcaSlicer would take it literally
            value = RENAMED.get(key, {}).get(value, value)
            if value == 'zig-zag' and option['type'] == 'enum' and value not in [c[0] for c in option['choices']]: value = 'rectilinear'
            try:
                value = self.setting(option, value)
                self.checked(profile, 'process', {key: value}, raw['process'][base])
            except ValueError: continue  # not something OrcaSlicer knows; its own value stays
            try: same = self.setting(option, now[key]) == value
            except (KeyError, ValueError): same = False
            if not same: settings[key] = value
        return {'name': (re.sub(r'[\x00-\x1f]', '', first('print_settings_id')).strip() or 'Profile in this file')[:80], 'printer': printer[:60], 'exact': exact, 'base': base, 'settings': settings}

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

    def add(self, key, name, source, length, library_model='', library_file=None):
        """Add a model to a project (or a new one) and start reading it.

        library_file: {'id', 'sha256'} of the Model library file it is, so an edited project can be saved back to it.
        """
        name = self.source_name(name)
        if not 0 < length <= LIMIT: raise ValueError('Models can be up to 200 MB')
        with self.lock:
            self.root.mkdir(parents=True, exist_ok=True, mode=0o700)
            if shutil.disk_usage(self.root).free < length * 6 + 1024 ** 3: raise ValueError('Not enough server storage')
            if key:
                folder = self.folder(key)
                project = self.read(folder / 'project.json')
                if sum(not s.get('made') and not s.get('gone') for s in project['sources']) >= MAX_SOURCES: raise ValueError('Up to %d models fit in one project' % MAX_SOURCES)
            else:
                self.cleanup()
                key = secrets.token_hex(16)
                folder = self.root / key
                (folder / 'sources').mkdir(parents=True, mode=0o700)
                project = {'name': name.rpartition('.')[0], 'sources': [], 'seq': 0, 'next': 0, 'library_model': library_model, 'plan': None}
                if library_file and name.lower().endswith('.3mf'): project['library'] = {'file': '0.3mf', 'name': name, **library_file}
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
            later = project['sources'][[s['file'] for s in project['sources']].index(file) + 1:]
            if any(s.get('made') for s in later):  # edited models may use its colours, and those are numbered by file
                next(s for s in project['sources'] if s['file'] == file)['gone'] = True
                self.write(folder / 'project.json', project)
                return {'project': key}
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
        return {'project': key, 'name': project['name'], 'sources': project['sources'], 'library_model': project.get('library_model') or '', 'job': state, 'plan': project.get('plan'), 'send': self.sends.get(key),
                'library': self.library_link(folder, project), 'save': self.save_state(folder), 'edit': self.edit_state(folder)}

    # ---- saving to the Model library ----
    def library_link(self, folder, project):
        """The library 3MF this project was opened from, while that model is still part of it."""
        link = project.get('library')
        if not link or link['file'] not in [s['file'] for s in project['sources']]: return None
        return {'id': link['id'], 'name': link['name'], 'loses': self.file_notes(folder / 'sources' / link['file'])}

    def save_state(self, folder, kind='save', fields=('seq', 'state', 'progress', 'error')):
        request, state = self.read(folder / (kind + '.json')), self.read(folder / (kind + '-state.json')) or {}
        if not request: return None
        if state.get('seq') != request['seq']: return {'seq': request['seq'], 'state': 'cancelled' if request.get('cancel') else 'queued', 'progress': 0}
        return {k: state.get(k) for k in fields}

    def edit_state(self, folder): return self.save_state(folder, 'edit', ('seq', 'state', 'progress', 'message', 'error', 'result'))

    # ---- modelling ----
    def edit(self, key, data, profile):
        """Queue one modelling step (cut, boolean, text…). Its result is added to the project; the page then swaps the models."""
        model, op = self.model(key), data.get('op')
        def number(value, low, high, name='value'):
            if type(value) not in (int, float) or not math.isfinite(value) or not low <= value <= high: raise ValueError('The %s must be between %g and %g' % (name, low, high))
            return value
        def choice(value, options):
            if not isinstance(value, str) or value not in options: raise ValueError('Invalid choice for this tool')
            return value
        def vector(value, limit=5000):
            if not isinstance(value, list) or len(value) != 3: raise ValueError('Invalid position')
            return [number(v, -limit, limit, 'position') for v in value]
        def table(value):
            if not isinstance(value, list) or len(value) != 3: raise ValueError('Invalid direction')
            return [vector(row) for row in value]
        def record(value, kind=dict):
            if not isinstance(value, kind): raise ValueError('Invalid request')
            return value
        color = lambda v: int(number(v, 1, LAST_COLOR, 'color'))
        title = lambda v, other: (re.sub(r'[\x00-\x1f\x7f\ud800-\udfff]+', ' ', v).strip()[:80] if isinstance(v, str) else '') or other
        base = self.raw(profile)['process'][self.catalog(profile)['default_process']]
        by_id, rows = {o['id']: o for o in model['objects']}, []
        wanted = record(data.get('objects', []), list)
        if len(wanted) > MAX_ITEMS: raise ValueError('Select up to %d models' % MAX_ITEMS)
        for item in wanted:
            source = by_id.get(item['id']) if type(record(item).get('id')) is int else None
            if source is None: raise ValueError('This model changed. Reload the page and try again.')
            row = {'id': source['id'], 'matrix': self.turn(item.get('matrix')), 'x': number(item.get('x'), -5000, 5000, 'position'), 'y': number(item.get('y'), -5000, 5000, 'position')}
            if z := self.sunk(item): row['z'] = z
            swaps = record(item.get('colors') or {})
            if not all(k.isdecimal() for k in swaps): raise ValueError('Invalid object colours')
            if swaps: row['colors'] = {k: color(v) for k, v in swaps.items()}
            self.painted(key, item, row)
            if own := self.part_settings(profile, item, source, base): row['parts'] = own
            rows.append(row)
        job = {'op': op}
        if op not in ('add', 'boolean', 'assemble', 'mirror', 'repair') and len(rows) != 1: raise ValueError('Select one model for this tool')
        if op in ('mirror', 'repair') and not rows: raise ValueError('Select a model first')
        if op == 'cut':
            keep, place = record(data.get('keep') or {}), record(data.get('place') or {})
            job.update(axes=table(data.get('axes')), at=vector(data.get('at')), keep={k: keep.get(k) is True for k in ('upper', 'lower')}, as_parts=data.get('as_parts') is True,
                       place={k: choice(place.get(k, 'keep'), ('keep', 'cut', 'flip')) for k in ('upper', 'lower')})
            if groove := data.get('groove'):
                record(groove)
                job['groove'] = {k: number(groove.get(k), low, high, name) for k, low, high, name in (('depth', .5, 200, 'groove depth'), ('width', 1, 500, 'groove width'), ('flap', 30, 90, 'flap angle'), ('angle', 0, 30, 'groove angle'), ('gap', 0, 2, 'tolerance'), ('deep_gap', 0, 2, 'tolerance'))}
            pins = record(data.get('connectors') or [], list)
            if len(pins) > 60: raise ValueError('Use up to 60 connectors')
            if pins and job.get('groove'): raise ValueError('Connectors only work with a flat cut')
            job['connectors'] = [{'type': choice(record(p).get('type'), ('plug', 'dowel', 'snap')), 'style': choice(p.get('style'), ('prism', 'frustum')), 'shape': choice(p.get('shape'), ('circle', 'triangle', 'square', 'hexagon')), 'at': vector(p.get('at')),
                                  'size': number(p.get('size'), .5, 200, 'connector size'), 'depth': number(p.get('depth'), .5, 200, 'connector depth'), 'angle': number(p.get('angle', 0), -360, 360, 'rotation'),
                                  'gap': number(p.get('gap'), 0, 3, 'size tolerance'), 'deep_gap': number(p.get('deep_gap'), 0, 3, 'depth tolerance')} for p in pins]
        elif op == 'boolean': job['mode'] = choice(data.get('mode'), ('union', 'difference', 'intersection'))
        elif op == 'split': job['into'] = choice(data.get('into'), ('objects', 'parts'))
        elif op == 'assemble': job['types'] = [choice(t, PART_TYPES) for t in record(data.get('types') or [], list)[:MAX_ITEMS]]
        elif op == 'simplify': job['ratio'] = number(data.get('ratio'), .001, 1, 'detail')
        elif op == 'mirror': job['axis'] = int(number(data.get('axis'), 0, 2, 'axis'))
        elif op == 'parts':
            known, job['parts'] = by_id[rows[0]['id']]['parts'], []
            for part in record(data.get('parts'), list)[:1000]:
                index = int(number(record(part).get('part'), 0, len(known) - 1, 'part'))
                change = {'part': index}
                if part.get('remove') is True: change['remove'] = True
                if 'name' in part: change['name'] = title(part['name'], known[index].get('name') or 'Part')
                if 'subtype' in part: change['subtype'] = choice(part['subtype'], PART_TYPES)
                if 'color' in part: change['color'] = color(part['color']) if part['color'] else 0
                if 'move' in part: change['move'] = vector(part['move'])
                if 'matrix' in part: change['matrix'] = self.turn(part['matrix'])
                if not change.get('color', 1) and change.get('subtype', known[index]['subtype']) == 'normal_part': raise ValueError('Choose a color')
                job['parts'].append(change)
        elif op == 'add':
            if len(rows) > 1: raise ValueError('Select one model for this tool')
            job.update(shape=self.shape(data.get('shape'), number), name=title(data.get('name'), 'Shape'), at=vector(data.get('at')), color=color(data['color']) if data.get('color') else 0)
            if rows:
                job.update(subtype=choice(data.get('subtype'), PART_TYPES), axes=table(data.get('axes')), sink=number(data.get('sink', 0), -500, 500, 'depth'), follow=data.get('follow') is True)
                if data.get('settings'): job['settings'] = self.joined(self.checked(profile, 'process', data['settings'], base, own=job['subtype']))
            elif not job['color']: raise ValueError('Choose a color')
        elif op not in ('join', 'repair'): raise ValueError('Unknown modelling tool')
        keep = {f for f in record(data.get('keep_files') or [], list) if isinstance(f, str)}
        with self.lock:
            folder = self.folder(key)
            if shutil.disk_usage(self.root).free < 1024 ** 3: raise ValueError('Not enough server storage')
            if (self.edit_state(folder) or {}).get('state') in ('queued', 'running'): raise ValueError('The last change is still being made')
            project, drop = self.read(folder / 'project.json'), []
            used = {model['objects'][0]['source'], *(by_id[r['id']]['source'] for r in rows)}
            made = [s for n, s in enumerate(project['sources']) if s.get('made') and not s.get('gone') and n not in used]
            file = '%d.made' % project['next']
            # Other tabs and devices may have this project open. What each of them needed at its last change, and what that made, stays too.
            tab, now = data.get('tab'), time.time()
            tabs = {t: row for t, row in (project.get('tabs') or {}).items() if row[0] > now - 3 * 86400}
            if isinstance(tab, str) and re.fullmatch('[0-9a-f]{16}', tab): tabs[tab] = [now, sorted({*keep, file})[:400]]
            project['tabs'] = dict(sorted(tabs.items(), key=lambda t: -t[1][0])[:6])
            for _, files in project['tabs'].values(): keep.update(files)
            if len(made) >= MAX_MADE:
                drop = [s['file'] for s in made if s['file'] not in keep]
                for s in made:
                    if s['file'] in drop: s['gone'] = True
            project['next'] += 1
            project['edits'] = project.get('edits', 0) + 1
            project['sources'].append({'file': file, 'name': 'Edited model', 'made': True})
            self.write(folder / 'project.json', project)
            self.write(folder / 'edit.json', {**job, 'seq': project['edits'], 'kind': 'edit', 'objects': rows, 'file': file, 'source': len(project['sources']) - 1, 'sources': project['sources'], 'drop': drop})
        return self.state(key)

    def cancel_edit(self, key):
        with self.lock:
            folder = self.folder(key)
            job = self.read(folder / 'edit.json')
            if job: self.write(folder / 'edit.json', {**job, 'cancel': True})
        return self.state(key)

    @staticmethod
    def shape(spec, number):
        """A new shape, checked. Text and drawings end up in OpenSCAD, so nothing else gets through."""
        kind = spec.get('kind') if isinstance(spec, dict) else None
        if not isinstance(kind, str) or kind not in SHAPES: raise ValueError('Choose a shape')
        names = {'x': 'width', 'y': 'depth', 'z': 'height', 'd': 'diameter', 'tube': 'thickness', 'size': 'text size', 'width': 'width', 'depth': 'depth'}
        row = {'kind': kind, **{k: number(spec.get(k), .1, 1000, names[k]) for k in SHAPES[kind]}}
        if kind == 'cone': row['top'] = number(spec.get('top', 0), 0, 1000, 'top diameter')
        if kind == 'prism': row['sides'] = int(number(spec.get('sides'), 3, 64, 'number of sides'))
        if kind == 'text':
            text, font = spec.get('text'), spec.get('font') or ''
            if not isinstance(text, str) or not text.strip() or len(text) > 300 or any(ord(c) < 32 and c != '\n' or 0xD800 <= ord(c) < 0xE000 for c in text): raise ValueError('Enter the text, up to 300 characters')
            if not isinstance(font, str) or len(font) > 120 or not re.fullmatch(r"[\w .,:=+&'()\-]*", font): raise ValueError('Invalid font')
            if spec.get('align', 'center') not in ('left', 'center', 'right'): raise ValueError('Invalid text alignment')
            row.update(text=text, font=font, align=spec.get('align', 'center'), spacing=number(spec.get('spacing', 1), .5, 3, 'letter spacing'), leading=number(spec.get('leading', 1), .5, 3, 'line spacing'),
                       bold=number(spec.get('bold', 0), -2, 5, 'boldness'), slant=number(spec.get('slant', 0), -45, 45, 'slant'))
        if kind == 'svg':
            svg = spec.get('svg')
            if not isinstance(svg, str) or '<svg' not in svg or len(svg) > 1_000_000: raise ValueError('Choose an SVG file up to 1 MB')
            svg = re.sub(r'<!DOCTYPE[^>\[]*>|[\ud800-\udfff]', '', svg)
            if re.search(r'<!DOCTYPE|<!ENTITY|<image\b', svg, re.I): raise ValueError('This SVG has parts that cannot be used, such as an embedded picture')
            row['svg'] = svg
        return row

    @staticmethod
    def joined(settings): return {k: ','.join(v) if isinstance(v, list) else v for k, v in settings.items()}

    def part_settings(self, profile, item, source, base):
        """Print settings that parts of an object have of their own: {part: settings}."""
        value, result = item.get('parts') or {}, {}
        if not isinstance(value, dict): raise ValueError('Invalid part settings')
        for index, settings in value.items():
            if not index.isdecimal() or int(index) >= len(source['parts']): raise ValueError('This model changed. Reload the page and try again.')
            kind = source['parts'][int(index)]['subtype']
            if kind in ('normal_part', 'modifier_part'): result[index] = self.joined(self.checked(profile, 'process', settings, base, own=kind))
        return result

    def file_notes(self, path):
        """Parts of a 3MF that saving from here cannot keep, in words."""
        try: known = ('notes', str(path), path.stat().st_mtime_ns)
        except OSError: return []
        if known not in self.names:
            found = []
            try:
                with zipfile.ZipFile(path) as archive:
                    names = set(archive.namelist())
                    size = lambda n: archive.getinfo(n).file_size if n in names else 0
                    if size('Metadata/layer_heights_profile.txt'): found.append('variable layer heights')
                    if b'<range' in (archive.read('Metadata/layer_config_ranges.xml') if 0 < size('Metadata/layer_config_ranges.xml') < 4 * 1024 ** 2 else b''): found.append('settings for a height range')
                    config = archive.read('Metadata/model_settings.config') if 0 < size('Metadata/model_settings.config') < 32 * 1024 ** 2 else b''
                    if b'<text_info' in config or b'<slic3rpe:text' in config or b'<BambuStudioShape' in config: found.append('editable text or SVG (its shape stays)')
                    if b'<connector ' in (archive.read('Metadata/cut_information.xml') if 0 < size('Metadata/cut_information.xml') < 4 * 1024 ** 2 else b''): found.append('cut connectors')
                    if 'Metadata/Slic3r_PE.config' in names: found.append('PrusaSlicer print settings')
            except Exception: found = []
            self.names[known] = found
        return self.names[known]

    def save(self, key, data, profile):
        """Queue writing the edited project as a 3MF. Nothing in the library changes until commit."""
        catalog, model, raw = self.catalog(profile), self.model(key), self.raw(profile)
        folder, project = self.folder(key), self.read(self.folder(key) / 'project.json')
        link = self.library_link(folder, project)
        if not link: raise ValueError('This project was not opened from a 3MF in the Model library')
        base = raw['process'].get(data.get('process')) if isinstance(data.get('process'), str) else None
        if base is None: raise ValueError('Choose a print quality')
        number = lambda v, limit: type(v) in (int, float) and math.isfinite(v) and abs(v) <= limit
        rows, plates = data.get('objects'), data.get('plates')
        if not isinstance(plates, list) or not 1 <= len(plates) <= 99 or not all(isinstance(p, dict) for p in plates): raise ValueError('Invalid plates')
        if not isinstance(rows, list) or not 1 <= len(rows) <= MAX_ITEMS: raise ValueError('There is nothing on the plates to save')
        by_id, objects = {o['id']: o for o in model['objects']}, []
        for item in rows:
            source = by_id.get(item.get('id')) if isinstance(item, dict) else None
            if source is None: raise ValueError('This model changed. Reload the page and save again.')
            matrix, swaps = self.turn(item.get('matrix')), item.get('colors') or {}
            if not (type(item.get('sheet')) is int and 1 <= item['sheet'] <= len(plates) and number(item.get('x'), 3000) and number(item.get('y'), 3000)): raise ValueError('Invalid position')
            if not isinstance(swaps, dict) or not all(k.isdecimal() and type(v) is int and 1 <= v <= LAST_COLOR for k, v in swaps.items()): raise ValueError('Invalid object colours')
            own = self.checked(profile, 'process', item.get('settings'), base, own=True)
            row = {'id': source['id'], 'plate': item['sheet'], 'matrix': matrix, 'x': round(item['x'], 4), 'y': round(item['y'], 4), 'settings': {k: ','.join(v) if isinstance(v, list) else v for k, v in own.items()}, 'own': item.get('settings') or {}}
            if swaps: row['colors'] = swaps
            if z := self.sunk(item): row['z'] = z
            if parts := self.part_settings(profile, item, source, base): row['parts'] = parts
            self.painted(key, item, row)
            objects.append(row)
        sheets = []
        for plate in plates:
            title, image, old = plate.get('name') or '', plate.get('image'), plate.get('from')
            if not isinstance(title, str) or len(title) > 200: raise ValueError('Invalid plate name')
            sheets.append({'name': self.plate_title(title), 'from': old if type(old) is int and 0 < old < 1000 else 0, 'image': image if isinstance(image, str) and len(image) < 1_400_000 else None, **self.plate_setup(profile, plate.get('setup'), base)})
        spools = data.get('spools') or {}
        if not isinstance(spools, dict) or not all(k.isdecimal() and 32 < int(k) <= LAST_COLOR and re.fullmatch('#[0-9A-Fa-f]{6}', str(v)) for k, v in spools.items()): raise ValueError('Invalid object colours')
        note, chosen = {'profile': profile}, data.get('chosen') or {}
        if not isinstance(chosen, dict): raise ValueError('Invalid print settings')
        if 'settings' in chosen:
            self.checked(profile, 'process', chosen['settings'], base)
            note.update(process=data['process'], settings=chosen['settings'], preset=str(chosen.get('preset') or '')[:80])
        if data.get('plate') in PLATES[profile]: note['plate'] = data['plate']
        colors = data.get('colors') or {}
        if isinstance(colors, dict): note['colors'] = {k: v for k, v in colors.items() if k.isdecimal() and isinstance(v, list) and len(v) == 2 and type(v[0]) is int and re.fullmatch('#[0-9A-Fa-f]{6}', str(v[1]))}
        # Settings changed here also go into the project's own settings, if it is for this printer.
        changes, path = self.checked(profile, 'process', data.get('settings'), base), folder / 'sources' / link_file(project)
        try:
            with zipfile.ZipFile(path) as archive: values = json.loads(archive.read('Metadata/project_settings.config'))
            fits = self.made_for(values, profile)
        except (KeyError, ValueError, OSError, zipfile.BadZipFile): values, fits = {}, False
        renamed = {}
        for name, names in RENAMED.items():
            if str(values.get(name)) in names: renamed[name] = {new: old for old, new in reversed(list(names.items())) if old.isdecimal() == str(values[name]).isdecimal()}
        on, bed = {r['id'] for r in objects}, catalog['bed']
        with self.lock:
            project = self.read(folder / 'project.json')
            project['saves'] = project.get('saves', 0) + 1
            self.write(folder / 'project.json', project)
            (folder / 'library.3mf').unlink(missing_ok=True)
            self.write(folder / 'save.json', {'seq': project['saves'], 'kind': 'save', 'sources': project['sources'], 'base': link_file(project), 'objects': objects, 'plates': sheets, 'spools': {k: v.upper() for k, v in spools.items()},
                                              'hidden': [o['id'] for o in model['objects'] if not o['printable'] and o['id'] not in on], 'bed': [bed['x'], bed['y'], bed['width'], bed['depth']],
                                              'changes': changes if fits else {}, 'renamed': renamed, 'note': note})
        return self.state(key)

    def plate_setup(self, profile, value, base):
        """A plate's own settings as they go into the 3MF."""
        value, row = value or {}, {}
        if not isinstance(value, dict): raise ValueError('Invalid plate settings')
        own, first = value.get('settings') or {}, value.get('first') or []
        if not isinstance(own, dict) or not set(own) <= {'print_sequence', 'spiral_mode'}: raise ValueError('Invalid plate settings')
        self.checked(profile, 'process', own, base)
        if not isinstance(first, list) or len(first) > LAST_COLOR or not all(type(c) is int and 1 <= c <= LAST_COLOR for c in first): raise ValueError('Invalid filament order')
        if value.get('locked') is True: row['locked'] = True
        if value.get('plate') in PLATES[profile]: row['bed_type'] = value['plate']
        if own.get('print_sequence'): row['print_sequence'] = own['print_sequence']
        if own.get('spiral_mode'): row['spiral_mode'] = 'true' if own['spiral_mode'] == '1' else 'false'
        if first: row['first'] = first
        return row

    def saved_file(self, key, seq):
        """The finished 3MF of that save and the library file it replaces: (path, library id, hash the library file had)."""
        folder = self.folder(key)
        state, project = self.save_state(folder) or {}, self.read(folder / 'project.json')
        path = folder / 'library.3mf'
        if state.get('seq') != seq or state.get('state') != 'done' or not path.is_file() or not self.library_link(folder, project): raise ValueError('Nothing is ready to save. Press Save again.')
        return path, project['library']['id'], project['library'].get('sha256')

    def committed(self, key, sha256):
        with self.lock:
            folder = self.folder(key)
            project = self.read(folder / 'project.json')
            project['library']['sha256'] = sha256
            self.write(folder / 'project.json', project)
            (folder / 'library.3mf').unlink(missing_ok=True)

    def model(self, key):
        folder = self.folder(key)
        value = self.read(folder / 'model.json')
        if value is None: raise ValueError('This model is still being read')
        sources = (self.read(folder / 'project.json') or {}).get('sources', [])
        plates = [self.plate_notes(folder / 'sources' / s['file']) for s in sources]
        return {**value, 'plates': [names for names, setups in plates], 'setups': [setups for names, setups in plates]}

    def plate_notes(self, path):
        """What the plates of a 3MF are called and their own settings: ({plate number: name}, {plate number: setup})."""
        if path.suffix != '.3mf': return {}, {}
        try: known = (str(path), path.stat().st_mtime_ns)
        except OSError: return {}, {}
        if known not in self.names:
            found, setups = {}, {}
            try:
                with zipfile.ZipFile(path) as archive:
                    name = 'Metadata/model_settings.config'
                    text = archive.read(name).decode('utf-8', 'replace') if name in archive.namelist() and archive.getinfo(name).file_size <= 32 * 1024 ** 2 else ''
                for block in text.split('<plate>')[1:]:
                    values = dict(re.findall(r'<metadata key="(plater_id|plater_name|locked|bed_type|print_sequence|spiral_mode|first_layer_print_sequence)" value="([^"]*)"', block.split('</plate>')[0]))
                    title = self.plate_title(html.unescape(values.get('plater_name', '')))
                    if not values.get('plater_id', '').isdecimal(): continue
                    number, setup, own = str(int(values['plater_id'])), {}, {}
                    if title: found[number] = title
                    if values.get('locked') == 'true': setup['locked'] = True
                    if values.get('bed_type') in PLATE_NAMES: setup['plate'] = values['bed_type']
                    if values.get('print_sequence') in ('by layer', 'by object'): own['print_sequence'] = values['print_sequence']
                    if values.get('spiral_mode') in ('true', '1'): own['spiral_mode'] = '1'
                    elif values.get('spiral_mode') in ('false', '0'): own['spiral_mode'] = '0'
                    if own: setup['settings'] = own
                    first = [int(n) for n in values.get('first_layer_print_sequence', '').split() if n.isdecimal()][:64]
                    if len(first) > 1: setup['first'] = first
                    if setup: setups[number] = setup
            except Exception: found, setups = {}, {}  # names are a nicety; the model still opens
            if len(self.names) > 200: self.names.clear()
            self.names[known] = found, setups
        return self.names[known]

    @staticmethod
    def plate_title(value):
        """A plate name that is short enough for a label and a file name."""
        return re.sub(r'[\x00-\x1f\x7f]+', ' ', str(value or '')).strip().encode()[:60].decode('utf-8', 'ignore').strip()

    # ---- colour painting ----
    def part(self, key, number, index):
        """One part's own triangles with the paint it came with: header length, JSON header, corners, faces."""
        folder, source = self.folder(key), next((o for o in self.model(key)['objects'] if str(o['id']) == number), None)
        rows = source['parts'] if source else []
        if not index.isdecimal() or int(index) >= len(rows): raise ValueError('This model changed. Reload the page.')
        name = rows[int(index)]['part']
        with zipfile.ZipFile(folder / 'parts' / ('%d.npz' % name)) as archive:
            def array(member, kind):
                with archive.open(member) as source:
                    if source.read(8) != b'\x93NUMPY\x01\x00': raise ValueError('This model cannot be painted. Add it again.')
                    head = source.read(int.from_bytes(source.read(2), 'little')).decode('latin1')
                    shape = re.search(r"'descr': '%s', 'fortran_order': False, 'shape': \((\d+), 3\)" % re.escape(kind), head)
                    if not shape: raise ValueError('This model cannot be painted. Add it again.')
                    if int(shape[1]) > PAINT_FACES: raise ValueError('This model is too detailed to paint here. Reduce its triangles first.')
                    return int(shape[1]), source.read()
            vertices, v = array('v.npy', '<f4')
            faces, f = array('f.npy', '<u4')
        marks = self.read(folder / 'parts' / ('%d.marks.json' % name)) or {}
        header = json.dumps({'vertices': vertices, 'faces': faces, 'paint': self.read(folder / 'parts' / ('%d.json' % name)) or {}, 'supports': marks.get('paint_supports') or {},
                             'seam': marks.get('paint_seam') or {}, **({'mirrored': True} if rows[int(index)].get('mirrored') else {})}).encode()
        header += b' ' * (-len(header) % 4)
        return len(header).to_bytes(4, 'little') + header + v + f

    def paint_file(self, key, name):
        if not isinstance(name, str) or not PROJECT.fullmatch(name): raise ValueError('Invalid painting')
        return self.folder(key) / 'paint' / (name + '.json')

    def paint(self, key, name):
        value = self.read(self.paint_file(key, name))
        if value is None: raise ValueError('The painting on this model was not saved')
        return value

    def painted(self, key, item, row):
        """Copy an object's painted colours, supports and seam into a job."""
        for name in ('paint', 'supports', 'seam'):
            if item.get(name) is None: continue
            value = self.paint(key, item[name])
            if name != 'paint' and not set(value['palette']) <= {1, 2}: raise ValueError('Invalid painting')
            row[name] = item[name]

    def save_paint(self, key, name, data, keep=()):
        """Painting of one object: {'palette': [colour, ...], 'parts': {part: {'runs': [first face, count, state, ...], 'trees': {face: code}}}}.

        A state is a place in the palette, counted from 1. Painted supports and seams are stored alike, with 1 to enforce and 2 to block
        in place of colours. Codes are OrcaSlicer's own for split triangles.
        """
        path = self.paint_file(key, name)
        whole = lambda v, low, high: type(v) is int and low <= v <= high
        palette, parts = (data.get('palette'), data.get('parts')) if isinstance(data, dict) else (None, None)
        good = isinstance(palette, list) and len(palette) <= 32 and all(whole(c, 1, LAST_COLOR) for c in palette) and isinstance(parts, dict) and len(parts) <= 1000
        for index, row in parts.items() if good else ():
            runs, trees = (row.get('runs'), row.get('trees')) if isinstance(row, dict) else (None, None)
            good = good and index.isdecimal() and isinstance(runs, list) and len(runs) % 3 == 0 and isinstance(trees, dict) \
                and all(whole(a, 0, PAINT_FACES) and whole(n, 1, PAINT_FACES) and whole(s, 1, len(palette)) for a, n, s in zip(runs[::3], runs[1::3], runs[2::3])) \
                and all(face.isdecimal() and isinstance(code, str) and PAINT_CODE.fullmatch(code) for face, code in trees.items())
        if not good: raise ValueError('Invalid painting')
        with self.lock:
            path.parent.mkdir(mode=0o700, exist_ok=True)
            self.write(path, {'palette': palette, 'parts': parts})
            old = sorted((p for p in path.parent.glob('*.json') if p != path and p.stem not in keep), key=lambda p: p.stat().st_mtime)
            for file in old[:max(0, len(old) - 40)]: file.unlink(missing_ok=True)
            return {'keys': [p.stem for p in path.parent.glob('*.json')]}

    def file(self, key, kind):
        name, mime = FILES[kind]
        path = self.folder(key) / name
        if not path.is_file(): raise ValueError('Slice this model first')
        return path, mime

    # ---- slicing ----
    @staticmethod
    def turn(matrix):
        """An object's rotation and scale, checked."""
        if not (isinstance(matrix, list) and len(matrix) == 3 and all(isinstance(r, list) and len(r) == 3 and all(type(v) in (int, float) and math.isfinite(v) and abs(v) <= 1000 for v in r) for r in matrix)):
            raise ValueError('Invalid rotation or scale')
        a, b, c = matrix
        if (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) < 1e-9: raise ValueError('Invalid rotation or scale')
        return matrix

    @staticmethod
    def sunk(item):
        """How far a model is sunk into the plate, in mm: 0 or less. What is under the plate is not printed."""
        z = item.get('z', 0)
        if type(z) not in (int, float) or not math.isfinite(z) or not -5000 <= z <= 0: raise ValueError('Invalid height')
        return round(z, 4)

    def slice(self, key, data, profile, printer, slots):
        """Check the browser's choices against the printer's real slots, then queue the job."""
        catalog, model = self.catalog(profile), self.model(key)
        raw = self.raw(profile)
        base = raw['process'].get(data.get('process')) if isinstance(data.get('process'), str) else None
        if base is None: raise ValueError('Choose a print quality')
        if data.get('plate') not in PLATES[profile]: raise ValueError('Choose a build plate')
        settings = self.checked(profile, 'process', data.get('settings'), base)
        whole = {**self.settings_page(profile)['defaults'], **base, **settings}
        self.fill_solid(settings, whole['sparse_infill_density'], whole['sparse_infill_pattern'])
        bed = catalog['bed']
        def place(x, y, what):
            if not all(type(v) in (int, float) and math.isfinite(v) for v in (x, y)): raise ValueError('This page is out of date. Reload it and slice again.')
            if not (bed['x'] - 5 <= x <= bed['x'] + bed['width'] + 5 and bed['y'] - 5 <= y <= bed['y'] + bed['depth'] + 5): raise ValueError(what + ' is outside the plate')
            return round(x, 4), round(y, 4)
        sheet = data.get('sheet')
        if sheet is not None and not (type(sheet) is int and 1 <= sheet <= 99): raise ValueError('Invalid plate number')
        title = data.get('title') or ''
        if not isinstance(title, str) or len(title) > 200: raise ValueError('Invalid plate name')
        title = self.plate_title(title)
        tower = data.get('tower')
        if tower is not None:
            if not isinstance(tower, dict): raise ValueError('Invalid prime tower position')
            x, y = place(tower.get('x'), tower.get('y'), 'The prime tower')
            settings.update(wipe_tower_x=['%g' % x], wipe_tower_y=['%g' % y])
        by_id = {o['id']: o for o in model['objects']}
        objects, wanted = [], data.get('objects') or []
        if not isinstance(wanted, list) or len(wanted) > MAX_ITEMS: raise ValueError('Slice up to %d objects at a time' % MAX_ITEMS)
        for item in wanted:
            source = by_id.get(item.get('id')) if isinstance(item, dict) else None
            if source is None: raise ValueError('This model changed. Reload the page and slice again.')
            matrix = self.turn(item.get('matrix'))
            x, y = place(item.get('x'), item.get('y'), source.get('name') or 'An object')
            own = self.checked(profile, 'process', item.get('settings'), base, own=True)
            if own: self.fill_solid(own, own.get('sparse_infill_density', whole['sparse_infill_density']), own.get('sparse_infill_pattern', settings.get('sparse_infill_pattern', whole['sparse_infill_pattern'])))
            row = {'id': source['id'], 'matrix': matrix, 'x': x, 'y': y, 'settings': {k: ','.join(v) if isinstance(v, list) else v for k, v in own.items()}}
            swaps = item.get('colors') or {}
            if not isinstance(swaps, dict) or not all(k.isdecimal() and type(v) is int and 1 <= v <= LAST_COLOR for k, v in swaps.items()): raise ValueError('Invalid object colours')
            if swaps: row['colors'] = swaps
            if z := self.sunk(item): row['z'] = z
            if parts := self.part_settings(profile, item, source, base): row['parts'] = parts
            self.painted(key, item, row)
            objects.append(row)
        if not objects: raise ValueError('Choose at least one object to slice')
        needed = set()
        for item in objects:
            # Painting replaces the colours painted in the file, but every part keeps its own colour inside.
            painted = self.paint(key, item['paint'])['palette'] if 'paint' in item else None
            for part in by_id[item['id']]['parts']:
                if part['subtype'] == 'normal_part': needed |= {item.get('colors', {}).get(str(c), c) for c in (part['color'], *(painted if painted is not None else (g[0] for g in part['groups'])))}
                elif part['subtype'] == 'modifier_part' and part['color']: needed.add(item.get('colors', {}).get(str(part['color']), part['color']))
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
            picked[slot] = preset
        external = available[used[0]]['external']
        # Filament number = printer slot, so the G-code's tools already point at the right spools.
        index = {used[0]: 0} if external else {slot: slot for slot in used}
        count = 1 if external else max(used) + 1
        order = data.get('first_layer')
        if order is not None:
            if not isinstance(order, list) or not all(type(s) is int for s in order) or len(set(order)) != len(order) or not set(order) <= set(used): raise ValueError('Invalid filament order')
            # The engine wants every filament in the list, also the ones this plate does not use.
            front = [index[s] for s in order] + [index[s] for s in used if s not in order]
            settings['first_layer_print_sequence'] = [str(n + 1) for n in front + [n for n in range(count) if n not in front]]
        tuned = data.get('filament_settings') or {}
        if not isinstance(tuned, dict): raise ValueError('Invalid filament settings')
        rows = []
        for number in range(count):
            slot = used[0] if external else number
            preset = picked.get(slot) or picked[used[0]]
            own = self.checked(profile, 'filament', tuned.get(str(slot)), raw['filament'][preset['id']]) if slot in picked else {}
            rows.append({'preset': preset['id'], 'color': (available.get(slot) or {}).get('color') or '#888888', 'settings': own})
        plan = {'printer': printer['id'], 'printer_name': printer['name'], 'profile': profile, 'external': external, 'process': data['process'], 'sheet': sheet, 'title': title,
                'slots': [{'slot': s, 'tool': index[s], 'label': available[s]['label'], 'material': picked[s]['type'], 'holds': available[s]['material'], 'color': available[s]['color'], 'preset': picked[s]['name']} for s in used]}
        with self.lock:
            folder = self.folder(key)
            project = self.read(folder / 'project.json')
            project['plan'] = {**plan, 'seq': project['seq'] + 1}
            self.sends.pop(key, None)
            self.submit(folder, project, 'slice', profile=profile, process=data['process'], plate=data['plate'], settings=settings, colors={str(c): index[s] for c, s in mapping.items()}, filaments=rows, objects=objects)
        return self.state(key)

    def checked(self, profile, group, values, preset, own=False):
        """Browser settings as OrcaSlicer expects them. Every name, type, choice and limit comes from its own list."""
        if values is None: values = {}
        if not isinstance(values, dict) or len(values) > 400: raise ValueError('Invalid print settings')
        schema, machine, result = self.schema(), self.raw(profile)['machine'], {}
        for key, value in values.items():
            option = schema['options'].get(key) if key in schema['keys'][group] else None
            if option is None or own and not option.get('object') or own in PART_TYPES and not (option.get('part') or own == 'modifier_part' and key == 'layer_height'): raise ValueError('Unknown print setting: ' + str(key)[:60])
            text = self.setting(option, value, CAPS.get(profile, {}).get(LIMITED.get(key)))
            now = preset.get(key)
            if isinstance(now, list): text = [text] * max(1, len(now))
            elif now is None and option.get('vector'): text = [text] * (max(1, len(machine.get('printer_extruder_variant') or [])) if group == 'process' else 1)
            result[key] = text
        low, high = (float((machine.get(k) or [d])[0]) for k, d in (('min_layer_height', 0.08), ('max_layer_height', 0.32)))
        if 'layer_height' in result and not low - 1e-9 <= float(result['layer_height']) <= high + 1e-9: raise ValueError('Layer height must be between %g and %g mm for this nozzle' % (low, high))
        if 'initial_layer_print_height' in result and not 0.08 <= float(result['initial_layer_print_height']) <= high + 1e-9: raise ValueError('First layer height must be between 0.08 and %g mm for this nozzle' % high)
        return result

    @staticmethod
    def setting(option, value, cap=None):
        """One setting as text, or a ValueError that names it."""
        name, kind = option.get('full') or option.get('label') or 'This setting', option['type']
        if not isinstance(value, str) or len(value) > 200: raise ValueError('Invalid value for ' + name)
        value = value.strip()
        if kind == 'bool':
            if value not in ('0', '1'): raise ValueError('Invalid value for ' + name)
            return value
        if kind == 'enum':
            if value not in [c[0] for c in option['choices']]: raise ValueError('Invalid choice for ' + name)
            return value
        if kind == 'text':
            if not re.fullmatch(r"[\w ,;.#%+\-*/:!@^~$&|()']*", value, re.A): raise ValueError('Invalid text for ' + name)
            return value
        match = re.fullmatch(r'(-?(?:\d{1,7}(?:\.\d{0,6})?|\.\d{1,6}))\s*(%?)', value)
        if not match or match[2] and kind not in ('percent', 'float_percent') or kind == 'int' and not float(match[1]).is_integer(): raise ValueError('Enter a number for ' + name)
        number = float(match[1])
        low, high = option.get('min', 0 if 'max' in option else None), option.get('max')
        if cap is not None: high = cap if high is None else min(cap, high)
        percent = kind == 'percent' or bool(match[2])
        if kind == 'float_percent' and percent: high = None if high is None else max(high, 1000)
        if low is not None and number < low or high is not None and number > high: raise ValueError('%s must be %s' % (name, 'at least %g' % low if high is None else 'at most %g' % high if low is None else 'between %g and %g' % (low, high)))
        return ('%d' % number if kind == 'int' else ('%.6f' % number).rstrip('0').rstrip('.')) + ('%' if percent else '')

    @staticmethod
    def fill_solid(settings, density, pattern):
        """At 100% only some patterns can fill; OrcaSlicer's own window switches to rectilinear too."""
        if float(str(density).rstrip('%') or 0) >= 100 and pattern not in SOLID_PATTERNS: settings['sparse_infill_pattern'] = 'rectilinear'

    # ---- results ----
    def result(self, key):
        """The finished print file for the current settings: (path, download name, plan)."""
        folder, state = self.folder(key), self.state(key)
        job = state['job']
        if job.get('kind') != 'slice' or job.get('state') != 'done' or not state['plan']: raise ValueError('Slice this model first')
        path = folder / job['result']['file']
        if job['result']['file'] not in ('print.gcode', 'print.gcode.3mf') or not path.is_file(): raise ValueError('The sliced file is missing. Slice again.')
        # Plates of one project are separate prints, so each needs its own file on the printer.
        sheet, title = state['plan'].get('sheet'), state['plan'].get('title')
        title = self.file_text(title).strip(' ._') if sheet and title else ''
        return path, self.print_name(state['name'], (' plate %d' % sheet if sheet else '') + (' ' + title if title else '') + path.name[len('print'):]), state['plan']

    @staticmethod
    def file_text(value): return re.sub(r'[\x00-\x1f/\\"#%?*:<>|;\']+', '_', str(value or ''))

    @staticmethod
    def print_name(name, suffix):
        stem = Slicer.file_text(name).strip(' ._')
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
            if (self.sends.get(key) or {}).get('state') != 'sending': self.sends.pop(key, None)  # the next send uses the new name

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
