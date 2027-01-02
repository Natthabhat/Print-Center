"""Modelling tools of the Slice page: cut, mesh boolean, split, assemble, shapes, text, simplify, mirror and repair.

Everything works in plate coordinates (millimetres, the plate at z = 0) on objects as they stand there, so a result needs
no rotation or scale of its own. A part is {'name', 'subtype', 'color', 'settings', 'v': float64[n,3], 'f': int64[m,3],
'trees': {face: paint}}, where paint is a project colour or a split tree of them (see meshes.decode_paint). 'supports' and
'seam' hold painted supports and seams in the same way (1 enforce, 2 block) and may be missing. Manifold does the
solid geometry and reports which triangle every new one came from, which is how painted colours survive.
"""
import json, math, time

import numpy as np
import manifold3d as m3

import meshes
import scad
from meshes import ModelError

MAX_PIECES = 100
MAX_NODES = 3_000_000
FINE = 0.12  # painted edges are followed down to triangles of this size
SOLID = 'normal_part'
FIELDS = ('trees', 'supports', 'seam')


# ---- paint -------------------------------------------------------------------------------------

THIRD = [(1.0, 0.0, 0.0), (0.0, 1.0, 0.0), (0.0, 0.0, 1.0)]


def split_pieces(sides, special):
    """Corners of the pieces of a split triangle, as weights of its own corners."""
    a, b, c = (np.array(THIRD[(special + j) % 3]) for j in range(3))
    if sides == 1: return [(a, b, (b + c) / 2), ((b + c) / 2, c, a)]
    if sides == 2: return [(a, (a + b) / 2, (a + c) / 2), ((a + b) / 2, b, (a + c) / 2), (b, c, (a + c) / 2)]
    m, n, o = (a + b) / 2, (b + c) / 2, (c + a) / 2
    return [(a, m, o), (m, b, n), (n, c, o), (m, n, o)]


KINDS = [(sides, special) for sides in (1, 2, 3) for special in range(3 if sides < 3 else 1)]
INTO = [np.linalg.inv(np.array(split_pieces(*kind))) for kind in KINDS]  # weights of the triangle -> weights of each piece


def turn_tree(tree, by):
    """The same paint when the triangle's corners are listed from corner number `by`."""
    if not isinstance(tree, tuple) or not by: return tree
    sides, special, kids = tree
    if sides < 3: return sides, (special - by) % 3, kids
    for _ in range(by): kids = [turn_tree(kids[1], 1), kids[2], turn_tree(kids[0], 2), turn_tree(kids[3], 1)]
    return 3, 0, kids


class Paint:
    """Looks up painted colours at many points at once."""
    def __init__(self, trees):
        self.kind, self.state, self.kids, self.root = [], [], [], {}
        known = {}
        for face, tree in trees.items():
            if id(tree) not in known: known[id(tree)] = self.add(tree)
            self.root[face] = known[id(tree)]
        self.kind, self.state, self.kids = np.array(self.kind, np.int64), np.array(self.state, np.int64), np.array(self.kids, np.int64).reshape(-1, 4)

    def add(self, tree):
        at = len(self.kind)
        leaf = not isinstance(tree, tuple)
        self.kind.append(-1 if leaf else KINDS.index((tree[0], tree[1])))
        self.state.append(tree if leaf else 0)
        self.kids.append([0] * 4)
        if not leaf: self.kids[at] = ([self.add(k) for k in tree[2]] + [0] * 4)[:4]
        return at

    def at(self, roots, weights):
        node, weights = roots.copy(), weights.copy()
        open_ = np.flatnonzero(self.kind[node] >= 0)
        while len(open_):
            for kind in np.unique(self.kind[node[open_]]):
                mine = open_[self.kind[node[open_]] == kind]
                inner = np.einsum('ni,kij->nkj', weights[mine], INTO[kind])
                best = inner.min(2).argmax(1)
                weights[mine], node[mine] = inner[np.arange(len(mine)), best], self.kids[node[mine], best]
            open_ = open_[self.kind[node[open_]] >= 0]
        return self.state[node]


SAMPLES = np.array([(1 / 3, 1 / 3, 1 / 3), (.9, .05, .05), (.05, .9, .05), (.05, .05, .9), (.48, .48, .04), (.04, .48, .48), (.48, .04, .48)])
QUARTERS = np.array(split_pieces(3, 0))


def repaint(corners, lookup, coarse=1.5):
    """Paint for new triangles, [n,3,3], found by sampling. lookup(number of the triangle, points) -> colours."""
    if not len(corners): return []
    levels, owner = [], np.arange(len(corners))
    total = 0
    while len(corners):
        total += len(corners)
        found = lookup(np.repeat(owner, len(SAMPLES)), np.einsum('sk,nkj->nsj', SAMPLES, corners).reshape(-1, 3)).reshape(-1, len(SAMPLES))
        longest = np.linalg.norm(corners - np.roll(corners, 1, 1), axis=2).max(1)
        mixed = (found != found[:, :1]).any(1)
        split = (mixed & (longest > FINE)) | (longest > coarse)
        if len(levels) > 11 or total + split.sum() * 4 > MAX_NODES: split[:] = False
        levels.append((found, split))
        corners, owner = np.einsum('pck,nkj->npcj', QUARTERS, corners[split]).reshape(-1, 3, 3), np.repeat(owner[split], 4)
    below = []
    for found, split in reversed(levels):
        # Mostly the middle of a mixed sliver counts; otherwise its most common colour.
        here, n = [], 0
        for row, cut in zip(found.tolist(), split.tolist()):
            if not cut: here.append(row[0] if row.count(row[0]) > 1 else max(set(row), key=row.count))
            else:
                kids, n = below[n:n + 4], n + 4
                here.append(kids[0] if not isinstance(kids[0], tuple) and all(k == kids[0] for k in kids) else (3, 0, kids))
        below = here
    return below


