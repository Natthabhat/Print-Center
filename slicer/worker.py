"""Slicing worker: runs OrcaSlicer on projects that Print Center leaves in a shared folder.

It has no network. Each project folder holds job.json (written by the app) and state.json (written
here). A job runs when its "seq" is newer than the state's; a newer job or a "cancel" stops it.
"""
import base64, gzip, io, json, os, pathlib, re, shutil, signal, subprocess, sys, threading, time, traceback, zipfile

import numpy as np

import meshes
import scad
from meshes import ModelError
from toolpaths import write_preview

ROOT = pathlib.Path(os.environ.get('SLICER_JOBS', '/jobs'))
APP = '/opt/orca/AppRun'
PRESETS = json.loads(gzip.open(pathlib.Path(__file__).with_name('presets.json.gz')).read())
PROJECT = re.compile(r'[0-9a-f]{32}')
TIME_LIMIT = 20 * 60
# Klipper printers without 3MF support get plain G-code; its screen reads these thumbnail sizes.
GCODE_THUMBNAILS = {'snapmaker-u1': (48, 300)}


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
    def __init__(self, folder, job):
        self.folder, self.data, self.seq = folder, job, job['seq']
        self.state = {'seq': self.seq, 'kind': job.get('kind'), 'state': 'running', 'progress': 0, 'message': 'Starting…'}
        self.checked = 0

    def update(self, **values):
        self.state.update(values)
        write_json(self.folder / 'state.json', self.state)

    def check(self):
        if time.monotonic() - self.checked < 0.4: return
        self.checked = time.monotonic()
        latest = read_json(self.folder / 'job.json')
        if latest is None or latest.get('seq') != self.seq or latest.get('cancel'): raise Cancelled

    def work(self, name):
        path = self.folder / name
        shutil.rmtree(path, ignore_errors=True)
        path.mkdir()
        return path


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
        if 'incorrect slicing parameters' in text: text = 'OrcaSlicer cannot use these settings together. Undo your last changes and slice again.'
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

def inspect(job):
    """Read every source file, then save its parts for slicing and a light mesh for the browser."""
    sources = []
    for index, source in enumerate(job.data['sources']):
        path = job.folder / 'sources' / source['file']
        job.update(progress=int(80 * index / len(job.data['sources'])), message='Reading ' + source['name'])
        if path.suffix in ('.step', '.stp'):
            sources.append((read_step(job, path, source['name']), {}, False))
        else: sources.append(meshes.read_model(path, source['name']))
        job.check()
    objects, colors = meshes.number_colors(sources)
    parts = job.work('parts')
    described, blob, number = [], io.BytesIO(), 0
    for index, obj in enumerate(objects):
        solid = np.concatenate([p['v'] for p in obj['parts'] if p['subtype'] == 'normal_part'])
        low, high = solid.min(0), solid.max(0)
        center = np.array([(low[0] + high[0]) / 2, (low[1] + high[1]) / 2, low[2]], np.float32)
        rows, faces = [], 0
        for part in obj['parts']:
            part['v'] = part['v'] - center
            np.savez(parts / ('%d.npz' % number), v=part['v'], f=part['f'])
            write_json(parts / ('%d.json' % number), {str(k): c for k, c in part['paint'].items()})
            row = {'part': number, 'name': part['name'], 'color': part['color'], 'subtype': part['subtype'], 'painted': bool(part['paint'])}
            if part['subtype'] == 'normal_part':
                v, f, groups = meshes.display_mesh(part)
                row['vertices'] = [blob.tell(), len(v)]
                blob.write(v.astype('<f4').tobytes())
                row['faces'] = [blob.tell(), f.size]
                blob.write(f.astype('<u4').tobytes())
                row['groups'] = groups
                faces += len(part['f'])
            rows.append(row)
            number += 1
        described.append({'id': index, 'name': obj['name'], 'plate': obj['plate'], 'printable': obj['printable'], 'source': obj['source'],
                          'size': [round(float(x), 2) for x in high - low], 'triangles': faces, 'parts': rows})
        job.check()
    job.update(progress=90, message='Preparing the 3D view')
    (job.folder / 'mesh.tmp').write_bytes(blob.getvalue())
    os.replace(job.folder / 'mesh.tmp', job.folder / 'mesh.bin')
    write_json(job.folder / 'model.json', {'seq': job.seq, 'objects': described, 'colors': colors})
    return {'objects': len(described), 'colors': len(colors)}


