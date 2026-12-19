"""Native messaging de Firefox: mensajes JSON por stdin/stdout, precedidos de su longitud.

Firefox arranca el motor cuando el add-on lo necesita y solo deja hablar con él a ese add-on.
No hay puerto de red: nada más en el PC ni fuera de él puede conectarse.
"""
import json
import logging
import struct
import threading
from collections.abc import Callable
from typing import BinaryIO

from .config import LANGUAGES, MODELS, PRESETS

log = logging.getLogger(__name__)

_MAX_INCOMING = 64 * 1024  # el add-on solo envía órdenes cortas


def read_message(stream: BinaryIO) -> object | None:
    """Siguiente mensaje, o None cuando Firefox cierra la conexión."""
    header = stream.read(4)
    if len(header) < 4:
        return None
    (length,) = struct.unpack("<I", header)
    if length > _MAX_INCOMING:
        raise ValueError("mensaje demasiado grande")
    body = stream.read(length)
    if len(body) < length:
        return None
    try:
        return json.loads(body)
    except ValueError:
        return {}


def write_message(stream: BinaryIO, message: dict) -> None:
    body = json.dumps(message, ensure_ascii=False).encode()
    stream.write(struct.pack("<I", len(body)) + body)
    stream.flush()


class Writer:
    """emit() seguro desde varios hilos: cada mensaje sale entero."""

    def __init__(self, stream: BinaryIO):
        self._stream = stream
        self._lock = threading.Lock()

    def __call__(self, message: dict) -> None:
        with self._lock:
            try:
                write_message(self._stream, message)
            except (OSError, ValueError):
                pass  # Firefox ya cerró la conexión; el bucle principal lo verá


def _settings(message: dict) -> dict | str:
    language, preset, model = (message.get(k) for k in ("language", "preset", "model"))
    if language == "ko":
        language = "auto"  # el add-on 0.2.0 aún ofrece coreano; ya no se transcribe
    if language not in LANGUAGES:
        return "Idioma no disponible."
    if preset not in PRESETS:
        return "Ajuste de retraso no válido."
    if model not in MODELS:
        return "Modelo no disponible."
    # "tab": el add-on manda el audio del vídeo; si no (vídeo con DRM, add-on antiguo), se
    # captura lo que suena en Firefox.
    source = "tab" if message.get("source") == "tab" else "process"
    return {"language": None if language == "auto" else language, "preset": preset,
            "model": model, "source": source}


def serve(make_session: Callable, stdin: BinaryIO, stdout: BinaryIO,
          firefox_pid: int | None) -> None:
    """Atiende al add-on hasta que Firefox cierra la conexión."""
    emit = Writer(stdout)
    emit({"type": "ready"})
    session = None
    try:
        while (message := read_message(stdin)) is not None:
            kind = message.get("type") if isinstance(message, dict) else None
            if kind in ("start", "stop") and session is not None:
                session.close()
                session = None
            if kind == "start":
                settings = _settings(message)
                if isinstance(settings, str):
                    emit({"type": "status", "state": "error", "code": "settings", "message": settings})
                else:
                    session = make_session(firefox_pid, settings, emit)
            elif kind == "stop":
                emit({"type": "status", "state": "stopped"})
            elif kind == "audio" and session is not None:
                session.push(message.get("data"), message.get("rate"))
            elif kind == "mute" and session is not None:
                session.mute(message.get("muted") is True)
    finally:
        if session is not None:
            session.close()
        log.info("Firefox ha cerrado la conexión")
