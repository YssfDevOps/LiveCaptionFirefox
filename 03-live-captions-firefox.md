# live-captions-firefox: diseño

## Intención
Poder ver una película o vídeo en cualquier web sin subtítulos y tener subtítulos en tiempo real, con el menor retraso posible respecto a lo que se dice, generados en el PC del usuario. El usuario quiere el mejor resultado posible dentro de lo que permite la tecnología.

## Objetivos
- Subtítulos superpuestos sobre el vídeo en Firefox, también a pantalla completa.
- Primer texto parcial en menos de 1 s y texto definitivo en unos 2 a 3 s. Estos son objetivos a medir, no promesas; más precisión implica más retraso y debe poder ajustarse.
- Transcripción con GPU local, sin enviar audio a ninguna parte.
- Control sencillo: activar o desactivar, tamaño, posición, ajuste de retraso frente a precisión.

## No-objetivos
Transcripción en la nube, grabar o guardar el audio, exportar archivos de subtítulos, Chrome, móvil.

## Anti-objetivos
- El audio sale del PC o se guarda en disco (solo vive en memoria).
- El motor acepta conexiones que no sean de la propia máquina.

## Hecho importante que condiciona el diseño
Firefox no tiene la API de captura de audio de pestaña que sí tiene Chrome. Por eso hay dos piezas: un programa auxiliar en el PC que escucha el audio y el add-on que dibuja los subtítulos.

Corrección frente a lo dicho antes en la conversación: con captura del audio del sistema (loopback de Windows) también se pueden subtitular vídeos con DRM como Netflix, porque lo que se captura es el audio que sale por los altavoces, no el vídeo. A confirmar en la práctica.

## Enfoques considerados
1. **Dentro de la página** (captureStream/AudioContext sobre el elemento de vídeo): no necesita programa auxiliar, pero falla con medios de otros orígenes sin CORS (da silencio) y con DRM. Descartado como camino principal.
2. **Audio del sistema con programa auxiliar** (elegido): funciona con cualquier web. Captura el audio del PC con WASAPI loopback; idealmente solo el de Firefox con captura por proceso (Windows 10 2004 o superior), y si no, todo el sistema.

## Decisiones tomadas (calls del diseñador)
- **Motor local (Python):** captura WASAPI, detección de voz (Silero VAD), transcripción por streaming con faster-whisper usando el modelo `large-v3-turbo` en CUDA. La RTX 5070 Ti (16 GB) lo permite con margen. Importante: las RTX 50 (Blackwell) requieren CUDA 12.8 o superior y versiones recientes de PyTorch y CTranslate2; si falla, plan B con whisper.cpp (CUDA o Vulkan).
- **Comunicación:** el motor abre un WebSocket solo en `127.0.0.1` con token. El *background script* del add-on se conecta (no el content script, por restricciones de contenido mixto en páginas https) y reenvía los textos al content script.
- **Add-on:** WebExtension para Firefox. El content script dibuja los subtítulos dentro del elemento a pantalla completa cuando corresponda.
- **Instalación en Firefox estable:** exige add-ons firmados. Opciones: firma "unlisted" gratuita en addons.mozilla.org para uso propio, o carga temporal desde `about:debugging` durante el desarrollo.
- **Red:** regla de firewall de salida para el motor; solo escucha en local.
- **Idiomas (respuesta del usuario):** ve sobre todo películas en inglés, y a veces en español o coreano. La primera versión transcribe en el idioma original del audio, sin traducir, con detección automática de idioma y opción de fijarlo a mano. `large-v3-turbo` es multilingüe; si el coreano sale flojo, ofrecer cambiar a `large-v3` (más lento) como ajuste.

## Queda a criterio del constructor
Estrategia de ventanas y confirmación de texto en streaming (por ejemplo LocalAgreement), parámetros del VAD, diseño visual del overlay, captura por proceso frente a todo el sistema según la complejidad.

## Preguntas abiertas
- Ninguna pendiente. Traducir al español (por ejemplo inglés a español o coreano a español) queda como posible segunda fase con un modelo local, y añadiría retraso.
