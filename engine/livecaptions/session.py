"""Una sesión: captura el audio de Firefox y emite subtítulos mientras el add-on lo pida."""
import logging
import threading
from collections.abc import Callable

from .capture import TabCapture, open_capture
from .config import PRESETS
from .stream import CaptionStream
from .transcriber import Transcriber

log = logging.getLogger(__name__)

_POLL_S = 0.02
_models: dict[str, Transcriber] = {}
_models_lock = threading.Lock()
_separators: list = []  # [Separator | None] una vez cargado (o fallido)


def _transcriber(model: str) -> Transcriber:
    with _models_lock:
        if model not in _models:
            _models.clear()  # un solo modelo en la GPU
            _models[model] = Transcriber(model)
        return _models[model]


def _separator():
    """El separador de voz, o None si no se puede cargar: sin él se subtitula igual."""
    with _models_lock:
        if not _separators:
            try:
                from .separation import Separator
                _separators.append(Separator())
            except Exception:
                log.warning("Sin separador de voz", exc_info=True)
                _separators.append(None)
        return _separators[0]


class Session:
    def __init__(self, firefox_pid: int | None, settings: dict, emit: Callable[[dict], None]):
        self._firefox_pid, self._settings, self._emit = firefox_pid, settings, emit
        self._stop = threading.Event()
        self._muted = False
        self._tab = TabCapture() if settings.get("source") == "tab" else None
        self._thread = threading.Thread(target=self._run, name="session", daemon=True)
        self._thread.start()

    def _run(self) -> None:
        emit, settings = self._emit, self._settings
        capture = None
        try:
            emit({"type": "status", "state": "loading"})
            try:
                transcriber = _transcriber(settings["model"])
            except FileNotFoundError as error:
                emit({"type": "status", "state": "error", "code": "model_missing", "message": str(error)})
                return
            except Exception:
                log.exception("No se pudo cargar el modelo")
                emit({"type": "status", "state": "error", "code": "gpu",
                      "message": "No se pudo cargar el modelo en la GPU."})
                return
            if self._stop.is_set():
                return
            try:
                capture = self._tab or open_capture(self._firefox_pid)
            except Exception:
                log.exception("No se pudo abrir la captura")
                emit({"type": "status", "state": "error", "code": "capture",
                      "message": "No se puede capturar el audio del PC."})
                return
            emit({"type": "status", "state": "listening", "source": capture.source})
            log.info("Escuchando (%s)", capture.source)
            separator = _separator()
            if self._stop.is_set():
                return
            stream = CaptionStream(transcriber, PRESETS[settings["preset"]], settings["language"],
                                   separator=separator)
            while not self._stop.wait(_POLL_S):
                try:
                    audio = capture.read()
                    # Silenciado: suena otra pestaña y la captura de Firefox la mezclaría.
                    stream.feed(audio if not self._muted else audio[:0])
                except Exception:
                    log.exception("La captura se ha interrumpido")
                    emit({"type": "status", "state": "error", "code": "audio_lost",
                          "message": "Se ha perdido el audio. Desactiva y vuelve a activar."})
                    return
                if caption := stream.step():
                    emit({"type": "caption", "id": caption.id, "committed": caption.committed,
                          "partial": caption.partial, "final": caption.final,
                          "language": caption.language})
        finally:
            if capture is not None:
                capture.close()

    def push(self, data, rate) -> None:
        if self._tab is not None:
            self._tab.push(data, rate)

    def mute(self, muted: bool) -> None:
        self._muted = muted

    def close(self) -> None:
        self._stop.set()
        if threading.current_thread() is not self._thread:
            self._thread.join(timeout=0.9)
