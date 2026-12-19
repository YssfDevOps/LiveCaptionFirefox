import threading
import time

import numpy as np

from livecaptions import session
from livecaptions.stream import Caption

import pytest


@pytest.fixture(autouse=True)
def no_cached_models(monkeypatch):
    monkeypatch.setattr(session, "_models", {})


SETTINGS = {"language": None, "preset": "fast", "model": "large-v3-turbo"}


class FakeCapture:
    source = "firefox"

    def __init__(self, fail=False):
        self.closed, self.fail = False, fail

    def read(self):
        if self.fail:
            raise RuntimeError("dispositivo perdido")
        return np.zeros(160, np.float32)

    def close(self):
        self.closed = True


class FakeStream:
    def __init__(self, *args, **kwargs):
        self.steps = 0

    def feed(self, audio):
        pass

    def step(self):
        self.steps += 1
        return Caption(self.steps, "hola", "", True, "es") if self.steps == 1 else None


def run(monkeypatch, capture, loads=None):
    messages, got_caption = [], threading.Event()
    monkeypatch.setattr(session, "open_capture", lambda pid: capture)
    monkeypatch.setattr(session, "CaptionStream", FakeStream)
    monkeypatch.setattr(session, "_separator", lambda: None)
    monkeypatch.setattr(session, "Transcriber", lambda model: (loads if loads is not None else []).append(model))

    def emit(message):
        messages.append(message)
        if message["type"] == "caption" or message.get("state") == "error":
            got_caption.set()

    s = session.Session(5000, SETTINGS, emit)
    got_caption.wait(5)
    return s, messages


def test_reports_progress_then_captions(monkeypatch):
    capture = FakeCapture()
    s, messages = run(monkeypatch, capture)
    s.close()
    assert [m.get("state") for m in messages[:2]] == ["loading", "listening"]
    assert messages[1]["source"] == "firefox"
    assert messages[2] == {"type": "caption", "id": 1, "committed": "hola", "partial": "",
                           "final": True, "language": "es"}
    assert capture.closed


def test_capture_failure_is_reported_with_a_code(monkeypatch):
    # El add-on traduce el código; el mensaje queda para quien lea el registro.
    s, messages = run(monkeypatch, FakeCapture(fail=True))
    s.close()
    assert messages[-1]["state"] == "error"
    assert messages[-1]["code"] == "audio_lost"
    assert "audio" in messages[-1]["message"]


def test_model_is_loaded_once(monkeypatch):
    loads = []
    for _ in range(2):
        s, _ = run(monkeypatch, FakeCapture(), loads)
        s.close()
    assert loads == ["large-v3-turbo"]


def test_close_returns_quickly(monkeypatch):
    s, _ = run(monkeypatch, FakeCapture())
    started = time.monotonic()
    s.close()
    assert time.monotonic() - started < 1
