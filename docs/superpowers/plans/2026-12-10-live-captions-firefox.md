# Live Captions Firefox: plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Subtítulos en tiempo real sobre cualquier vídeo de Firefox, transcritos en la GPU del propio PC.

**Architecture:** Un motor en Python captura el audio de Firefox (WASAPI por proceso, con todo el sistema como reserva), lo mantiene en memoria, detecta voz con Silero y transcribe con faster-whisper. Publica el texto por un WebSocket en `127.0.0.1` con token. El *background script* del add-on recibe los textos y los reenvía al content script, que los dibuja sobre el vídeo.

**Tech Stack:** Python 3.13.18, faster-whisper 1.2.1, CTranslate2 4.9.2, proc-tap 1.1.1, PyAudioWPatch 0.2.12.9, websockets 17.4, psutil 7.2.2; WebExtension en JavaScript sin dependencias ni compilación; pytest 9.2.0, `node --test`, web-ext 10.9.0 y puppeteer-core 26.1.0 solo para desarrollo.

**Spec:** [`03-live-captions-firefox.md`](../../../03-live-captions-firefox.md) y las decisiones comunes de [`00-vision-general_1.md`](../../../00-vision-general_1.md).

## Comprobado en este PC (2026-12-10)

- RTX 5070 Ti, 16 GB, driver 621.14. CTranslate2 4.9.2 la detecta y ofrece `float16`. CTranslate2 incluye Blackwell en sus builds de CUDA 12 desde la 4.9.1. Aún no se ha transcrito nada: lo hace la tarea 1.
- **Smart App Control está activado.** Todas las extensiones nativas de la lista cargan con él. La primera carga tarda minutos porque Windows comprueba cada DLL. No se desactiva en ningún caso.
- El `python.exe` de un venv de uv lanza el intérprete compartido de `AppData\Roaming\uv`. Una regla de firewall sobre el venv no bloquearía nada, y una sobre el compartido cortaría la red a otras herramientas. Por eso el motor usa un intérprete propio en `engine/runtime/`.
- Hay voces de Windows en inglés y español para generar audio de prueba, pero no en coreano.

## Global Constraints

- "Ningún dato del usuario sale del PC."
- El audio capturado "solo vive en memoria": ni a disco ni a logs. Los logs tampoco contienen texto transcrito ni el token.
- El motor escucha solo en `127.0.0.1`, puerto `47653`.
- "Primer texto parcial en menos de 1 s y texto definitivo en unos 2 a 3 s": objetivos que se miden, no promesas.
- Modelo por defecto `large-v3-turbo`; `large-v3` como ajuste. Idioma original, sin traducir; `auto`, `en`, `es`, `ko`.
- Solo Windows 11 y Firefox. Sin telemetría, cuentas, nube ni actualizaciones silenciosas.
- "Binarios de terceros fijados": versión, origen oficial y SHA-256. Solo descarga `scripts/setup.ps1`; el motor nunca.
- Interfaz en español. Código e identificadores en inglés.
- Trabajo en la rama `feat/live-captions`. Sin push.

## Decisiones del constructor

| Tema | Decisión | Motivo |
|---|---|---|
| Captura | Por proceso, sobre el árbol del Firefox que abrió el WebSocket | Excluye Discord, juegos y avisos; acierta aunque haya dos perfiles abiertos |
| Confirmación de texto | LocalAgreement-2: una palabra se confirma si dos pasadas seguidas coinciden | Da parciales inmediatos sin que baile lo ya confirmado |
| Retraso/precisión | `fast`: paso 0,4 s, beam 1. `balanced` (por defecto): 0,6 s, beam 1. `accurate`: 1,0 s, beam 5 | Un solo ajuste comprensible; valores que se recalibran en la tarea 7 |
| Fin de frase | 500 ms de silencio, o 12 s de voz continua | Cumple 2 a 3 s y limita el coste por pasada |
| Manifest | V2 | El background persistente mantiene el WebSocket; en V3 Firefox lo suspende y además su CSP por defecto convierte `ws:` en `wss:` |
| Overlay | Elemento `popover="manual"` en shadow DOM cerrado | Se ve en pantalla completa incluso si el elemento ampliado es el propio `<video>` |
| Pestañas | Una activa a la vez | El audio capturado es de todo Firefox |

