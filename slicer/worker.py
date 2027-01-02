"""Slicing worker: runs OrcaSlicer on projects that Print Center leaves in a shared folder.

It has no network. Each project folder holds job.json (written by the app) and state.json (written
here). A job runs when its "seq" is newer than the state's; a newer job or a "cancel" stops it.
"""
import base64, gzip, io, json, os, pathlib, re, secrets, shutil, signal, subprocess, sys, threading, time, traceback, zipfile

import numpy as np

import meshes
import scad
import solids
from meshes import ModelError
from toolpaths import write_preview

ROOT = pathlib.Path(os.environ.get('SLICER_JOBS', '/jobs'))
APP = '/opt/orca/AppRun'
PRESETS = json.loads(gzip.open(pathlib.Path(__file__).with_name('presets.json.gz')).read())
PROJECT = re.compile(r'[0-9a-f]{32}')
TIME_LIMIT = 20 * 60
# Klipper printers without 3MF support get plain G-code; its screen reads these thumbnail sizes.
GCODE_THUMBNAILS = {'snapmaker-u1': (48, 300)}


# Saving and modelling have their own requests, so the sliced file of a project stays the latest job.
JOBS = {'job': ('job.json', 'state.json'), 'save': ('save.json', 'save-state.json'), 'edit': ('edit.json', 'edit-state.json')}


class Cancelled(Exception):
    pass


def write_json(path, value):
    temporary = path.with_suffix('.tmp')
    temporary.write_text(json.dumps(value))
    os.replace(temporary, path)


def read_json(path):
    try: return json.loads(path.read_text())
    except (OSError, ValueError): return None


class Job:
    def __init__(self, folder, job, name='job'):
        self.folder, self.data, self.seq = folder, job, job['seq']
        self.request, self.report = JOBS[name]
        self.state = {'seq': self.seq, 'kind': job.get('kind'), 'state': 'running', 'progress': 0, 'message': 'Starting…'}
        self.checked = 0

    def update(self, **values):
        self.state.update(values)
        write_json(self.folder / self.report, self.state)

    def check(self):
        if time.monotonic() - self.checked < 0.4: return
        self.checked = time.monotonic()
        latest = read_json(self.folder / self.request)
        if latest is None or latest.get('seq') != self.seq or latest.get('cancel'): raise Cancelled

    def work(self, name):
        path = self.folder / name
        shutil.rmtree(path, ignore_errors=True)
        path.mkdir()
        return path


def clash(log):
    """Why OrcaSlicer refused the settings. Its result only says that it did; the reason is the last thing it printed before."""
    reason = (re.findall(r'([^\n]+)\n+run found error', log) or [''])[-1].strip()
    if 'Organic' in reason and 'ayer height' in reason: return 'Different layer heights do not work with organic tree supports. Choose another support style, such as Tree Hybrid, or turn supports off.'
    if 'rime tower' in reason and 'layer height' in reason: return 'With a prime tower, every model on the plate needs the same layer heights. Turn the prime tower off, or put the models on separate plates.'
    if re.fullmatch(r'[A-Z][^\[\]{}]{15,300}[.!]', reason): return 'OrcaSlicer cannot slice this: ' + reason
    return 'OrcaSlicer cannot use these settings together. Undo your last changes and slice again.'


def run_orca(job, arguments, cwd, begin=5, end=80):
    """Run OrcaSlicer, reporting its progress between two percentages. Returns its result.json."""
    pipe = cwd / 'progress'
    os.mkfifo(pipe)
    out = cwd / 'out'
    out.mkdir()
    log = (cwd / 'orca.log').open('wb')
    command = ['xvfb-run', '-a', '-s', '-screen 0 1024x768x24', APP, '--datadir', str(cwd / 'config'), '--pipe', str(pipe), '--outputdir', str(out), *arguments]
    process = subprocess.Popen(command, cwd=cwd, stdin=subprocess.DEVNULL, stdout=log, stderr=log, start_new_session=True)

    def follow():
        with open(os.open(pipe, os.O_RDWR), 'rb', buffering=0) as source:  # read-write, so opening never blocks
            rest = b''
            while process.poll() is None:
                chunk = os.read(source.fileno(), 65536)
                rest += chunk
                *lines, rest = rest.split(b'\n') if b'\n' in rest else ([], rest)
                for line in lines:
                    try: row = json.loads(line)
                    except ValueError: continue
                    if row.get('message'): job.state.update(message=str(row['message'])[:120], progress=int(begin + (end - begin) * min(100, max(0, row.get('total_percent') or 0)) / 100))
    threading.Thread(target=follow, daemon=True).start()
    started, shown = time.monotonic(), None
    try:
        while process.poll() is None:
            time.sleep(0.1)
            job.check()
            if (now := (job.state['progress'], job.state['message'])) != shown:
                shown = now
                job.update()
            if time.monotonic() - started > TIME_LIMIT: raise ModelError('Slicing took longer than 20 minutes and was stopped')
    finally:
        if process.poll() is None:
            os.killpg(process.pid, signal.SIGKILL)
            process.wait()
        log.close()
    result = read_json(out / 'result.json') or {}
    if process.returncode or result.get('return_code'):
        text = str(result.get('error_string') or 'OrcaSlicer stopped unexpectedly (code %s)' % process.returncode)
        # Its wording is meant for people uploading a 3MF; here the fix is on this page.
        text = text.replace(' Please verify the slicing of all plates in Orca Slicer before uploading.', '')
        if 'incorrect slicing parameters' in text: text = clash((cwd / 'orca.log').read_text(errors='replace'))
        if 'print-by-object' in text: text += ' Move the models further apart, or set Print sequence to By layer.'
        raise ModelError(text)
    return result


