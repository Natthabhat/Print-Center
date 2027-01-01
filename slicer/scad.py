"""Builds parametric models: runs OpenSCAD on the .scad files that Print Center leaves in /jobs/tools.

A request is /jobs/tools/requests/<tool>-<key>.json. The answer is /jobs/tools/<tool>/out/<key>.json,
with <key>.stl for slicing and <key>.bin for the 3D view next to it. OpenSCAD files are programs, so each
run has its own folder and hard limits on time, memory and output; the container has no network.
"""
import json, os, pathlib, re, shutil, signal, subprocess, tempfile, threading, time, traceback

import numpy as np

import meshes
from meshes import ModelError

APP = '/opt/openscad/AppRun'
REQUEST = re.compile(r'([0-9a-f]{32})-(info|[0-9a-f]{32})\.json')
MISSING = r"Can't (?:open|find) (?:include|library|use) (?:file )?'([^']+)'"
SECONDS = 60
MEMORY = 4 * 1024 ** 3
OUTPUT = 200 * 1024 * 1024
KEEP = 16


def write_json(path, value):
    temporary = path.with_suffix('.tmp')
    temporary.write_text(json.dumps(value))
    os.replace(temporary, path)


def explain(text, code=1):
    """What went wrong, in words for someone who only sees the form."""
    if found := re.search(r"Assertion '(.*?)' failed(?:: \"(.*?)\")? in file", text, re.S):
        return (found[2] or 'These values do not work together: ' + found[1])[:300]
    if found := re.search(MISSING, text):
        return ('This file needs %s, which is not included here. Put everything in one .scad file.' % found[1])[:300]
    if found := re.search(r'Parser error.*?line (\d+)', text, re.S): return 'This file has a mistake near line %s' % found[1]
    if re.search(r'not a 3D object', text): return 'This file draws a flat shape. Only 3D models can be printed.'
    if 'object is empty' in text and not re.search(r'^ERROR', text, re.M): return 'These values leave nothing to print'
    if code in (-signal.SIGXCPU, 128 + signal.SIGXCPU): return 'This model took too long to build. Try smaller or simpler values.'
    if found := re.search(r'^ERROR: (.+)$', text, re.M): return found[1][:300]
    return 'OpenSCAD could not build this model'


def notes(text):
    """The author's own echo() lines and OpenSCAD's warnings."""
    rows = re.findall(r'^ECHO: (.+)$', text, re.M) + re.findall(r'^WARNING: (.+)$', text, re.M)
    return [re.sub(r'\s+in file \S+?, line \d+$', '', r).replace('"', '')[:200] for r in dict.fromkeys(rows)][:6]


def openscad(work, *arguments):
    """Run OpenSCAD in its own folder. Returns its exit code and messages."""
    command = ['prlimit', '--as=%d' % MEMORY, '--cpu=%d' % (SECONDS * 4), '--fsize=%d' % OUTPUT, '--core=0', APP, *arguments]
    environment = {'PATH': os.environ.get('PATH', ''), 'HOME': str(work), 'LC_ALL': 'C.UTF-8', 'QT_QPA_PLATFORM': 'offscreen'}
    log = work / 'log'
    with log.open('wb') as target:
        process = subprocess.Popen(command, cwd=work, env=environment, stdin=subprocess.DEVNULL, stdout=target, stderr=target, start_new_session=True)
        try: process.wait(SECONDS)
        except subprocess.TimeoutExpired: raise ModelError('This model took longer than %d seconds to build. Try smaller or simpler values.' % SECONDS)
        finally:
            try: os.killpg(process.pid, signal.SIGKILL)
            except ProcessLookupError: pass
            process.wait()
    with log.open('rb') as source: return process.returncode, source.read(200_000).decode('utf-8', 'replace')