## Review Focus

1. **Vídeo en pausa o en silencio:** WASAPI deja de entregar datos. La frase pendiente debe cerrarse igualmente, sin texto inventado (tarea 3).
2. **Música o ruido sin voz:** Whisper inventa frases ("Thanks for watching"). No debe aparecer nada (tarea 3).
3. **El motor no está abierto o se cierra a mitad:** el add-on lo dice y reconecta solo, sin que haya que reactivar (tarea 5).
4. **Una web intenta conectarse al puerto local:** se rechaza por origen, antes de mirar el token (tarea 4).
5. **La GPU va más lenta que el audio (un juego abierto):** se descarta audio antiguo en vez de acumular retraso (tarea 3).

## Estructura de archivos

```
engine/pyproject.toml, uv.lock      dependencias fijadas con hash
engine/runtime/                     intérprete propio (ignorado por git)
engine/models/                      modelos (ignorado por git)
engine/livecaptions/config.py       constantes, presets, rutas, token
engine/livecaptions/transcriber.py  faster-whisper
engine/livecaptions/audio.py        mezcla a mono y remuestreo a 16 kHz
engine/livecaptions/capture.py      WASAPI por proceso y de sistema
engine/livecaptions/agreement.py    LocalAgreement-2
engine/livecaptions/stream.py       ventanas, VAD, emisión de subtítulos
engine/livecaptions/server.py       WebSocket, autenticación, sesión
engine/livecaptions/__main__.py     arranque
engine/tests/
extension/manifest.json
extension/background.js             conexión y estado por pestaña
extension/lib/protocol.js           lógica pura de conexión y mensajes
extension/lib/layout.js             lógica pura de elección de vídeo y posición
extension/content.js                overlay
extension/popup/, extension/options/
extension/tests/
scripts/setup.ps1, start.ps1, firewall.ps1, check-privacy.ps1
third-party.json                    modelos: versión, origen, SHA-256, licencia
```

---

## Hito 1: el motor transcribe en la GPU

### Task 1: Entorno fijado y transcripción en CUDA

**Files:** Create `engine/pyproject.toml`, `engine/livecaptions/{__init__,config,transcriber}.py`, `third-party.json`, `scripts/setup.ps1`, `.gitignore`, `engine/tests/test_transcriber.py`, `engine/tests/conftest.py`

**Interfaces — Produces:**
- `config.SAMPLE_RATE = 16000`, `config.HOST = "127.0.0.1"`, `config.PORT = 47653`
- `config.Preset(step_s: float, beam_size: int)` y `config.PRESETS: dict[str, Preset]`
- `config.model_dir(name: str) -> Path`
- `transcriber.Word(start: float, end: float, text: str)`
- `transcriber.Transcriber(model: str)` con `.transcribe(audio: np.ndarray, language: str | None, beam_size: int, prompt: str) -> tuple[list[Word], str]` (palabras e idioma)
- fixture `speech(text: str, lang: str) -> np.ndarray`: voz sintética de Windows, float32 mono a 16 kHz, entregada por stdout sin crear archivos

- [ ] **Step 1:** `setup.ps1` instala Python 3.13.18 con `uv python install --install-dir engine/runtime`, sincroniza con `uv sync --locked` contra ese intérprete y descarga los modelos de `third-party.json` verificando SHA-256. Un hash distinto borra el archivo y termina con código 1. `large-v3` solo se descarga con `-LargeV3`.
  - `large-v3-turbo`: `dropbox-dash/faster-whisper-large-v3-turbo`, revisión `0a363e9161cbc7ed1431c9597a8ceaf0c4f78fcf`, `model.bin` `e76620f83d5f5b69efd3d87e3dc180c1bd21df9fbebacfd4335e5e1efcc018da`, MIT
  - `large-v3`: `Systran/faster-whisper-large-v3`, revisión `edaa852ec7e145841d8ffdb056a99866b5f0a478`, `model.bin` `69f74147e3334731bc3a76048724833325d2ec74642fb52620eda87352e3d4f1`, MIT
  - Librerías CUDA por PyPI: `nvidia-cublas-cu12==12.9.2.10` (la 12.9.3.13 no tiene wheel de Windows) y `nvidia-cudnn-cu12==9.29.0.40`. Licencia propietaria de NVIDIA: se descargan, no se redistribuyen.