def read_step(job, path, name):
    """STEP solids become the parts of one object, so each can have its own colour."""
    work = job.work('convert')
    process = subprocess.Popen(['step2stl', str(path), str(work)], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, start_new_session=True)
    started = time.monotonic()
    try:
        while process.poll() is None:
            time.sleep(0.1)
            job.check()
            if time.monotonic() - started > 300: raise ModelError('This STEP file took too long to read. Export it as STL or 3MF.')
    finally:
        if process.poll() is None:
            process.kill()
            process.wait()
    files = sorted(work.glob('*.stl'), key=lambda p: int(p.stem))
    if process.returncode or not files: raise ModelError('Could not read this STEP file. Export it as STL or 3MF.')
    stem, parts = name.rpartition('.')[0][:80], []
    for index, file in enumerate(files):
        v, f = meshes.read_stl(file)
        if len(f): parts.append({'name': '%s · part %d' % (stem[:60], index + 1) if len(files) > 1 else stem, 'color': 0, 'subtype': 'normal_part', 'v': v, 'f': f, 'paint': {}})
    if not parts: raise ModelError('This STEP file has no solid shapes')
    shutil.rmtree(work, ignore_errors=True)
    return [{'name': stem, 'plate': 1, 'printable': True, 'parts': parts}]


# ---- inspect -----------------------------------------------------------------------------------

def read_sources(job, keep=False):
    sources = []
    for index, source in enumerate(job.data['sources']):
        path = job.folder / 'sources' / source['file']
        job.update(progress=int(80 * index / len(job.data['sources'])), message='Reading ' + source['name'], reading=source['file'])
        if path.suffix == '.made': sources.append((solids.read_made(path) if path.is_file() else [], None, False))  # no file: the edit failed or was undone long ago
        elif path.suffix in ('.step', '.stp'):
            sources.append((read_step(job, path, source['name']), {}, False))
        else: sources.append(meshes.read_model(path, source['name'], keep))
        job.check()
    return sources


def noted(job, objects):
    """What Print Center wrote into projects it saved: each object's place and settings, and the print settings per source."""
    saved = {}
    for index, source in enumerate(job.data['sources']):
        if not source['file'].endswith('.3mf'): continue
        with zipfile.ZipFile(job.folder / 'sources' / source['file']) as archive: value = meshes.read_sidecar(archive)
        mine, rows = [o for o in objects if o['source'] == index], value.get('objects')
        if not isinstance(rows, list) or len(rows) != len(mine): continue
        for obj, row in zip(mine, rows):
            at, own = (row.get('at'), row.get('settings')) if isinstance(row, dict) else (None, None)
            if isinstance(at, list) and len(at) == 2 and all(type(v) in (int, float) and abs(v) < 2000 for v in at): obj['at'] = at
            z = row.get('z') if isinstance(row, dict) else None
            if type(z) in (int, float) and -5000 <= z < 0: obj['z'] = z
            if isinstance(own, dict): obj['own'] = {str(k): v for k, v in list(own.items())[:400] if isinstance(v, str)}
        saved[index] = {k: value[k] for k in ('profile', 'process', 'preset', 'settings', 'plate', 'colors') if k in value}
    return saved


def inspect(job, seq=None):
    """Read every source file, then save its parts for slicing and a light mesh for the browser."""
    sources = read_sources(job)
    objects, colors = meshes.number_colors(sources)
    saved = noted(job, objects)
    parts, blob = job.work('parts'), io.BytesIO()
    described = describe(job, objects, parts, blob)
    job.update(progress=90, message='Preparing the 3D view')
    (job.folder / 'mesh.tmp').write_bytes(blob.getvalue())
    os.replace(job.folder / 'mesh.tmp', job.folder / 'mesh.bin')
    write_json(job.folder / 'model.json', {'seq': seq or job.seq, 'objects': described, 'colors': colors, 'saved': saved})
    return {'objects': len(described), 'colors': len(colors)}