def weights_in(points, triangles):
    a, b, c = triangles[:, 0], triangles[:, 1] - triangles[:, 0], triangles[:, 2] - triangles[:, 0]
    p = points - a
    bb, bc, cc, pb, pc = (np.einsum('ij,ij->i', x, y) for x, y in ((b, b), (b, c), (c, c), (p, b), (p, c)))
    low = np.maximum(bb * cc - bc * bc, 1e-30)
    v, w = (cc * pb - bc * pc) / low, (bb * pc - bc * pb) / low
    return np.stack([1 - v - w, v, w], 1)


def plain(tree, own):
    """Paint as seen on a part of another colour: what was unpainted keeps the colour it had."""
    if isinstance(tree, tuple): return tree[0], tree[1], [plain(k, own) for k in tree[2]]
    return tree or own


def turned_over(v, f, trees):
    """Paint for the same triangles with their corners listed the other way round."""
    rows = {n: t for n, t in trees.items() if not isinstance(t, tuple)}
    cut = sorted(set(trees) - set(rows))
    if cut:  # split triangles have no such form, so their paint is sampled again
        paint = Paint({n: trees[n] for n in cut})
        roots, theirs = np.array([paint.root[n] for n in cut]), v[f[cut]]
        rows.update((n, t) for n, t in zip(cut, repaint(v[f[cut][:, ::-1]], lambda own, points: paint.at(roots[own], weights_in(points, theirs[own])))) if t)
    return rows


def turn_over(part):
    """List every triangle the other way round, for a mirrored part."""
    for field in FIELDS:
        if part.get(field): part[field] = turned_over(part['v'], part['f'], part[field])
    part['f'] = part['f'][:, ::-1]


def inherit(v, f, rows, color, field='trees'):
    """Paint for the faces of a result. rows: [(first face, last face, part, its own face for each, tool)]."""
    trees = {}
    for first, last, part, origin, tool in rows:
        if tool or part is None: continue
        base = 0 if field != 'trees' or part['color'] == color else part['color']
        if not part.get(field):
            if base: trees.update(dict.fromkeys(range(first, last), base))
            continue
        kept = part[field]
        split = {i for i, t in kept.items() if isinstance(t, tuple)}
        redo = []
        for n, source in enumerate(origin.tolist(), first):
            tree = kept.get(source, 0) if source >= 0 else 0
            if source in split:
                mine, theirs = v[f[n]], part['v'][part['f'][source]]
                by = next((k for k in range(3) if np.abs(mine - np.roll(theirs, -k, 0)).max() < 1e-4), None)
                if by is None:
                    redo.append((n, source))
                    continue
                tree = turn_tree(tree, by)
            if tree := plain(tree, base) if base else tree: trees[n] = tree
        if redo:
            faces, sources = np.array(redo).T
            paint = Paint({s: kept[s] for s in set(sources.tolist())})
            roots, theirs = np.array([paint.root[s] for s in sources.tolist()]), part['v'][part['f'][sources]]
            found = repaint(v[f[faces]], lambda own, points: paint.at(roots[own], weights_in(points, theirs[own])))
            for n, tree in zip(faces.tolist(), found):
                if tree := plain(tree, base) if base else tree: trees[n] = tree
    return trees


# ---- solids ------------------------------------------------------------------------------------

def joined(v, tolerance=0.0):
    """Corner numbers after merging corners in the same place."""
    grid = np.round(v / tolerance).astype(np.int64) if tolerance else v + 0.0
    return np.unique(grid, axis=0, return_index=True, return_inverse=True)[1:]


def manifold(v, f):
    number = m3.Manifold.reserve_ids(1)
    f = np.ascontiguousarray(f, np.uint64)
    mesh = m3.Mesh64(vert_properties=np.ascontiguousarray(v, np.float64), tri_verts=f, run_index=np.array([0, f.size], np.uint64),
                     run_original_id=np.array([number], np.uint32), face_id=np.arange(len(f), dtype=np.uint64))
    return m3.Manifold(mesh), number


def edges_of(f):
    return np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]])


def unpaired(f, count):
    """Edges that have no face on their other side, in the direction of the face they belong to."""
    e = edges_of(f)
    keys, back = e[:, 0] * count + e[:, 1], e[:, 1] * count + e[:, 0]
    values, times = np.unique(keys, return_counts=True)
    at = np.searchsorted(values, back)
    other = np.where((at < len(values)) & (values[np.minimum(at, len(values) - 1)] == back), times[np.minimum(at, len(values) - 1)], 0)
    mine = times[np.searchsorted(values, keys)]
    return e[mine > other]


def same_way_round(f, count):
    """Turn faces so neighbours agree on which side is out."""
    e = np.sort(edges_of(f), axis=1)
    keys, owner = e[:, 0] * count + e[:, 1], np.tile(np.arange(len(f)), 3)
    order = np.argsort(keys, kind='stable')
    keys, owner = keys[order], owner[order]
    values, start, times = np.unique(keys, return_index=True, return_counts=True)
    near = [[] for _ in range(len(f))]
    for s in start[times == 2].tolist():
        a, b = int(owner[s]), int(owner[s + 1])
        near[a].append(b)
        near[b].append(a)
    f, seen = f.copy(), np.zeros(len(f), bool)
    for seed in range(len(f)):
        if seen[seed]: continue
        seen[seed], stack = True, [seed]
        while stack:
            face = stack.pop()
            a = f[face]
            mine = {(int(a[0]), int(a[1])), (int(a[1]), int(a[2])), (int(a[2]), int(a[0]))}
            for other in near[face]:
                if seen[other]: continue
                b = f[other]
                if mine & {(int(b[0]), int(b[1])), (int(b[1]), int(b[2])), (int(b[2]), int(b[0]))}: f[other] = b[::-1]
                seen[other] = True
                stack.append(other)
    return f


