import io
import json
import struct
import threading

import pytest

from livecaptions import native

START = {"type": "start", "language": "auto", "preset": "balanced", "model": "large-v3-turbo"}


def frame(message) -> bytes:
    body = json.dumps(message).encode()
    return struct.pack("<I", len(body)) + body


def frames(*messages) -> io.BytesIO:
    return io.BytesIO(b"".join(frame(m) for m in messages))


def decode(data: bytes) -> list[dict]:
    out, stream = [], io.BytesIO(data)
    while (message := native.read_message(stream)) is not None:
        out.append(message)
    return out


class FakeSession:
    instances = []

    def __init__(self, firefox_pid, settings, emit):
        self.firefox_pid, self.settings, self.closed = firefox_pid, settings, False
        FakeSession.instances.append(self)
        emit({"type": "status", "state": "listening", "source": "firefox"})

    def close(self):
        self.closed = True

    def push(self, data, rate):
        self.__dict__.setdefault("pushed", []).append((data, rate))

    def mute(self, muted):
        self.muted = muted


@pytest.fixture(autouse=True)
def reset():
    FakeSession.instances = []


def run(stdin):
    stdout = io.BytesIO()
    native.serve(FakeSession, stdin, stdout, firefox_pid=1234)
    return decode(stdout.getvalue())


def test_message_roundtrip():
    out = io.BytesIO()
    native.write_message(out, {"type": "caption", "committed": "año"})
    assert native.read_message(io.BytesIO(out.getvalue())) == {"type": "caption", "committed": "año"}


def test_eof_and_truncated_input_end_the_stream():
    assert native.read_message(io.BytesIO(b"")) is None
    assert native.read_message(io.BytesIO(b"\x10\x00")) is None
    assert native.read_message(io.BytesIO(struct.pack("<I", 50) + b"{}")) is None


def test_oversized_message_is_refused():
    with pytest.raises(ValueError):
        native.read_message(io.BytesIO(struct.pack("<I", 10 * 1024 * 1024)))


def test_ready_first_then_session_output():
    out = run(frames(START))
    assert out[0] == {"type": "ready"}
    assert out[1]["state"] == "listening"
    assert FakeSession.instances[0].firefox_pid == 1234
    assert FakeSession.instances[0].settings == {"language": None, "preset": "balanced",
                                                 "model": "large-v3-turbo", "source": "process"}


def test_firefox_closing_stdin_stops_the_session():
    run(frames(START))
    assert FakeSession.instances[0].closed


def test_stop_closes_the_session_and_reports_it():
    out = run(frames(START, {"type": "stop"}))
    assert FakeSession.instances[0].closed
    assert out[-1] == {"type": "status", "state": "stopped"}


def test_new_start_replaces_the_session():
    run(frames(START, {**START, "preset": "fast"}))
    assert [s.closed for s in FakeSession.instances] == [True, True]
    assert FakeSession.instances[1].settings["preset"] == "fast"


@pytest.mark.parametrize("change", [{"preset": "x"}, {"language": "fr"}, {"model": "tiny"}])
def test_invalid_start_reports_error_and_keeps_running(change):
    out = run(frames({**START, **change}, START))
    assert out[1]["state"] == "error" and out[1]["message"] and out[1]["code"] == "settings"
    assert len(FakeSession.instances) == 1


def test_garbage_is_ignored():
    out = run(frames("hola", [1, 2], {"type": "nada"}, START))
    assert out[-1]["state"] == "listening"


def test_emit_from_other_threads_is_not_interleaved():
    stdout = io.BytesIO()
    writer = native.Writer(stdout)
    threads = [threading.Thread(target=lambda: [writer({"type": "caption", "committed": "x" * 500})
                                               for _ in range(50)]) for _ in range(4)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert len(decode(stdout.getvalue())) == 200


def test_korean_from_an_old_add_on_means_detect():
    from livecaptions.native import _settings
    assert _settings({"language": "ko", "preset": "fast", "model": "large-v3-turbo"})["language"] is None


def test_audio_and_mute_reach_the_session():
    run(frames({"type": "start", "language": "auto", "preset": "fast", "model": "large-v3-turbo",
                   "source": "tab"},
                  {"type": "audio", "data": "AAA=", "rate": 48000}, {"type": "mute", "muted": True}))
    session = FakeSession.instances[0]
    assert session.settings["source"] == "tab"
    assert session.pushed == [("AAA=", 48000)]
    assert session.muted is True


def test_without_source_the_engine_captures_firefox():
    from livecaptions.native import _settings
    assert _settings({"language": "en", "preset": "fast", "model": "large-v3-turbo"})["source"] == "process"
