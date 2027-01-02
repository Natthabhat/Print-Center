"""Read STL, OBJ and 3MF models into plain parts, and write the clean 3MF that OrcaSlicer slices.

A part is {'name', 'color', 'subtype', 'v': float32[n,3], 'f': uint32[m,3], 'paint': {face: code}}.
Colours are numbered from 1 across the whole project. Painted faces keep OrcaSlicer's own code: a
tree of nibbles that subdivides one triangle and gives every piece a filament number.
"""
import posixpath, re, xml.parsers.expat, zipfile
from collections import Counter

import numpy as np

MAX_COLORS = 32
MAX_FACES = 12_000_000
MAX_XML = 2 * 1024 ** 3
MARKS = {'paint_supports': 'slic3rpe:custom_supports', 'paint_seam': 'slic3rpe:custom_seam', 'paint_fuzzy_skin': 'slic3rpe:fuzzy_skin'}  # OrcaSlicer's name: PrusaSlicer's
SIDECAR = 'Metadata/print_center.json'
SUBTYPES = ('normal_part', 'negative_part', 'modifier_part', 'support_enforcer', 'support_blocker')
HEX = re.compile(r'#?([0-9A-Fa-f]{6})(?:[0-9A-Fa-f]{2})?')


class ModelError(ValueError):
    """A problem with the model that the user can act on."""


def color_hex(value):
    match = HEX.fullmatch(str(value or '').strip())
    return '#' + match[1].upper() if match else None


# ---- painted triangles -------------------------------------------------------------------------

def decode_paint(code):
    """Return the split tree: an int state, or (split sides, special side, [children])."""
    nibbles = iter([int(c, 16) for c in reversed(code)])

    def node(depth=0):
        if depth > 40: raise ValueError('Paint is nested too deeply')
        value = next(nibbles)
        sides = value & 3
        if sides:
            special = value >> 2
            if special > 2 or (sides == 3 and special): raise ValueError('Invalid paint split')
            children = [node(depth + 1) for _ in range(sides + 1)]
            return sides, special, children[::-1]  # stored last child first
        if value >> 2 != 3: return value >> 2
        extra = next(nibbles)
        return next(nibbles) + 18 if extra == 15 else extra + 3
    try: return node()
    except (StopIteration, ValueError): return 0


def encode_paint(tree):
    out = []

    def node(item):
        if isinstance(item, tuple):
            out.append(item[0] | item[1] << 2)
            for child in reversed(item[2]): node(child)
        elif item < 3: out.append(item << 2)
        elif item < 18: out.extend((12, item - 3))
        else: out.extend((12, 15, item - 18))
    node(tree)
    return ''.join('%X' % n for n in reversed(out))


def map_tree(tree, states):
    if isinstance(tree, tuple): return tree[0], tree[1], [map_tree(child, states) for child in tree[2]]
    return states.get(tree, 0) if tree else 0


def tree_states(tree):
    if not isinstance(tree, tuple): return {tree}
    return set().union(*(tree_states(child) for child in tree[2]))


def remap_paint(paint, states):
    """Renumber painted filaments; unlisted ones fall back to the part's own colour."""
    cache, result = {}, {}
    for face, code in paint.items():
        if code not in cache:
            tree = map_tree(decode_paint(code), states)
            cache[code] = '' if tree == 0 else encode_paint(tree)
        if cache[code]: result[face] = cache[code]
    return result


def unpack_paint(row, faces):
    """Painting saved by the page, as {face: code}. Its states are places in the painting's palette."""
    if not row: return {}
    paint, runs = {}, row['runs']
    for first, count, state in zip(runs[::3], runs[1::3], runs[2::3]):
        code = encode_paint(state)
        for face in range(first, min(first + count, faces)): paint[face] = code
    paint.update((int(face), code) for face, code in row['trees'].items() if int(face) < faces)
    return paint


def paint_states(paint):
    states = set()
    for code in set(paint.values()): states |= tree_states(decode_paint(code))
    return states - {0}


def leaf_pattern(tree):
    """Leaves as (state, barycentric corners), following TriangleSelector::perform_split."""
    leaves = []

    def walk(item, tri):
        if not isinstance(item, tuple):
            leaves.append((item, np.array(tri, dtype=np.float32)))
            return
        sides, special, children = item
        a, b, c = (tri[(special + j) % 3] for j in range(3))
        mid = lambda p, q: tuple((x + y) / 2 for x, y in zip(p, q))
        if sides == 1:
            m = mid(b, c)
            pieces = [(a, b, m), (m, c, a)]
        elif sides == 2:
            m, n = mid(a, b), mid(a, c)
            pieces = [(a, m, n), (m, b, n), (b, c, n)]
        else:
            m, n, o = mid(a, b), mid(b, c), mid(c, a)
            pieces = [(a, m, o), (m, b, n), (n, c, o), (m, n, o)]
        for child, piece in zip(children, pieces): walk(child, piece)
    walk(tree, ((1.0, 0.0, 0.0), (0.0, 1.0, 0.0), (0.0, 0.0, 1.0)))
    return leaves


# ---- STL and OBJ -------------------------------------------------------------------------------

