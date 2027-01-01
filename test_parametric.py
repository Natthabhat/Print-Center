import io, json, pathlib, tempfile, threading, time, unittest
from parametric import Parametric, check_values, clean_parameters, literal, read_hints

ROWS = [
    {'name': 'width', 'type': 'number', 'initial': 10.0, 'min': 5.0, 'max': 20.0, 'step': 0.5, 'group': 'Size', 'caption': 'Width (mm)'},
    {'name': 'lid', 'type': 'boolean', 'initial': True, 'group': 'Size'},
    {'name': 'label', 'type': 'string', 'initial': 'Hi', 'maxLength': 8},
    {'name': 'shape', 'type': 'string', 'initial': 'round', 'options': [{'name': 'Round', 'value': 'round'}, {'name': 'Square', 'value': 'square'}]},
    {'name': 'offset', 'type': 'number', 'initial': [1.0, 2.0], 'min': 0.0, 'max': 9.0},
    {'name': '$fn', 'type': 'number', 'initial': 64.0, 'group': 'Hidden'},
    {'name': 'a=1;b', 'type': 'number', 'initial': 1.0},
]


class ValueTests(unittest.TestCase):
    def setUp(self): self.parameters = clean_parameters(ROWS)

    def test_hidden_and_odd_settings_are_left_out(self):
        self.assertEqual([p['name'] for p in self.parameters], ['width', 'lid', 'label', 'shape', 'offset'])
        self.assertEqual(self.parameters[4]['type'], 'vector')

    def test_defaults_fill_in_missing_values(self):
        self.assertEqual(check_values(self.parameters, {'width': 12})['label'], 'Hi')

    def test_values_outside_the_files_limits_are_refused(self):
        for values in ({'width': 4}, {'width': 21}, {'width': '12'}, {'width': True}, {'width': float('nan')}, {'lid': 1}, {'label': 'much too long'}, {'label': 'a\nb'},
                       {'shape': 'star'}, {'offset': [1]}, {'offset': [1, 99]}, {'$fn': 9999}, {'other': 1}, [], None):
            with self.subTest(values), self.assertRaises(ValueError): check_values(self.parameters, values)

    def test_colour_and_font_marks(self):
        text = 'ink = "#111111"; // color\r\n  face="Kanit:style=Bold" ; // font\nnote = "x"; // color of the box\n'
        rows = [{'name': n, 'type': 'string', 'initial': v} for n, v in (('ink', '#111111'), ('face', 'Kanit:style=Bold'), ('note', 'x'))]
        parameters = clean_parameters(rows, read_hints(text))
        self.assertEqual([p.get('kind') for p in parameters], ['color', 'font', None])
        self.assertEqual(check_values(parameters, {'ink': '#aB12f0'})['ink'], '#aB12f0')
        for value in ('red', '#111', '#1111112'):
            with self.subTest(value), self.assertRaises(ValueError): check_values(parameters, {'ink': value})

    def test_text_cannot_leave_its_quotes(self):
        self.assertEqual(literal('a"; cube(1); //\\'), '"a\\"; cube(1); //\\\\"')
        self.assertEqual([literal(v) for v in (True, 1.5, [1, 2.5])], ['true', '1.5', '[1,2.5]'])


class ToolTests(unittest.TestCase):
    """A thread stands in for the OpenSCAD container."""
    def setUp(self):
        folder = tempfile.TemporaryDirectory(); self.addCleanup(folder.cleanup)
        self.root, self.jobs, self.stop, self.failure = pathlib.Path(folder.name) / 'tools', [], threading.Event(), None
        self.tools = Parametric(self.root, lambda: True)
        worker = threading.Thread(target=self.work); worker.start()
        self.addCleanup(worker.join); self.addCleanup(self.stop.set)

    def work(self):
        while not self.stop.wait(0.005):
            for path in list(self.root.glob('requests/*.json')):
                tool, _, key = path.stem.partition('-')
                self.jobs.append((key, json.loads(path.read_text()))); path.unlink()
                out = self.root / tool / 'out'; out.mkdir(exist_ok=True)
                value = {'parameters': ROWS} if key == 'info' else {'error': self.failure} if self.failure else {'size': [1, 2, 3]}
                (out / (key + '.stl')).write_bytes(b'solid')
                temporary = out / 'x.tmp'; temporary.write_text(json.dumps(value)); temporary.replace(out / (key + '.json'))

    def test_add_build_and_hand_over(self):
        tool = self.tools.add('my_nice-box.scad', '// A box for things.\nwidth = 10;')
        self.assertEqual((tool['title'], tool['description'], tool['settings']), ('My nice-box', 'A box for things.', 5))
        self.assertTrue(self.jobs[1][1]['picture'])
        made = self.tools.render(tool['id'], {'width': 12.5})
        self.assertIn('width=12.5', self.jobs[2][1]['set'])
        self.assertEqual(self.tools.render(tool['id'], {'width': 12.5}), made)
        self.assertEqual(len(self.jobs), 3)  # the second time came from the cache
        sent = self.tools.send(tool['id'], {'width': 12.5}, lambda *a: (a[0], a[1], a[2].read(), a[3]))
        self.assertEqual(sent, (None, 'My nice-box.stl', b'solid', 5))
        self.tools.remove(tool['id'])
        self.assertEqual(self.tools.list()['tools'], [])

    def test_coloured_models_go_to_the_slicer_as_3mf(self):
        tool = self.tools.add('sign.scad', 'cube(1);')['id']
        made = self.tools.render(tool, {})
        out = self.root / tool / 'out'
        (out / (made['key'] + '.3mf')).write_bytes(b'colours')
        (out / (made['key'] + '.json')).write_text(json.dumps({'size': [1, 2, 3], 'colored': True}))
        self.assertEqual(self.tools.send(tool, {}, lambda *a: (a[1], a[2].read())), ('Sign.3mf', b'colours'))

    def test_a_file_that_does_not_build_is_not_kept(self):
        self.failure = 'This file has a mistake near line 3'
        with self.assertRaisesRegex(ValueError, 'line 3'): self.tools.add('bad.scad', 'cube(')
        self.assertEqual(self.tools.list()['tools'], [])
        self.assertEqual([p for p in self.root.iterdir() if p.name != 'requests'], [])

    def test_bad_names_and_ids(self):
        for name, text in (('a.stl', 'x'), ('../a.scad', 'x'), ('a.scad', ' '), ('a.scad', 'a\0'), ('a.scad', 'x' * (1024 * 1024 + 1)), (None, 'x'), ('a.scad', None)):
            with self.subTest(name), self.assertRaises(ValueError): self.tools.add(name, text)
        for tool in ('..', 'requests', '0' * 32, None):
            with self.subTest(tool), self.assertRaises(ValueError): self.tools.public(tool)
        tool = self.tools.add('a.scad', 'cube(1);')['id']
        with self.assertRaises(ValueError): self.tools.file(tool, 'mesh', '../../tool')

    def test_nothing_is_queued_while_the_container_is_down(self):
        tool = self.tools.add('a.scad', 'cube(1);')['id']
        self.tools.worker_ready = lambda: False
        with self.assertRaisesRegex(ValueError, 'not running'): self.tools.render(tool, {'width': 6})


if __name__ == '__main__': unittest.main()
