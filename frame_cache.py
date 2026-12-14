"""One bounded snapshot producer per printer, shared by all viewers.

Frames are fetched only while someone is watching: about two a second during viewing, and none at all
once every viewer has left, so an idle dashboard puts no camera load on the printer or its Wi-Fi.
"""
import threading, time

VIEWING = .5     # seconds between frames while someone watches
LINGER = 15      # keep refreshing this long after the last viewer request
FRESH = 12       # a frame older than this is never served
IDLE_WAIT = 300  # an idle producer sleeps until a viewer wakes it


class FrameCache:
    def __init__(self, read):
        self.read = read
        self.condition = threading.Condition()
        self.stop = threading.Event()
        self.wake = threading.Event()
        self.frame = None; self.at = 0; self.viewed = 0; self.error = 'Camera warming up'
        self.wake.set()
        threading.Thread(target=self.run, daemon=True).start()

    def close(self):
        self.stop.set(); self.wake.set()

    def run(self):
        while not self.stop.is_set():
            self.wake.clear()
            try:
                frame = self.read()
                if not isinstance(frame, bytes) or len(frame) > 4 * 1024 * 1024 or not frame.startswith(b'\xff\xd8') or b'\xff\xd9' not in frame[-16:]:
                    raise ValueError('Camera returned an incomplete JPEG')
                with self.condition:
                    self.frame = frame; self.at = time.monotonic(); self.error = None; self.condition.notify_all()
            except Exception as e:
                with self.condition:
                    self.error = str(e); self.condition.notify_all()
            watched = time.monotonic() - self.viewed < LINGER
            self.wake.wait(3 if watched and self.error else VIEWING if watched else IDLE_WAIT)

    def snapshot(self):
        with self.condition:
            asked = time.monotonic()
            self.viewed = asked
            if self.frame is None or asked - self.at > FRESH:
                # Nobody was watching, so the producer is asleep: wake it and wait for a fresh frame.
                self.wake.set()
                self.condition.wait_for(lambda: (self.frame is not None and self.at >= asked) or self.stop.is_set(), timeout=6)
            elif asked - self.at > VIEWING * 2:
                self.wake.set()
            if self.frame is None or time.monotonic() - self.at > FRESH:
                raise ValueError(self.error or 'Camera frame expired')
            return self.frame
