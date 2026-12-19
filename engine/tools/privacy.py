"""Comprueba que el motor no abre conexiones de red ni deja archivos.

Uso (desde engine/): python -m tools.privacy [--expect-firewall]
Arranca el motor como lo haría Firefox, le hace transcribir voz sintética que suena por
los altavoces y vigila mientras tanto sus conexiones y los archivos nuevos.
Código 1 si algo falla.
"""
import argparse
import os
import threading
import subprocess
import sys
import time
from pathlib import Path

import psutil

ENGINE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ENGINE))
from livecaptions.native import read_message, write_message  # noqa: E402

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
    return subprocess.run([python, "-c", code], creationflags=subprocess.CREATE_NO_WINDOW).returncode == 0


def count_captions(stdout, result: dict) -> None:
    while (message := read_message(stdout)) is not None:
        if message.get("type") == "caption" and message.get("committed"):
            result["captions"] = result.get("captions", 0) + 1
        if message.get("state") == "error":
            result["error"] = message.get("message")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--expect-firewall", action="store_true")
    args = parser.parse_args()
    folders = [ENGINE, Path(os.environ["TEMP"]), Path.home() / ".cache" / "huggingface"]
    before = snapshot(folders)
    problems: list[str] = []
    opened: set[str] = set()
    result: dict = {}

    engine = subprocess.Popen([sys.executable, "-m", "livecaptions"], cwd=ENGINE,
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                              stderr=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW)
    reader = threading.Thread(target=count_captions, args=(engine.stdout, result), daemon=True)
    reader.start()
    write_message(engine.stdin, {"type": "start", "language": "auto", "preset": "balanced",
                                 "model": "large-v3-turbo"})
    speaker = None
    try:
        time.sleep(3)
        speaker = subprocess.Popen(["powershell.exe", "-NoProfile", "-Command", SPEECH], creationflags=subprocess.CREATE_NO_WINDOW)
        end = time.monotonic() + WATCH_S
        while time.monotonic() < end and engine.poll() is None:
            processes = tree(engine.pid)
            # El motor no necesita la red para nada: ni escuchar ni conectarse.
            problems += network_problems(processes, allowed_listen=set())
            for process in processes:
                try:
                    opened.update(f.path for f in process.open_files())
                except psutil.Error:
                    pass
            time.sleep(0.2)
        if engine.poll() is not None:
            problems.append("El motor se cerró durante la comprobación")
        if result.get("error"):
            problems.append(f"El motor dio un error: {result['error']}")
        elif not result.get("captions"):
            problems.append("El motor no generó subtítulos: la comprobación no es válida")
        if args.expect_firewall:
            python = next(p.exe() for p in tree(engine.pid) if "runtime" in p.exe())
            if not firewall_blocks(python):
                problems.append("El firewall no bloquea la salida del motor")
    finally:
        engine.stdin.close()
        try:
            engine.wait(timeout=5)
        except subprocess.TimeoutExpired:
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
        print(f"Correcto: {result['captions']} subtítulos, ninguna conexión de red y ningún archivo nuevo.")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