def weld(corners):
    """Merge identical corners of an [n*3, 3] triangle soup and drop collapsed faces."""
    corners = np.ascontiguousarray(corners, dtype=np.float32) + 0.0  # turns -0 into 0
    if not np.isfinite(corners).all(): raise ModelError('This model has invalid coordinates')
    keys = corners.view(np.dtype((np.void, 12))).ravel()
    _, first, inverse = np.unique(keys, return_index=True, return_inverse=True)
    faces = inverse.reshape(-1, 3).astype(np.uint32)
    return corners[first], faces[valid_faces(faces)]


def valid_faces(f):
    return (f[:, 0] != f[:, 1]) & (f[:, 1] != f[:, 2]) & (f[:, 0] != f[:, 2])


def read_stl(path):
    size = path.stat().st_size
    with path.open('rb') as source: head = source.read(84)
    count = int.from_bytes(head[80:84], 'little') if len(head) == 84 else -1
    if count > 0 and size >= 84 + count * 50:
        if count > MAX_FACES: raise ModelError('This model has too many triangles (limit 12 million)')
        layout = np.dtype([('n', '<f4', 3), ('v', '<f4', (3, 3)), ('a', '<u2')])
        return weld(np.fromfile(path, dtype=layout, count=count, offset=84)['v'].reshape(-1, 3))
    text = path.read_bytes()
    if b'vertex' not in text: raise ModelError('This STL file is empty or damaged')
    rows = re.findall(rb'vertex\s+(\S+)\s+(\S+)\s+(\S+)', text)
    if not rows or len(rows) % 3: raise ModelError('This STL file is incomplete')
    return weld(np.array(rows, dtype='S32').astype(np.float32))


def read_obj(path):
    """Return vertices, faces and a material name per face."""
    points, faces, owner, names, current = [], [], [], [''], 0
    with path.open('r', encoding='utf-8', errors='replace') as source:
        for line in source:
            if line.startswith('v '):
                points.append(tuple(float(x) for x in line.split()[1:4]))
            elif line.startswith('f '):
                ring = [int(p.split('/')[0]) for p in line.split()[1:]]
                ring = [i - 1 if i > 0 else len(points) + i for i in ring]
                for k in range(1, len(ring) - 1):
                    faces.append((ring[0], ring[k], ring[k + 1]))
                    owner.append(current)
            elif line.startswith('usemtl'):
                name = line[6:].strip()[:60]
                if name not in names: names.append(name)
                current = names.index(name)
    if not faces: raise ModelError('This OBJ file has no faces')
    v, f, owner = np.array(points, np.float32), np.array(faces, np.int64), np.array(owner)
    if f.min() < 0 or f.max() >= len(v) or not np.isfinite(v).all(): raise ModelError('This OBJ file is damaged')
    keep = valid_faces(f)
    return v, f[keep].astype(np.uint32), owner[keep], names


# ---- 3MF ---------------------------------------------------------------------------------------

def matrix(text):
    """3MF transform: 12 numbers, row vectors. Returns a 4x3 array."""
    if not text: return np.vstack([np.eye(3), np.zeros(3)])
    values = [float(x) for x in text.split()]
    if len(values) != 12: raise ModelError('This 3MF has an invalid transform')
    return np.array(values).reshape(4, 3)


def chain(inner, outer):
    return np.vstack([inner[:3] @ outer[:3], inner[3] @ outer[:3] + outer[3]])


def parse_xml(archive, name, start, end=None):
    info = archive.getinfo(name)
    if info.file_size > MAX_XML: raise ModelError('This 3MF is too large')
    parser = xml.parsers.expat.ParserCreate()
    parser.StartElementHandler = start
    if end: parser.EndElementHandler = end

    def refuse(*_): raise ModelError('This 3MF contains unsupported XML')
    parser.EntityDeclHandler = refuse
    try:
        with archive.open(info) as source: parser.ParseFile(source)
    except xml.parsers.expat.ExpatError: raise ModelError('This 3MF is damaged') from None


class ModelFile:
    """One .model file: raw objects, colour groups and build items."""
    def __init__(self, archive, name, keep=False):
        self.objects, self.items, self.palettes = {}, [], {}
        self.scale = 1.0
        current = palette = None

        def start(tag, a):
            nonlocal current, palette
            if tag == 'vertex':
                current['v'].append((float(a['x']), float(a['y']), float(a['z'])))
                return
            if tag == 'triangle':
                f = current['f']
                if len(f) >= MAX_FACES: raise ModelError('This model has too many triangles (limit 12 million)')
                code = a.get('paint_color') or a.get('slic3rpe:mmu_segmentation')
                if code: current['paint'][len(f)] = code
                elif 'pid' in a or 'p1' in a: current['props'][len(f)] = (a.get('pid') or current['pid'], int(a.get('p1', 0)))
                if len(a) > 3:
                    marks = {k: a.get(k) or a[other] for k, other in MARKS.items() if a.get(k) or a.get(other)}
                    if marks: current['marks'][len(f)] = marks
                f.append((int(a['v1']), int(a['v2']), int(a['v3'])))
                return
            tag = tag.rpartition(':')[2]
            if tag == 'model':
                self.scale = {'micron': 0.001, 'centimeter': 10, 'inch': 25.4, 'foot': 304.8, 'meter': 1000}.get(a.get('unit'), 1.0)
            elif tag == 'object':
                current = self.objects[a['id']] = {'name': a.get('name', ''), 'v': [], 'f': [], 'paint': {}, 'marks': {}, 'props': {}, 'components': [],
                                                   'pid': a.get('pid'), 'pindex': int(a.get('pindex', 0) or 0), 'type': a.get('type', 'model')}
            elif tag == 'component':
                target = next((v for k, v in a.items() if k.rpartition(':')[2] == 'path'), None)
                current['components'].append((target, a['objectid'], matrix(a.get('transform'))))
            elif tag == 'item':
                target = next((v for k, v in a.items() if k.rpartition(':')[2] == 'path'), None)
                self.items.append((target, a['objectid'], matrix(a.get('transform')), a.get('printable', '1') != '0'))
            elif tag in ('colorgroup', 'basematerials'): palette = self.palettes[a['id']] = []
            elif tag == 'color' and palette is not None: palette.append((color_hex(a.get('color')), ''))
            elif tag == 'base' and palette is not None: palette.append((color_hex(a.get('displaycolor')), a.get('name', '')[:60]))
        parse_xml(archive, name, start)


