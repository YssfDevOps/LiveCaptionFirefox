import socket
import subprocess
import sys

import pytest

from tools import privacy

LEAKY = """
import socket, sys, time
s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.connect(("192.0.2.1", 9)); lan = s.getsockname()[0]
server = socket.socket(); server.bind((lan, 0)); server.listen()
client = socket.create_connection((lan, server.getsockname()[1]))
print("ready", flush=True); time.sleep(30)
"""
LOOPBACK = """
import socket, time
server = socket.socket(); server.bind(("127.0.0.1", 0)); server.listen()
client = socket.create_connection(("127.0.0.1", server.getsockname()[1]))
print("ready", flush=True); time.sleep(30)
"""


def lan_ip():
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.connect(("192.0.2.1", 9))  # UDP: no envía nada, solo elige la interfaz
        return s.getsockname()[0]


def spawn(code):
    process = subprocess.Popen([sys.executable, "-c", code], stdout=subprocess.PIPE, creationflags=subprocess.CREATE_NO_WINDOW)
    process.stdout.readline()
    return process


@pytest.mark.skipif(lan_ip().startswith("127."), reason="sin red local")
def test_detects_connection_to_another_local_address():
    process = spawn(LEAKY)
    try:
        problems = privacy.network_problems(privacy.tree(process.pid), allowed_listen={})
    finally:
        process.kill()
    assert any(lan_ip() in p for p in problems)


def test_loopback_only_is_fine():
    process = spawn(LOOPBACK)
    try:
        problems = privacy.network_problems(privacy.tree(process.pid), allowed_listen=None)
    finally:
        process.kill()
    assert problems == []


def test_unexpected_listening_port_is_reported():
    process = spawn(LOOPBACK)
    try:
        problems = privacy.network_problems(privacy.tree(process.pid), allowed_listen={47653})
    finally:
        process.kill()
    assert any("escucha" in p for p in problems)


def test_new_files_are_reported(tmp_path):
    before = privacy.snapshot([tmp_path])
    (tmp_path / "audio.raw").write_bytes(b"x")
    assert privacy.new_files(before, privacy.snapshot([tmp_path])) == [str(tmp_path / "audio.raw")]


def test_bytecode_cache_is_not_user_data(tmp_path):
    before = privacy.snapshot([tmp_path])
    (tmp_path / "__pycache__").mkdir()
    (tmp_path / "__pycache__" / "x.pyc").write_bytes(b"x")
    assert privacy.new_files(before, privacy.snapshot([tmp_path])) == []