- [ ] **Step 2:** Ejecutar `scripts/setup.ps1` (unos 2,9 GB). Esperado: código 0. Ejecutarlo otra vez no descarga nada.
- [ ] **Step 3: pruebas que fallan**

```python
def test_english_on_gpu(transcriber, speech):
    words, lang = transcriber.transcribe(speech("The quick brown fox jumps over the lazy dog", "en"), None, 1, "")
    assert lang == "en"
    assert "brown fox" in "".join(w.text for w in words).lower()

def test_fixed_spanish(transcriber, speech):
    words, lang = transcriber.transcribe(speech("Mañana iremos a la playa con los niños", "es"), "es", 1, "")
    assert lang == "es" and "playa" in "".join(w.text for w in words).lower()

def test_missing_model_names_setup_script():
    with pytest.raises(FileNotFoundError, match="setup.ps1"):
        Transcriber("no-existe")
```

- [ ] **Step 4:** Implementar `Transcriber`: `device="cuda"`, `compute_type="float16"`, `word_timestamps=True`, `condition_on_previous_text=False`, carga por ruta local con `HF_HUB_OFFLINE=1`. Registrar con `os.add_dll_directory` las carpetas `bin` de NVIDIA antes de importar ctranslate2. Sin caída silenciosa a CPU.
- [ ] **Step 5:** `uv run --project engine pytest engine/tests/test_transcriber.py -v`. Esperado: 3 PASS. Anotar en el commit cuánto tarda una pasada de 5 s de audio.
- [ ] **Step 6:** Commit `feat(engine): transcripción local en CUDA`.

**Punto de control:** si CUDA falla en esta GPU, se para aquí y se replantea con whisper.cpp, el plan B del diseño.

### Task 2: Captura de audio en memoria

**Files:** Create `engine/livecaptions/{audio,capture}.py`, `engine/tests/{test_audio,test_capture}.py`

**Interfaces — Produces:**
- `audio.Resampler()` con `.process(stereo48k: bytes) -> np.ndarray` (float32 mono a 16 kHz, con estado entre bloques)
- `capture.firefox_root_pid(client_port: int) -> int | None`
- `capture.open_capture(pid: int | None) -> Capture`; `Capture.read() -> np.ndarray` (vacío si no hay datos), `.close()`, `.source: Literal["firefox", "system"]`

- [ ] **Step 1: pruebas que fallan**
  - `test_chunked_equals_whole`: un tono de 440 Hz en bloques de 480 muestras da lo mismo que de una vez (`atol=1e-5`).
  - `test_length_is_one_third`: 48000 muestras estéreo dan 16000 mono.
  - `test_root_pid_climbs_to_top_firefox`: con psutil simulado, `socket → firefox(hijo) → firefox(raíz) → explorer` devuelve la raíz.
  - `test_root_pid_none_for_other_process`: si el puerto es de `python.exe`, devuelve `None`.
  - `test_falls_back_to_system`: si la captura por proceso lanza una excepción, `source == "system"`.
- [ ] **Step 2:** Implementar. `Resampler` es un FIR paso bajo con `scipy.signal.lfilter` guardando `zi` y la fase del diezmado 3:1. La captura por proceso usa `proctap`; la de sistema, PyAudioWPatch sobre el loopback del dispositivo predeterminado, adaptando su frecuencia y canales a 48 kHz estéreo.
- [ ] **Step 3:** Prueba `@pytest.mark.hardware`: un proceso hijo reproduce un tono a volumen bajo y la captura de su PID contiene un pico en esa frecuencia; la de otro PID, no.
- [ ] **Step 4:** Todas en PASS. Commit `feat(engine): captura WASAPI por proceso`.

