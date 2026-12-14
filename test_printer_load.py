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


if __name__ == '__main__':
    unittest.main()
