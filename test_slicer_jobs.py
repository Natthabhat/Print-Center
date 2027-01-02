import copy, io, json, pathlib, tempfile, time, unittest, unittest.mock, zipfile
import slicer_jobs, u1_filament
from box_control import adapt_box, box_script, mapping_script, parse_brands
from slicer_jobs import Slicer, printer_slots, spare_slots

IDENTITY = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
PRINTER = {'id': 'p1', 'name': 'Q2 1'}


def new_box():
    """Status in the shape newer Qidi firmware reports."""
    def info(n, kind, color): return {'index': n, 'vendor_str': 'Generic', 'filament_str': kind, 'filament_type': kind, 'color_rgb_str': [color]}
    return {'webhooks': {'state': 'ready'}, 'print_stats': {'state': 'standby'},
            'multi_color_controller': {'box_count': 1, 'enable_box': 1, 'extruder_limit_state': 1, 'box': {'b_endstop_state': 0}, 'operation': {'operate_state': 0},
                                       'extra': {'filament_info': {'filament_str': 'PLA Basic', 'filament_type': 'PLA', 'color_rgb_str': '', 'vendor_str': 'QIDI'}}},
            'box_extras': {'loaded_slot': 'slot2', 'boxes': [{'is_online': 1, 'filament_info': [info(0, 'PETG', '#E2DFCD'), info(1, 'PETG', '#1714B0'), info(2, 'PLA', '#FAFAFA'), info(3, 'PETG', '#060606')]}, {'is_online': 0, 'filament_info': [info(0, 'PLA', '#FFFFFF')]}]},
            **{'box_stepper slot%d' % n: {'runout_button': 0 if n != 3 else 1} for n in range(4)}}


class BoxFormatTests(unittest.TestCase):
    def test_new_firmware_is_adapted(self):
        status = new_box(); before = copy.deepcopy(status); value = adapt_box(status); box = value['multi_color_controller']
        self.assertEqual(status, before)
        self.assertEqual(box['hardware'], {'connected': True, 'box_count': 1, 'view_only': True})
        self.assertEqual(box['slots']['materials']['slot1'], {'color': '#1714B0', 'vendor': 'Generic', 'filament': {'type': 'PETG', 'filament': 'PETG'}})
        self.assertNotIn('slot4', box['slots']['materials'])
        self.assertEqual(box['slots']['last_loaded'], 'slot2')

    def test_old_firmware_is_untouched(self):
        status = {'multi_color_controller': {'hardware': {'connected': True}}, 'box_extras': {'boxes': []}}
        self.assertIs(adapt_box(status), status)
        self.assertEqual(adapt_box({}), {})

    def test_mapped_start_works_but_box_commands_are_refused(self):
        status = adapt_box(new_box())
        script = mapping_script({'use_box': True, 'mapping': {'0': 1}}, status, [{'tool': 0, 'type': 'PETG'}])
        self.assertIn("value_t0 VALUE=\"'slot1'\"", script)
        with self.assertRaises(ValueError): box_script({'mode': 'load', 'slot': 0}, status, {})

    def test_changing_a_slot_on_the_new_firmware(self):
        catalog = {'brands': parse_brands({'QIDI PC/ABS-FR': {'filament_vendor': 'QIDI', 'type': 'PC-ABS-FR'}, 'Generic PETG': {'filament_vendor': 'Generic', 'type': 'PETG'}, "Bad Name' X": {'filament_vendor': 'Bad'}})}
        self.assertEqual(catalog['brands'], {'QIDI': [{'name': 'PC/ABS-FR', 'type': 'PC-ABS-FR'}], 'Generic': [{'name': 'PETG', 'type': 'PETG'}]})
        status, good = adapt_box(new_box()), {'mode': 'material', 'slot': 1, 'vendor': 'QIDI', 'filament': 'PC/ABS-FR', 'color': '#b71c1c'}
        self.assertEqual(box_script(good, status, catalog), "UPDATE_FILAMENT_INFORMATION SLOT=1 COLOR='B71C1C' VENDOR='QIDI' FILAMENT='PC/ABS-FR'")
        self.assertIn('SLOT=16 ', box_script({**good, 'slot': 16}, status, catalog))
        for bad in ({'slot': 3}, {'slot': 4}, {'vendor': 'Generic'}, {'vendor': ['QIDI']}, {'filament': "PETG' X"}, {'color': '#12345'}, {'color': "#FFFFFF' X=1"}, {'color': None}):
            with self.assertRaises(ValueError, msg=bad): box_script({**good, **bad}, status, catalog)
        with self.assertRaises(ValueError): box_script(good, {**status, 'print_stats': {'state': 'printing'}}, catalog)
        with self.assertRaises(ValueError): box_script(good, status, {})

    def test_slots(self):
        rows = printer_slots('qidi-q2', adapt_box(new_box()))
        self.assertEqual([(r['label'], r['material'], r['loaded']) for r in rows], [('A1', 'PETG', True), ('A2', 'PETG', True), ('A3', 'PLA', True), ('A4', 'PETG', False), ('Ext', '', True)])