### Task 3: Subtítulos en streaming

**Files:** Create `engine/livecaptions/{agreement,stream}.py`, `engine/tests/{test_agreement,test_stream}.py`

**Interfaces — Consumes:** `Word`, `Transcriber.transcribe`, `Preset`. **Produces:**
- `agreement.LocalAgreement()` con `.update(words: list[Word]) -> tuple[list[Word], list[Word]]` (confirmadas nuevas, parciales) y `.flush() -> list[Word]`
- `stream.Caption(id: int, committed: str, partial: str, final: bool, language: str)`
- `stream.CaptionStream(transcriber, preset: Preset, language: str | None, clock=time.monotonic)` con `.feed(audio: np.ndarray) -> None` y `.step() -> Caption | None`

- [ ] **Step 1: pruebas de acuerdo que fallan**

```python
def test_commits_common_prefix():
    la = LocalAgreement()
    assert texts(la.update(W("I", "want", "two"))) == ([], ["I", "want", "two"])
    assert texts(la.update(W("I", "want", "to", "go"))) == (["I", "want"], ["to", "go"])

def test_ignores_case_and_punctuation():
    la = LocalAgreement(); la.update(W("Hello", "there"))
    assert texts(la.update(W("hello,", "there.")))[0] == ["hello,", "there."]

def test_committed_never_changes():
    la = LocalAgreement(); la.update(W("a", "b")); la.update(W("a", "b"))
    assert texts(la.update(W("x", "b", "c")))[0] == []
```

- [ ] **Step 2: pruebas de streaming que fallan**, con transcriptor y reloj falsos salvo donde se indica
  - `test_partial_then_final`: voz y 500 ms de silencio dan al menos un `final=False` y un único `final=True` con el mismo `id`.
  - `test_gap_without_data_finalizes`: sin más llamadas a `feed`, al avanzar el reloj 500 ms `step()` emite el `final`.
  - `test_noise_emits_nothing`: 5 s de ruido blanco, con VAD real, no llaman al transcriptor.
  - `test_long_speech_is_split`: 30 s de voz nunca envían más de 12 s por pasada y no pierden ni repiten palabras confirmadas.
  - `test_backlog_is_dropped`: si cada pasada tarda 3 s, el audio pendiente nunca supera 12 s.
  - `test_language_is_kept_within_utterance`: en `auto`, el idioma detectado con 2 s o más de voz se mantiene hasta cerrar la frase.
- [ ] **Step 3:** Implementar. El VAD es `faster_whisper.vad.get_speech_timestamps` sobre el búfer. Solo se transcribe si hay al menos 250 ms de voz. El audio confirmado se recorta y sus últimas palabras pasan como `prompt`. El coreano se compara por palabras separadas por espacios, igual que el resto.
- [ ] **Step 4:** Todas en PASS. Commit `feat(engine): subtítulos en streaming`.

### Task 4: Servidor WebSocket local

**Files:** Create `engine/livecaptions/{server,__main__}.py`, `scripts/start.ps1`, `engine/tests/test_server.py`; Modify `engine/livecaptions/config.py`

**Interfaces — Produces:**
- `config.load_token() -> str`: lee o crea `%LOCALAPPDATA%\LiveCaptions\token` con `secrets.token_urlsafe(32)`
- `server.serve(make_session, token: str, port: int = PORT)`
- Protocolo JSON:
  - Add-on → motor: `{"type":"auth","token"}`, `{"type":"start","language","preset","model"}`, `{"type":"stop"}`
  - Motor → add-on: `{"type":"ready"}`, `{"type":"status","state":"loading|listening|stopped|error","source","message"}`, `{"type":"caption","id","committed","partial","final","language"}`