# ---- slice -------------------------------------------------------------------------------------

def load_objects(folder, wanted, slots):
    model = read_json(folder / 'model.json')
    if not model: raise ModelError('Add a model first')
    objects = {}
    for item in wanted:
        # Copies that share rotation, scale and settings are one object with several places.
        key = json.dumps([item['id'], item['matrix'], item['settings'], item.get('colors'), item.get('paint')], sort_keys=True)
        if key in objects:
            objects[key]['places'].append([item['x'], item['y']])
            continue
        source = next((o for o in model['objects'] if o['id'] == item['id']), None)
        if source is None: raise ModelError('This model changed. Reload the page and slice again.')
        # This object's own colours: some may have been swapped for another spool.
        swaps = {int(k): c for k, c in item.get('colors', {}).items()}
        own = {c: slots[swaps.get(c, c)] for c in range(1, 64) if swaps.get(c, c) in slots}
        parts, painting = [], None
        if item.get('paint'):
            if not re.fullmatch('[0-9a-f]{32}', item['paint']) or not (painting := read_json(folder / 'paint' / (item['paint'] + '.json'))): raise ModelError('The painting on this model was not saved. Paint it again.')
        for index, row in enumerate(source['parts']):
            with np.load(folder / 'parts' / ('%d.npz' % row['part']), allow_pickle=False) as data: v, f = data['v'], data['f']
            paint = {int(k): c for k, c in read_json(folder / 'parts' / ('%d.json' % row['part'])).items()}
            slotted = bool(painting) and row['subtype'] == 'normal_part'
            if slotted: paint = meshes.remap_paint(meshes.unpack_paint(painting['parts'].get(str(index)), len(f)), {i + 1: own.get(c, 0) for i, c in enumerate(painting['palette'])})
            parts.append({'name': row['name'], 'color': row['color'], 'subtype': row['subtype'], 'v': v, 'f': f, 'paint': paint, 'slotted': slotted})
        objects[key] = {'slots': own, 'name': source['name'], 'parts': parts, 'matrix': item['matrix'], 'places': [[item['x'], item['y']]], 'settings': item['settings']}
    return list(objects.values())


def check_places(objects, machine):
    area = [[float(v) for v in p.strip().split('x')] for p in machine['printable_area']]
    low, high = np.min(area, 0) - 0.05, np.max(area, 0) + 0.05
    tall = float(machine.get('printable_height') or 250) + 0.05
    for obj in objects:
        points = np.concatenate([p['v'] for p in obj['parts'] if p['subtype'] == 'normal_part']) @ np.array(obj['matrix'], np.float64)
        half, height = np.ptp(points[:, :2], 0) / 2, np.ptp(points[:, 2])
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
                            '--filament-colour', ';'.join(f['color'] for f in data['filaments']), '--arrange', '0', '--ensure-on-bed',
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


# ---- loop --------------------------------------------------------------------------------------

def run(folder, data):
    job = Job(folder, data)
    try:
        job.update()
        value = {'inspect': inspect, 'slice': slice_model}[data['kind']](job)
        job.update(state='done', progress=100, message='', result=value)
    except Cancelled: job.update(state='cancelled', message='Cancelled')
    except ModelError as error: job.update(state='error', error=str(error))
    except MemoryError: job.update(state='error', error='This model is too large to process')
    except Exception:
        traceback.print_exc()
        job.update(state='error', error='Could not process this model. It may be damaged.')
    finally:
        for name in ('work', 'convert'): shutil.rmtree(folder / name, ignore_errors=True)


def pending():
    rows = []
    for folder in ROOT.iterdir():
        if not PROJECT.fullmatch(folder.name) or not (path := folder / 'job.json').is_file(): continue
        job, state = read_json(path), read_json(folder / 'state.json') or {}
        if job and not job.get('cancel') and (job.get('seq') != state.get('seq') or state.get('state') == 'running'): rows.append((path.stat().st_mtime, folder, job))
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
