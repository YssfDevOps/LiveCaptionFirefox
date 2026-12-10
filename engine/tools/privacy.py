"""Comprueba que el motor no habla con nadie fuera de 127.0.0.1 ni deja archivos.

Uso (desde engine/): python -m tools.privacy [--expect-firewall]
Arranca el motor, le hace transcribir voz sintética que suena por los altavoces y
vigila mientras tanto sus conexiones y los archivos nuevos. Código 1 si algo falla.
"""
import argparse
import asyncio
import json
import os
import subprocess
import sys
import time
from pathlib import Path

import psutil

ENGINE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ENGINE))
from livecaptions.config import PORT, load_token, token_path  # noqa: E402

SPEECH = ("Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; "
          "$s.SetOutputToDefaultAudioDevice(); 1..3 | % { $s.Speak('This is a privacy check. "
          "The engine should only talk to this computer.') }")
WATCH_S = 25


def tree(pid: int) -> list[psutil.Process]:
    root = psutil.Process(pid)
    return [root, *root.children(recursive=True)]


def network_problems(processes: list[psutil.Process], allowed_listen: set | None) -> list[str]:
    problems = []
    for process in processes:
        try:
            connections = process.net_connections("inet")
        except psutil.Error:
            continue
        for c in connections:
            local = c.laddr.ip if c.laddr else ""
            remote = c.raddr.ip if c.raddr else ""
            where = f"{process.name()} ({process.pid}) {local}:{c.laddr.port if c.laddr else ''}"
            if c.status == psutil.CONN_LISTEN:
                if local not in ("127.0.0.1", "::1"):
                    problems.append(f"{where} escucha fuera de 127.0.0.1")
                elif allowed_listen is not None and c.laddr.port not in allowed_listen:
                    problems.append(f"{where} escucha en un puerto inesperado")
            elif remote and remote not in ("127.0.0.1", "::1"):
                problems.append(f"{where} conectado a {remote}")
            elif local and local not in ("127.0.0.1", "::1", "0.0.0.0", "::"):
                problems.append(f"{where} usa una dirección que no es local")
    return problems


def snapshot(folders: list[Path]) -> set[str]:
    files = set()
    for folder in folders:
        if folder.is_dir():
            files.update(str(p) for p in folder.rglob("*") if p.is_file())
    return files


def new_files(before: set[str], after: set[str]) -> list[str]:
    # Los .pyc son código compilado, no datos del usuario.
    return sorted(p for p in after - before if "__pycache__" not in Path(p).parts)


def firewall_blocks(python: str) -> bool:
    """192.0.2.1 es una dirección de documentación: nunca se enruta a ningún sitio."""
    code = ("import socket, sys\n"
            "try:\n socket.create_connection(('192.0.2.1', 443), timeout=3)\n"
            "except OSError as e:\n sys.exit(0 if getattr(e, 'winerror', None) == 10013 else 1)\n"
            "sys.exit(1)")
    return subprocess.run([python, "-c", code]).returncode == 0


async def listen_for_captions(seconds: float) -> int:
    from websockets.asyncio.client import connect
    received = 0
    async with connect(f"ws://127.0.0.1:{PORT}", origin="moz-extension://privacy-check",
                       proxy=None) as ws:
        await ws.send(json.dumps({"type": "auth", "token": load_token()}))
        await ws.send(json.dumps({"type": "start", "language": "auto", "preset": "balanced",
                                  "model": "large-v3-turbo"}))
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            try:
                message = json.loads(await asyncio.wait_for(ws.recv(), end - time.monotonic()))
            except TimeoutError:
                break
            if message.get("type") == "caption" and message.get("committed"):
                received += 1
            if message.get("state") == "error":
                raise RuntimeError(message.get("message"))
    return received


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--expect-firewall", action="store_true")
    args = parser.parse_args()
    load_token()
    folders = [ENGINE, token_path().parent, Path(os.environ["TEMP"]),
               Path.home() / ".cache" / "huggingface"]
    before = snapshot(folders)
    problems: list[str] = []
    opened: set[str] = set()

    engine = subprocess.Popen([sys.executable, "-m", "livecaptions"], cwd=ENGINE,
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    speaker = None
    try:
        time.sleep(3)
        if engine.poll() is not None:
            print(f"El motor no arrancó. ¿Está ya abierto en el puerto {PORT}?")
            return 1
        loop = asyncio.new_event_loop()
        listening = loop.run_in_executor(None, lambda: asyncio.run(listen_for_captions(WATCH_S)))
        speaker = subprocess.Popen(["powershell.exe", "-NoProfile", "-Command", SPEECH])
        end = time.monotonic() + WATCH_S
        while time.monotonic() < end:
            processes = tree(engine.pid)
            problems += network_problems(processes, allowed_listen={PORT})
            for process in processes:
                try:
                    opened.update(f.path for f in process.open_files())
                except psutil.Error:
                    pass
            time.sleep(0.2)
        captions = loop.run_until_complete(listening)
        if captions == 0:
            problems.append("El motor no generó subtítulos: la comprobación no es válida")
        if args.expect_firewall:
            python = next(p.exe() for p in tree(engine.pid) if "runtime" in p.exe())
            if not firewall_blocks(python):
                problems.append("El firewall no bloquea la salida del motor")
    finally:
        engine.kill()
        if speaker:
            speaker.kill()

    created = new_files(before, snapshot(folders))
    temp = str(Path(os.environ["TEMP"]))
    problems += [f"archivo nuevo: {p}" for p in created
                 if not p.startswith(temp) or p in opened]
    for problem in sorted(set(problems)):
        print("FALLO", problem)
    if not problems:
        print(f"Correcto: {captions} subtítulos, solo conexiones con 127.0.0.1 y ningún archivo nuevo.")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