def fill_holes(v, f):
    """Close every open loop. Returns (corners, faces); the new faces come last."""
    open_ = unpaired(f, len(v))
    after = {}
    for a, b in open_.tolist(): after.setdefault(a, []).append(b)
    extra_v, extra_f = [], []
    while after:
        first = next(iter(after))
        loop, at, place = [first], first, {first: 0}
        while True:
            row = after.get(at)
            if not row: break
            to = row.pop()
            if not row: del after[at]
            if to in place:  # a closed loop; whatever led up to it stays open for another round
                ring = loop[place[to]:]
                for lost in loop[:place[to]]: after.setdefault(lost, []).append(loop[loop.index(lost) + 1])
                if len(ring) > 2:
                    points = v[ring]
                    middle = points.mean(0)
                    _, _, axes = np.linalg.svd(points - middle, full_matrices=False)
                    normal = np.cross(points - middle, np.roll(points, -1, 0) - middle).sum(0)
                    x, y = axes[0], axes[1]
                    if np.dot(np.cross(x, y), normal) < 0: y = -y
                    flat = np.stack([(points - middle) @ x, (points - middle) @ y], 1)
                    try: faces = np.asarray(m3.triangulate([flat]), np.int64)
                    except Exception: faces = np.empty((0, 3), np.int64)
                    ring = np.array(ring)
                    if len(faces) == len(ring) - 2: extra_f.append(ring[faces][:, ::-1])
                    else:
                        centre = len(v) + len(extra_v)
                        extra_v.append(middle)
                        extra_f.append(np.stack([np.roll(ring, -1), ring, np.full(len(ring), centre)], 1))
                break
            place[to] = len(loop)
            loop.append(to)
            at = to
    if not extra_f: return v, f
    return np.concatenate([v, np.array(extra_v).reshape(-1, 3)]), np.concatenate([f, *extra_f])


def solid_volume(v, f):
    a, b, c = (v - v.mean(0))[f].transpose(1, 0, 2)
    return float(np.einsum('ij,ij->i', a, np.cross(b, c)).sum() / 6)


def mend(v, f):
    """Make a closed solid of any triangles: (corners, faces, the old face of each or -1, what was wrong)."""
    size = max(float(np.ptp(v, 0).max()), 1e-6)
    for tolerance in (0.0, size * 1e-6, size * 1e-5, size * 1e-4):
        first, inverse = joined(v, tolerance)
        w, g, origin = v[first], inverse.reshape(-1)[f], np.arange(len(f))
        keep = meshes.valid_faces(g)
        rows = np.sort(g, axis=1)
        unique = np.zeros(len(g), bool)
        unique[np.unique(rows, axis=0, return_index=True)[1]] = True
        keep &= unique
        g, origin = g[keep], origin[keep]
        if len(g) < 4: continue
        notes = {'removed': int(len(f) - len(g)), 'turned': 0, 'holes': 0}
        e = edges_of(g)
        if len(np.unique(e[:, 0] * len(w) + e[:, 1])) < len(e) and len(g) <= 600_000:
            turned = same_way_round(g, len(w))
            notes['turned'] = int((turned != g).any(1).sum())
            g = turned
        w, closed = fill_holes(w, g)
        notes['holes'] = len(closed) - len(g)
        origin = np.concatenate([origin, np.full(len(closed) - len(g), -1)])
        if solid_volume(w, closed) < 0: closed = closed[:, ::-1]
        try: solid, _ = manifold(w, closed)
        except m3.ManifoldError: continue
        if solid.num_tri(): return w, closed, origin, notes
    raise ModelError('This model has holes or crossing surfaces that could not be repaired here. Repair it in a CAD program first.')


class Bench:
    """The solids of one edit, and which part each triangle of a result belongs to."""
    def __init__(self):
        self.made, self.sources = {}, {}

    def solid(self, part, tool=False):
        """A part as a Manifold solid, repaired if needed. tool: its faces take the colour of what it cuts."""
        known = id(part), tool
        if known not in self.made:
            try: solid, number = manifold(part['v'], part['f'])
            except m3.ManifoldError: solid = None
            origin = np.arange(len(part['f']))
            if solid is None or not solid.num_tri():
                v, f, origin, _ = mend(part['v'], part['f'])
                solid, number = manifold(v, f)
            if solid.volume() < 0: solid, number = manifold(part['v'], part['f'][:, ::-1])
            self.sources[number] = part, origin, tool
            self.made[known] = solid
        return self.made[known]

    def part(self, solid, like, **values):
        """A result as a part that takes its name, colour and settings from `like`; None when nothing is left."""
        if solid.is_empty() or solid.num_tri() < 4: return None
        mesh = solid.to_mesh64()
        v, f = np.asarray(mesh.vert_properties)[:, :3].astype(np.float64), np.asarray(mesh.tri_verts).astype(np.int64)
        runs, ids, faces = np.asarray(mesh.run_index) // 3, np.asarray(mesh.run_original_id), np.asarray(mesh.face_id).astype(np.int64)
        rows = []
        for n, number in enumerate(ids.tolist()):
            first, last = int(runs[n]), int(runs[n + 1])
            part, origin, tool = self.sources.get(number, (None, None, True))
            rows.append((first, last, part, origin[faces[first:last]] if part is not None and not tool else None, tool))
        result = {**like, **values, 'v': v, 'f': f}
        for field in FIELDS: result[field] = inherit(v, f, rows, result['color'], field) if result['subtype'] == SOLID else {}
        return result


def combined(solids):
    return solids[0] if len(solids) == 1 else m3.Manifold.batch_boolean(solids, m3.OpType.Add)


def body(bench, obj, tool=False):
    """Everything that would be printed of an object: its solid parts without the negative ones."""
    solid = combined([bench.solid(p, tool) for p in obj['parts'] if p['subtype'] == SOLID])
    holes = [bench.solid(p, True) for p in obj['parts'] if p['subtype'] == 'negative_part']
    return solid - combined(holes) if holes else solid


def parts_of(obj, kind=SOLID):
    return [p for p in obj['parts'] if p['subtype'] == kind]


def bounds(parts):
    points = np.concatenate([p['v'] for p in parts])
    return points.min(0), points.max(0)


def frame(row):
    """Rows of a right-handed set of axes, checked and straightened: (along, up, out)."""
    u, n = np.array(row[0], float), np.array(row[2], float)
    if min(np.linalg.norm(u), np.linalg.norm(n)) < 1e-6: raise ModelError('This direction cannot be used')
    n /= np.linalg.norm(n)
    u -= n * (u @ n)
    if np.linalg.norm(u) < 1e-6: raise ModelError('This direction cannot be used')
    u /= np.linalg.norm(u)
    return np.array([u, np.cross(n, u), n])


