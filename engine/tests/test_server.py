import asyncio
import json
import logging
import socket

import psutil
import pytest
from websockets.asyncio.client import connect
from websockets.exceptions import ConnectionClosed, InvalidStatus

from livecaptions import server

TOKEN = "secreto-de-prueba-1234567890"
ORIGIN = "moz-extension://5b1d3c2e-aaaa-bbbb-cccc-0123456789ab"
START = {"type": "start", "language": "auto", "preset": "balanced", "model": "large-v3-turbo"}


class FakeSession:
    instances = []

    def __init__(self, client_port, settings, emit):
        self.client_port, self.settings, self.closed = client_port, settings, False
        FakeSession.instances.append(self)
        emit({"type": "status", "state": "loading"})
        emit({"type": "status", "state": "listening", "source": "firefox"})
        emit({"type": "caption", "id": 1, "committed": "hola", "partial": "", "final": True,
              "language": "es"})

    def close(self):
        self.closed = True


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@pytest.fixture
async def port():
    FakeSession.instances = []
    number = free_port()
    srv = await server.serve(FakeSession, TOKEN, number)
    yield number
    srv.close()
    await srv.wait_closed()


def client(port, origin=ORIGIN):
    return connect(f"ws://127.0.0.1:{port}", origin=origin, proxy=None)


async def receive(ws):
    return json.loads(await asyncio.wait_for(ws.recv(), 2))


async def authenticated(ws):
    await ws.send(json.dumps({"type": "auth", "token": TOKEN}))
    assert await receive(ws) == {"type": "ready"}


async def test_binds_loopback_only(port):
    listening = [c for c in psutil.Process().net_connections("inet")
                 if c.status == psutil.CONN_LISTEN and c.laddr.port == port]
    assert listening and {c.laddr.ip for c in listening} == {"127.0.0.1"}


@pytest.mark.parametrize("origin", ["https://example.com", "null", None])
async def test_rejects_web_origin(port, origin):
    with pytest.raises(InvalidStatus) as error:
        async with client(port, origin):
            pass
    assert error.value.response.status_code == 403


async def test_bad_token_closes_4401(port):
    async with client(port) as ws:
        await ws.send(json.dumps({"type": "auth", "token": "otro"}))
        with pytest.raises(ConnectionClosed) as closed:
            await receive(ws)
    assert closed.value.rcvd.code == 4401


async def test_no_auth_in_2s_closes_4401(port):
    async with client(port) as ws:
        with pytest.raises(ConnectionClosed) as closed:
            await asyncio.wait_for(ws.recv(), 4)
    assert closed.value.rcvd.code == 4401


async def test_start_before_auth_closes_4401(port):
    async with client(port) as ws:
        await ws.send(json.dumps(START))
        with pytest.raises(ConnectionClosed) as closed:
            await receive(ws)
    assert closed.value.rcvd.code == 4401
    assert FakeSession.instances == []


async def test_start_streams_captions(port):
    async with client(port) as ws:
        await authenticated(ws)
        await ws.send(json.dumps(START))
        messages = [await receive(ws) for _ in range(3)]
    assert [m.get("state") for m in messages[:2]] == ["loading", "listening"]
    assert messages[2]["type"] == "caption" and messages[2]["committed"] == "hola"
    assert FakeSession.instances[0].settings == {"language": None, "preset": "balanced",
                                                 "model": "large-v3-turbo"}


@pytest.mark.parametrize("change", [{"preset": "rapidisimo"}, {"language": "fr"},
                                    {"model": "tiny"}])
async def test_invalid_start_returns_error(port, change):
    async with client(port) as ws:
        await authenticated(ws)
        await ws.send(json.dumps({**START, **change}))
        reply = await receive(ws)
        assert reply["type"] == "status" and reply["state"] == "error" and reply["message"]
        await ws.send(json.dumps(START))
        assert (await receive(ws))["state"] == "loading"


async def test_stop_closes_the_session(port):
    async with client(port) as ws:
        await authenticated(ws)
        await ws.send(json.dumps(START))
        await ws.send(json.dumps({"type": "stop"}))
        while (await receive(ws)).get("state") != "stopped":
            pass
    assert FakeSession.instances[0].closed


async def test_disconnect_stops_capture(port):
    async with client(port) as ws:
        await authenticated(ws)
        await ws.send(json.dumps(START))
        await receive(ws)
    await asyncio.sleep(0.2)
    assert FakeSession.instances[0].closed


async def test_new_client_replaces_the_old_one(port):
    async with client(port) as old:
        await authenticated(old)
        await old.send(json.dumps(START))
        await receive(old)
        async with client(port) as new:
            await authenticated(new)
            with pytest.raises(ConnectionClosed):
                while True:
                    await receive(old)
    assert FakeSession.instances[0].closed


async def test_session_gets_the_client_port(port):
    async with client(port) as ws:
        await authenticated(ws)
        await ws.send(json.dumps(START))
        await receive(ws)
        assert FakeSession.instances[0].client_port == ws.local_address[1]


async def test_logs_have_no_captions_or_token(port, caplog):
    caplog.set_level(logging.DEBUG)
    async with client(port) as ws:
        await authenticated(ws)
        await ws.send(json.dumps(START))
        for _ in range(3):
            await receive(ws)
    engine_logs = "\n".join(r.getMessage()
                             for r in caplog.records if not r.name.startswith("websockets.client"))
    assert engine_logs and TOKEN not in engine_logs and "hola" not in engine_logs


def test_token_is_created_once_and_reused(tmp_path):
    path = tmp_path / "LiveCaptions" / "token"
    first = server.load_token(path)
    assert len(first) >= 40 and server.load_token(path) == first