def describe(job, objects, parts, blob, first=0, number=0):
    """Store objects for slicing and add what the browser draws to blob. Returns their rows for model.json."""
    described = []
    for index, obj in enumerate(objects, first):
        solid = np.concatenate([p['v'] for p in obj['parts'] if p['subtype'] == 'normal_part'])
        low, high = solid.min(0), solid.max(0)
        center = np.array([(low[0] + high[0]) / 2, (low[1] + high[1]) / 2, low[2]], np.float32)
        rows, faces = [], 0
        for part in obj['parts']:
            part['v'] = part['v'] - center
            np.savez(parts / ('%d.npz' % number), v=part['v'], f=part['f'])
            write_json(parts / ('%d.json' % number), {str(k): c for k, c in part['paint'].items()})
            row = {'part': number, 'name': part['name'], 'color': part['color'], 'subtype': part['subtype'], 'painted': bool(part['paint'])}
            if part.get('marks') and part['subtype'] == 'normal_part':
                marks = {}
                for face, values in part['marks'].items():
                    for name, code in values.items(): marks.setdefault(name, {})[str(face)] = code
                write_json(parts / ('%d.marks.json' % number), marks)
                row['marks'] = [name for name, attribute in MARKS.items() if attribute in marks]
            if part.get('mirrored'): row['mirrored'] = True
            if part.get('settings'): row['settings'] = part['settings']
            if part.get('meta'): row['own'] = {str(k): v for k, v in list(part['meta'].items())[:400] if isinstance(v, str)}
            v, f, groups = meshes.display_mesh(part)
            row['vertices'] = [blob.tell(), len(v)]
            blob.write(v.astype('<f4').tobytes())
            row['faces'] = [blob.tell(), f.size]
            blob.write(f.astype('<u4').tobytes())
            row['groups'] = groups
            if part['subtype'] == 'normal_part': faces += len(part['f'])
            rows.append(row)
            number += 1
        described.append({'id': index, 'name': obj['name'], 'plate': obj['plate'], 'printable': obj['printable'], 'source': obj['source'],
                          'size': [round(float(x), 2) for x in high - low], 'triangles': faces, 'parts': rows, **{k: obj[k] for k in ('at', 'own', 'z') if k in obj}})
        job.check()
    return described


# ---- modelling ---------------------------------------------------------------------------------

def part_settings(item, index, part):
    """Settings of one part: as changed on the page, or as it was made."""
    return item.get('parts', {}).get(str(index), part.get('settings') or {})


MARKS = {'supports': 'paint_supports', 'seam': 'paint_seam'}


def load_painting(folder, key):
    value = read_json(folder / 'paint' / (key + '.json')) if re.fullmatch('[0-9a-f]{32}', key) else None
    if not value: raise ModelError('The painting on this model was not saved. Paint it again.')
    return value


def marks_of(folder, item, index, faces, own):
    """Painted supports and seams of a part: {3MF attribute: {face: code}}. Painting done here replaces what its file came with."""
    marks = {name: {int(face): code for face, code in rows.items()} for name, rows in (own or {}).items()}
    for name, attribute in MARKS.items():
        if not item.get(name): continue
        value = load_painting(folder, item[name])
        marks[attribute] = meshes.remap_paint(meshes.unpack_paint(value['parts'].get(str(index)), faces), dict(enumerate(value['palette'], 1)))
    return {name: rows for name, rows in marks.items() if rows}


def by_face(marks):
    rows = {}
    for name, codes in marks.items():
        for face, code in codes.items(): rows.setdefault(face, {})[name] = code
    return rows


def shape_key(item):
    return json.dumps([item['id'], item['matrix'], item['settings'], *(item.get(k) for k in ('colors', 'paint', *MARKS, 'parts'))], sort_keys=True)


