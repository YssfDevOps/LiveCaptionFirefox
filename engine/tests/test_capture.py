import subprocess
import sys
import time
from types import SimpleNamespace

import numpy as np
import pytest

from livecaptions import capture


class FakeProcess:
    def __init__(self, pid, name, parent=None):
        self.pid, self._name, self._parent = pid, name, parent

    def name(self):
        return self._name

    def parent(self):
        return self._parent


def ancestors(monkeypatch, process):
    monkeypatch.setattr(capture.psutil, "Process", lambda pid: process)


def test_firefox_pid_climbs_to_the_top_firefox(monkeypatch):
    explorer = FakeProcess(1, "explorer.exe")
    root = FakeProcess(2, "firefox.exe", explorer)
    shell = FakeProcess(3, "cmd.exe", root)
    ancestors(monkeypatch, FakeProcess(4, "python.exe", FakeProcess(5, "python.exe", shell)))
    assert capture.firefox_ancestor_pid(4) == 2


def test_firefox_pid_none_when_not_started_by_firefox(monkeypatch):
    ancestors(monkeypatch, FakeProcess(4, "python.exe", FakeProcess(3, "powershell.exe")))
    assert capture.firefox_ancestor_pid(4) is None


class FakeSource:
    def __init__(self, chunks=()):
        self.chunks, self.closed = list(chunks), False

    def read(self):
        return self.chunks.pop(0) if self.chunks else None

    def close(self):
        self.closed = True


def fail(*_):
    raise RuntimeError("no disponible")


def test_uses_process_source(monkeypatch):
    monkeypatch.setattr(capture, "_ProcessSource", lambda pid: FakeSource())
    monkeypatch.setattr(capture, "_SystemSource", fail)
    c = capture.open_capture(123)
    assert c.source == "firefox"
    c.close()


def test_falls_back_to_system(monkeypatch):
    monkeypatch.setattr(capture, "_ProcessSource", fail)
    monkeypatch.setattr(capture, "_SystemSource", lambda: FakeSource())
    c = capture.open_capture(123)
    assert c.source == "system"
    c.close()


def test_silent_library_fallback_is_not_reported_as_firefox(monkeypatch):
    class Native:
        def __init__(self, pid): pass
        def is_process_specific(self): return False
        def stop(self): pass
    monkeypatch.setattr(capture, "ProcessLoopback", Native)
    monkeypatch.setattr(capture, "_SystemSource", lambda: FakeSource())
    c = capture.open_capture(123)
    assert c.source == "system"
    c.close()


def test_read_returns_all_pending_audio_then_empty(monkeypatch):
    block = np.zeros((480, 2), np.float32).tobytes()
    source = FakeSource([block] * 3)
    monkeypatch.setattr(capture, "_SystemSource", lambda: source)
    c = capture.open_capture(None)
    time.sleep(0.2)
    assert len(c.read()) == 480
    assert len(c.read()) == 0
    c.close()
    assert source.closed


def test_source_failure_reaches_the_reader(monkeypatch):
    source = FakeSource()
    monkeypatch.setattr(capture, "_SystemSource", lambda: source)
    c = capture.open_capture(None)
    source.read = fail
    time.sleep(0.2)
    with pytest.raises(RuntimeError, match="no disponible"):
        c.read()
    c.close()


TONE = """
import sys, numpy as np, pyaudiowpatch as pa
t = np.arange(48000 * 4) / 48000
data = (0.02 * np.sin(2 * np.pi * 1000 * t)).astype(np.float32)
p = pa.PyAudio()
s = p.open(format=pa.paFloat32, channels=1, rate=48000, output=True)
print("ready", flush=True)
s.write(data.tobytes())
"""


@pytest.mark.hardware
def test_captures_only_the_target_process():
    player = subprocess.Popen([sys.executable, "-c", TONE], stdout=subprocess.PIPE, creationflags=subprocess.CREATE_NO_WINDOW)
    silent = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(30)"], creationflags=subprocess.CREATE_NO_WINDOW)
    captures = []
    try:
        player.stdout.readline()
        captures = [capture.open_capture(p.pid) for p in (player, silent)]
        assert [c.source for c in captures] == ["firefox", "firefox"]
        time.sleep(2)
        heard, other = (c.read() for c in captures)
        assert len(heard) > 16000
        peak = np.argmax(np.abs(np.fft.rfft(heard))) * 16000 / len(heard)
        assert peak == pytest.approx(1000, abs=5)
        assert len(other) == 0 or np.abs(other).max() < 1e-4
    finally:
        for c in captures:
            c.close()
        player.kill()
        silent.kill()


@pytest.mark.hardware
def test_system_capture_hears_the_default_device():
    player = subprocess.Popen([sys.executable, "-c", TONE], stdout=subprocess.PIPE, creationflags=subprocess.CREATE_NO_WINDOW)
    try:
        player.stdout.readline()
        c = capture.open_capture(None)
        time.sleep(2)
        heard = c.read()
        c.close()
        assert c.source == "system" and len(heard) > 16000
    finally:
        player.kill()


def test_tab_audio_is_resampled_to_16k():
    import base64
    from livecaptions.capture import TabCapture
    tab = TabCapture()
    rate = 44100
    tone = (np.sin(2 * np.pi * 440 * np.arange(rate) / rate) * 16000).astype(np.int16)
    for chunk in np.array_split(tone, 10):
        tab.push(base64.b64encode(chunk.tobytes()).decode(), rate)
    audio = tab.read()
    assert abs(len(audio) - 16000) < 50
    assert 0.4 < np.abs(audio[2000:-2000]).max() < 0.55
    assert len(tab.read()) == 0


@pytest.mark.parametrize("data, rate", [("no es base64!", 48000), ("AAA=", 1000), (None, 48000)])
def test_bad_tab_audio_is_ignored(data, rate):
    from livecaptions.capture import TabCapture
    tab = TabCapture()
    tab.push(data, rate)
    assert len(tab.read()) == 0
