"""Modelling tools. Needs the slicer container's libraries: see "Development and validation" in the README. Elsewhere these tests are skipped."""
import json, pathlib, sys, tempfile, unittest, zipfile
sys.path.insert(0, str(pathlib.Path(__file__).parent / 'slicer'))
try:
    import numpy as np
    import manifold3d, solids, meshes
except ImportError: solids = None

FLAT = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
PIN = {'type': 'plug', 'shape': 'circle', 'style': 'prism', 'size': 6, 'depth': 4, 'gap': .2, 'deep_gap': .2, 'at': [8, 8, 10]}


@unittest.skipUnless(solids, 'needs numpy and manifold3d')
class SolidTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(); self.addCleanup(temporary.cleanup)
        self.work = pathlib.Path(temporary.name)

    def box(self, x, y, z, at=(0, 0, 0), color=1, subtype='normal_part', trees=None):
        v, f = solids.shape(self.work, {'kind': 'cube', 'x': x, 'y': y, 'z': z}, None)
        return {'name': 'box', 'subtype': subtype, 'color': color, 'settings': {}, 'v': v + np.array(at, float), 'f': f, 'trees': trees or {}}

    def run_tool(self, job, *models):
        result, notes = solids.run(job, [{'name': 'model', 'parts': list(parts)} for parts in models], self.work)
        for model in result:
            for p in model['parts']: self.assertEqual(len(solids.unpaired(p['f'].astype(np.int64), len(p['v']))), 0, 'open edges')
        return result, notes

    def cut(self, *parts, **changes): return self.run_tool({'op': 'cut', 'axes': FLAT, 'at': [0, 0, 10], 'keep': {'upper': True, 'lower': True}, **changes}, parts)[0]

    def volume(self, model): return sum(solids.solid_volume(p['v'].astype(float), p['f'].astype(int)) for p in model['parts'] if p['subtype'] == 'normal_part')

    def painted(self, *models, field='trees'):
        """Painted area per colour."""
        out = {}
        for p in (p for m in models for p in m['parts']):
            for n, f in enumerate(p['f']):
                t = p['v'].astype(float)[f]; area = np.linalg.norm(np.cross(t[1] - t[0], t[2] - t[0])) / 2
                for color, b in meshes.leaf_pattern((p.get(field) or {}).get(n, 0)):
                    if color: out[color] = out.get(color, 0) + area * np.linalg.norm(np.cross(b[1] - b[0], b[2] - b[0])) / 3 ** .5
        return out

    def test_cut(self):
        upper, lower = self.cut(self.box(40, 40, 20))[:2]
        self.assertAlmostEqual(self.volume(upper), 16000, delta=1); self.assertAlmostEqual(self.volume(lower), 16000, delta=1)
        whole = self.cut(self.box(40, 40, 20), as_parts=True)
        self.assertEqual([len(m['parts']) for m in whole], [2])
        with self.assertRaises(meshes.ModelError): self.cut(self.box(40, 40, 20), at=[0, 0, 50])

    def test_connectors(self):
        pin = np.pi * 9 * 4
        upper, lower = self.cut(self.box(40, 40, 20), connectors=[PIN])[:2]
        self.assertAlmostEqual(self.volume(lower), 16000 + pin, delta=5); self.assertLess(self.volume(upper), 16000 - pin)
        self.assertEqual(len(self.cut(self.box(40, 40, 20), connectors=[{**PIN, 'type': 'dowel'}])), 3)
        self.assertEqual(len(self.cut(self.box(40, 40, 20), connectors=[{**PIN, 'type': 'snap'}])), 2)
        with self.assertRaises(meshes.ModelError): self.cut(self.box(40, 40, 20), connectors=[{**PIN, 'at': [30, 8, 10]}])

    def test_connectors_that_do_not_fit(self):
        for change, text in (({'at': [18, 8, 10]}, 'does not fit'), ({'depth': 12}, 'does not fit')):
            with self.subTest(change), self.assertRaisesRegex(meshes.ModelError, text): self.cut(self.box(40, 40, 20), connectors=[{**PIN, **change}])
        hollow = self.box(12, 12, 9, at=(8, 8, 0), subtype='negative_part')  # right up to the cut, and a pin would stand on nothing
        hollow['v'][:, 2] += .9
        with self.assertRaisesRegex(meshes.ModelError, 'stand on'): self.cut(self.box(40, 40, 20), hollow, connectors=[PIN])
        with self.assertRaisesRegex(meshes.ModelError, 'too close'): self.cut(self.box(40, 40, 20), connectors=[PIN, {**PIN, 'at': [10, 8, 10]}])
        for change, text in (({'width': 45}, 'wider'), ({'depth': 13}, 'deeper')):
            with self.subTest(change), self.assertRaisesRegex(meshes.ModelError, text):
                self.cut(self.box(40, 40, 20), at=[0, 0, 12], groove={'depth': 5, 'width': 12, 'flap': 60, 'angle': 0, 'gap': .1, 'deep_gap': .1, **change})

    def test_repair_leaves_a_sound_model_alone(self):
        # Two boxes that share an edge: fine as they are, and not something to weld together.
        a, b = self.box(10, 10, 10), self.box(10, 10, 10, at=(10, 10, 0))
        a.update(v=np.concatenate([a['v'], b['v']]), f=np.concatenate([a['f'], b['f'] + len(a['v'])]))
        result, notes = self.run_tool({'op': 'repair'}, [a])
        self.assertEqual(notes, {'removed': 0, 'turned': 0, 'holes': 0}); self.assertAlmostEqual(self.volume(result[0]), 2000, delta=.1)

    def test_layer_heights_of_height_ranges(self):
        def band(low, high, height): return {**self.box(50, 50, high - low, at=(0, 0, low), subtype='modifier_part'), 'settings': {'layer_height': height}}
        rows = lambda *bands: meshes.height_ranges([(p, p['v']) for p in (self.box(40, 40, 20), *bands)], 0, 20)
        self.assertEqual(rows(), []); self.assertEqual(rows(band(5, 10, '0.1')), [(5, 10, '0.1')])
        self.assertEqual(rows(band(15, 30, '0.1')), [(15, 20, '0.1')])
        self.assertEqual(rows(band(2, 12, '0.1'), band(5, 8, '0.3')), [(2, 5, '0.1'), (5, 8, '0.3'), (8, 12, '0.1')])

    def test_dovetail(self):
        parts = self.cut(self.box(40, 40, 20), at=[0, 0, 12], groove={'depth': 5, 'width': 12, 'flap': 60, 'angle': 5, 'gap': .1, 'deep_gap': .1})
        self.assertAlmostEqual(sum(map(self.volume, parts)), 32000, delta=250)

    def test_paint_survives(self):
        trees = {0: 2, 1: 2, 4: (3, 0, [3, 0, 2, 0]), 7: (1, 1, [3, 0])}; model = {'parts': [self.box(40, 40, 20, trees=trees)]}; before = self.painted(model)
        self.assertEqual(set(before), {2, 3})
        for result in (self.cut(*model['parts'], at=[3, 0, 7.3]), self.run_tool({'op': 'mirror', 'axis': 0}, model['parts'])[0]):
            after = self.painted(*result)
            for color, area in before.items(): self.assertAlmostEqual(after[color], area, delta=area * .02)

    def test_boolean(self):
        a, b = [self.box(40, 40, 20)], [self.box(10, 10, 40, at=(5, 5, -5), color=5)]
        for mode, volume in (('union', 34000), ('difference', 30000), ('intersection', 2000)):
            self.assertAlmostEqual(self.volume(self.run_tool({'op': 'boolean', 'mode': mode}, a, b)[0][0]), volume, delta=1)
        with self.assertRaises(meshes.ModelError): self.run_tool({'op': 'boolean', 'mode': 'intersection'}, a, [self.box(1, 1, 1, at=(99, 0, 0))])

    def test_parts(self):
        a, b = self.box(10, 10, 10), self.box(10, 10, 10, at=(30, 0, 0))
        whole = {**a, 'v': np.concatenate([a['v'], b['v']]), 'f': np.concatenate([a['f'], b['f'] + 8])}
        self.assertEqual(len(self.run_tool({'op': 'split', 'into': 'objects'}, [whole])[0]), 2)
        self.assertEqual(len(self.run_tool({'op': 'split', 'into': 'parts'}, [whole])[0][0]['parts']), 2)
        one = self.run_tool({'op': 'assemble', 'types': ['normal_part', 'modifier_part']}, [a], [b])[0][0]
        self.assertEqual([p['subtype'] for p in one['parts']], ['normal_part', 'modifier_part'])
        joined = self.run_tool({'op': 'join'}, [self.box(20, 20, 20), self.box(5, 5, 30, at=(0, 0, -1), subtype='negative_part')])[0][0]
        self.assertEqual(len(joined['parts']), 1); self.assertAlmostEqual(self.volume(joined), 7500, delta=1)

    def test_repair_and_simplify(self):
        b = self.box(40, 40, 20)
        for faces in (b['f'][2:], np.concatenate([b['f'][:3][:, ::-1], b['f'][3:]]), b['f'][:, ::-1]):
            self.assertAlmostEqual(self.volume(self.run_tool({'op': 'repair'}, [{**b, 'f': faces}])[0][0]), 32000, delta=1)
        v, f = solids.shape(self.work, {'kind': 'sphere', 'd': 40}, None); ball = solids.new_part('ball', v, f, 1)
        self.assertLess(len(self.run_tool({'op': 'simplify', 'ratio': .1}, [ball])[0][0]['parts'][0]['f']), len(f) * .15)

    def test_painted_supports_and_seam_survive(self):
        marks = {'supports': {0: 1, 4: (3, 0, [2, 0, 1, 0])}, 'seam': {7: (1, 1, [1, 0]), 1: 2}}
        box = {**self.box(40, 40, 20, color=3), **marks}; before = {k: self.painted({'parts': [box]}, field=k) for k in marks}
        self.assertEqual([set(a) for a in before.values()], [{1, 2}, {1, 2}])
        jobs = {'cut': {'op': 'cut', 'axes': FLAT, 'at': [3, 0, 7.3], 'keep': {'upper': True, 'lower': True}}, 'mirror': {'op': 'mirror', 'axis': 0}, 'repair': {'op': 'repair'}, 'simplify': {'op': 'simplify', 'ratio': .9},
                'join': {'op': 'join'}, 'split': {'op': 'split', 'into': 'objects'}, 'name': {'op': 'parts', 'parts': [{'part': 0, 'name': 'x'}]}}
        far = self.box(5, 5, 5, at=(60, 0, 0), color=3)
        for name, job in jobs.items():
            whole = {**box, 'v': np.concatenate([box['v'], far['v']]), 'f': np.concatenate([box['f'], far['f'] + len(box['v'])])} if name == 'split' else box
            result = self.run_tool(job, [whole, *([far] if name == 'join' else [])])[0]
            for field, areas in before.items():
                after = self.painted(*result, field=field)
                for state, area in areas.items():
                    with self.subTest(name, field=field, state=state): self.assertAlmostEqual(after.get(state, 0), area, delta=area * .03)
            self.assertEqual(self.painted(*result), {}, 'no colour paint may appear')
        value, used = solids.painting([box], 'supports')
        self.assertEqual((value['palette'], used), ([1, 2], [1, 2])); self.assertIsNone(solids.painting([self.box(1, 1, 1)], 'supports'))
        turned = self.run_tool({'op': 'parts', 'parts': [{'part': 1, 'subtype': 'support_blocker'}]}, [self.box(9, 9, 9), box])[0][0]
        self.assertEqual(self.painted(turned, field='supports'), {})


