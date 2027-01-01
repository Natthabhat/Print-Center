"""Modelling tools. Needs the slicer container's libraries: see "Development and validation" in the README. Elsewhere these tests are skipped."""
import pathlib, sys, tempfile, unittest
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

    def painted(self, *models):
        """Painted area per colour."""
        out = {}
        for p in (p for m in models for p in m['parts']):
            for n, f in enumerate(p['f']):
                t = p['v'].astype(float)[f]; area = np.linalg.norm(np.cross(t[1] - t[0], t[2] - t[0])) / 2
                for color, b in meshes.leaf_pattern(p['trees'].get(n, 0)):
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


if __name__ == '__main__': unittest.main()
