import asyncio
import logging
import sys

from .config import PORT, load_token
from .server import serve
from .session import Session


async def main() -> int:
    token = load_token()
    try:
        server = await serve(Session, token, PORT)
    except OSError:
        print(f"El puerto {PORT} está ocupado. ¿Hay otro motor abierto?")
        return 1
    print("Motor de subtítulos listo. Cierra esta ventana para detenerlo.", flush=True)
    await server.serve_forever()
    return 0


if __name__ == "__main__":
    # Solo avisos y errores, sin texto transcrito ni audio.
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    logging.getLogger("faster_whisper").setLevel(logging.WARNING)
    try:
        sys.exit(asyncio.run(main()))
    except KeyboardInterrupt:
        sys.exit(0)
