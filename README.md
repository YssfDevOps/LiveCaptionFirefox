# LiveCaptionFirefox

Subtítulos en tiempo real para cualquier vídeo de Firefox, generados en tu PC con la tarjeta
gráfica. El audio solo existe en la memoria del motor: no se guarda en disco ni sale del ordenador.

Tiene dos piezas:

- **El motor** (`engine/`): escucha el audio de Firefox, lo transcribe con Whisper en la GPU y
  ofrece el texto en `127.0.0.1:47653`.
- **El add-on** (`extension/`): se conecta al motor y dibuja los subtítulos sobre el vídeo,
  también a pantalla completa.

Diseño: [03-live-captions-firefox.md](03-live-captions-firefox.md). Retraso medido:
[docs/latencia.md](docs/latencia.md).

## Requisitos

- Windows 11 y una tarjeta NVIDIA reciente (probado con una RTX 5070 Ti).
- Firefox 142 o posterior.
- [uv](https://docs.astral.sh/uv/): `winget install astral-sh.uv`.
- Unos 3 GB libres (6 GB con el modelo completo).

## Instalación

En PowerShell, desde la carpeta del proyecto:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup.ps1
```

Descarga un Python propio para el motor, las librerías con versión y hash fijados en
`engine/uv.lock` y el modelo `large-v3-turbo`, cuyo SHA-256 está en `third-party.json`. Es lo
único del proyecto que usa internet. Para el modelo completo, más lento pero mejor en coreano,
añade `-LargeV3`.

Opcional, como administrador, para que el motor no pueda conectarse a internet aunque quisiera:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\firewall.ps1
```

`scripts\firewall.ps1 -Remove` quita la regla.

## Uso diario

1. Arranca el motor y deja la ventana abierta:

   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\start.ps1
   ```

2. Carga el add-on en Firefox. Abre `about:debugging#/runtime/this-firefox`, pulsa
   **Cargar complemento temporal** y elige `extension\manifest.json`. Firefox lo olvida al
   cerrarse, así que hay que repetir este paso en cada sesión (ver más abajo cómo evitarlo).
3. Solo la primera vez, empareja el add-on con el motor:

   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\start.ps1 -CopyToken
   ```

   Esto copia el token al portapapeles. Pégalo en **Emparejar con el motor**, dentro del popup
   del add-on.
4. En la pestaña del vídeo, abre el popup y activa **Subtítulos en esta pestaña**, o pulsa
   `Alt+Mayús+C`.

La primera vez que arranca el motor puede tardar varios minutos: Smart App Control revisa cada
librería nueva. Las siguientes veces tarda unos segundos.

## Ajustes del popup

- **Idioma del vídeo:** con Detectar, el idioma se reconoce a los 2 s de voz. Fijarlo evita
  errores en frases cortas. No traduce: el texto sale en el idioma original.
- **Retraso o precisión:** Rápido muestra antes el texto; Preciso se equivoca menos. Equilibrado
  es el punto medio.
- **Tamaño del texto** y **Posición:** se aplican al momento.
- **Modelo:** Turbo es el recomendado. Completo necesita `setup.ps1 -LargeV3`.

El popup indica si se escucha solo Firefox o todo el sistema. Si Windows no permite capturar solo
Firefox, se usa todo el sistema y los sonidos de otros programas también se transcriben.

## Instalación permanente (opcional)

Firefox normal solo acepta de forma permanente add-ons firmados por Mozilla. La firma "unlisted"
es gratuita y el add-on no se publica, pero exige una cuenta en addons.mozilla.org y subir allí su
código (el del add-on, nunca audio ni subtítulos). Es decisión tuya. Si la tomas:

1. Crea la cuenta en https://addons.mozilla.org y genera tus claves en
   https://addons.mozilla.org/developers/addon/api/key/ (JWT issuer y JWT secret).
2. En PowerShell, desde la carpeta `extension`, escribe tú mismo las claves:

   ```powershell
   npx web-ext@10.9.0 sign --channel unlisted --api-key "TU_JWT_ISSUER" --api-secret "TU_JWT_SECRET"
   ```

   `web-ext-config.mjs` deja fuera las pruebas y las dependencias de desarrollo.
3. Arrastra a Firefox el `.xpi` que aparece en `extension\web-ext-artifacts\`.

Para firmar una versión nueva hay que subir antes `version` en `manifest.json`.

## Comprobar la privacidad

```powershell
powershell -ExecutionPolicy Bypass -File scripts\check-privacy.ps1
```

Cierra antes el motor si lo tienes abierto. El script lo arranca, reproduce voz por los altavoces
y vigila sus conexiones y los archivos que crea. Falla si el motor se conecta a algo que no sea
`127.0.0.1` o si deja algún archivo. Con `-ExpectFirewall` comprueba además que la regla del
firewall bloquea su salida.

## Problemas frecuentes

| El popup dice | Qué hacer |
|---|---|
| El motor no está abierto | Ejecuta `scripts\start.ps1` y deja la ventana abierta. El add-on se reconecta solo. |
| Falta emparejar con el motor | Repite el paso 3 de Uso diario. |
| Falta el modelo… | Ejecuta `scripts\setup.ps1` (con `-LargeV3` si elegiste el modelo completo). |
| Escuchando todo el sistema | Windows no deja capturar solo Firefox. Funciona igual, pero sin aislar el audio. |
| No aparece nada con el vídeo en marcha | Comprueba que el vídeo no está silenciado: el motor transcribe lo que suena. |

Si `start.ps1` dice que el puerto 47653 está ocupado, ya hay un motor abierto en otra ventana.

## Desinstalar

1. Quita el add-on en `about:addons`.
2. Si creaste la regla del firewall, ejecuta como administrador `scripts\firewall.ps1 -Remove`.
3. Borra la carpeta del proyecto y `%LOCALAPPDATA%\LiveCaptions`, donde está el token.

## Desarrollo

```powershell
engine\.venv\Scripts\python.exe -m pytest -c engine\pyproject.toml engine\tests
```

Las pruebas que reproducen un tono por los altavoces van aparte:

```powershell
engine\.venv\Scripts\python.exe -m pytest -c engine\pyproject.toml engine\tests -m hardware
```

```powershell
cd extension; npm install; node --test; node tests\e2e.mjs
```

```powershell
cd engine; .venv\Scripts\python.exe tests\latency.py
```

`tests\e2e.mjs` abre Firefox con un perfil temporal y un motor falso, y guarda capturas en
`extension\tests\output\`.

## Licencias

Código del proyecto: ver [LICENSE](LICENSE). Modelos Whisper: MIT. Librerías CUDA de NVIDIA:
licencia propietaria de NVIDIA; se descargan de PyPI en tu equipo y no se redistribuyen.