def read_settings(archive):
    """Object and part settings from an OrcaSlicer, Bambu Studio or PrusaSlicer project."""
    names, objects, plates = set(archive.namelist()), {}, {}
    if 'Metadata/model_settings.config' in names:
        obj = part = plate = member = None

        def start(tag, a):
            nonlocal obj, part, plate, member
            if tag == 'object': obj, part = objects.setdefault(a.get('id'), {'meta': {}, 'parts': {}, 'ranges': []}), None
            elif tag == 'part' and obj is not None: part = obj['parts'].setdefault(a.get('id'), {'subtype': a.get('subtype', 'normal_part')})
            elif tag == 'plate': plate, obj = {}, None
            elif tag == 'metadata':
                if plate is not None:
                    plate[a.get('key')] = a.get('value')
                    number = int(plate.get('plater_id') or 1)
                    if a.get('key') == 'object_id':
                        member = a.get('value')
                        plates.setdefault(member, number)
                    elif a.get('key') == 'instance_id': plates[member, a.get('value')] = number  # copies can be on different plates
                elif part is not None: part[a.get('key')] = a.get('value')
                elif obj is not None: obj['meta'][a.get('key')] = a.get('value')

        def end(tag):
            nonlocal obj, part, plate
            if tag == 'part': part = None
            elif tag == 'object': obj = None
            elif tag == 'plate': plate = None
        parse_xml(archive, 'Metadata/model_settings.config', start, end)
    elif 'Metadata/Slic3r_PE_model.config' in names:
        obj = volume = None

        def start(tag, a):
            nonlocal obj, volume
            if tag == 'object': obj, volume = objects.setdefault(a.get('id'), {'meta': {}, 'parts': {}, 'ranges': []}), None
            elif tag == 'volume' and obj is not None:
                volume = {'first': int(a['firstid']), 'last': int(a['lastid']), 'subtype': 'normal_part'}
                obj['ranges'].append(volume)
            elif tag == 'metadata' and obj is not None:
                key, value = a.get('key'), a.get('value')
                if a.get('type') == 'volume' and volume is not None:
                    if key == 'volume_type': volume['subtype'] = {'ModelPart': 'normal_part', 'NegativeVolume': 'negative_part', 'SupportEnforcer': 'support_enforcer', 'SupportBlocker': 'support_blocker'}.get(value, 'modifier_part')
                    else: volume[key] = value
                else: obj['meta'][key] = value
        parse_xml(archive, 'Metadata/Slic3r_PE_model.config', start)
    return objects, plates


def project_colors(archive):
    """Filament colours stored in the project, first filament first."""
    import json
    names = set(archive.namelist())
    noted = read_sidecar(archive).get('filaments')
    if isinstance(noted, list): return [color_hex(v) for v in noted[:200]]
    if 'Metadata/project_settings.config' in names and archive.getinfo('Metadata/project_settings.config').file_size < 32 * 1024 ** 2:
        try: values = json.loads(archive.read('Metadata/project_settings.config')).get('filament_colour')
        except ValueError: values = None
        if isinstance(values, list): return [color_hex(v) for v in values]
    if 'Metadata/Slic3r_PE.config' in names and archive.getinfo('Metadata/Slic3r_PE.config').file_size < 32 * 1024 ** 2:
        text = archive.read('Metadata/Slic3r_PE.config').decode('utf-8', 'replace')
        rows = {m[1]: m[2].split(';') for m in re.finditer(r'^; (extruder_colour|filament_colour) = (.*)$', text, re.M)}
        first, second = rows.get('extruder_colour', []), rows.get('filament_colour', [])
        return [color_hex(first[i] if i < len(first) else '') or color_hex(second[i] if i < len(second) else '') for i in range(max(len(first), len(second)))]
    return []


def read_sidecar(archive):
    """What Print Center noted in a project it saved: where models stood and the print settings. {} if there is none."""
    import json
    try:
        if archive.getinfo(SIDECAR).file_size > 4 * 1024 ** 2: return {}
        value = json.loads(archive.read(SIDECAR))
    except (KeyError, ValueError): return {}
    return value if isinstance(value, dict) and value.get('v') == 1 else {}


