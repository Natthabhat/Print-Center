import unittest,time,threading
from frame_cache import FrameCache
class FrameTests(unittest.TestCase):
 def test_readers_share_frame_and_stale_frames_fail(self):
  calls=[]
  cache=FrameCache(lambda:(calls.append(1) or b'\xff\xd8image\xff\xd9'))
  try:
   self.assertEqual(cache.snapshot(),b'\xff\xd8image\xff\xd9')
   for _ in range(10):cache.snapshot()
   self.assertEqual(len(calls),1)
   with cache.condition:cache.at=time.monotonic()-20
   self.assertEqual(cache.snapshot(),b'\xff\xd8image\xff\xd9')  # a stale frame is refreshed on demand
   self.assertEqual(len(calls),2)
  finally:cache.close()
 def test_invalid_image_not_cached(self):
  event=threading.Event()
  def read():event.set();return b'not jpeg'
  cache=FrameCache(read)
  try:
   event.wait(1)
   time.sleep(.01)
   self.assertIsNone(cache.frame)
   self.assertIn('JPEG',cache.error)
  finally:cache.close()
 def test_idle_cache_stops_polling_and_wakes_for_a_viewer(self):
  import frame_cache
  calls=[]
  cache=FrameCache(lambda:(calls.append(1) or b'\xff\xd8x\xff\xd9'))
  try:
   cache.snapshot()
   with cache.condition:cache.viewed=time.monotonic()-60  # everyone left
   cache.wake.set();time.sleep(.2);before=len(calls)
   time.sleep(1.2)
   self.assertEqual(len(calls),before)  # nobody watching: no more camera requests
   with cache.condition:cache.at=time.monotonic()-30
   self.assertEqual(cache.snapshot(),b'\xff\xd8x\xff\xd9')
   self.assertGreater(len(calls),before)
  finally:cache.close()
 def test_failing_camera_still_reports_error(self):
  def read():raise OSError('camera offline')
  cache=FrameCache(read)
  try:
   with self.assertRaisesRegex(ValueError,'camera offline'):cache.snapshot()
  finally:cache.close()
if __name__=='__main__':unittest.main()