def on_plate(folder, model, item):
    """An object as it stands on the plate, with project colours and its own painting."""
    source = next((o for o in model['objects'] if o['id'] == item['id']), None)
    if source is None: raise ModelError('This model changed. Reload the page and try again.')
    swaps = {int(k): c for k, c in item.get('colors', {}).items()}
    shown = lambda c: swaps.get(c, c)
    painted = load_painting(folder, item['paint']) if item.get('paint') else None
    parts = []
    for index, row in enumerate(source['parts']):
        with np.load(folder / 'parts' / ('%d.npz' % row['part']), allow_pickle=False) as data: v, f = data['v'].astype(np.float64), data['f'].astype(np.int64)
        if row['subtype'] != 'normal_part': paint, states = {}, {}
        elif painted:
            paint = meshes.unpack_paint(painted['parts'].get(str(index)), len(f))
            states = {i + 1: shown(c) for i, c in enumerate(painted['palette'])}
        else:
            paint = {int(k): c for k, c in read_json(folder / 'parts' / ('%d.json' % row['part'])).items()}
            states = {c: shown(c) for c in range(1, 64)}
        trees = {code: meshes.map_tree(meshes.decode_paint(code), states) for code in set(paint.values())}
        parts.append({'name': row['name'], 'subtype': row['subtype'], 'color': shown(row['color']), 'settings': part_settings(item, index, row),
                      'v': v @ np.array(item['matrix'], np.float64), 'f': f, 'trees': {face: trees[code] for face, code in paint.items() if trees[code]}})
        if row['subtype'] == 'normal_part':
            marks = marks_of(folder, item, index, len(f), read_json(folder / 'parts' / ('%d.marks.json' % row['part'])))
            for name, attribute in MARKS.items():
                codes = marks.get(attribute, {})
                known = {code: meshes.decode_paint(code) for code in set(codes.values())}
                parts[-1][name] = {face: known[code] for face, code in codes.items() if known[code]}
            if row.get('mirrored'): solids.turn_over(parts[-1])
    low, high = solids.bounds([p for p in parts if p['subtype'] == 'normal_part'])
    shift = np.array([item['x'] - (low[0] + high[0]) / 2, item['y'] - (low[1] + high[1]) / 2, item.get('z', 0) - low[2]])
    for part in parts: part['v'] = part['v'] + shift
    return {'name': source['name'], 'parts': parts}


def edit_model(job):
    """One modelling step. The new objects go into a file of their own, next to the ones they replace, so undo needs no work here."""
    data, folder = job.data, job.folder
    model = read_json(folder / 'model.json')
    if not model: raise ModelError('Add a model first')
    job.update(progress=10, message='Working on the model…')
    objects = [on_plate(folder, model, item) for item in data['objects']]
    job.check()
    made, report = solids.run(data, objects, job.work('edit-work'))
    job.check()
    job.update(progress=70, message='Preparing the 3D view')
    results, first, sunk = [], len(model['objects']), data.get('op') == 'parts' or any(item.get('z') for item in data['objects'])
    for index, obj in enumerate(made):
        low, high = solids.bounds([p for p in obj['parts'] if p['subtype'] == 'normal_part'])
        row = {'index': index, 'role': obj.get('role', ''), 'x': round(float(low[0] + high[0]) / 2, 4), 'y': round(float(low[1] + high[1]) / 2, 4)}
        # What was sunk into the plate, or a part pulled below it, stays there unless it is laid down anew or nothing of it would be left.
        if sunk and low[2] < -.005 and high[2] > .05 and data.get('place', {}).get(obj.get('role'), 'keep') == 'keep': row['z'] = round(float(low[2]), 4)
        for name, field in (('paint', 'trees'), *((k, k) for k in MARKS)):
            if not (value := solids.painting(obj['parts'], field)): continue
            key = secrets.token_hex(16)
            (folder / 'paint').mkdir(mode=0o700, exist_ok=True)
            write_json(folder / 'paint' / (key + '.json'), value[0])
            row[name] = {'key': key, 'used': value[1]}
        for part in obj['parts']: part['paint'] = {}
        results.append(row)
    solids.save_made(folder / 'sources' / data['file'], made)
    for file in data.get('drop', []): (folder / 'sources' / file).unlink(missing_ok=True)
    seq = 'e%d' % job.seq
    if data.get('drop'): inspect(job, seq)
    else:
        for obj in made: obj.update(source=data['source'], plate=1, printable=True)
        with (folder / 'mesh.bin').open('ab') as blob:
            blob.seek(0, io.SEEK_END)
            rows = describe(job, made, folder / 'parts', blob, first, 1 + max(p['part'] for o in model['objects'] for p in o['parts']))
        write_json(folder / 'model.json', {**model, 'seq': seq, 'objects': model['objects'] + rows})
    return {'file': data['file'], 'objects': results, 'notes': report}


# ---- slice -------------------------------------------------------------------------------------