def read_3mf(path, keep=False):
    """Return ([object], {project filament or colour key: hex}). Part colours are source keys.

    With keep, objects also carry what slicing ignores (own settings, modifiers, painted supports), for saving the project again.
    """
    try: archive = zipfile.ZipFile(path)
    except zipfile.BadZipFile: raise ModelError('This 3MF is damaged') from None
    with archive:
        lookup = {n.lower(): n for n in archive.namelist()}
        if sum(i.file_size for i in archive.infolist()) > 2 * MAX_XML: raise ModelError('This 3MF is too large')
        files = {}

        def load(target):
            name = lookup.get(posixpath.normpath(target).lstrip('/').lower())
            if name is None: raise ModelError('This 3MF has no model in it')
            if name not in files: files[name] = ModelFile(archive, name, keep)
            return files[name]
        root_name = lookup.get('3d/3dmodel.model') or next((n for n in archive.namelist() if n.lower().endswith('.model')), None)
        if root_name is None: raise ModelError('This 3MF has no model in it')
        root = load(root_name)
        settings, plates = read_settings(archive)
        filaments = project_colors(archive)
        palette = {}  # hex colour of a standard 3MF material -> source key

        def leaves(file, key, transform, depth=0):
            if depth > 8 or key not in file.objects: raise ModelError('This 3MF is damaged')
            raw = file.objects[key]
            if raw['f']: yield key, file, raw, transform
            for target, child, inner in raw['components']:
                yield from leaves(load(target) if target else file, child, chain(inner, transform), depth + 1)

        def material(file, pid, index):
            rows = file.palettes.get(pid) or []
            if not 0 <= index < len(rows) or not rows[index][0]: return None
            return palette.setdefault(rows[index][0], 1000 + len(palette))
        objects, seen = [], Counter()
        for target, key, transform, printable in root.items:
            file = load(target) if target else root
            config = settings.get(key, {'meta': {}, 'parts': {}, 'ranges': []})
            meta = config['meta']
            obj = {'name': (meta.get('name') or file.objects.get(key, {}).get('name') or 'Object %d' % (len(objects) + 1))[:80],
                   'plate': plates.get((key, str(seen[key])), plates.get(key, 1)), 'printable': printable, 'parts': []}
            seen[key] += 1
            if keep: obj.update(meta={k: v for k, v in meta.items() if k and v is not None and k not in ('name', 'extruder', 'module')}, extra=[])
            for leaf, owner, raw, local in leaves(file, key, transform):
                if raw['type'] in ('support', 'other'): continue
                v = np.array(raw['v'], np.float64) * owner.scale
                f = np.array(raw['f'], np.int64)
                if f.min() < 0 or f.max() >= len(v): raise ModelError('This 3MF is damaged')
                local = local.copy(); local[3] *= owner.scale
                v = (v @ local[:3] + local[3]).astype(np.float32)
                if not np.isfinite(v).all(): raise ModelError('This model has invalid coordinates')
                mirrored = np.linalg.det(local[:3]) < 0
                default = material(owner, raw['pid'], raw['pindex']) if raw['pid'] else None
                part = config['parts'].get(leaf, {})
                ranges = config['ranges'] or [{'first': 0, 'last': len(f) - 1, **part}]
                for block in ranges:
                    first, last = block['first'], min(block['last'], len(f) - 1)
                    if last < first: continue
                    subtype = block.get('subtype', 'normal_part')
                    if subtype not in SUBTYPES and not keep: continue
                    extruder = int(block.get('extruder') or 0) or int(meta.get('extruder') or 0)
                    faces = f[first:last + 1]
                    paint = {i - first: c for i, c in raw['paint'].items() if first <= i <= last}
                    color, props = extruder or default or 0, {i - first: p for i, p in raw['props'].items() if first <= i <= last}
                    if props and not paint and not extruder:
                        by_face = {i: material(owner, *p) for i, p in props.items()}
                        usual = Counter(c for c in by_face.values() if c)
                        if usual and (len(props) == len(faces) or default is None): color = usual.most_common(1)[0][0]
                        # A solid-coloured face is a single painted leaf; 'solid' is encoded once numbers are final.
                        paint = {i: ('solid', c) for i, c in by_face.items() if c and c != color}
                    good = valid_faces(faces)
                    marks = {i - first: m for i, m in raw['marks'].items() if first <= i <= last}
                    if not good.all():
                        order = np.cumsum(good) - 1
                        paint, marks = ({int(order[i]): c for i, c in rows.items() if good[i]} for rows in (paint, marks))
                        faces = faces[good]
                    if not len(faces): continue
                    if mirrored and not paint and not marks: faces = faces[:, ::-1]
                    used, compact = np.unique(faces, return_inverse=True)
                    if subtype == 'modifier_part': color = int(block.get('extruder') or 0)  # 0: it does not change the colour
                    row = {'name': (block.get('name') or raw['name'] or obj['name'])[:80], 'color': color, 'subtype': subtype,
                           'v': v[used], 'f': compact.reshape(-1, 3).astype(np.uint32), 'paint': paint}
                    row.update(marks=marks, mirrored=mirrored and bool(paint or marks))
                    if keep: row['extruder'] = extruder
                    row.update(meta={k: v for k, v in part.items() if k and v is not None and k not in ('name', 'extruder', 'subtype', 'matrix', 'first', 'last', 'module') and not k.startswith('source_')})
                    obj['parts' if subtype in SUBTYPES else 'extra'].append(row)
            if any(p['subtype'] == 'normal_part' for p in obj['parts']): objects.append(obj)
        if not objects:
            if any(re.fullmatch(r'Metadata/plate_\d+\.gcode', n) for n in archive.namelist()):
                raise ModelError('This 3MF is already sliced and has no 3D model in it. Open the project 3MF saved from your slicer instead.')
            raise ModelError('This 3MF has no printable model in it')
        known = bool(filaments or palette or settings)
        colors = {i + 1: c for i, c in enumerate(filaments)}
        colors.update({key: value for value, key in palette.items()})
        return objects, colors, known


