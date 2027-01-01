"""Builds parametric models: runs OpenSCAD on the .scad files that Print Center leaves in /jobs/tools.

A request is /jobs/tools/requests/<tool>-<key>.json. The answer is /jobs/tools/<tool>/out/<key>.json, with
<key>.stl (and <key>.3mf when the model has colours) for slicing and <key>.bin for the 3D view next to it. OpenSCAD files are programs, so each
run has its own folder and hard limits on time, memory and output; the container has no network.
"""
import concurrent.futures, json, os, pathlib, re, shutil, signal, subprocess, tempfile, threading, time, traceback, zipfile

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
SUFFIXES = ('.json', '.stl', '.3mf', '.bin')
MAX_COLORS = 8
MARK = '__print_center_color'
# Added to the end of a file, where it replaces OpenSCAD's own color(): one lists the colours, one keeps only some.
LIST_COLORS = '\nmodule color(c, alpha) { echo(%s = c); children(); }\n' % MARK
ONLY_COLORS = '\nmodule color(c, alpha) { if (%s) children(); }\n'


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
    rows = re.findall(r'^ECHO: (?!' + MARK + r')(.+)$', text, re.M) + re.findall(r'^WARNING: (.+)$', text, re.M)
    return [re.sub(r'\s+in file \S+?, line \d+$', '', r).replace('"', '')[:200] for r in dict.fromkeys(rows)][:6]


def openscad(work, *arguments, until=None, log='log'):
    """Run OpenSCAD in its own folder. Returns its exit code and messages."""
    command = ['prlimit', '--as=%d' % MEMORY, '--cpu=%d' % (SECONDS * 4), '--fsize=%d' % OUTPUT, '--core=0', APP, *arguments]
    environment = {'PATH': os.environ.get('PATH', ''), 'HOME': str(work), 'LC_ALL': 'C.UTF-8', 'QT_QPA_PLATFORM': 'offscreen'}
    log = work / log
    with log.open('wb') as target:
        process = subprocess.Popen(command, cwd=work, env=environment, stdin=subprocess.DEVNULL, stdout=target, stderr=target, start_new_session=True)
        try: process.wait(max(0.1, until - time.monotonic()) if until else SECONDS)
        except subprocess.TimeoutExpired: raise ModelError('This model took longer than %d seconds to build. Try smaller or simpler values.' % SECONDS)
        finally:
            try: os.killpg(process.pid, signal.SIGKILL)
            except ProcessLookupError: pass
            process.wait()
    with log.open('rb') as source: return process.returncode, source.read(200_000).decode('utf-8', 'replace')


