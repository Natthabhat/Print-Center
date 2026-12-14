import unittest
from unittest.mock import patch
import app


class FileChangeTests(unittest.TestCase):
    def test_change_notice_names_only_the_changed_files(self):
        self.assertEqual(app.changed_paths({'action': 'modify_file', 'item': {'path': 'a.gcode', 'root': 'gcodes'}}), {'a.gcode'})
        self.assertEqual(app.changed_paths({'action': 'move_file', 'item': {'path': 'b.gcode'}, 'source_item': {'path': 'a.gcode'}}), {'a.gcode', 'b.gcode'})
        for change in ({'action': 'delete_dir', 'item': {'path': 'x'}}, {'action': 'create_file'}, True, None):
            self.assertIsNone(app.changed_paths(change))

    def test_file_list_is_reused_while_live_connection_is_up(self):
        printer = {'id': 'qidi-test', 'url': 'http://192.0.2.1:7125'}
        class Feed: mode = 'websocket'
        app.CURRENT.printer = printer
        app.FILE_LISTS.clear()
        with patch.object(app, 'feed_for', return_value=Feed()), patch.object(app, 'api', return_value={'result': []}) as api:
            for _ in range(5): app.printer_files()
            self.assertEqual(api.call_count, 1)
            app.printer_files(refresh=True)
            self.assertEqual(api.call_count, 2)
        app.FILE_LISTS.clear()



class PrintEtaTests(unittest.TestCase):
    meta = {'estimated_time': 4623, 'gcode_start_byte': 16362, 'gcode_end_byte': 9506709}

    def test_early_print_follows_the_slicer_estimate(self):
        # U1 at 14.6% after 24.5 min of slow first layers: the printer shows about 1 h 6 min left.
        left = app.print_eta({'state': 'printing', 'print_duration': 1468}, {'progress': .147, 'file_position': 1402931}, self.meta)
        self.assertAlmostEqual(left / 60, 67, delta=3)

    def test_late_print_trusts_the_measured_rate(self):
        left = app.print_eta({'state': 'printing', 'print_duration': 9000}, {'progress': .9, 'file_position': 8557674}, self.meta)
        self.assertGreater(left, 4623 * .1 * 1.5)

    def test_without_slicer_estimate_uses_measured_rate(self):
        self.assertAlmostEqual(app.print_eta({'state': 'printing', 'print_duration': 600}, {'progress': .5}, {}), 600)
        self.assertIsNone(app.print_eta({'state': 'printing', 'print_duration': 5}, {'progress': .01}, {}))
        self.assertIsNone(app.print_eta({'state': 'standby'}, {'progress': .5}, self.meta))

    def test_status_gets_remaining_time_without_waiting(self):
        printer = {'id': 'eta-test', 'url': 'http://192.0.2.1:7125'}
        status = {'print_stats': {'state': 'printing', 'filename': 'a.gcode', 'print_duration': 1468},
                  'virtual_sdcard': {'progress': .147, 'file_position': 1402931}}
        with patch.object(app, 'metadata', return_value=self.meta), patch.object(app, 'printer_profile', return_value='qidi'):
            app.ESTIMATES.pop(('eta-test', 'a.gcode'), None)
            first = app.with_eta(printer, status)
            for _ in range(100):
                if app.ESTIMATES.get(('eta-test', 'a.gcode'), (0, None))[1]: break
                import time; time.sleep(.01)
            second = app.with_eta(printer, status)
        self.assertNotIn('remaining_time', status['print_stats'])
        self.assertAlmostEqual(second['print_stats']['remaining_time'] / 60, 67, delta=3)
        self.assertIn('remaining_time', first['print_stats'])

if __name__ == '__main__':
    unittest.main()