- [ ] **Step 1: pruebas que fallan**
  - `test_binds_loopback_only`: todos los sockets abiertos son `127.0.0.1`.
  - `test_rejects_web_origin`: `Origin: https://example.com` recibe HTTP 403, también con token válido. Solo se acepta `moz-extension://`.
  - `test_bad_token_closes_4401` y `test_no_auth_in_2s_closes_4401`.
  - `test_start_streams_captions`: con sesión falsa llegan `loading`, `listening` y un `caption`.
  - `test_invalid_start_returns_error`: un `preset` desconocido da `error` sin cerrar la conexión.
  - `test_disconnect_stops_capture`: al cerrar el cliente se llama a `Capture.close()`.
  - `test_logs_have_no_captions_or_token`.
- [ ] **Step 2:** Implementar. El token viaja en el primer mensaje, nunca en la URL, y se compara con `hmac.compare_digest`. Captura y transcripción van en un hilo; el bucle asyncio solo reparte mensajes. Un cliente nuevo autenticado sustituye al anterior. El modelo se carga en el primer `start` y se conserva.
- [ ] **Step 3:** `start.ps1` arranca el motor; `start.ps1 -CopyToken` copia el token al portapapeles sin mostrarlo. Si el puerto está ocupado, el mensaje lo dice en español y sale con código 1.
- [ ] **Step 4:** Todas en PASS. Commit `feat(engine): servidor local autenticado`.

## Hito 2: el add-on muestra los subtítulos

### Task 5: Conexión, popup y opciones

**Files:** Create `extension/manifest.json`, `extension/background.js`, `extension/lib/protocol.js`, `extension/popup/*`, `extension/options/*`, `extension/package.json`, `extension/tests/protocol.test.js`

**Interfaces — Consumes:** el protocolo de la tarea 4. **Produces:**
- `nextDelay(attempt: number): number` → 500, 1000, 2000, 4000 y 5000 ms como máximo
- `reduce(state, event): {state, send: object[], toTab: object | null}`
- Mensajes al content script: `{type:"caption",...}`, `{type:"status",...}`, `{type:"settings",settings}`, `{type:"hide"}`
- `settings = {language:"auto", preset:"balanced", model:"large-v3-turbo", fontScale:1, position:"bottom"}` en `storage.local`, nunca en `storage.sync`

- [ ] **Step 1: pruebas que fallan:** `auth` se envía al abrir; `start` solo tras `ready`; si la conexión cae con una pestaña activa, al volver se reenvía `start` sin intervención; activar la pestaña B oculta la A; cerrar la pestaña activa o salir de la página envía `stop`; un cierre 4401 no reintenta y pide el token.
- [ ] **Step 2:** Manifest V2, id `live-captions@local`, `data_collection_permissions: {required: ["none"]}`, permisos `storage` y `tabs`, content script en `<all_urls>` con `all_frames`, CSP `default-src 'self'; connect-src ws://127.0.0.1:47653`. Atajo `Alt+Shift+C` para activar o desactivar.
- [ ] **Step 3:** Popup: interruptor, estado en lenguaje claro ("El motor no está abierto", "Cargando modelo", "Escuchando Firefox", "Escuchando todo el sistema"), idioma, tamaño, posición, retraso frente a precisión y modelo. Opciones: campo del token. Usar la skill frontend-design para el aspecto.
- [ ] **Step 4:** `node --test extension/tests/` y `npx web-ext@10.9.0 lint -s extension`. Esperado: PASS y 0 errores. Commit `feat(extension): conexión con el motor y controles`.

### Task 6: Overlay sobre el vídeo

**Files:** Create `extension/content.js`, `extension/lib/layout.js`, `extension/tests/layout.test.js`, `extension/tests/e2e.mjs`, `extension/tests/pages/*.html`

**Interfaces — Produces:**
- `pickVideo(videos: {width, height, paused, visible}[]): number` (índice, o -1)
- `overlayBox(videoRect, viewport, settings): {left, width, bottom | top, fontPx}`