def picture(meshes_shown, colors, path, size=(480, 360)):
    """A small shaded picture for the tool list."""
    from PIL import Image, ImageDraw
    if sum(len(f) for _, f, _ in meshes_shown) > 150_000: return
    yaw, pitch, scale = -0.5, 0.6, 2
    right = np.array([np.cos(yaw), np.sin(yaw), 0])
    back = np.array([np.cos(pitch) * np.sin(yaw), -np.cos(pitch) * np.cos(yaw), np.sin(pitch)])
    up = np.cross(back, right)
    corners = np.concatenate([v[f] for v, f, _ in meshes_shown]).astype(np.float64)
    corners -= (corners.reshape(-1, 3).min(0) + corners.reshape(-1, 3).max(0)) / 2
    paint = np.concatenate([np.full((count // 3, 3), rgb(colors.get(color)) or (92, 150, 235)) for _, _, groups in meshes_shown for color, _, count in groups])
    normal = np.cross(corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0])
    normal /= np.maximum(np.linalg.norm(normal, axis=1, keepdims=True), 1e-12)
    seen = normal @ back > 0
    corners, normal, paint = corners[seen], normal[seen], paint[seen]
    if not len(corners): return
    flat = np.stack([corners @ right, -(corners @ up)], -1)
    low, high = flat.reshape(-1, 2).min(0), flat.reshape(-1, 2).max(0)
    canvas = np.array(size) * scale
    zoom = (canvas * 0.84 / np.maximum(high - low, 1e-6)).min()
    flat = (flat - (low + high) / 2) * zoom + canvas / 2
    def lamp(x, y, z): return np.maximum(normal @ (np.array([x, y, z]) / np.linalg.norm([x, y, z])), 0)
    shade = 0.36 + 0.62 * lamp(-.35, -.5, .8) + 0.24 * lamp(.8, .3, .35)
    tone = np.minimum(255, paint * shade[:, None] + 10).astype(int)
    image = Image.new('RGBA', tuple(canvas))
    draw = ImageDraw.Draw(image)
    # Flat on the plate, height decides what is in front; otherwise long thin faces sort wrongly.
    for index in np.argsort((corners @ back).mean(1) + (corners[:, :, 2].max(1) * 1e3 if np.ptp(corners[:, :, 2]) * 4 < np.ptp(corners[:, :, 0]) else 0)):
        color = tuple(int(c) for c in tone[index]) + (255,)
        draw.polygon([tuple(p) for p in flat[index]], fill=color, outline=color)
    image.resize(size, Image.LANCZOS).save(path, 'WEBP', quality=86)


def parameters(folder, work):
    code, text = openscad(work, '-o', 'info.json', '--export-format', 'param', 'source.scad')
    if code or not (work / 'info.json').is_file(): raise ModelError(explain(text, code))
    return {'parameters': json.loads((work / 'info.json').read_text()).get('parameters') or []}


def rgb(value):
    return tuple(int(value[i:i + 2], 16) for i in (1, 3, 5)) if value else None


def hex_color(literal):
    """#RRGGBB for a colour as OpenSCAD prints it, or None."""
    from PIL import ImageColor
    try:
        if literal.startswith('['):
            parts = [float(v) for v in literal.strip('[]').split(',')]
            if len(parts) not in (3, 4): return None
            return '#%02X%02X%02X' % tuple(round(255 * min(1, max(0, v))) for v in parts[:3])
        if not re.fullmatch(r'"#?[A-Za-z0-9]+"', literal): return None
        return '#%02X%02X%02X' % ImageColor.getrgb(literal.strip('"'))[:3]
    except ValueError: return None


def volume(v, f):
    a, b, c = (v.astype(np.float64) - v.mean(0))[f].transpose(1, 0, 2)
    return float((a * np.cross(b, c)).sum() / 6)


def run_model(work, source, name, kind, arguments, until):
    (work / (name + '.scad')).write_bytes(source)
    target = work / (name + '.' + kind)
    code, text = openscad(work, '--backend', 'manifold', '--export-format', 'binstl' if kind == 'stl' else kind, '-o', target.name, *arguments, name + '.scad', until=until, log=name + '.log')
    return target if not code and target.is_file() else None, code, text


def split_colors(work, source, colors, arguments, until, total):
    """One solid per colour, or None when the solids do not add up to the whole model."""
    def one(item):
        number, (color, literals) = item
        only = (ONLY_COLORS % (' || '.join('c == ' + l for l in literals) or 'false')).encode()
        target, _, text = run_model(work, source + only, 'color%d' % number, 'stl', arguments, until)
        if target is None: return None if 'object is empty' in text else False
        return (color, *meshes.read_stl(target))
    # The last run keeps no colour at all: anything left is a shape without one, which every other run has too.
    with concurrent.futures.ThreadPoolExecutor(3) as pool: *parts, bare = pool.map(one, enumerate([*colors.items(), (None, [])]))
    if bare is not None or any(p is False for p in parts): return None
    parts = [p for p in parts if p and len(p[2])]
    return parts if parts and abs(sum(volume(v, f) for _, v, f in parts) - total) < 2e-5 * abs(total) + 1e-3 else None


def write_colored(path, parts, name):
    """A plain 3MF: one object, one solid per colour."""
    from xml.sax.saxutils import quoteattr
    out = ['<?xml version="1.0" encoding="UTF-8"?><model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources><basematerials id="1">']
    out += ['<base name="Color %d" displaycolor="%sFF"/>' % (i + 1, color) for i, (color, _, _) in enumerate(parts)] + ['</basematerials>']
    for i, (_, v, f) in enumerate(parts):
        out.append('<object id="%d" name="Color %d" type="model" pid="1" pindex="%d"><mesh><vertices>' % (i + 2, i + 1, i))
        out += ['<vertex x="%.5f" y="%.5f" z="%.5f"/>' % tuple(p) for p in v.tolist()] + ['</vertices><triangles>']
        out += ['<triangle v1="%d" v2="%d" v3="%d"/>' % tuple(t) for t in f.tolist()] + ['</triangles></mesh></object>']
    whole = len(parts) + 2
    out.append('<object id="%d" name=%s type="model"><components>' % (whole, quoteattr(name)) + ''.join('<component objectid="%d"/>' % (i + 2) for i in range(len(parts))) + '</components></object>')
    out.append('</resources><build><item objectid="%d"/></build></model>' % whole)
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as archive:
        archive.writestr('[Content_Types].xml', meshes.TYPES)
        archive.writestr('_rels/.rels', meshes.RELS)
        archive.writestr('3D/3dmodel.model', ''.join(out))


def build(folder, work, key, job):
    until = time.monotonic() + SECONDS
    arguments = [part for row in job['set'] for part in ('-D', row)]
    source, name = (work / 'source.scad').read_bytes(), str(job.get('name') or 'Model')[:80]
    plain = re.search(rb'\bmodule\s+color\s*\(', source) is not None  # the file brings its own color()
    model, code, text = run_model(work, source if plain else source + LIST_COLORS.encode(), 'model', 'stl', arguments, until)
    if model is None or re.search(MISSING, text): raise ModelError(explain(text, code))
    v, f = meshes.read_stl(model)
    if not len(f): raise ModelError('These values leave nothing to print')
    literals = list(dict.fromkeys(re.findall(r'^ECHO: ' + MARK + r' = (.+)$', text, re.M)))
    palette = {}
    for row in literals: palette.setdefault(hex_color(row), []).append(row)
    colored = None
    if literals:
        parts = split_colors(work, source, palette, arguments, until, volume(v, f)) if None not in palette and len(palette) <= MAX_COLORS else None
        colored = work / 'colored.3mf'
        if parts: write_colored(colored, parts, name)
        else:  # shapes that share space or have no colour: keep the colours as paint on one solid
            colored, _, _ = run_model(work, source, 'painted', '3mf', arguments, until)
    try: loaded = meshes.read_model(colored, name + '.3mf') if colored else None
    except ModelError: loaded = colored = None
    objects, colors = meshes.number_colors([loaded or ([{'name': name, 'parts': [{'name': name, 'color': 0, 'subtype': 'normal_part', 'v': v, 'f': f, 'paint': {}}]}], {}, False)])
    shown = [meshes.display_mesh(p) for o in objects for p in o['parts']]
    out, blob, rows = folder / 'out', bytearray(), []
    for shown_v, shown_f, groups in shown:
        rows.append({'vertices': [len(blob), len(shown_v)], 'faces': [len(blob) + len(shown_v) * 12, int(shown_f.size)], 'groups': groups})
        blob += shown_v.astype('<f4').tobytes() + shown_f.astype('<u4').tobytes()
    (work / 'mesh').write_bytes(blob)
    shutil.move(work / 'mesh', out / (key + '.bin'))
    shutil.move(model, out / (key + '.stl'))
    if colored: shutil.move(colored, out / (key + '.3mf'))
    if job.get('picture'):
        try:
            picture(shown, {c['id']: c['hex'] for c in colors}, work / 'picture.webp')
            if (work / 'picture.webp').is_file(): shutil.move(work / 'picture.webp', folder / 'picture.webp')
        except Exception: traceback.print_exc()
    return {'size': [round(float(x), 2) for x in v.max(0) - v.min(0)], 'triangles': len(f), 'parts': rows, 'colors': [c['hex'] for c in colors], 'colored': bool(colored), 'notes': notes(text)}


def list_fonts(root):
    """The fonts worth offering for text, in the form OpenSCAD's text() takes."""
    try: rows = subprocess.run(['fc-list', '--format', '%{file}\t%{family[0]}\t%{style[0]}\n'], capture_output=True, text=True, timeout=60).stdout.splitlines()
    except (OSError, subprocess.SubprocessError): return
    order, found = ['Thin', 'Light', 'Regular', 'Medium', 'SemiBold', 'Bold'], []
    for row in sorted(set(rows)):
        file, family, style = row.split('\t')
        thai = '/print-center/' in file or family in ('Noto Sans Thai', 'Noto Serif Thai')
        if not thai and family not in ('Liberation Sans', 'Liberation Serif', 'Liberation Mono', 'DejaVu Sans'): continue
        if style in order: found.append({'family': family, 'style': style, 'value': '%s:style=%s' % (family, style), 'thai': thai})
    write_json(root / 'fonts.json', sorted(found, key=lambda x: (not x['thai'], x['family'], order.index(x['style']))))


def tidy(out):
    rows = sorted(out.glob('*.json'), key=lambda p: p.stat().st_mtime, reverse=True)
    for path in rows[KEEP:]:
        for suffix in SUFFIXES: path.with_suffix(suffix).unlink(missing_ok=True)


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
    root.mkdir(mode=0o700, exist_ok=True)
    list_fonts(root)
    for old in root.glob('work-*'): shutil.rmtree(old, ignore_errors=True)
    for old in root.glob('requests/*.running'): old.unlink(missing_ok=True)
    for _ in range(2): threading.Thread(target=serve, args=(root,), daemon=True).start()
