"""Captura del audio: la del vídeo que manda el add-on (TabCapture) o la de WASAPI (Capture).
El audio solo existe en sus colas en memoria."""
import base64
import binascii
import threading
from typing import Literal

import numpy as np
import psutil
import pyaudiowpatch as pyaudio
from proctap._native import ProcessLoopback

from .audio import Resampler, to_stereo48k
from .config import SAMPLE_RATE

_FIREFOX = "firefox.exe"
_MAX_PENDING = SAMPLE_RATE * 30
_POLL_S = 0.01


def firefox_ancestor_pid(pid: int) -> int | None:
    """PID raíz del Firefox que arrancó este proceso (Firefox lanza el motor vía cmd.exe)."""
    try:
        process = psutil.Process(pid)
        while process is not None and process.name().lower() != _FIREFOX:
            process = process.parent()
        if process is None:
            return None
        while (parent := process.parent()) and parent.name().lower() == _FIREFOX:
            process = parent
        return process.pid
    except psutil.Error:
        return None


class _ProcessSource:
    def __init__(self, pid: int):
        self._native = ProcessLoopback(pid)
        # La librería pasa en silencio a capturar todo el sistema si falla.
        if not self._native.is_process_specific():
            raise RuntimeError("captura por proceso no disponible")
        fmt = self._native.get_format()
        if (fmt["sample_rate"], fmt["channels"], fmt["bits_per_sample"]) != (48000, 2, 32):
            raise RuntimeError("formato de captura inesperado")
        self._native.start()

    def read(self) -> bytes | None:
        return self._native.read()

    def close(self) -> None:
        self._native.stop()


class _SystemSource:
    def __init__(self):
        self._audio = pyaudio.PyAudio()
        try:
            device = self._audio.get_default_wasapi_loopback()
            rate, channels = int(device["defaultSampleRate"]), device["maxInputChannels"]
            self._adapt = to_stereo48k(rate, channels)
            self._stream = self._audio.open(
                format=pyaudio.paFloat32, channels=channels, rate=rate, input=True,
                input_device_index=device["index"], frames_per_buffer=rate // 100)
        except BaseException:
            self._audio.terminate()
            raise

    def read(self) -> bytes | None:
        # Sin sonido WASAPI no entrega nada: nunca se hace una lectura bloqueante.
        frames = self._stream.get_read_available()
        return self._adapt(self._stream.read(frames)) if frames else None

    def close(self) -> None:
        self._stream.close()
        self._audio.terminate()


class Capture:
    def __init__(self, pid: int | None):
        self.source: Literal["firefox", "system"]
        self._pid = pid
        self._pending: list[np.ndarray] = []
        self._lock = threading.Lock()
        self._error: Exception | None = None
        self._stop = threading.Event()
        self._opened = threading.Event()
        # COM: la fuente se crea, se lee y se cierra en el mismo hilo.
        self._thread = threading.Thread(target=self._run, name="capture", daemon=True)
        self._thread.start()
        self._opened.wait()
        if self._error:
            raise self._error

    def _open(self):
        if self._pid is not None:
            try:
                source = _ProcessSource(self._pid)
                self.source = "firefox"
                return source
            except Exception:
                pass  # se usa todo el sistema; self.source se lo dice al usuario
        self.source = "system"
        return _SystemSource()

    def _run(self) -> None:
        source = None
        try:
            source = self._open()
            self._opened.set()
            resampler = Resampler()
            while not self._stop.is_set():
                data = source.read()
                if not data:
                    self._stop.wait(_POLL_S)
                    continue
                audio = resampler.process(data)
                with self._lock:
                    self._pending.append(audio)
                    while sum(map(len, self._pending)) > _MAX_PENDING:
                        self._pending.pop(0)
        except Exception as error:
            self._error = error
        finally:
            self._opened.set()
            if source:
                source.close()

    def read(self) -> np.ndarray:
        if self._error:
            raise self._error
        with self._lock:
            pending, self._pending = self._pending, []
        return np.concatenate(pending) if pending else np.empty(0, np.float32)

    def close(self) -> None:
        self._stop.set()
        self._thread.join(timeout=2)
        with self._lock:
            self._pending.clear()


def open_capture(pid: int | None) -> Capture:
    return Capture(pid)


_RATES = range(8000, 192001)


class TabCapture:
    """Audio del <video> subtitulado, que el add-on envía en mensajes: no se oye nada más."""

    source = "tab"

    def __init__(self):
        self._pending: list[np.ndarray] = []
        self._lock = threading.Lock()
        self._rate = None
        self._adapt = self._resampler = None

    def push(self, data: str, rate: int) -> None:
        """data: PCM mono de 16 bits en base64, a `rate` Hz."""
        if not isinstance(data, str) or rate not in _RATES:
            return
        try:
            pcm = np.frombuffer(base64.b64decode(data, validate=True), np.int16)
        except (binascii.Error, ValueError):
            return
        if rate != self._rate:  # otro vídeo u otra tarjeta de sonido
            self._rate, self._adapt, self._resampler = rate, to_stereo48k(rate, 1), Resampler()
        audio = self._resampler.process(self._adapt((pcm / 32768).astype(np.float32).tobytes()))
        with self._lock:
            self._pending.append(audio)
            while sum(map(len, self._pending)) > _MAX_PENDING:
                self._pending.pop(0)

    def read(self) -> np.ndarray:
        with self._lock:
            pending, self._pending = self._pending, []
        return np.concatenate(pending) if pending else np.empty(0, np.float32)

    def close(self) -> None:
        with self._lock:
            self._pending.clear()