# ---- project -----------------------------------------------------------------------------------

def read_model(path, name, keep=False):
    """Read one uploaded file. STEP files are converted to 3MF by the caller first."""
    stem = name.rpartition('.')[0] or name
    kind = path.suffix.lower()
    if kind == '.3mf': return read_3mf(path, keep)
    if kind == '.stl':
        v, f = read_stl(path)
        if not len(f): raise ModelError('This model has no usable triangles')
        return [{'name': stem[:80], 'plate': 1, 'printable': True, 'parts': [{'name': stem[:80], 'color': 0, 'subtype': 'normal_part', 'v': v, 'f': f, 'paint': {}}]}], {}, False
    if kind == '.obj':
        v, f, owner, names = read_obj(path)
        parts = []
        for index in np.unique(owner):
            used, compact = np.unique(f[owner == index], return_inverse=True)
            parts.append({'name': names[index] or stem[:80], 'color': 0, 'subtype': 'normal_part', 'v': v[used], 'f': compact.reshape(-1, 3).astype(np.uint32), 'paint': {}})
        return [{'name': stem[:80], 'plate': 1, 'printable': True, 'parts': parts}], {}, False
    raise ModelError('Use an STL, OBJ, STEP or 3MF model')


def number_colors(sources):
    """Give every colour used by any source one project-wide number. Returns (objects, colours)."""
    objects, colors = [], []

    def add(hex_value, name):
        colors.append({'id': len(colors) + 1, 'hex': hex_value, 'name': name})
        return len(colors)
    for source, (items, palette, known) in enumerate(sources):
        if palette is None:  # made by an edit: its parts have project colours already
            objects += [{**obj, 'source': source} for obj in items]
            continue
        parts = [p for o in items for p in o['parts'] if p['subtype'] == 'normal_part']
        states = {}
        if known:
            keys = set()
            for part in parts:
                keys.add(part['color'] or 1)
                solid = {c[1] for c in part['paint'].values() if isinstance(c, tuple)}
                keys |= solid or paint_states(part['paint'])
            keys |= {p['color'] for o in items for p in o['parts'] if p['subtype'] == 'modifier_part' and p['color']}
            for key in sorted(keys): states[key] = add(palette.get(key), 'Filament %d' % key if key < 1000 else 'Colour %d' % (key - 999))
            for part in parts: part['color'] = states[part['color'] or 1]
        elif len(parts) + len(colors) <= 16:
            for part in parts: part['color'] = add(None, part['name'])
        else:
            shared = add(None, items[0]['name'])
            for part in parts: part['color'] = shared
        for obj in items:
            for part in obj['parts']:
                if part['subtype'] != 'normal_part': part['color'], part['paint'] = states.get(part['color'], 0) if part['subtype'] == 'modifier_part' else 0, {}
                elif part['paint']:
                    solid = {i: c for i, c in part['paint'].items() if isinstance(c, tuple)}
                    part['paint'] = {i: encode_paint(states[c[1]]) for i, c in solid.items()} if solid else remap_paint(part['paint'], states)
            obj['source'] = source
            objects.append(obj)
    if len(colors) > MAX_COLORS: raise ModelError('This project uses more than %d colours' % MAX_COLORS)
    return objects, colors


def display_mesh(part, limit=900_000):
    """Vertices and faces for the browser, grouped by colour: (v, f, [(colour, first index, count)])."""
    v, f, paint = part['v'], part['f'], part['paint']
    state = np.full(len(f), part['color'], np.int32)
    extra_v, extra_f, extra_s, base = [], [], [], len(v)
    if paint:
        by_code = {}
        for face, code in paint.items(): by_code.setdefault(code, []).append(face)
        keep = np.ones(len(f), bool)
        for code, faces in by_code.items():
            leaves = leaf_pattern(decode_paint(code))
            faces = np.array(faces)
            if len(leaves) == 1:
                state[faces] = leaves[0][0] or part['color']
                continue
            keep[faces] = False
            corners = v[f[faces]]
            for leaf, bary in leaves:
                points = np.einsum('ij,njk->nik', bary, corners).reshape(-1, 3)
                extra_v.append(points)
                extra_f.append(np.arange(base, base + len(points), dtype=np.uint32).reshape(-1, 3))
                extra_s.append(np.full(len(faces), leaf or part['color'], np.int32))
                base += len(points)
        if extra_v:
            v = np.concatenate([v, *extra_v]).astype(np.float32)
            f, state = np.concatenate([f[keep], *extra_f]), np.concatenate([state[keep], *extra_s])
    if len(f) > limit:  # merge corners on a fine grid: enough to look right, light enough for a phone
        low = v.min(0)
        cell = max(float((v.max(0) - low).max()) / 600, 1e-6)
        grid = np.round((v - low) / cell).astype(np.int64)
        _, first, inverse = np.unique(grid[:, 0] + grid[:, 1] * 4096 + grid[:, 2] * 4096 ** 2, return_index=True, return_inverse=True)
        v, f = v[first], inverse[f].astype(np.uint32).reshape(-1, 3)
        keep = valid_faces(f)
        f, state = f[keep], state[keep]
    if part.get('mirrored'): f = f[:, ::-1]  # outside out again: the page works out from this which way a face looks
    order = np.argsort(state, kind='stable')
    f, state = f[order], state[order]
    values, starts, counts = np.unique(state, return_index=True, return_counts=True)
    return v, f, [(int(s), int(a) * 3, int(c) * 3) for s, a, c in zip(values, starts, counts)]


