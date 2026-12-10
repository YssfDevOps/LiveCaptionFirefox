"""Firefox arranca el motor con native messaging; también vale para probarlo a mano."""
import logging
import os
import sys

from .capture import firefox_ancestor_pid
from .native import serve
from .session import Session


def main() -> int:
    # stdout es el canal con Firefox: cualquier print o aviso de una librería lo rompería.
    # Se reserva para los mensajes y el descriptor 1 pasa a apuntar a stderr.
    channel = os.fdopen(os.dup(sys.stdout.fileno()), "wb", buffering=0)
    os.dup2(sys.stderr.fileno(), sys.stdout.fileno())
    sys.stdout = sys.stderr
    # Firefox muestra stderr en su consola. Solo avisos y errores, sin texto ni audio.
    logging.basicConfig(level=logging.WARNING, format="livecaptions %(levelname)s %(message)s")
    serve(Session, sys.stdin.buffer, channel, firefox_ancestor_pid(os.getpid()))
    return 0


if __name__ == "__main__":
    sys.exit(main())
