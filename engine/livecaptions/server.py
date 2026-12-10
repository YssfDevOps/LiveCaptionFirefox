"""WebSocket en 127.0.0.1. Solo atiende al add-on: origen moz-extension:// y token."""
import asyncio
import hmac
import json
import logging
from collections.abc import Callable
from http import HTTPStatus

from websockets.asyncio.server import Server, ServerConnection
from websockets.asyncio.server import serve as websockets_serve
from websockets.exceptions import ConnectionClosed

from .config import HOST, LANGUAGES, MODELS, PORT, PRESETS, load_token  # noqa: F401

log = logging.getLogger(__name__)
# En DEBUG la librería registra el contenido de cada mensaje: token y subtítulos.
_frames_log = logging.getLogger("livecaptions.websocket")
_frames_log.setLevel(logging.INFO)

AUTH_TIMEOUT_S = 2.0
CLOSE_UNAUTHORIZED = 4401
CLOSE_REPLACED = 4000


def _check_origin(connection: ServerConnection, request):
    # Una web cualquiera puede intentar abrir ws://127.0.0.1: se corta antes de mirar el token.
    if not (request.headers.get("Origin") or "").startswith("moz-extension://"):
        log.warning("Conexión rechazada por su origen")
        return connection.respond(HTTPStatus.FORBIDDEN, "Origen no permitido\n")
    return None


def _settings(message: dict) -> dict | str:
    language, preset, model = (message.get(k) for k in ("language", "preset", "model"))
    if language not in LANGUAGES:
        return "Idioma no disponible."
    if preset not in PRESETS:
        return "Ajuste de retraso no válido."
    if model not in MODELS:
        return "Modelo no disponible."
    return {"language": None if language == "auto" else language, "preset": preset,
            "model": model}


class _Hub:
    def __init__(self, make_session: Callable, token: str):
        self._make_session = make_session
        self._token = token
        self._active: ServerConnection | None = None

    async def handle(self, ws: ServerConnection) -> None:
        if not await self._authenticate(ws):
            return
        if self._active is not None:
            await self._active.close(CLOSE_REPLACED, "Otra conexión ha tomado el control")
        self._active = ws
        log.info("Add-on conectado")
        loop = asyncio.get_running_loop()
        outbox: asyncio.Queue = asyncio.Queue()

        def emit(message: dict) -> None:
            loop.call_soon_threadsafe(outbox.put_nowait, message)

        async def sender():
            while True:
                await ws.send(json.dumps(await outbox.get()))

        sending = asyncio.create_task(sender())
        session = None
        try:
            async for raw in ws:
                message = _parse(raw)
                kind = message.get("type")
                if kind in ("start", "stop") and session is not None:
                    await asyncio.to_thread(session.close)
                    session = None
                if kind == "start":
                    settings = _settings(message)
                    if isinstance(settings, str):
                        emit({"type": "status", "state": "error", "message": settings})
                        continue
                    session = await asyncio.to_thread(
                        self._make_session, ws.remote_address[1], settings, emit)
                elif kind == "stop":
                    emit({"type": "status", "state": "stopped"})
        except ConnectionClosed:
            pass
        finally:
            if session is not None:
                await asyncio.to_thread(session.close)
            await asyncio.sleep(0)  # deja salir lo que esté en cola antes de cortar
            sending.cancel()
            if self._active is ws:
                self._active = None
            log.info("Add-on desconectado")

    async def _authenticate(self, ws: ServerConnection) -> bool:
        try:
            message = _parse(await asyncio.wait_for(ws.recv(), AUTH_TIMEOUT_S))
        except (TimeoutError, ConnectionClosed):
            message = {}
        token = message.get("token") if message.get("type") == "auth" else None
        if not isinstance(token, str) or not hmac.compare_digest(token.encode(),
                                                                 self._token.encode()):
            log.warning("Autenticación fallida")
            await ws.close(CLOSE_UNAUTHORIZED, "Token no válido")
            return False
        await ws.send(json.dumps({"type": "ready"}))
        return True


def _parse(raw) -> dict:
    try:
        message = json.loads(raw)
    except (TypeError, ValueError):
        return {}
    return message if isinstance(message, dict) else {}


async def serve(make_session: Callable, token: str, port: int = PORT) -> Server:
    """make_session(client_port, settings, emit) crea una sesión con .close()."""
    hub = _Hub(make_session, token)
    return await websockets_serve(hub.handle, HOST, port, process_request=_check_origin,
                                  max_size=64 * 1024, logger=_frames_log)