@unittest.skipUnless(solids, 'needs numpy and manifold3d')
class MarkFileTests(unittest.TestCase):
    """Painted supports and seams in 3MF files."""
    setUp = SolidTests.setUp

    def write(self, attributes, transform=''):
        name = self.work / 'in.3mf'
        corners = [(0, 0, 0), (10, 0, 0), (0, 10, 0), (0, 0, 10)]; faces = [(0, 2, 1), (0, 1, 3), (1, 2, 3), (0, 3, 2)]
        with zipfile.ZipFile(name, 'w') as z:
            z.writestr('3D/3dmodel.model', '<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:slic3rpe="http://schemas.slic3r.org/3mf/2017/06"><resources><object id="1" type="model"><mesh><vertices>%s</vertices><triangles>%s</triangles></mesh></object></resources><build><item objectid="1"%s/></build></model>' % (
                ''.join('<vertex x="%d" y="%d" z="%d"/>' % c for c in corners), ''.join('<triangle v1="%d" v2="%d" v3="%d"%s/>' % (*f, attributes if n == 2 else '') for n, f in enumerate(faces)), transform))
        return name

    def test_read(self):
        for text in ('paint_supports="4" paint_seam="8"', 'slic3rpe:custom_supports="4" slic3rpe:custom_seam="8"'):
            part = meshes.read_3mf(self.write(' ' + text))[0][0]['parts'][0]
            self.assertEqual(part['marks'], {2: {'paint_supports': '4', 'paint_seam': '8'}}); self.assertFalse(part['mirrored'])

    def test_written_for_slicing_and_mirrored(self):
        for transform, flip in (('', False), (' transform="-1 0 0 0 1 0 0 0 1 20 0 0"', True)):
            objects = meshes.read_3mf(self.write(' paint_supports="4"', transform))[0]; part = objects[0]['parts'][0]; self.assertEqual(part['mirrored'], flip)
            out = self.work / 'out.3mf'; objects[0].update(places=[(0, 0)], settings={}, matrix=FLAT)
            part['color'] = part['color'] or 1
            v, f, _ = meshes.display_mesh(part); self.assertAlmostEqual(solids.solid_volume(v.astype(float), f.astype(int)), 1000 / 6, delta=.1)  # never inside out on the page
            meshes.write_3mf(out, [{**objects[0], 'parts': objects[0]['parts']}], {1: 1})
            again = meshes.read_3mf(out)[0][0]['parts'][0]
            self.assertEqual(list(again['marks'].values()), [{'paint_supports': '4'}]); self.assertEqual(again['mirrored'], flip)
            face = next(iter(again['marks'])); size = lambda p, n: np.sort(np.linalg.norm(np.diff(p['v'][p['f'][n]][[0, 1, 2, 0]], axis=0), axis=1)).round(3).tolist()
            self.assertEqual(size(again, face), size(part, 2))
            volume = solids.solid_volume(again['v'].astype(float), (again['f'][:, ::-1] if flip else again['f']).astype(int)); self.assertAlmostEqual(volume, 1000 / 6, delta=.1)

    def test_sunk_into_the_plate(self):
        """The file keeps the depth, and layer heights set by a modifier count from the plate."""
        obj = meshes.read_3mf(self.write(''))[0][0]; part = obj['parts'][0]; part['color'] = part['color'] or 1
        band = {**part, 'subtype': 'modifier_part', 'color': 0, 'paint': {}, 'marks': {}, 'settings': {'layer_height': '0.1'}}
        for z, low, high in ((0, 0, 10), (-4, 0, 6)):
            out = self.work / 'sunk.3mf'; meshes.write_3mf(out, [{'name': 'a', 'parts': [part, band], 'places': [(5, 5)], 'z': z, 'settings': {}, 'matrix': FLAT}], {1: 1})
            self.assertAlmostEqual(float(min(p['v'][:, 2].min() for p in meshes.read_3mf(out)[0][0]['parts'])), z, places=3)
            with zipfile.ZipFile(out) as z_: self.assertIn('min_z="%.4f" max_z="%.4f"' % (low, high), z_.read('Metadata/layer_config_ranges.xml').decode())

    def test_painting_replaces_what_the_file_had(self):
        import worker
        key = 'c' * 32; (self.work / 'paint').mkdir(); own = {'paint_supports': {'0': '4', '1': '8'}, 'paint_seam': {'3': '4'}, 'paint_fuzzy_skin': {'2': '4'}}
        self.assertEqual(worker.marks_of(self.work, {}, 0, 4, own), {k: {int(f): c for f, c in v.items()} for k, v in own.items()})
        (self.work / 'paint' / (key + '.json')).write_text(json.dumps({'palette': [1, 2], 'parts': {'0': {'runs': [2, 2, 2], 'trees': {}}}}))
        marks = worker.marks_of(self.work, {'supports': key}, 0, 4, own)
        self.assertEqual((marks['paint_supports'], marks['paint_seam'], marks['paint_fuzzy_skin']), ({2: '8', 3: '8'}, {3: '4'}, {2: '4'}))
        (self.work / 'paint' / (key + '.json')).write_text(json.dumps({'palette': [], 'parts': {}}))
        self.assertNotIn('paint_supports', worker.marks_of(self.work, {'supports': key}, 0, 4, own))  # erased here
        with self.assertRaises(meshes.ModelError): worker.marks_of(self.work, {'seam': 'd' * 32}, 0, 4, own)


if __name__ == '__main__': unittest.main()