class U1Tests(unittest.TestCase):
    def test_start_script_checks_what_is_loaded(self):
        rows = [{'index': n, 'name': 'T%d' % (n + 1), 'material': 'PETG' if n else '', 'color': '#FFFFFF'} for n in range(4)]
        original, busy = u1_filament.slots, u1_filament.printer_busy
        u1_filament.slots, u1_filament.printer_busy = lambda s: rows, lambda s: False
        try:
            script = u1_filament.start_script([{'slot': 2, 'material': 'PETG', 'color': '#FFFFFF'}, {'slot': 1, 'material': 'PETG', 'color': '#FFFFFF'}], {})
            self.assertIn('CONFIG_EXTRUDER=3 MAP_EXTRUDER=3', script); self.assertTrue(script.endswith('EXTRUDERS=1,2'))
            self.assertTrue(u1_filament.start_script([{'slot': 1, 'material': 'PLA', 'sliced': 'PETG', 'color': '#FFFFFF'}], {}))
            for bad in ([], [{'slot': 0, 'material': 'PETG', 'color': '#FFFFFF'}], [{'slot': 1, 'material': 'PLA', 'color': '#FFFFFF'}], [{'slot': 1, 'material': 'PETG', 'color': '#000000'}], [{'slot': 1, 'material': 'PETG', 'color': '#FFFFFF'}] * 2, [{'slot': '1\nM112'}]):
                with self.assertRaises(ValueError): u1_filament.start_script(bad, {})
        finally: u1_filament.slots, u1_filament.printer_busy = original, busy


def thing(**changes): return {'id': 1, 'matrix': IDENTITY, 'x': 135, 'y': 100, 'settings': {}, **changes}


class SlicerTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(); self.addCleanup(self.temporary.cleanup)
        self.slicer = Slicer(self.temporary.name)
        self.key = self.slicer.add(None, 'my part.stl', io.BytesIO(b'solid'), 5)['project']
        self.folder = pathlib.Path(self.temporary.name) / 'slicer' / self.key
        part = lambda c, groups: {'color': c, 'subtype': 'normal_part', 'groups': groups}
        (self.folder / 'model.json').write_text(json.dumps({'seq': 1, 'colors': [], 'objects': [{'id': 1, 'source': 0, 'parts': [part(1, [[1, 0, 3], [2, 3, 3]])]}]}))
        self.slots = printer_slots('qidi-q2', adapt_box(new_box()))
        presets = self.slicer.catalog('qidi-q2')['filaments']
        petg, pla = (next(f['id'] for f in presets if f['type'] == kind) for kind in ('PETG', 'PLA'))
        self.pla = pla
        self.data = {'process': self.slicer.catalog('qidi-q2')['default_process'], 'plate': 'High Temp Plate', 'settings': {'enable_support': '1', 'support_type': 'tree(auto)', 'wall_loops': '3'}, 'tower': {'x': 200, 'y': 190},
                     'objects': [thing(), thing(x=80, settings={'sparse_infill_density': '100%'})], 'colors': {'1': 1, '2': 0}, 'filaments': {'0': petg, '1': petg, '2': pla}}

    def run_slice(self, **changes): return self.slicer.slice(self.key, {**self.data, **changes}, 'qidi-q2', PRINTER, self.slots)

    def finish(self):
        job = json.loads((self.folder / 'job.json').read_text())
        (self.folder / 'print.gcode.3mf').write_bytes(b'data')
        (self.folder / 'state.json').write_text(json.dumps({'seq': job['seq'], 'kind': 'slice', 'state': 'done', 'result': {'file': 'print.gcode.3mf'}}))

    def test_slice_job_maps_colours_to_slots(self):
        self.assertEqual(self.run_slice()['job']['state'], 'queued')
        job = json.loads((self.folder / 'job.json').read_text())
        self.assertEqual(job['colors'], {'1': 1, '2': 0}); self.assertEqual(len(job['filaments']), 2)
        self.assertEqual(job['settings'], {'enable_support': '1', 'support_type': 'tree(auto)', 'wall_loops': '3', 'wipe_tower_x': ['200'], 'wipe_tower_y': ['190']})
        self.assertEqual([(o['x'], o['y']) for o in job['objects']], [(135, 100), (80, 100)])
        self.assertEqual(job['objects'][1]['settings'], {'sparse_infill_density': '100%', 'sparse_infill_pattern': 'rectilinear'})
        self.assertEqual([(s['slot'], s['tool'], s['color']) for s in self.slicer.state(self.key)['plan']['slots']], [(0, 0, '#E2DFCD'), (1, 1, '#1714B0')])

    def test_another_type_than_the_printer_reports(self):
        self.run_slice(filaments={**self.data['filaments'], '0': self.pla})
        self.assertEqual([(s['label'], s['material'], s['holds']) for s in self.slicer.state(self.key)['plan']['slots']], [('A1', 'PLA', 'PETG'), ('A2', 'PETG', 'PETG')])
        self.assertEqual(json.loads((self.folder / 'job.json').read_text())['filaments'][0]['preset'], self.pla)

    def test_sunk_into_the_plate(self):
        self.run_slice(objects=[thing(z=-3.5), thing(z=0), thing()])
        self.assertEqual([o.get('z') for o in json.loads((self.folder / 'job.json').read_text())['objects']], [-3.5, None, None])
        for z in (1, '-1', True, None, float('nan'), -9e9):
            with self.subTest(z), self.assertRaises(ValueError): self.run_slice(objects=[thing(z=z)])

    def test_bad_choices_are_refused(self):
        bad = [{'colors': {'1': 3, '2': 0}}, {'colors': {'1': 1}}, {'colors': {'1': 16, '2': 0}}, {'filaments': {}}, {'filaments': {**self.data['filaments'], '0': 'PLA'}},
               {'process': '../x'}, {'plate': 'x'}, {'sheet': 0}, {'sheet': '2'}, {'sheet': True}, {'objects': []}, {'objects': [thing(matrix=[[0, 0, 0]] * 3)]}, {'objects': [thing(matrix=[[float('nan'), 0, 0], [0, 1, 0], [0, 0, 1]])]},
               {'objects': [thing(matrix=[[-1, 0, 0], [0, 1, 0], [0, 0, 1]])]}, {'objects': [thing(x=None)]}, {'objects': [thing(x=400)]}, {'objects': [thing(y=float('inf'))]}, {'objects': [thing()] * 101}, {'objects': [thing(id=9)]},
               {'objects': [thing(settings={'enable_prime_tower': '0'})]}, {'tower': {'x': 1}}, {'tower': {'x': 900, 'y': 0}},
               *({'settings': {k: v}} for k, v in (('wall_loops', '2.5'), ('wall_loops', 2), ('wall_loops', '-1'), ('sparse_infill_density', '101%'), ('sparse_infill_pattern', 'x;y'), ('layer_height', '2'), ('machine_start_gcode', 'M112'), ('post_process', 'x'), ('nozzle_temperature', '200'))),
               *({'filament_settings': {'0': {k: v}}} for k, v in (('nozzle_temperature', '900'), ('filament_start_gcode', 'M112'), ('wall_loops', '2')))]
        for changes in bad:
            with self.subTest(changes), self.assertRaises(ValueError): self.run_slice(**changes)

    def test_filament_settings_only_change_their_own_spool(self):
        self.run_slice(filament_settings={'0': {'nozzle_temperature': '243'}, '2': {'nozzle_temperature': '200'}})
        job = json.loads((self.folder / 'job.json').read_text())
        self.assertEqual([f['settings'] for f in job['filaments']], [{'nozzle_temperature': ['243']}, {}])

    def test_every_preset_passes_its_own_checks(self):
        for profile in ('qidi-q2', 'snapmaker-u1', 'bambu-x2d'):
            page, raw = self.slicer.settings_page(profile), self.slicer.raw(profile)
            self.assertTrue({'Quality', 'Strength', 'Support'} <= {t['title'] for t in page['process']})
            for name, values in page['presets']['process'].items():
                known = {k: v for k, v in values.items() if k != 'tree_support_wall_count'}
                with self.subTest(profile=profile, preset=name): self.slicer.checked(profile, 'process', known, raw['process'][name])

    def test_saved_presets(self):
        base = self.data['process']
        first = self.slicer.save_preset('qidi-q2', 'Strong', base, {'wall_loops': '5'})
        again = self.slicer.save_preset('qidi-q2', 'strong', base, {'wall_loops': '6'})
        self.slicer.save_preset('snapmaker-u1', 'Strong', self.slicer.catalog('snapmaker-u1')['default_process'], {})
        self.assertEqual([p['settings'] for p in self.slicer.options('qidi-q2', self.slots, False)['saved']], [{'wall_loops': '6'}])
        self.assertNotEqual(first['id'], again['id']); self.slicer.delete_preset(again['id'])
        self.assertEqual(self.slicer.options('qidi-q2', self.slots, False)['saved'], [])
        for name, start, settings in (('', base, {}), ('x', 'nope', {}), ('x', base, {'wall_loops': 'many'})):
            with self.subTest(name), self.assertRaises(ValueError): self.slicer.save_preset('qidi-q2', name, start, settings)

    def test_default_profile(self):
        base = self.data['process']; options = lambda p='qidi-q2': self.slicer.options(p, self.slots, False)
        self.assertEqual(options()['default_preset'], '')
        mine = self.slicer.save_preset('qidi-q2', 'Mine', base, {'wall_loops': '5'})
        self.slicer.set_default('qidi-q2', mine['id'])
        self.assertEqual(options()['default_preset'], mine['id']); self.assertEqual(options('snapmaker-u1')['default_preset'], '')
        again = self.slicer.save_preset('qidi-q2', 'mine', base, {'wall_loops': '6'})
        self.assertEqual(options()['default_preset'], again['id'])
        for profile, bad in (('snapmaker-u1', again['id']), ('qidi-q2', 'nope'), ('qidi-q2', None)):
            with self.subTest(bad), self.assertRaises(ValueError): self.slicer.set_default(profile, bad)
        self.slicer.delete_preset(again['id']); self.assertEqual(options()['default_preset'], '')
        draft = next(p['id'] for p in options()['processes'] if 'Draft' in p['name'])
        self.slicer.set_default('qidi-q2', draft); self.assertEqual((options()['default_process'], options()['default_preset']), (draft, ''))

    def profile_of(self, profile, config):
        path = self.folder / 'sources' / '9.3mf'; path.parent.mkdir(exist_ok=True)
        with zipfile.ZipFile(path, 'w') as archive:
            if config is not None: archive.writestr('Metadata/project_settings.config', config if isinstance(config, str) else json.dumps(config))
        return self.slicer.file_profile(path, profile)

    def test_profile_inside_a_3mf(self):
        config = {'printer_model': 'Q2', 'nozzle_diameter': ['0.4'], 'print_settings_id': 'Mine @Q2', 'inherits_group': ['0.20mm Standard @Q2', ''], 'layer_height': '0.2', 'enable_support': '1', 'sparse_infill_density': '10%',
                  'outer_wall_speed': ['123'], 'internal_solid_infill_pattern': 'zig-zag', 'ensure_vertical_shell_thickness': 'enabled', 'raft_first_layer_expansion': '-1', 'support_filament': '3',
                  'different_settings_to_system': ['enable_support;sparse_infill_density', ''], 'filename_format': 'x', 'post_process': ['rm'], 'wall_loops': 'many'}
        same = self.profile_of('qidi-q2', config)
        self.assertEqual((same['name'], same['exact'], same['base']), ('Mine @Q2', True, '0.20mm Standard @Qidi Q2'))
        self.assertEqual(same['settings'], {'enable_support': '1', 'sparse_infill_density': '10%', 'outer_wall_speed': '123'})
        self.slicer.save_preset('qidi-q2', same['name'], same['base'], same['settings'])
        other = self.profile_of('snapmaker-u1', config)
        self.assertFalse(other['exact']); self.assertIn('0.20 Standard', other['base'])
        self.assertEqual(other['settings'], {'enable_support': '1', 'sparse_infill_density': '10%'})
        self.assertFalse(self.profile_of('qidi-q2', {**config, 'nozzle_diameter': ['0.6']})['exact'])
        self.assertIsNone(self.profile_of('qidi-q2', None)); self.assertIsNone(self.profile_of('qidi-q2', {}))

    def test_damaged_profile_does_not_stop_a_project(self):
        with self.assertRaises(ValueError): self.profile_of('qidi-q2', '{broken')
        project = self.slicer.read(self.folder / 'project.json'); self.slicer.write(self.folder / 'project.json', {**project, 'sources': [{'file': '9.3mf', 'name': 'a.3mf'}]})
        self.assertEqual(self.slicer.file_profiles(self.key, 'qidi-q2'), [])

    def test_objects_keep_their_own_colours_and_paint(self):
        key, good = 'a' * 32, {'palette': [1, 33], 'parts': {'0': {'runs': [0, 1, 2], 'trees': {'1': '8C03'}}}}
        self.assertEqual(self.slicer.save_paint(self.key, key, good), {'keys': [key]})
        self.assertEqual(self.slicer.paint(self.key, key), good)
        self.run_slice(objects=[thing(colors={'1': 34}), thing(x=80, paint=key)], colors={'1': 1, '2': 0, '33': 0, '34': 1})
        job = json.loads((self.folder / 'job.json').read_text())
        self.assertEqual([(o.get('colors'), o.get('paint')) for o in job['objects']], [({'1': 34}, None), (None, key)])
        self.assertEqual(job['colors'], {'1': 1, '2': 0, '33': 0, '34': 1})
        for bad in ({'paint': 'b' * 32}, {'paint': '../x'}, {'paint': 7}, {'colors': {'1': 64}}, {'colors': {'x': 1}}, {'colors': [1]}):
            with self.subTest(bad), self.assertRaises(ValueError): self.run_slice(objects=[thing(**bad)])
        with self.assertRaises(ValueError): self.run_slice(objects=[thing(colors={'1': 40})])  # no spool chosen for it
        row = lambda **changes: {'palette': [1], 'parts': {'0': {'runs': [], 'trees': {}, **changes}}}
        for bad in (None, [], {}, {'palette': [0], 'parts': {}}, {'palette': [1], 'parts': {'x': {}}}, row(runs=[0, 1]), row(runs=[0, 1, 2]), row(runs=[-1, 1, 1]), row(runs=[0, True, 1]), row(trees={'0': 'xyz'}), row(trees={'a': '4'})):
            with self.subTest(bad), self.assertRaises(ValueError): self.slicer.save_paint(self.key, key, bad)
        for name in ('../../x', '', 'A' * 32):
            with self.assertRaises(ValueError): self.slicer.save_paint(self.key, name, good)

    def test_painted_supports_and_seam(self):
        key, colours = 'a' * 32, 'b' * 32
        self.slicer.save_paint(self.key, key, {'palette': [1, 2], 'parts': {'0': {'runs': [0, 1, 2], 'trees': {}}}}); self.slicer.save_paint(self.key, colours, {'palette': [1, 33], 'parts': {}})
        self.run_slice(objects=[thing(supports=key), thing(x=80, seam=key)])
        job = json.loads((self.folder / 'job.json').read_text()); self.assertEqual([(o.get('supports'), o.get('seam')) for o in job['objects']], [(key, None), (None, key)])
        for bad in ({'supports': 'c' * 32}, {'seam': '../x'}, {'seam': 7}, {'supports': colours}):
            with self.subTest(bad), self.assertRaises(ValueError): self.run_slice(objects=[thing(**bad)])

    def test_modelling_steps(self):
        plane = {'op': 'cut', 'axes': IDENTITY, 'at': [0, 0, 5], 'keep': {'upper': True, 'lower': True}}
        pin = {'type': 'dowel', 'style': 'prism', 'shape': 'circle', 'size': 5, 'depth': 5, 'gap': .2, 'deep_gap': .3, 'at': [0, 0, 5]}
        cube = {'op': 'add', 'shape': {'kind': 'cube', 'x': 5, 'y': 5, 'z': 5}, 'at': [0, 0, 0], 'axes': IDENTITY, 'subtype': 'modifier_part'}
        edit = lambda **data: self.slicer.edit(self.key, {'objects': [thing(x=0, y=0)], **data}, 'qidi-q2')
        bad = [{'op': 'x'}, {**plane, 'objects': []}, {**plane, 'objects': [thing(), thing()]}, {**plane, 'at': [0, 0]}, {**plane, 'at': [0, 0, float('nan')]}, {**plane, 'axes': 1}, {**plane, 'place': {'upper': 'x'}},
               {**plane, 'connectors': [{**pin, 'size': -1}]}, {**plane, 'connectors': [pin] * 61}, {**plane, 'connectors': [pin], 'groove': {'depth': 5, 'width': 12, 'flap': 60, 'angle': 0, 'gap': .1, 'deep_gap': .1}},
               {'op': 'boolean', 'mode': 'x'}, {'op': 'split', 'into': 'x'}, {'op': 'simplify', 'ratio': 2}, {'op': 'mirror', 'axis': 3}, {'op': 'parts', 'parts': [{'part': 9, 'remove': True}]}, {'op': 'parts', 'parts': [{'part': 0, 'color': 0}]},
               {**cube, 'shape': {'kind': 'x'}}, {**cube, 'shape': {'kind': 'cube', 'x': 0, 'y': 5, 'z': 5}}, {**cube, 'subtype': 'x'}, {**cube, 'settings': {'machine_start_gcode': 'M112'}}, {**cube, 'objects': []},
               {**cube, 'shape': {'kind': 'svg', 'svg': '<!DOCTYPE x [<!ENTITY a SYSTEM "file:///etc/passwd">]><svg/>', 'width': 5, 'depth': 1}}, {**cube, 'objects': [thing(x=0, y=0, parts={'7': {}})]}]
        for data in bad:
            with self.subTest(data), self.assertRaises(ValueError): edit(**data)
        self.assertFalse((self.folder / 'edit.json').exists())
        self.assertEqual(edit(**plane, connectors=[pin])['edit']['state'], 'queued')
        job = json.loads((self.folder / 'edit.json').read_text()); self.assertEqual(job['kind'], 'edit'); self.assertEqual(job['connectors'][0]['at'], [0, 0, 5])
        with self.assertRaises(ValueError): edit(**plane)  # one at a time
        self.slicer.cancel_edit(self.key); self.assertTrue(json.loads((self.folder / 'edit.json').read_text())['cancel'])

    def test_another_tab_keeps_its_edited_models(self):
        def edit(tab, keep=()):
            self.slicer.edit(self.key, {'op': 'repair', 'objects': [thing(x=0, y=0)], 'tab': tab * 16, 'keep_files': list(keep)}, 'qidi-q2')
            job = json.loads((self.folder / 'edit.json').read_text()); (self.folder / 'edit-state.json').write_text(json.dumps({'seq': job['seq'], 'state': 'done'}))
            return job
        with unittest.mock.patch.object(slicer_jobs, 'MAX_MADE', 3):
            first, second, *rest = edit('a'), edit('b'), *(edit('b') for _ in range(4))
        dropped = {f for job in rest for f in job['drop']}
        self.assertIn(second['file'], dropped); self.assertNotIn(first['file'], dropped)

    def test_parts_have_their_own_settings(self):
        model = json.loads((self.folder / 'model.json').read_text())
        model['objects'][0]['parts'] += [{'color': 0, 'subtype': 'modifier_part', 'groups': [[0, 0, 3]]}, {'color': 0, 'subtype': 'negative_part', 'groups': [[0, 0, 3]]}]
        (self.folder / 'model.json').write_text(json.dumps(model))
        self.run_slice(objects=[thing(parts={'1': {'sparse_infill_density': '60%'}})])
        self.assertEqual(json.loads((self.folder / 'job.json').read_text())['objects'][0]['parts']['1']['sparse_infill_density'], '60%')
        self.run_slice(objects=[thing(parts={'1': {'layer_height': '0.1'}})])
        # These only work for a whole model.
        for parts in ({'0': {'layer_height': '0.1'}}, {'1': {'brim_type': 'no_brim'}}, {'1': {'post_process': 'x'}}, {'5': {}}, {'x': {}}, []):
            with self.subTest(parts), self.assertRaises(ValueError): self.run_slice(objects=[thing(parts=parts or {'-1': {}})])

    def test_names_in_lists_belong_to_their_values(self):
        options = self.slicer.schema()['options']
        self.assertEqual(dict(options['support_style']['choices'])['tree_hybrid'], 'Tree Hybrid'); self.assertEqual(dict(options['support_style']['choices'])['grid'], 'Grid')
        self.assertIn('snake', dict(options['print_order']['choices']))

    def test_old_paintings_are_cleared(self):
        names = ['%032x' % n for n in range(45)]
        for name in names: found = self.slicer.save_paint(self.key, name, {'palette': [], 'parts': {}}, [names[0]])['keys']
        self.assertEqual(len(found), 42); self.assertIn(names[0], found); self.assertIn(names[-1], found)

    def test_part_mesh_is_sent_as_it_was_stored(self):
        def member(kind, rows, body): return b'\x93NUMPY\x01\x00' + (118).to_bytes(2, 'little') + ("{'descr': '%s', 'fortran_order': False, 'shape': (%d, 3), }" % (kind, rows)).ljust(117).encode() + b'\n' + body
        (self.folder / 'parts').mkdir()
        def store(faces):
            with zipfile.ZipFile(self.folder / 'parts' / '4.npz', 'w') as archive: archive.writestr('v.npy', member('<f4', 3, b'v' * 36)); archive.writestr('f.npy', member('<u4', faces, b'f' * 12))
        model = json.loads((self.folder / 'model.json').read_text()); model['objects'][0]['parts'][0]['part'] = 4; (self.folder / 'model.json').write_text(json.dumps(model))
        (self.folder / 'parts' / '4.json').write_text('{"0": "8"}'); store(1)
        data = self.slicer.part(self.key, '1', '0'); size = int.from_bytes(data[:4], 'little')
        self.assertEqual(json.loads(data[4:4 + size]), {'vertices': 3, 'faces': 1, 'paint': {'0': '8'}, 'supports': {}, 'seam': {}}); self.assertEqual((size % 4, data[4 + size:]), (0, b'v' * 36 + b'f' * 12))
        (self.folder / 'parts' / '4.marks.json').write_text('{"paint_supports": {"0": "4"}, "paint_fuzzy_skin": {"0": "4"}}')
        data = self.slicer.part(self.key, '1', '0'); head = json.loads(data[4:4 + int.from_bytes(data[:4], 'little')]); self.assertEqual((head['supports'], head['seam'], 'paint_fuzzy_skin' in head), ({'0': '4'}, {}, False))
        for bad in (('1', '1'), ('1', '-1'), ('1', '../x'), ('9', '0')):
            with self.assertRaises(ValueError): self.slicer.part(self.key, *bad)
        store(900000)
        with self.assertRaisesRegex(ValueError, 'too detailed'): self.slicer.part(self.key, '1', '0')

    def test_external_spool_is_filament_zero(self):
        self.run_slice(colors={'1': 16, '2': 16}, filaments={'16': self.pla})
        job = json.loads((self.folder / 'job.json').read_text())
        self.assertEqual(job['colors'], {'1': 0, '2': 0}); self.assertEqual(len(job['filaments']), 1); self.assertTrue(self.slicer.state(self.key)['plan']['external'])

    def test_offline_slots_accept_any_material(self):
        self.slicer.slice(self.key, {**self.data, 'filaments': {'0': self.pla, '1': self.pla}}, 'qidi-q2', PRINTER, spare_slots())

    def test_result_needs_the_latest_slice(self):
        with self.assertRaises(ValueError): self.slicer.result(self.key)
        self.run_slice(); self.finish()
        self.assertEqual(self.slicer.result(self.key)[1], 'my part.gcode.3mf')
        self.assertIsNone(self.slicer.state(self.key)['plan']['sheet'])
        self.run_slice(sheet=2); self.finish()
        self.assertEqual(self.slicer.result(self.key)[1], 'my part plate 2.gcode.3mf')
        self.run_slice()
        with self.assertRaises(ValueError): self.slicer.result(self.key)

    def test_named_plates(self):
        plate = lambda n, name: '<plate>\n<metadata key="plater_id" value="%d"/>\n<metadata key="plater_name" value="%s"/>\n</plate>' % (n, name)
        with zipfile.ZipFile(self.folder / 'sources' / '1.3mf', 'w') as z: z.writestr('Metadata/model_settings.config', '<config>' + plate(1, 'S &amp; M') + plate(2, '') + plate(3, 'ฝา/บน') + '</config>')
        (self.folder / 'sources' / '2.3mf').write_bytes(b'broken')
        project = self.slicer.read(self.folder / 'project.json')
        self.slicer.write(self.folder / 'project.json', {**project, 'sources': project['sources'] + [{'file': '1.3mf', 'name': 'a.3mf'}, {'file': '2.3mf', 'name': 'b.3mf'}]})
        self.assertEqual(self.slicer.model(self.key)['plates'], [{}, {'1': 'S & M', '3': 'ฝา/บน'}, {}])
        self.assertEqual(self.slicer.model(self.key)['setups'], [{}, {}, {}])
        self.run_slice(sheet=3, title='ฝา/บน'); self.finish()
        self.assertEqual(self.slicer.result(self.key)[1], 'my part plate 3 ฝา_บน.gcode.3mf')
        self.run_slice(title='alone'); self.finish()
        self.assertEqual(self.slicer.result(self.key)[1], 'my part.gcode.3mf')
        self.run_slice(sheet=1, title='ฝ' * 200); self.finish()
        self.assertLessEqual(len(self.slicer.result(self.key)[1].encode()), 150)
        with self.assertRaises(ValueError): self.run_slice(sheet=1, title=['x'])

    def test_plates_bring_their_own_settings(self):
        rows = {'plater_id': 2, 'locked': 'true', 'bed_type': 'High Temp Plate', 'print_sequence': 'by object', 'spiral_mode': 'true', 'first_layer_print_sequence': '2 1 3 '}
        text = ''.join('<metadata key="%s" value="%s"/>' % row for row in rows.items())
        with zipfile.ZipFile(self.folder / 'sources' / '1.3mf', 'w') as z: z.writestr('Metadata/model_settings.config', '<config><plate><metadata key="plater_id" value="1"/><metadata key="bed_type" value="Cool Plate"/></plate><plate>%s</plate></config>' % text)
        self.assertEqual(self.slicer.plate_notes(self.folder / 'sources' / '1.3mf'), ({}, {'2': {'locked': True, 'plate': 'High Temp Plate', 'settings': {'print_sequence': 'by object', 'spiral_mode': '1'}, 'first': [2, 1, 3]}}))

    def test_first_layer_order(self):
        self.run_slice(first_layer=[])
        for order in ([99], ['0'], 'x', [0, 0]):
            with self.subTest(order), self.assertRaises(ValueError): self.run_slice(first_layer=order)

    def library_project(self, **config):
        """A project opened from a 3MF in the Model library."""
        data = io.BytesIO()
        with zipfile.ZipFile(data, 'w') as z:
            z.writestr('3D/3dmodel.model', 'x'); z.writestr('Metadata/project_settings.config', json.dumps({'printer_model': 'Qidi Q2', 'nozzle_diameter': ['0.4'], **config}))
            z.writestr('Metadata/layer_heights_profile.txt', '1|0;0.2')
        data.seek(0)
        key = self.slicer.add(None, 'winder.3mf', data, len(data.getvalue()), library_file={'id': 'file-1', 'sha256': 'old'})['project']
        folder = pathlib.Path(self.temporary.name) / 'slicer' / key
        part = {'color': 1, 'subtype': 'normal_part', 'groups': [[1, 0, 3]]}
        (folder / 'model.json').write_text(json.dumps({'seq': 1, 'colors': [], 'objects': [{'id': 1, 'printable': True, 'parts': [part]}, {'id': 2, 'printable': False, 'parts': [part]}]}))
        return key, folder

    def test_library_project_is_saved_once_confirmed(self):
        key, folder = self.library_project()
        item = lambda **c: {'id': 1, 'sheet': 1, 'matrix': IDENTITY, 'x': 5, 'y': -5, 'settings': {}, **c}
        data = {'process': self.data['process'], 'plate': 'High Temp Plate', 'settings': {'wall_loops': '3'}, 'chosen': {'settings': {'wall_loops': '3'}, 'preset': ''}, 'plates': [{'name': 'ฝา', 'from': 2}],
                'objects': [item(settings={'wall_loops': '5'}, colors={'1': 33})], 'spools': {'33': '#00ff00'}, 'colors': {'1': [0, '#E2DFCD'], 'x': 1}}
        self.assertEqual(self.slicer.state(key)['library'], {'id': 'file-1', 'name': 'winder.3mf', 'loses': ['variable layer heights']})
        self.assertIsNone(self.slicer.state(key)['save'])
        seq = self.slicer.save(key, data, 'qidi-q2')['save']['seq']
        job = json.loads((folder / 'save.json').read_text())
        self.assertEqual((job['base'], job['hidden'], job['changes'], job['spools']), ('0.3mf', [2], {'wall_loops': '3'}, {'33': '#00FF00'}))
        self.assertEqual(job['note']['colors'], {'1': [0, '#E2DFCD']}); self.assertEqual(job['plates'][0]['from'], 2)
        with self.assertRaises(ValueError): self.slicer.saved_file(key, seq)
        (folder / 'library.3mf').write_bytes(b'new'); (folder / 'save-state.json').write_text(json.dumps({'seq': seq, 'state': 'done'}))
        with self.assertRaises(ValueError): self.slicer.saved_file(key, seq + 1)
        self.assertEqual(self.slicer.saved_file(key, seq), (folder / 'library.3mf', 'file-1', 'old'))
        self.slicer.committed(key, 'new')
        self.assertFalse((folder / 'library.3mf').exists()); self.assertEqual(json.loads((folder / 'project.json').read_text())['library']['sha256'], 'new')
        setup = {'locked': True, 'plate': 'High Temp Plate', 'settings': {'print_sequence': 'by object', 'spiral_mode': '0'}, 'first': [33, 1]}
        self.slicer.save(key, {**data, 'plates': [{'name': '', 'setup': setup}]}, 'qidi-q2')
        row = json.loads((folder / 'save.json').read_text())['plates'][0]
        self.assertEqual({k: row[k] for k in ('locked', 'bed_type', 'print_sequence', 'spiral_mode', 'first')}, {'locked': True, 'bed_type': 'High Temp Plate', 'print_sequence': 'by object', 'spiral_mode': 'false', 'first': [33, 1]})
        for changes in ({'plates': [{'setup': {'settings': {'wall_loops': '1'}}}]}, {'plates': [{'setup': {'first': ['1']}}]}, {'plates': [{'setup': 'x'}]}, {'objects': []}, {'plates': []}, {'plates': ['x']}, {'process': ['x']}, {'objects': [item(sheet=2)]}, {'objects': [item(id=9)]}, {'objects': [item(x=None)]}, {'objects': [item(colors={'1': 99})]}, {'objects': [item(matrix=[[0] * 3] * 3)]},
                        {'objects': [item(settings={'post_process': 'x'})]}, {'settings': {'post_process': 'x'}}, {'chosen': {'settings': {'machine_start_gcode': 'x'}}}, {'spools': {'1': '#000000'}}, {'spools': {'33': 'red'}}):
            with self.subTest(changes), self.assertRaises(ValueError): self.slicer.save(key, {**data, **changes}, 'qidi-q2')

    def test_settings_for_another_printer_stay_out_of_the_file(self):
        key, folder = self.library_project(printer_model='Bambu Lab P2S')
        self.slicer.save(key, {'process': self.data['process'], 'settings': {'wall_loops': '3'}, 'plates': [{'name': ''}], 'objects': [{'id': 1, 'sheet': 1, 'matrix': IDENTITY, 'x': 0, 'y': 0}]}, 'qidi-q2')
        self.assertEqual(json.loads((folder / 'save.json').read_text())['changes'], {})

    def test_only_library_projects_can_be_saved(self):
        self.assertIsNone(self.slicer.state(self.key)['library'])
        with self.assertRaisesRegex(ValueError, 'Model library'): self.slicer.save(self.key, {}, 'qidi-q2')

    def test_send_runs_once_in_the_background(self):
        self.run_slice(); self.finish(); seen = []
        def upload(source, length, name): seen.append((source.read(), length, name)); return {'filename': name}
        self.slicer.send(self.key, upload)
        for _ in range(100):
            if self.slicer.state(self.key)['send']['state'] != 'sending': break
            time.sleep(.01)
        self.assertEqual(self.slicer.state(self.key)['send']['filename'], 'my part.gcode.3mf'); self.assertEqual(seen, [(b'data', 4, 'my part.gcode.3mf')])

    def test_names_and_projects_are_checked(self):
        for name in ('a.exe', '../a.stl', '.a.stl', 'a\n.stl', ''):
            with self.subTest(name), self.assertRaises(ValueError): self.slicer.source_name(name)
        for key in ('', '../..', 'f' * 32, None):
            with self.subTest(key), self.assertRaises(ValueError): self.slicer.folder(key)
        self.assertEqual(self.slicer.print_name('ฝา #1/2;x', '.gcode'), 'ฝา _1_2_x.gcode')
        self.assertLessEqual(len(self.slicer.print_name('ฝ' * 200, '.gcode').encode()), 150)

    def test_own_filament_is_the_default(self):
        suggest = lambda **slot: self.slicer.suggest('qidi-q2', {'material': 'PETG', 'name': 'PETG', 'vendor': 'Generic', **slot})
        own = 'R3D PETG @Qidi Q2 0.4 nozzle'
        self.assertEqual(suggest(), own); self.assertEqual(suggest(material='', name='', vendor=''), own); self.assertEqual(suggest(vendor='QIDI', name='PETG Basic'), own)
        self.assertEqual(suggest(vendor='Bambu', name='PETG'), 'Bambu PETG @Qidi Q2 0.4 nozzle')
        self.assertEqual(suggest(material='PLA', name='PLA Rapido', vendor='QIDI'), 'Generic PLA @Qidi Q2 0.4 nozzle'); self.assertIsNone(suggest(material='PPS-CF', name='PPS-CF', vendor='QIDI'))
        values = self.slicer.settings_page('qidi-q2')['presets']['filament'][own]
        self.assertEqual([values[k] for k in ('nozzle_temperature', 'textured_plate_temp_initial_layer', 'textured_plate_temp', 'hot_plate_temp', 'pressure_advance', 'filament_max_volumetric_speed')], ['245', '80', '75', '45', '0.056', '21'])
        self.assertEqual({f['vendor'] for p in ('qidi-q2', 'snapmaker-u1', 'bambu-x2d') for f in self.slicer.catalog(p)['filaments']}, {'Bambu Lab', 'Generic', 'R3D'})

    def test_every_slot_gets_a_matching_preset(self):
        for profile in ('qidi-q2', 'snapmaker-u1', 'bambu-x2d'):
            for kind in ('PLA', 'PETG'):
                preset = self.slicer.suggest(profile, {'material': kind, 'name': kind, 'vendor': 'Generic'})
                self.assertEqual(next(f['type'] for f in self.slicer.catalog(profile)['filaments'] if f['id'] == preset), kind)


if __name__ == '__main__': unittest.main()