- [ ] **Step 1: pruebas que fallan:** gana el vídeo visible más grande en reproducción, y si ninguno se reproduce, el visible más grande; el tamaño es el 4,5 % de la altura del vídeo por `fontScale`, entre 16 y 72 px; la caja nunca sale de la ventana.
- [ ] **Step 2:** Implementar `content.js`: dos líneas como máximo, texto confirmado opaco y parcial atenuado, siempre con `textContent`, `pointer-events: none`, desaparece 4 s después del `final`. Volver a llamar a `showPopover()` en cada `fullscreenchange` para quedar encima. Solo dibuja el frame que contiene el vídeo.
- [ ] **Step 3:** `e2e.mjs` abre el Firefox instalado con puppeteer-core (WebDriver BiDi) en un **perfil temporal**, instala el add-on y usa un motor falso. Comprueba, con captura de pantalla, el subtítulo en: página normal, contenedor a pantalla completa, `<video>` a pantalla completa y vídeo dentro de un iframe. Comprueba también que un texto `<img onerror>` aparece literal.
- [ ] **Step 4:** Todas en PASS y capturas revisadas. Commit `feat(extension): subtítulos sobre el vídeo`.

## Hito 3: medido, bloqueado y utilizable

### Task 7: Latencia de extremo a extremo

**Files:** Create `engine/tests/latency.py`, `docs/latencia.md`; Modify `engine/livecaptions/config.py`

- [ ] **Step 1:** `latency.py` alimenta a tiempo real voz sintética en inglés y español y mide por preset: del inicio de la voz al primer parcial, del final de cada palabra a su confirmación (mediana y p95) y la tasa de error por palabra.
- [ ] **Step 2:** Ejecutarlo con los tres presets. Objetivo para `balanced`: primer parcial por debajo de 1 s y confirmación en 3 s o menos, ambos en p95. Ajustar paso y silencio si no llega.
- [ ] **Step 3:** Escribir en `docs/latencia.md` los números obtenidos, se cumplan o no, avisando de que la voz sintética es más fácil que una película. Commit `perf: medir y ajustar la latencia`.

### Task 8: Firewall, comprobación de privacidad y uso diario

**Files:** Create `scripts/firewall.ps1`, `scripts/check-privacy.ps1`; Modify `README.md`

- [ ] **Step 1:** `firewall.ps1` crea con `netsh advfirewall` la regla de salida `LiveCaptions engine (block outbound)` para el `python.exe` real de `engine/runtime/`; `-Remove` la quita. Sin permisos de administrador, lo explica y sale con código 1. **La ejecuta el usuario.**
- [ ] **Step 2:** `check-privacy.ps1` vigila durante una transcripción real las conexiones del árbol del motor y los archivos que crea. Falla si hay un extremo distinto de `127.0.0.1`, un puerto a la escucha distinto de `47653` o un archivo nuevo en las carpetas del motor, `%LOCALAPPDATA%\LiveCaptions` o `%TEMP%` creado por él. Con `-ExpectFirewall` comprueba además que una conexión de salida desde ese intérprete falla y que el WebSocket sigue funcionando.
- [ ] **Step 3:** Probar que detecta fallos: con un proceso de prueba que abre una conexión a otra dirección local distinta de `127.0.0.1`, debe salir con código 1.
- [ ] **Step 4:** README en español: instalar, emparejar el token, cargar desde `about:debugging`, firma "unlisted" como opción del usuario (sube el código del add-on a Mozilla, no datos), ajustes, problemas frecuentes y desinstalación. Dice que la primera carga es lenta por Smart App Control.
- [ ] **Step 5:** Batería completa en PASS. Commit `feat: bloqueo de red y guía de uso`.

## Solo lo puede comprobar el usuario

- Netflix u otro vídeo con DRM: el diseño lo deja "a confirmar en la práctica" y requiere su cuenta.
- Calidad en coreano con contenido real, para decidir si conviene `large-v3`.
- Ejecutar `firewall.ps1` como administrador y, si quiere instalación permanente, firmar el add-on con su cuenta de Mozilla.