def load_objects(folder, wanted, slots):
    model = read_json(folder / 'model.json')
    if not model: raise ModelError('Add a model first')
    objects = {}
    for item in wanted:
        # Copies that share rotation, scale and settings are one object with several places.
        key = (shape_key(item), item.get('z', 0))
        if key in objects:
            objects[key]['places'].append([item['x'], item['y']])
            continue
        source = next((o for o in model['objects'] if o['id'] == item['id']), None)
        if source is None: raise ModelError('This model changed. Reload the page and slice again.')
        # This object's own colours: some may have been swapped for another spool.
        swaps = {int(k): c for k, c in item.get('colors', {}).items()}
        own = {c: slots[swaps.get(c, c)] for c in range(1, 64) if swaps.get(c, c) in slots}
        parts, painting = [], load_painting(folder, item['paint']) if item.get('paint') else None
        for index, row in enumerate(source['parts']):
            with np.load(folder / 'parts' / ('%d.npz' % row['part']), allow_pickle=False) as data: v, f = data['v'], data['f']
            paint = {int(k): c for k, c in read_json(folder / 'parts' / ('%d.json' % row['part'])).items()}
            slotted = bool(painting) and row['subtype'] == 'normal_part'
            if slotted: paint = meshes.remap_paint(meshes.unpack_paint(painting['parts'].get(str(index)), len(f)), {i + 1: own.get(c, 0) for i, c in enumerate(painting['palette'])})
            parts.append({'name': row['name'], 'color': row['color'], 'subtype': row['subtype'], 'settings': part_settings(item, index, row), 'v': v, 'f': f, 'paint': paint, 'slotted': slotted, 'mirrored': row.get('mirrored')})
            if row['subtype'] == 'normal_part': parts[-1]['marks'] = by_face(marks_of(folder, item, index, len(f), read_json(folder / 'parts' / ('%d.marks.json' % row['part']))))
        objects[key] = {'slots': own, 'name': source['name'], 'parts': parts, 'matrix': item['matrix'], 'places': [[item['x'], item['y']]], 'z': item.get('z', 0), 'settings': item['settings']}
    return list(objects.values())


def check_places(objects, machine):
    area = [[float(v) for v in p.strip().split('x')] for p in machine['printable_area']]
    low, high = np.min(area, 0) - 0.05, np.max(area, 0) + 0.05
    tall = float(machine.get('printable_height') or 250) + 0.05
    for obj in objects:
        points = np.concatenate([p['v'] for p in obj['parts'] if p['subtype'] == 'normal_part']) @ np.array(obj['matrix'], np.float64)
        half, height = np.ptp(points[:, :2], 0) / 2, np.ptp(points[:, 2]) + obj['z']
        if height < .05: raise ModelError('%s is completely under the plate. Raise it first.' % obj['name'])
        if height > tall: raise ModelError('%s is %.0f mm tall. This printer prints up to %.0f mm.' % (obj['name'], height, tall))
        if any((np.array(place) - half < low).any() or (np.array(place) + half > high).any() for place in obj['places']):
            raise ModelError('%s reaches past the edge of the plate. Move it, or use Arrange.' % obj['name'])