# ---- writing -----------------------------------------------------------------------------------

TYPES = ('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
         '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
         '<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>')
RELS = ('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>')


def write_mesh(out, number, v, f, paint, marks=None):
    """One <object> with its triangles. marks: {face: {attribute: code}} written as they are."""
    marks = marks or {}
    notes = {face: ''.join(' %s="%s"' % row for row in {**({'paint_color': paint[face]} if face in paint else {}), **marks.get(face, {})}.items()) for face in {*paint, *marks}}
    out.write(b'<object id="%d" type="model"><mesh><vertices>' % number)
    for k in range(0, len(v), 50000):
        out.write(''.join('<vertex x="%.6g" y="%.6g" z="%.6g"/>' % (x, y, z) for x, y, z in v[k:k + 50000].tolist()).encode())
    out.write(b'</vertices><triangles>')
    for k in range(0, len(f), 50000):
        out.write(''.join('<triangle v1="%d" v2="%d" v3="%d"%s/>' % (a, b, c, notes.get(k + i, '')) for i, (a, b, c) in enumerate(f[k:k + 50000].tolist())).encode())
    out.write(b'</triangles></mesh></object>')


def height_ranges(parts, low, high):
    """Layer heights that modifiers set for their part of the height: [(from, to, layer height)]. Where they meet, the last one counts."""
    rows = []
    for part, v in parts:
        value = part.get('settings', {}).get('layer_height') if part['subtype'] == 'modifier_part' else None
        if not value: continue
        a, b = max(0.0, float(v[:, 2].min() - low)), min(float(high - low), float(v[:, 2].max() - low))
        if b - a < .01: continue
        kept = []
        for c, d, height in rows: kept += [(x, y, height) for x, y in ((c, min(d, a)), (max(c, b), d)) if y - x > .01]
        rows = [*kept, (a, b, '%g' % float(value))]
    return sorted(rows)


def write_3mf(path, objects, slots):
    """Write [{'name', 'parts', 'matrix': 3x3, 'places': [[x, y]], 'settings': {}}] with every colour renumbered to its printer slot (1-based).

    An object's own 'slots' replace the shared ones; the paint of a 'slotted' part is numbered already. 'marks' are its painted
    supports and seams. A 'mirrored' part keeps the corner order its paint needs, so it is flipped by its transform.

    A place is where the middle of the object's outline goes on the plate; its lowest point always sits on it.
    """
    from xml.sax.saxutils import quoteattr
    config, build, number, heights = [], [], 0, []
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED, compresslevel=1) as archive:
        archive.writestr('[Content_Types].xml', TYPES)
        archive.writestr('_rels/.rels', RELS)
        with archive.open('3D/3dmodel.model', 'w', force_zip64=True) as out:
            out.write(b'<?xml version="1.0" encoding="UTF-8"?><model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">'
                      b'<metadata name="Application">BambuStudio-02.00.00.00</metadata><resources>')
            for obj in objects:
                own = obj.get('slots', slots)
                turn = np.array(obj['matrix'], np.float64)
                turned = [(part, part['v'] @ turn) for part in obj['parts']]
                solid = np.concatenate([v for part, v in turned if part['subtype'] == 'normal_part'])
                low, high = solid.min(0), solid.max(0)
                shift = np.array([(low[0] + high[0]) / 2, (low[1] + high[1]) / 2, low[2]])
                main = own.get(next(p['color'] for p in obj['parts'] if p['subtype'] == 'normal_part'), 1)
                heights.append(height_ranges(turned, low[2] - obj.get('z', 0), high[2]))
                components, rows = [], []
                for part, v in turned:
                    number += 1
                    slot = own.get(part['color'], main)
                    # A modifier without a colour of its own must not recolour what it covers.
                    extruder = '' if part['subtype'] == 'modifier_part' and part['color'] not in own else '<metadata key="extruder" value="%d"/>' % slot
                    extruder += ''.join('<metadata key=%s value=%s/>' % (quoteattr(k), quoteattr(str(v))) for k, v in part.get('settings', {}).items())
                    paint = part['paint'] if part.get('slotted') else remap_paint(part['paint'], own)
                    flip = part.get('mirrored')
                    write_mesh(out, number, (v - shift) * ([-1, 1, 1] if flip else 1), part['f'], paint, part.get('marks'))
                    components.append('<component objectid="%d"%s/>' % (number, ' transform="-1 0 0 0 1 0 0 0 1 0 0 0"' if flip else ''))
                    rows.append('<part id="%d" subtype="%s"><metadata key="name" value=%s/>%s</part>' % (
                        number, part['subtype'], quoteattr(part['name']), extruder))
                number += 1
                out.write(('<object id="%d" type="model"><components>%s</components></object>' % (number, ''.join(components))).encode())
                extra = ''.join('<metadata key=%s value=%s/>' % (quoteattr(k), quoteattr(str(v))) for k, v in obj['settings'].items())
                config.append('<object id="%d"><metadata key="name" value=%s/><metadata key="extruder" value="%d"/>%s%s</object>' % (
                    number, quoteattr(obj['name']), main, extra, ''.join(rows)))
                for x, y in obj['places']:
                    build.append('<item objectid="%d" transform="1 0 0 0 1 0 0 0 1 %.4f %.4f %.4f" printable="1"/>' % (number, x, y, obj.get('z', 0)))
            out.write(('</resources><build>%s</build></model>' % ''.join(build)).encode())
        archive.writestr('Metadata/model_settings.config', '<?xml version="1.0" encoding="UTF-8"?><config>%s</config>' % ''.join(config))
        if any(heights):
            row = '<range min_z="%.4f" max_z="%.4f"><option opt_key="extruder">0</option><option opt_key="layer_height">%s</option></range>'
            archive.writestr('Metadata/layer_config_ranges.xml', '<?xml version="1.0" encoding="utf-8"?>\n<objects>%s</objects>' % ''.join(
                '<object id="%d">%s</object>' % (n, ''.join(row % r for r in rows)) for n, rows in enumerate(heights, 1) if rows))