def picture(v, f, path, size=(480, 360)):
    """A small shaded picture for the tool list."""
    from PIL import Image, ImageDraw
    if len(f) > 150_000: return
    yaw, pitch, scale = -0.5, 0.6, 2
    right = np.array([np.cos(yaw), np.sin(yaw), 0])
    back = np.array([np.cos(pitch) * np.sin(yaw), -np.cos(pitch) * np.cos(yaw), np.sin(pitch)])
    up = np.cross(back, right)
    corners = (v - (v.min(0) + v.max(0)) / 2).astype(np.float64)[f]
    normal = np.cross(corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0])
    normal /= np.maximum(np.linalg.norm(normal, axis=1, keepdims=True), 1e-12)
    seen = normal @ back > 0
    corners, normal = corners[seen], normal[seen]
    if not len(corners): return
    flat = np.stack([corners @ right, -(corners @ up)], -1)
    low, high = flat.reshape(-1, 2).min(0), flat.reshape(-1, 2).max(0)
    canvas = np.array(size) * scale
    zoom = (canvas * 0.84 / np.maximum(high - low, 1e-6)).min()
    flat = (flat - (low + high) / 2) * zoom + canvas / 2
    def lamp(x, y, z): return np.maximum(normal @ (np.array([x, y, z]) / np.linalg.norm([x, y, z])), 0)
    shade = 0.36 + 0.62 * lamp(-.35, -.5, .8) + 0.24 * lamp(.8, .3, .35)
    image = Image.new('RGBA', tuple(canvas))
    draw = ImageDraw.Draw(image)
    for index in np.argsort((corners @ back).mean(1)):
        color = tuple(int(min(255, c * shade[index])) for c in (92, 150, 235)) + (255,)
        draw.polygon([tuple(p) for p in flat[index]], fill=color, outline=color)
    image.resize(size, Image.LANCZOS).save(path, 'WEBP', quality=86)


def parameters(folder, work):
    code, text = openscad(work, '-o', 'info.json', '--export-format', 'param', 'source.scad')
    if code or not (work / 'info.json').is_file(): raise ModelError(explain(text, code))
    return {'parameters': json.loads((work / 'info.json').read_text()).get('parameters') or []}


def build(folder, work, key, job):
    arguments = [part for row in job['set'] for part in ('-D', row)]
    code, text = openscad(work, '--backend', 'manifold', '--export-format', 'binstl', '-o', 'model.stl', *arguments, 'source.scad')
    model = work / 'model.stl'
    if code or not model.is_file() or re.search(MISSING, text): raise ModelError(explain(text, code))
    v, f = meshes.read_stl(model)
    if not len(f): raise ModelError('These values leave nothing to print')
    size = [round(float(x), 2) for x in v.max(0) - v.min(0)]
    triangles = len(f)
    shown_v, shown_f, groups = meshes.display_mesh({'v': v, 'f': f, 'paint': {}, 'color': 0})
    out = folder / 'out'
    (work / 'mesh').write_bytes(shown_v.astype('<f4').tobytes() + shown_f.astype('<u4').tobytes())
    shutil.move(work / 'mesh', out / (key + '.bin'))
    shutil.move(model, out / (key + '.stl'))
    if job.get('picture'):
        try:
            picture(shown_v, shown_f, work / 'picture.webp')
            if (work / 'picture.webp').is_file(): shutil.move(work / 'picture.webp', folder / 'picture.webp')
        except Exception: traceback.print_exc()
    return {'size': size, 'triangles': triangles, 'vertices': [0, len(shown_v)], 'faces': [len(shown_v) * 12, int(shown_f.size)], 'groups': groups, 'notes': notes(text)}


def tidy(out):
    rows = sorted(out.glob('*.json'), key=lambda p: p.stat().st_mtime, reverse=True)
    for path in rows[KEEP:]:
        for suffix in ('.json', '.stl', '.bin'): path.with_suffix(suffix).unlink(missing_ok=True)


def answer(root, name):
    tool, key = REQUEST.fullmatch(name).groups()
    claimed = root / 'requests' / (name + '.running')
    try: os.rename(root / 'requests' / name, claimed)
    except OSError: return  # taken by the other thread, or no longer wanted
    folder = root / tool
    try:
        job = json.loads(claimed.read_text())
        (folder / 'out').mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(prefix='work-', dir=root) as work:
            work = pathlib.Path(work)
            shutil.copyfile(folder / 'source.scad', work / 'source.scad')
            try: value = parameters(folder, work) if key == 'info' else build(folder, work, key, job)
            except ModelError as error: value = {'error': str(error)}
            except MemoryError: value = {'error': 'This model is too large to build'}
            except Exception:
                traceback.print_exc()
                value = {'error': 'Could not build this model'}
        write_json(folder / 'out' / (key + '.json'), value)
        tidy(folder / 'out')
    except (OSError, ValueError): traceback.print_exc()  # the tool was removed meanwhile
    finally: claimed.unlink(missing_ok=True)


def serve(root):
    requests = root / 'requests'
    while True:
        try: rows = sorted((p for p in requests.iterdir() if REQUEST.fullmatch(p.name)), key=lambda p: p.stat().st_mtime)
        except OSError: rows = []
        if rows: answer(root, rows[0].name)
        else: time.sleep(0.05 if requests.is_dir() else 1)


def start(root):
    for old in root.glob('work-*'): shutil.rmtree(old, ignore_errors=True)
    for old in root.glob('requests/*.running'): old.unlink(missing_ok=True)
    for _ in range(2): threading.Thread(target=serve, args=(root,), daemon=True).start()