def put(solid, axes, at):
    """Move a solid from its own axes to these ones."""
    return solid.transform(np.column_stack([np.asarray(axes).T, np.asarray(at, float)]))


# ---- shapes ------------------------------------------------------------------------------------

def segments(radius):
    """Enough sides for a round shape to look round when printed."""
    return int(min(256, max(32, math.ceil(math.pi / math.acos(1 - min(0.5, 0.01 / max(radius, 0.02)))) // 4 * 4)))


def text_shape(work, spec, until):
    size, rows = float(spec['size']), str(spec['text']).split('\n')
    quote = lambda s: json.dumps(s, ensure_ascii=False)
    lines = ''.join('translate([0,%f]) text(%s, size=%f, font=%s, halign="%s", valign="baseline", spacing=%f, $fn=48);' % (
        -i * size * 1.6 * spec.get('leading', 1), quote(row), size, quote(spec.get('font') or 'Kanit'), spec.get('align', 'center'), spec.get('spacing', 1)) for i, row in enumerate(rows) if row.strip())
    grow = float(spec.get('bold') or 0)
    flat = 'offset(r=%f) { %s }' % (grow, lines) if grow else 'union() { %s }' % lines
    if spec.get('slant'): flat = 'multmatrix([[1,%f,0,0],[0,1,0,0],[0,0,1,0],[0,0,0,1]]) %s' % (math.tan(math.radians(spec['slant'])), flat)
    return extruded(work, 'linear_extrude(height=%f) %s' % (spec['depth'], flat), until, 'This text has no shape in this font. Try another font.')


def svg_shape(work, spec, until):
    (work / 'drawing.svg').write_text(spec['svg'], encoding='utf-8')
    return extruded(work, 'linear_extrude(height=%f) resize([%f,0],auto=true) import("drawing.svg");' % (spec['depth'], spec['width']), until,
                    'This SVG has no filled shapes. Turn text and lines into paths first.')


def extruded(work, source, until, empty):
    target, code, text = scad.run_model(work, source.encode(), 'shape', 'stl', [], until)
    if target is None: raise ModelError(empty if 'object is empty' in text else scad.explain(text, code))
    v, f = meshes.read_stl(target)
    if not len(f): raise ModelError(empty)
    v = v.astype(np.float64)
    v[:, :2] -= (v[:, :2].min(0) + v[:, :2].max(0)) / 2
    return v, f.astype(np.int64)


def shape(work, spec, until):
    """A new solid standing on z = 0 around the origin: (corners, faces)."""
    kind, g = spec['kind'], lambda name: float(spec[name])
    if kind == 'text': return text_shape(work, spec, until)
    if kind == 'svg': return svg_shape(work, spec, until)
    if kind == 'cube': solid = m3.Manifold.cube((g('x'), g('y'), g('z')), True).translate((0, 0, g('z') / 2))
    elif kind in ('cylinder', 'disc'): solid = m3.Manifold.cylinder(g('z'), g('d') / 2, g('d') / 2, segments(g('d') / 2))
    elif kind == 'cone': solid = m3.Manifold.cylinder(g('z'), g('d') / 2, g('top') / 2, segments(g('d') / 2))
    elif kind == 'prism': solid = m3.Manifold.cylinder(g('z'), g('d') / 2, g('d') / 2, int(spec['sides']))
    elif kind == 'sphere': solid = m3.Manifold.sphere(g('d') / 2, min(128, segments(g('d') / 2))).translate((0, 0, g('d') / 2))
    elif kind == 'torus':
        tube, ring = g('tube') / 2, g('d') / 2 - g('tube') / 2
        if ring <= tube * 0.02: raise ModelError('The ring must be wider than twice its thickness')
        solid = m3.CrossSection.circle(tube, min(64, segments(tube))).translate((ring, 0)).revolve(segments(g('d') / 2)).translate((0, 0, tube))
    else: raise ModelError('Unknown shape')
    mesh = solid.to_mesh64()
    return np.asarray(mesh.vert_properties)[:, :3].astype(np.float64), np.asarray(mesh.tri_verts).astype(np.int64)


def follow_surface(bench, obj, v, f, axes, at, sink):
    """Bend a flat shape onto the surface it was placed on. sink: how deep its back goes."""
    solid = body(bench, obj)
    mesh = manifold(v, f)[0].refine_to_length(max(0.6, float(np.ptp(v[:, :2], 0).max()) / 120)).to_mesh64()
    v, f = np.asarray(mesh.vert_properties)[:, :3].astype(np.float64), np.asarray(mesh.tri_verts).astype(np.int64)
    reach = float(np.linalg.norm(np.ptp(v, 0))) + 10
    flat, back = np.unique(v[:, :2].round(5), axis=0, return_inverse=True)
    depth = np.full(len(flat), np.nan)
    for n, (x, y) in enumerate(flat.tolist()):
        point = np.asarray(at) + axes[0] * x + axes[1] * y
        hits = solid.ray_cast(tuple(point + axes[2] * reach), tuple(point - axes[2] * reach))
        if hits:
            # The layer nearest to the surface that was clicked, not whatever stands in front of it.
            heights = [reach - 2 * reach * h.distance for h in hits]
            depth[n] = heights[0] if len(heights) < 3 else min(heights[::2], key=abs)
    good = ~np.isnan(depth)
    if not good.any(): raise ModelError('There is no surface under this shape')
    if not good.all():
        lost = np.flatnonzero(~good)
        for part in np.array_split(lost, max(1, len(lost) // 500)):
            depth[part] = depth[good][((flat[part][:, None] - flat[good][None]) ** 2).sum(2).argmin(1)]
    return np.column_stack([v[:, :2], v[:, 2] + depth[back.reshape(-1)]]), f


# ---- operations --------------------------------------------------------------------------------

def new_part(name, v, f, color, subtype=SOLID, settings=None):
    return {'name': name[:80], 'subtype': subtype, 'color': color if subtype in (SOLID, 'modifier_part') else 0, 'settings': settings or {}, 'v': v, 'f': f, 'trees': {}}


def connector_solid(row, tolerance, deep, style):
    """A connector standing on the cut, a hair below it so it fuses with the part."""
    r, h, low = row['size'] / 2 + tolerance, row['depth'] + deep, 0.01
    sides = {'circle': 64, 'triangle': 3, 'square': 4, 'hexagon': 6}[row['shape']]
    if sides < 64: r /= math.cos(math.pi / sides)  # the size of a shape with corners is measured across its flats
    if style == 'snap':
        bulge = r * 1.12
        outline = m3.CrossSection.even_odd([np.array([(0, -low), (r, -low), (r, h * .5), (bulge, h * .72), (r * .82, h), (0, h)])])
        return outline.revolve(64)
    solid = m3.Manifold.cylinder(h + low, r, r * (0.7 if row['style'] == 'frustum' else 1), sides).translate((0, 0, -low))
    return solid.rotate((0, 0, math.degrees(math.pi / sides) + row.get('angle', 0))) if sides < 64 else solid


def cut(bench, objects, job, **_):
    spec, obj = job, objects[0]
    axes, at = frame(spec['axes']), np.array(spec['at'], float)
    out, keep, results = axes[2], spec['keep'], []
    reach = float(np.linalg.norm(np.subtract(*bounds(obj['parts'])[::-1]))) * 2 + 50
    groove = spec.get('groove')
    upper, lower = [], []
    if groove:
        depth, half, flap, taper = groove['depth'], groove['width'] / 2, math.radians(groove['flap']), math.tan(math.radians(groove['angle']))
        along = np.concatenate([(p['v'] - at) @ axes[1] for p in obj['parts']])
        near, far = float(along.min()) - 1, float(along.max()) + 1
        across, deep = (np.concatenate([(p['v'] - at) @ axis for p in obj['parts'] if p['subtype'] == SOLID]) for axis in (axes[0], out))
        widest = half + (far - near) / 2 * taper + depth / math.tan(flap)
        if float(across.min()) > -widest - .4 or float(across.max()) < widest + .4: raise ModelError('This groove is wider than the model. Make it narrower.')
        if float(deep.min()) > -depth - .4: raise ModelError('This groove is deeper than the lower part. Make it less deep, or move the plane up.')

        def key(gap, deep):
            """The tongue below the cut: wider at the bottom, and along its length when it has a taper."""
            points = []
            for y in (near, far):
                top = half + (y - (near + far) / 2) * taper - gap
                wide = top + depth / math.tan(flap)
                if top < 0.1: raise ModelError('This groove is too narrow for its angle')
                points += [(-top, y, 0.01), (top, y, 0.01), (-wide, y, -depth + deep), (wide, y, -depth + deep)]
            return m3.Manifold.hull_points(np.array(points))
        block = m3.Manifold.cube((2 * reach, 2 * reach, reach), True).translate((0, 0, reach / 2))
        tongue, slot = put(block + key(groove['gap'], groove['deep_gap']), axes, at), put(block + key(0, 0), axes, at)
    for part in obj['parts']:
        solid = bench.solid(part)
        above, below = (solid ^ tongue, solid - slot) if groove else solid.split_by_plane(tuple(out), float(out @ at))
        for pieces, piece in ((upper, above), (lower, below)):
            if piece.volume() > .01 and (made := bench.part(piece, part)): pieces.append([made, piece])
    solids = lambda pieces: [p for p in pieces if p[0]['subtype'] == SOLID]
    if not solids(upper) or not solids(lower): raise ModelError('The cut does not go through the model. Move the plane into it.')
    pins, holes, model = [], [], None
    for number, row in enumerate(spec.get('connectors') or [], 1):
        where = np.array(row['at'], float)
        where = where - out * (out @ (where - at))
        home = {}
        for name, pieces, side in (('upper', upper, 1), ('lower', lower, -1)):
            inside = [p for p in solids(pieces) if p[1].winding_number(np.array([where + out * side * 0.05]))[0] > 0]
            if not inside and any(other.winding_number(np.array([where + out * side * 0.05]))[0] > 0 for _, other in holes): raise ModelError('Connector %d is too close to another one.' % number)
            if not inside: raise ModelError('Connector %d is not on the cut surface. Move or remove it.' % number)
            home[name] = inside[0]
        kind, gap, deep = row['type'], row['gap'] / 2, row['deep_gap']
        style = 'snap' if kind == 'snap' else 'plain'
        hole, peg = connector_solid(row, gap, deep, style), connector_solid(row, 0, 0, style)
        if kind == 'snap':
            slit = max(0.4, row['size'] * .22)
            peg = peg - m3.Manifold.cube((slit, row['size'] * 2, row['depth']), True).translate((0, 0, row['depth'] * .65))
        if model is None: model = body(bench, obj)
        for pieces, side in ((upper, 1), *(((lower, -1),) if kind == 'dowel' else ())):
            turned = put(hole, np.array([axes[0], axes[1] * side, out * side]), where)
            if (turned - model).volume() > turned.volume() * .002: raise ModelError('Connector %d does not fit inside the model. Move it, or make it smaller or less deep.' % number)
            if any(n != number and (turned ^ other).volume() > 1e-3 for n, other in holes): raise ModelError('Connector %d is too close to another one.' % number)
            holes.append((number, turned))
            for piece in solids(pieces): piece[1] = piece[1] - turned
        if kind != 'dowel':  # the pin itself needs something to stand on
            foot, _ = put(connector_solid(row, 0, 0, 'plain'), np.array([axes[0], -axes[1], -out]), where).split_by_plane(tuple(out), float(out @ where) - .3)
            if (foot - model).volume() > foot.volume() * .02: raise ModelError('Connector %d has nothing to stand on here. Move it.' % number)
        if kind == 'dowel':
            whole = peg + peg.mirror((0, 0, 1))
            mesh = whole.to_mesh64()
            v = np.asarray(mesh.vert_properties)[:, :3].astype(np.float64)
            pins.append({'name': '%s · dowel %d' % (obj['name'][:60], number), 'parts': [new_part('Dowel', v - [0, 0, v[:, 2].min()], np.asarray(mesh.tri_verts).astype(np.int64), home['lower'][0]['color'])], 'role': 'dowel'})
        else: home['lower'][1] = home['lower'][1] + put(peg, axes, where)
    finish = lambda pieces: [made for old, solid in pieces if (made := bench.part(solid, old))]
    if spec.get('connectors'): upper, lower = finish(upper), finish(lower)
    else: upper, lower = [p[0] for p in upper], [p[0] for p in lower]
    if spec.get('as_parts'):
        for name, parts in (('upper', upper), ('lower', lower)):
            for p in parts: p['name'] = '%s · %s' % (p['name'][:70], name)
        return [{'name': obj['name'], 'parts': upper + lower}, *pins]
    for name, parts, down in (('upper', upper, -out), ('lower', lower, out)):
        if not keep.get(name): continue
        mode = (spec.get('place') or {}).get(name, 'keep')
        if mode == 'cut': spin = facing(down)
        elif mode == 'flip': spin = np.diag([1.0, -1.0, -1.0])
        else: spin = None
        if spin is not None:
            for p in parts: p['v'] = p['v'] @ spin
        results.append({'name': '%s · %s' % (obj['name'][:70], name), 'parts': parts, 'role': name})
    if not results: raise ModelError('Keep at least one of the two parts')
    return results + pins


def facing(direction):
    """Rotation, for row vectors, that turns a direction to point at the plate."""
    d, down = np.asarray(direction, float) / np.linalg.norm(direction), np.array([0, 0, -1.0])
    axis, cosine = np.cross(d, down), float(d @ down)
    if cosine > 1 - 1e-12: return np.eye(3)
    if cosine < -1 + 1e-12: return np.diag([1.0, -1.0, -1.0])
    x, y, z = axis
    k = np.array([[0, -z, y], [z, 0, -x], [-y, x, 0]])
    return (np.eye(3) + k + k @ k / (1 + cosine)).T


def boolean(bench, objects, job, **_):
    first, others = objects[0], objects[1:]
    if not others: raise ModelError('Select two or more models')
    kind = job['mode']
    solid = body(bench, first)
    if kind == 'union': solid = combined([solid, *(body(bench, o) for o in others)])
    elif kind == 'difference': solid = solid - combined([body(bench, o, True) for o in others])
    else:
        for other in others: solid = solid ^ body(bench, other, True)
    part = bench.part(solid, parts_of(first)[0], name=first['name'])
    if part is None: raise ModelError('Nothing is left of the model. ' + ('The models do not overlap.' if kind == 'intersection' else 'The other model covers it completely.'))
    extra = [p for o in (objects if kind == 'union' else [first]) for p in o['parts'] if p['subtype'] not in (SOLID, 'negative_part')]
    return [{'name': first['name'], 'parts': [part, *extra]}]


def join(bench, objects, job, **_):
    """Turn the parts of an object into one solid and apply its negative parts."""
    obj = objects[0]
    part = bench.part(body(bench, obj), parts_of(obj)[0], name=obj['name'])
    if part is None: raise ModelError('The negative parts leave nothing of this model')
    return [{'name': obj['name'], 'parts': [part, *(p for p in obj['parts'] if p['subtype'] not in (SOLID, 'negative_part'))]}]


def pieces(part):
    """The separate bodies of a part as lists of faces; a hollow stays with the body around it."""
    _, corner = joined(part['v'])
    corner = corner.reshape(-1)
    f = corner[part['f']]
    label = np.arange(corner.max() + 1)
    while True:
        low = label[f].min(1)
        new = label.copy()
        for k in range(3): np.minimum.at(new, f[:, k], low)
        new = new[new]
        if (new == label).all(): break
        label = new
    names, group = np.unique(label[f[:, 0]], return_inverse=True)
    if len(names) < 2: return [np.arange(len(f))]
    order = np.argsort(group, kind='stable')
    groups = np.split(order, np.cumsum(np.bincount(group))[:-1])
    if len(groups) > 5000: raise ModelError('This model falls apart into %d pieces. Repair it first.' % len(groups))
    shells = [(g, solid_volume(part['v'], part['f'][g]), part['v'][part['f'][g]].reshape(-1, 3)) for g in groups]
    shells = [(g, volume, p.min(0), p.max(0)) for g, volume, p in shells]
    sign = 1 if sum(s[1] for s in shells) >= 0 else -1
    outer = [[*s[:1], *s[2:]] for s in shells if s[1] * sign > 0] or [[*s[:1], *s[2:]] for s in shells]
    for g, volume, low, high in shells:
        if volume * sign > 0 or len(outer) == len(shells): continue
        around = [o for o in outer if (o[1] <= low + 1e-6).all() and (o[2] >= high - 1e-6).all()]
        home = min(around or outer, key=lambda o: np.prod(o[2] - o[1]))
        home[0] = np.concatenate([home[0], g])
    return [np.sort(o[0]) for o in sorted(outer, key=lambda o: -len(o[0]))]


def subset(part, faces, name):
    used, compact = np.unique(part['f'][faces], return_inverse=True)
    paint = {k: {n: part[k][face] for n, face in enumerate(faces.tolist()) if face in part[k]} if part.get(k) else {} for k in FIELDS}
    return {**part, 'name': name[:80], 'v': part['v'][used], 'f': compact.reshape(-1, 3), **paint}


def split(bench, objects, job, **_):
    obj = objects[0]
    solid, rest, found = parts_of(obj), [p for p in obj['parts'] if p['subtype'] != SOLID], []
    for part in solid:
        groups = pieces(part)
        if job['into'] == 'objects' and len(solid) > 1: groups = [np.arange(len(part['f']))]  # its parts come apart first
        found += [subset(part, g, part['name'] if len(groups) == 1 else '%s · %d' % (part['name'][:70], n)) for n, g in enumerate(groups, 1)]
    if len(found) < 2: raise ModelError('This model is one solid piece and cannot be split. Use Cut instead.')
    if len(found) > MAX_PIECES: raise ModelError('This model has %d separate pieces. Up to %d can be split.' % (len(found), MAX_PIECES))
    if job['into'] == 'parts': return [{'name': obj['name'], 'parts': found + rest}]
    results = [{'name': p['name'], 'parts': [p]} for p in found]
    centres = [np.mean(bounds(r['parts']), 0) for r in results]
    for part in rest:
        middle = np.mean(bounds([part]), 0)
        results[int(np.argmin([np.linalg.norm(c - middle) for c in centres]))]['parts'].append(part)
    return results


def assemble(bench, objects, job, **_):
    """Several objects become the parts of one. types: what each of them becomes."""
    if len(objects) < 2: raise ModelError('Select two or more models')
    types, parts = job.get('types') or [], []
    for n, obj in enumerate(objects):
        kind = types[n] if n < len(types) else SOLID
        for part in obj['parts']:
            name = obj['name'] if len(obj['parts']) == 1 else part['name']
            if part['subtype'] != SOLID or kind == SOLID: parts.append({**part, 'name': name})
            else: parts.append({**part, 'name': name, 'subtype': kind, 'color': 0, **{k: {} for k in FIELDS}})
    return [{'name': objects[0]['name'], 'parts': parts}]


def add(bench, objects, job, work=None, until=None, **_):
    """A new shape, alone or as a part of an object."""
    spec, subtype = job['shape'], job.get('subtype', SOLID)
    v, f = shape(work, spec, until)
    name = job.get('name') or 'Shape'
    if not objects:
        v[:, :2] += job['at'][:2]
        return [{'name': name, 'parts': [new_part(name, v, f, job['color'])]}]
    obj, axes, at, sink = objects[0], frame(job['axes']), np.array(job['at'], float), float(job.get('sink', 0))
    v = v - [0, 0, sink]
    if job.get('follow'): v, f = follow_surface(bench, obj, v, f, axes, at, sink)
    part = new_part(name, v @ axes + at, f, job.get('color') or 0, subtype, job.get('settings'))
    if subtype == SOLID and not part['color']: part['color'] = parts_of(obj)[0]['color']
    return [{'name': obj['name'], 'parts': [*obj['parts'], part]}]


def change(bench, objects, job, **_):
    """Edit the parts of an object: their kind, name, colour, settings and place, or remove them."""
    obj, parts = objects[0], []
    rows = {row['part']: row for row in job['parts']}
    for index, part in enumerate(obj['parts']):
        row = rows.get(index)
        if row is None:
            parts.append(part)
            continue
        if row.get('remove'): continue
        part = {**part, **{k: row[k] for k in ('name', 'settings') if k in row}}
        if 'subtype' in row and row['subtype'] != part['subtype']:
            part.update(subtype=row['subtype'], color=parts_of(obj)[0]['color'] if row['subtype'] == SOLID else 0, **{k: {} for k in FIELDS})
            if row['subtype'] not in (SOLID, 'modifier_part'): part['settings'] = {}
        if 'color' in row and part['subtype'] in (SOLID, 'modifier_part'): part['color'] = row['color']
        if 'matrix' in row:
            middle = np.mean(bounds([part]), 0)
            part['v'] = (part['v'] - middle) @ np.array(row['matrix'], float) + middle + np.array(row.get('move', (0, 0, 0)), float)
        elif 'move' in row: part['v'] = part['v'] + np.array(row['move'], float)
        parts.append(part)
    if not any(p['subtype'] == SOLID for p in parts): raise ModelError('A model needs at least one normal part')
    return [{'name': obj['name'], 'parts': parts}]


def nearest_paint(part, solid, v, f, field='trees'):
    """Paint of a simplified part, looked up on the surface it replaces."""
    corners = v[f]
    normal = np.cross(corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0])
    normal /= np.maximum(np.linalg.norm(normal, axis=1, keepdims=True), 1e-12)
    reach = float(np.ptp(v, 0).max()) * 0.02 + 0.5
    paint = Paint({face: part[field].get(face, 0) for face in range(len(part['f']))})

    def lookup(own, points):
        face, near = np.full(len(points), -1), np.zeros((len(points), 3))
        for n, (p, out) in enumerate(zip(points, normal[own])):
            hits = solid.ray_cast(tuple(p + out * reach), tuple(p - out * reach))
            if hits:
                best = min(hits, key=lambda h: abs(h.distance - 0.5))
                face[n], near[n] = best.face_id, best.position
        good, state = face >= 0, np.zeros(len(points), np.int64)
        if good.any(): state[good] = paint.at(np.array([paint.root[i] for i in face[good].tolist()]), weights_in(near[good], part['v'][part['f'][face[good]]]))
        return state
    return {n: t for n, t in enumerate(repaint(corners, lookup, coarse=4)) if t}


def simplify(bench, objects, job, **_):
    import fast_simplification
    obj, parts = objects[0], []
    for part in obj['parts']:
        first, inverse = joined(part['v'], 1e-5)
        f = inverse.reshape(-1)[part['f']]
        f = f[meshes.valid_faces(f)]
        target = max(20, int(round(len(f) * job['ratio'])))
        if part['subtype'] != SOLID or target >= len(f):
            parts.append(part)
            continue
        centre = part['v'].mean(0)
        v, g = fast_simplification.simplify(np.ascontiguousarray(part['v'][first] - centre, np.float64), np.ascontiguousarray(f, np.int32), target_count=target, agg=5.0)
        v, g = np.asarray(v, np.float64) + centre, np.asarray(g, np.int64)
        g = g[meshes.valid_faces(g)]
        if len(g) < 4: raise ModelError('Nothing would be left of this model. Keep more triangles.')
        made = {**part, 'v': v, 'f': g, **{k: {} for k in FIELDS}}
        if any(part.get(k) for k in FIELDS):
            try: solid, _ = manifold(part['v'], part['f'])
            except m3.ManifoldError: solid = None
            if solid is None: raise ModelError('The painting on this model cannot be kept. Repair it first, or erase the painting.')
            made.update((k, nearest_paint(part, solid, v, g, k)) for k in FIELDS if part.get(k))
        parts.append(made)
    return [{'name': obj['name'], 'parts': parts}]


def mirror(bench, objects, job, **_):
    results, axis = [], job['axis']
    for obj in objects:
        low, high = bounds(parts_of(obj))
        parts = []
        for part in obj['parts']:
            v = part['v'].copy()
            v[:, axis] = low[axis] + high[axis] - v[:, axis]
            parts.append({**part, 'v': v})
            turn_over(parts[-1])
        results.append({'name': obj['name'], 'parts': parts})
    return results


def repair(bench, objects, job, report=None, **_):
    results, total = [], {'removed': 0, 'turned': 0, 'holes': 0}
    for obj in objects:
        parts = []
        for part in obj['parts']:
            try: whole, _ = manifold(part['v'], part['f'])
            except m3.ManifoldError: whole = None
            if whole is not None and whole.num_tri() and whole.volume() > 0 and not len(unpaired(part['f'].astype(np.int64), len(part['v']))):
                parts.append(part)
                continue
            v, f, origin, notes = mend(part['v'], part['f'])
            for k in total: total[k] += notes[k]
            paint = {k: {} for k in FIELDS}
            for field in FIELDS:
                if not part.get(field): continue
                for n, old in enumerate(origin.tolist()):
                    if old < 0 or old not in part[field]: continue
                    mine, theirs, tree = v[f[n]], part['v'][part['f'][old]], part[field][old]
                    by = next((k for k in range(3) if np.abs(mine - np.roll(theirs, -k, 0)).max() < 1e-2), None)
                    if by is not None or not isinstance(tree, tuple): paint[field][n] = turn_tree(tree, by or 0)
            parts.append({**part, 'v': v, 'f': f, **paint})
        results.append({'name': obj['name'], 'parts': parts})
    report.update(total)
    return results


OPERATIONS = {'cut': cut, 'boolean': boolean, 'join': join, 'split': split, 'assemble': assemble, 'add': add, 'parts': change, 'simplify': simplify, 'mirror': mirror, 'repair': repair}


def run(job, objects, work):
    """Do one edit. Returns (new objects in plate coordinates, notes for the page)."""
    report = {}
    try: results = OPERATIONS[job['op']](Bench(), objects, job, work=work, until=time.monotonic() + scad.SECONDS, report=report)
    except m3.ManifoldError as error: raise ModelError('The solid geometry failed: %s' % error) from None
    for obj in results: obj['parts'] = [p for p in map(tidy, obj['parts']) if p]
    if not results or not all(any(p['subtype'] == SOLID for p in o['parts']) for o in results): raise ModelError('Nothing would be left of this model')
    return results, report


def tidy(part):
    """Corners as they are stored, without faces that collapse at that precision."""
    v = part['v'].astype(np.float32)
    if not np.isfinite(v).all(): raise ModelError('This model has invalid coordinates')
    first, inverse = joined(v)
    f = inverse.reshape(-1)[part['f']]
    keep = meshes.valid_faces(f)
    paint = {k: part.get(k) or {} for k in FIELDS}
    if not keep.all():
        place = np.cumsum(keep) - 1
        paint = {k: {int(place[n]): t for n, t in trees.items() if keep[n]} for k, trees in paint.items()}
    return {**part, 'v': v[first], 'f': f[keep].astype(np.uint32), **paint} if keep.any() else None


# ---- files -------------------------------------------------------------------------------------

def save_made(path, objects):
    arrays, rows, number = {}, [], 0
    for obj in objects:
        row = {'name': obj['name'][:80], 'parts': []}
        for part in obj['parts']:
            arrays['v%d' % number], arrays['f%d' % number] = part['v'], part['f']
            row['parts'].append({'name': part['name'], 'color': part['color'], 'subtype': part['subtype'], 'settings': part.get('settings') or {}})
            number += 1
        rows.append(row)
    with path.with_suffix('.tmp').open('wb') as target: np.savez(target, about=np.frombuffer(json.dumps(rows).encode(), np.uint8), **arrays)
    path.with_suffix('.tmp').replace(path)


def read_made(path):
    """Objects an edit made. Their colours are project colours already."""
    objects, number = [], 0
    with np.load(path, allow_pickle=False) as data:
        for row in json.loads(bytes(data['about'])):
            parts = []
            for part in row['parts']:
                parts.append({**part, 'v': data['v%d' % number], 'f': data['f%d' % number], 'paint': {}})
                number += 1
            objects.append({'name': row['name'], 'plate': 1, 'printable': True, 'parts': parts})
    return objects


def painting(parts, field='trees'):
    """Painted colours, supports or seams in the form the page saves them, or None: (painting, every state used)."""
    if not any(p.get(field) for p in parts): return None
    states = set()
    for part in parts:
        seen = {}
        for tree in part.get(field, {}).values(): seen[id(tree)] = tree
        for tree in seen.values(): states |= meshes.tree_states(tree)
    palette = sorted(states - {0})
    if len(palette) > 32: raise ModelError('This model uses more than 32 colors')
    place, rows = {c: n for n, c in enumerate(palette, 1)}, {}
    for index, part in enumerate(parts):
        if part['subtype'] != SOLID or not part.get(field): continue
        runs, trees, codes = [], {}, {}
        for face, tree in sorted(part[field].items()):
            if isinstance(tree, tuple):
                if id(tree) not in codes: codes[id(tree)] = meshes.encode_paint(meshes.map_tree(tree, place))
                trees[str(face)] = codes[id(tree)]
            elif runs and runs[-3] + runs[-2] == face and runs[-1] == place[tree]: runs[-2] += 1
            else: runs += [face, 1, place[tree]]
        rows[str(index)] = {'runs': runs, 'trees': trees}
    return {'palette': palette, 'parts': rows}, sorted({*palette, *(p['color'] for p in parts if p['subtype'] == SOLID and field == 'trees')})