# ---- saving a project --------------------------------------------------------------------------

def plate_origin(index, count, width, depth):
    """Where plate number index (from 0) starts in a project: a square-ish grid with a fifth of a plate between them."""
    root = count ** 0.5
    columns = round(root) + 1 if root > round(root) else round(root)
    return index % columns * width * 1.2, -(index // columns) * depth * 1.2


def file_bed(config):
    """The plate in the project's own settings as (x, y, width, depth), or None."""
    try:
        points = [[float(v) for v in p.split('x')] for p in config['printable_area']]
        (x, y), (right, back) = map(min, zip(*points)), map(max, zip(*points))
    except (KeyError, TypeError, ValueError, AttributeError): return None
    return (x, y, right - x, back - y) if right > x and back > y else None


def add_filaments(config, colors, known, fixed):
    """Lengthen the project's filament list to these colours; a new filament is a copy of the first one.

    known: settings that are always per filament. fixed: settings that never are.
    """
    have = config.get('filament_colour')
    count, more = len(have) if isinstance(have, list) else 0, len(colors)
    if not count or more <= count: return
    for key, value in config.items():
        if not isinstance(value, list) or not value or len(value) % count: continue
        if key in ('flush_volumes_matrix', 'flush_volumes_vector', 'different_settings_to_system', 'inherits_group'): continue
        if not (key.startswith('filament_') or key in known or count > 1 and len(value) == count and key not in fixed and not re.search('area|points|dataset|variant|extruder|nozzle_(?!temp)|wipe_tower', key)): continue
        each = len(value) // count
        config[key] = value + [v for n in range(count, more) for v in ([str(n + 1)] * each if key == 'filament_self_index' else value[:each])]
    config['filament_colour'] = have + [c or '#FFFFFF' for c in colors[count:]]
    for key in ('filament_multi_colour', 'default_filament_colour'):
        if key in config and isinstance(config[key], list): config[key] = config[key][:count] + ([c or '#FFFFFF' for c in colors[count:]] if key == 'filament_multi_colour' else [''] * (more - count))
    matrix, vector = config.get('flush_volumes_matrix'), config.get('flush_volumes_vector')
    if isinstance(matrix, list) and len(matrix) % count ** 2 == 0:
        usual = str(max((float(v) for v in matrix), default=0) or 280).removesuffix('.0')
        config['flush_volumes_matrix'] = [matrix[z * count ** 2 + a * count + b] if a < count and b < count else '0' if a == b else usual
                                          for z in range(len(matrix) // count ** 2) for a in range(more) for b in range(more)]
    if isinstance(vector, list) and len(vector) % count == 0: config['flush_volumes_vector'] = vector + vector[:len(vector) // count] * (more - count)
    for key in ('different_settings_to_system', 'inherits_group'):  # process, each filament, printer
        value = config.get(key)
        if isinstance(value, list) and len(value) == count + 2: config[key] = value[:-1] + [value[1]] * (more - count) + value[-1:]


def write_project(path, original, objects, plates, config, bed, sidecar):
    """Write an edited project for OrcaSlicer, Bambu Studio and QIDI Studio.

    original: the open 3MF it came from, for everything that was not edited here. config: its project settings, or None.
    objects: [{'name', 'parts', 'extra', 'matrix', 'settings', 'places': [(plate from 1, x, y, printable, own note)]}] with filament
    numbers as colours; places are measured from the corner of the plate. plates: [{'name', 'image': PNG or None, 'from': old number}].
    """
    import json
    from xml.sax.saxutils import quoteattr
    names = original.namelist()
    root = next((n for n in names if n.lower() == '3d/3dmodel.model'), None)
    head = b''
    if root and 'Metadata/model_settings.config' in names:
        with original.open(root) as source: head = source.read(256 * 1024).split(b'<resources')[0]
    metadata = b''.join(re.findall(rb'<metadata name="[^"<>]*"[^<>]*?(?:/>|>[^<]*</metadata>)', head))
    if b'name="Application"' not in metadata: metadata = b'<metadata name="Application">BambuStudio-02.00.00.00</metadata>'
    layout, build, members, notes, number = [], [], [[] for _ in plates], [], 0
    attribute = lambda k, v: '<metadata key=%s value=%s/>' % (quoteattr(k), quoteattr(str(v)))
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED, compresslevel=5) as archive:
        pictures = [i for i, p in enumerate(plates, 1) if p['image']]
        archive.writestr('[Content_Types].xml', TYPES.replace('</Types>', '<Default Extension="png" ContentType="image/png"/></Types>'))
        archive.writestr('_rels/.rels', RELS if 1 not in pictures else RELS.replace('</Relationships>', '<Relationship Target="/Metadata/plate_1.png" Id="rel-2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/thumbnail"/></Relationships>'))
        with archive.open('3D/3dmodel.model', 'w', force_zip64=True) as out:
            out.write(b'<?xml version="1.0" encoding="UTF-8"?><model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">' + metadata + b'<resources>')
            for obj in objects:
                turn = np.array(obj['matrix'], np.float64)
                turned = [(part, part['v'] @ turn) for part in [*obj['parts'], *obj.get('extra', [])]]
                solid = np.concatenate([v for part, v in turned if part['subtype'] == 'normal_part'])
                low, high = solid.min(0), solid.max(0)
                shift = np.array([(low[0] + high[0]) / 2, (low[1] + high[1]) / 2, low[2]])
                main = next(p['color'] for p in obj['parts'] if p['subtype'] == 'normal_part') or 1
                components, rows = [], []
                for part, v in turned:
                    number += 1
                    v, flip = v - shift, part.get('mirrored')
                    # A mirrored part with painted faces keeps its corner order, so it is stored unmirrored and flipped by its transform.
                    if flip: v = v * [-1, 1, 1]
                    write_mesh(out, number, v, part['f'], part['paint'], part.get('marks'))
                    components.append('<component objectid="%d"%s/>' % (number, ' transform="-1 0 0 0 1 0 0 0 1 0 0 0"' if flip else ''))
                    rows.append('<part id="%d" subtype="%s">%s</part>' % (number, part['subtype'], ''.join(
                        attribute(k, v) for k, v in {'name': part['name'], **({'extruder': part['color']} if part['color'] else {}), **part.get('meta', {})}.items())))
                number += 1
                out.write(('<object id="%d" type="model"><components>%s</components></object>' % (number, ''.join(components))).encode())
                layout.append('<object id="%d">%s%s</object>' % (number, ''.join(attribute(k, v) for k, v in {'name': obj['name'], 'extruder': main, **obj.get('meta', {}), **obj['settings']}.items()), ''.join(rows)))
                for copy, (plate, x, y, printable, note) in enumerate(obj['places']):
                    left, front = plate_origin(plate - 1, len(plates), bed[2], bed[3])
                    build.append('<item objectid="%d" transform="1 0 0 0 1 0 0 0 1 %.4f %.4f %.4f" printable="%d"/>' % (number, x + left, y + front, obj.get('z', 0), printable))
                    members[plate - 1].append('<model_instance>%s%s%s</model_instance>' % (attribute('object_id', number), attribute('instance_id', copy), attribute('identify_id', len(build) + 100)))
                    notes.append(note)
            out.write(('</resources><build>%s</build></model>' % ''.join(build)).encode())
        for i, plate in enumerate(plates, 1):
            if plate['image']: archive.writestr('Metadata/plate_%d.png' % i, plate['image'])
            layout.append('<plate>%s%s</plate>' % (''.join(attribute(k, v) for k, v in (
                ('plater_id', i), ('plater_name', plate['name']), ('locked', 'true' if plate.get('locked') else 'false'), *((k, plate[k]) for k in ('bed_type', 'print_sequence', 'spiral_mode') if plate.get(k)),
                *([('first_layer_print_sequence', ' '.join(map(str, plate['first'])))] if plate.get('first') else []), ('filament_map_mode', 'Auto For Flush'), *([('thumbnail_file', 'Metadata/plate_%d.png' % i)] if plate['image'] else []))), ''.join(members[i - 1])))
        archive.writestr('Metadata/model_settings.config', '<?xml version="1.0" encoding="UTF-8"?><config>%s</config>' % ''.join(layout))
        if config: archive.writestr('Metadata/project_settings.config', json.dumps(config, indent=4, ensure_ascii=False))
        archive.writestr(SIDECAR, json.dumps({'v': 1, **sidecar, 'objects': notes}))
        # Pauses and colour changes at a layer belong to a plate, whose number may be a new one.
        stops = 'Metadata/custom_gcode_per_layer.xml'
        if stops in names and original.getinfo(stops).file_size < 4 * 1024 ** 2:
            blocks = {m[1]: b for b in re.findall(r'<plate>.*?</plate>', original.read(stops).decode('utf-8', 'replace'), re.S) if (m := re.search(r'<plate_info id="(\d+)"', b))}
            moved = [blocks[str(p['from'])].replace('<plate_info id="%d"' % p['from'], '<plate_info id="%d"' % i) for i, p in enumerate(plates, 1) if str(p['from']) in blocks]
            if moved: archive.writestr(stops, '<?xml version="1.0" encoding="utf-8"?>\n<custom_gcodes_per_layer>\n%s\n</custom_gcodes_per_layer>' % '\n'.join(moved))
        for name in names:  # the project's own presets and attachments
            if re.fullmatch(r'Metadata/(?:filament|process|machine)_settings_\d+\.config|Auxiliaries/.*[^/]', name): archive.writestr(name, original.read(name))