def thumbnails(archive, sizes):
    from PIL import Image
    name = next((n for n in ('Metadata/plate_1.png', 'Metadata/plate_no_light_1.png') if n in archive.namelist()), None)
    if name is None: return ''
    image = Image.open(io.BytesIO(archive.read(name))).convert('RGBA')
    text = ''
    for size in sizes:
        small = image.copy()
        small.thumbnail((size, size))
        canvas = Image.new('RGBA', (size, size))
        canvas.paste(small, ((size - small.width) // 2, (size - small.height) // 2))
        out = io.BytesIO()
        canvas.save(out, 'PNG', optimize=True)
        code = base64.b64encode(out.getvalue()).decode()
        rows = '\n'.join('; ' + code[i:i + 78] for i in range(0, len(code), 78))
        text += '\n; THUMBNAIL_BLOCK_START\n\n;\n; thumbnail begin %dx%d %d\n%s\n; thumbnail end\n; THUMBNAIL_BLOCK_END\n' % (size, size, len(code), rows)
    return text


def slice_model(job):
    import xml.etree.ElementTree as ET
    data, preset = job.data, PRESETS[job.data['profile']]
    work = job.work('work')
    job.update(progress=2, message='Preparing the model')
    slots = {int(k): v + 1 for k, v in data['colors'].items()}
    objects = load_objects(job.folder, data['objects'], slots)
    check_places(objects, preset['machine'])
    meshes.write_3mf(work / 'model.3mf', objects, slots)
    job.check()
    write_json(work / 'machine.json', preset['machine'])
    write_json(work / 'process.json', {**preset['process'][data['process']], **data['settings'], 'curr_bed_type': data['plate']})
    names = []
    for index, filament in enumerate(data['filaments']):
        value = {**preset['filament'][filament['preset']], **filament.get('settings', {}), 'filament_colour': [filament['color']], 'default_filament_colour': [filament['color']]}
        names.append('filament%d.json' % index)
        write_json(work / names[-1], value)
    result = run_orca(job, ['--load-settings', 'machine.json;process.json', '--load-filaments', ';'.join(names),
                            # Without this, spools that share one profile count as one filament and lose the prime tower.
                            '--filament-colour', ';'.join(f['color'] for f in data['filaments']), '--arrange', '0',
                            # This would lift a model that is sunk into the plate on purpose.
                            *([] if any(o['z'] for o in objects) else ['--ensure-on-bed']),
                            '--slice', '0', '--export-3mf', 'print.gcode.3mf', 'model.3mf'], work)
    out = work / 'out'
    package, gcode = out / 'print.gcode.3mf', out / 'plate_1.gcode'
    if len(list(out.glob('plate_*.gcode'))) > 1: raise ModelError('These objects do not fit on one plate. Reduce the copies or the scale, or slice fewer objects.')
    if not gcode.is_file() or not package.is_file(): raise ModelError('OrcaSlicer produced no G-code for this model')
    job.update(progress=82, message='Reading the result')
    with zipfile.ZipFile(package) as archive:
        plate = ET.fromstring(archive.read('Metadata/slice_info.config')).find('plate')
        meta = {m.get('key'): m.get('value') for m in plate.findall('metadata')}
        used = [{'slot': int(f.get('id')) - 1, 'type': f.get('type'), 'color': f.get('color'), 'grams': float(f.get('used_g') or 0), 'meters': float(f.get('used_m') or 0)}
                for f in plate.findall('filament') if float(f.get('used_g') or 0) > 0]
        sizes = GCODE_THUMBNAILS.get(data['profile'])
        images = thumbnails(archive, sizes) if sizes else ''
        if 'Metadata/plate_1.png' in archive.namelist(): (job.folder / 'plate.png').write_bytes(archive.read('Metadata/plate_1.png'))
    output = 'print.gcode' if sizes else 'print.gcode.3mf'
    for old in ('print.gcode', 'print.gcode.3mf', 'preview.bin'): (job.folder / old).unlink(missing_ok=True)
    if sizes:
        with gcode.open('r', encoding='utf-8') as source, (job.folder / 'print.tmp').open('w', encoding='utf-8') as target:
            for line in source:
                target.write(line)
                if images and line.startswith('; HEADER_BLOCK_END'):
                    target.write(images)
                    images = ''
        os.replace(job.folder / 'print.tmp', job.folder / output)
    else: os.replace(package, job.folder / output)
    warnings = [str(w.get('text') if isinstance(w, dict) else w) for w in result.get('warnings') or []] + [p['warning_message'] for p in result.get('sliced_plates') or [] if p.get('warning_message')]
    value = {'file': output, 'bytes': (job.folder / output).stat().st_size, 'seconds': int(float(meta.get('prediction') or 0)), 'grams': round(sum(f['grams'] for f in used), 2),
             'filaments': used, 'warnings': list(dict.fromkeys(warnings))[:8], 'preview': False}
    job.update(progress=88, message='Building the layer preview')
    try: value.update(write_preview(gcode, job.folder / 'preview.tmp'), preview=True)
    except Exception: traceback.print_exc()  # the print file itself is fine without a preview
    else: os.replace(job.folder / 'preview.tmp', job.folder / 'preview.bin')
    shutil.rmtree(work, ignore_errors=True)
    return value


# ---- save --------------------------------------------------------------------------------------

def filament_numbers(objects, colors, used, base, listed, spools):
    """Give each colour a filament number of the project. Returns ({colour: number}, [hex of each filament])."""
    named = {c['id']: re.fullmatch(r'Filament (\d+)', c['name']) for c in colors}
    own = {p['color'] for o in objects if o['source'] == base for p in o['parts']} | {s for o in objects if o['source'] == base for p in o['parts'] for s in meshes.paint_states(p['paint'])}
    numbers, hexes = {}, list(listed)
    for color in colors:
        if color['id'] in own and named[color['id']]: numbers[color['id']] = int(named[color['id']][1])
    hexes += [None] * (max([0, *numbers.values()]) - len(hexes))
    known = {c['id']: c['hex'] for c in colors}
    for color in sorted(used - set(numbers)):
        value = spools.get(str(color)) or known.get(color)
        if value and value in hexes: numbers[color] = hexes.index(value) + 1
        else:
            hexes.append(value)
            numbers[color] = len(hexes)
    return numbers, hexes


def picture(data):
    from PIL import Image
    try:
        image = Image.open(io.BytesIO(base64.b64decode(data)), formats=['PNG'])
        if max(image.size) > 1024: return None
        out = io.BytesIO()
        image.convert('RGBA').save(out, 'PNG', optimize=True)
        return out.getvalue()
    except Exception: return None  # a picture is a nicety


def save_project(job):
    """Write the edited project as a 3MF, keeping whatever else was in the file it came from."""
    data = job.data
    job.update(progress=2, message='Reading the original file')
    sources = read_sources(job, keep=True)
    base = next(i for i, s in enumerate(data['sources']) if s['file'] == data['base'])
    objects, colors = meshes.number_colors(sources)
    job.update(progress=60, message='Writing the project')
    with zipfile.ZipFile(job.folder / 'sources' / data['base']) as original:
        name = 'Metadata/project_settings.config'
        try: config = json.loads(original.read(name)) if name in original.namelist() else None
        except ValueError: config = None
        listed = meshes.project_colors(original)
        bed = meshes.file_bed(config or {}) or data['bed']
        middle = bed[0] + bed[2] / 2, bed[1] + bed[3] / 2
        swapped = lambda item, c: int(item.get('colors', {}).get(str(c), c))
        paintings, used = {}, set()
        for item in data['objects']:
            if item['id'] >= len(objects): raise ModelError('This model changed. Reload the page and save again.')
            if item.get('paint'):
                paintings[item['paint']] = painting = load_painting(job.folder, item['paint'])
            for part in objects[item['id']]['parts']:
                if part['subtype'] != 'normal_part':
                    if part['color']: used.add(swapped(item, part['color']))
                    continue
                used |= {swapped(item, c) for c in (part['color'], *(painting['palette'] if item.get('paint') else meshes.paint_states(part['paint'])))}
        hidden = [i for i in data.get('hidden', []) if i < len(objects)]
        used |= {c for i in hidden for p in objects[i]['parts'] if p['subtype'] == 'normal_part' for c in (p['color'], *meshes.paint_states(p['paint']))}
        used.discard(0)
        numbers, hexes = filament_numbers(objects, colors, used, base, listed, data.get('spools', {}))

        def dress(source, item):
            """The object's parts with filament numbers, its own swaps and its own painting."""
            own = {c: numbers[swapped(item, c)] for c in range(1, 64) if swapped(item, c) in numbers}
            painting, parts = paintings.get(item.get('paint')), []
            for index, part in enumerate(source['parts']):
                paint = part['paint']
                if part['subtype'] != 'normal_part': color = own.get(part['color'], 0) if part['color'] else 0
                else:
                    color = own.get(part['color'], 1)
                    if painting: paint = meshes.remap_paint(meshes.unpack_paint(painting['parts'].get(str(index)), len(part['f'])), {i + 1: own.get(c, 0) for i, c in enumerate(painting['palette'])})
                    else: paint = meshes.remap_paint(paint, own)
                own_marks = {}
                for face, values in (part.get('marks') or {}).items():
                    for name, code in values.items(): own_marks.setdefault(name, {})[face] = code
                marks = by_face(marks_of(job.folder, item, index, len(part['f']), own_marks) if part['subtype'] == 'normal_part' else own_marks)
                parts.append({**part, 'color': color, 'paint': paint, 'marks': marks, **({'meta': part_settings(item, index, part)} if str(index) in item.get('parts', {}) or part.get('settings') else {})})
            extra = [{**p, 'color': p['extruder'] if source['source'] == base else 0, 'paint': {}} for p in source.get('extra', [])]
            return {'name': source['name'], 'parts': parts, 'extra': extra, 'meta': source.get('meta', {})}
        rows = {}
        for item in data['objects']:
            key = (shape_key(item), item.get('z', 0))
            if key not in rows: rows[key] = {**dress(objects[item['id']], item), 'matrix': item['matrix'], 'z': item.get('z', 0), 'settings': item['settings'], 'places': []}
            rows[key]['places'].append((item['plate'], middle[0] + item['x'], middle[1] + item['y'], 1, {'at': [item['x'], item['y']], 'settings': item['own'], **({'z': item['z']} if item.get('z') else {})}))
        count, layout = len(data['plates']), 'Metadata/model_settings.config'
        old_count = max(1, original.read(layout).count(b'<plate>') if layout in original.namelist() else 1)
        for index in hidden:  # switched off in the file and never placed here: they stay as they were
            source, plate = objects[index], min(objects[index]['plate'], count)
            solid = np.concatenate([p['v'] for p in source['parts'] if p['subtype'] == 'normal_part'])
            left, front = meshes.plate_origin(objects[index]['plate'] - 1, old_count, bed[2], bed[3])
            x, y = (float(solid[:, i].min() + solid[:, i].max()) / 2 - [left, front][i] for i in (0, 1))
            rows[index] = {**dress(source, {}), 'matrix': np.eye(3).tolist(), 'settings': {}, 'places': [(plate, x, y, 0, {})]}
        if config:
            presets = list(PRESETS.values())
            keys = lambda kind: {k for p in presets for row in p[kind].values() for k in row}
            meshes.add_filaments(config, hexes, keys('filament'), keys('process') | {k for p in presets for k in p['machine']})
            changed = []
            for key, value in data['changes'].items():
                if key not in config: continue  # a setting only OrcaSlicer has
                value = data['renamed'].get(key, {}).get(value, value) if isinstance(value, str) else value
                value = value[0] if isinstance(value, list) else value
                config[key] = [value] * len(config[key]) if isinstance(config[key], list) else value
                changed.append(key)
            marks = config.get('different_settings_to_system')
            if changed and isinstance(marks, list) and marks: marks[0] = ';'.join(sorted({*filter(None, str(marks[0]).split(';')), *changed}))
        plates = []
        for plate in data['plates']:
            old = 'Metadata/plate_%d.png' % plate['from']
            image = picture(plate['image']) if plate.get('image') else None
            if image is None and plate['from'] and old in original.namelist() and original.getinfo(old).file_size < 4 * 1024 ** 2: image = original.read(old)
            first = list(dict.fromkeys(numbers[c] for c in plate.get('first', []) if c in numbers))
            total = len(config.get('filament_colour') or []) if config else len(hexes)
            plates.append({**plate, 'image': image, 'first': first + [n for n in range(1, total + 1) if n not in first] if len(first) > 1 else []})
        sidecar = {**data['note'], 'colors': {str(numbers[int(c)]): v for c, v in data['note'].get('colors', {}).items() if int(c) in numbers}}
        if not config: sidecar['filaments'] = hexes
        job.check()
        meshes.write_project(job.folder / 'library.tmp', original, list(rows.values()), plates, config, bed, sidecar)
    job.update(progress=85, message='Checking the new file')
    # The library file is about to be replaced: read the new one back first.
    again, _, _ = meshes.read_3mf(job.folder / 'library.tmp')
    total = lambda items: sum(len(p['f']) for o in items for p in o['parts'])
    expected = sum(total([row]) * len(row['places']) for row in rows.values())
    if len(again) != sum(len(row['places']) for row in rows.values()) or total(again) != expected: raise ModelError('The new file did not come out right, so nothing was saved.')
    os.replace(job.folder / 'library.tmp', job.folder / 'library.3mf')
    return {'bytes': (job.folder / 'library.3mf').stat().st_size}


# ---- loop --------------------------------------------------------------------------------------

def run(folder, data, name='job'):
    job = Job(folder, data, name)
    try:
        job.update()
        value = {'inspect': inspect, 'slice': slice_model, 'save': save_project, 'edit': edit_model}[data['kind']](job)
        job.update(state='done', progress=100, message='', result=value)
    except Cancelled: job.update(state='cancelled', message='Cancelled')
    except ModelError as error: job.update(state='error', error=str(error))
    except MemoryError: job.update(state='error', error='This model is too large to process')
    except Exception:
        traceback.print_exc()
        job.update(state='error', error='Could not process this model. It may be damaged.')
    finally:
        for part in ('work', 'convert', 'edit-work'): shutil.rmtree(folder / part, ignore_errors=True)
        (folder / 'library.tmp').unlink(missing_ok=True)


def pending():
    rows = []
    for folder in ROOT.iterdir():
        if not PROJECT.fullmatch(folder.name): continue
        for name, (request, report) in JOBS.items():
            if not (path := folder / request).is_file(): continue
            job, state = read_json(path), read_json(folder / report) or {}
            if job and not job.get('cancel') and (job.get('seq') != state.get('seq') or state.get('state') == 'running'): rows.append((path.stat().st_mtime, folder, job, name))
    return sorted(rows, key=lambda row: row[0])


def heartbeat():
    while True:
        try: write_json(ROOT / 'worker.json', {'time': time.time()})
        except OSError: pass
        time.sleep(3)


def main():
    threading.Thread(target=heartbeat, daemon=True).start()
    scad.start(ROOT / 'tools')  # its own threads, so a long slice does not hold up the parametric editor
    print('Slicer ready', flush=True)
    while True:
        try: rows = pending()
        except OSError: rows = []
        if rows: run(*rows[0][1:])
        else: time.sleep(0.25)


if __name__ == '__main__':
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    main()
