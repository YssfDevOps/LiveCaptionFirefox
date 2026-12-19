# Latencia medida

Medido el 2026-12-10 en el PC del proyecto (RTX 5070 Ti, modelo `large-v3-turbo` en float16),
con `engine/tests/latency.py`. La prueba alimenta el motor a tiempo real con voz sintética de
Windows (5 frases por idioma con pausas de 0,8 s) y sabe cuándo empieza cada palabra.

- **Primer texto:** desde que empieza a hablarse una frase hasta que aparece su primer texto, provisional o confirmado.
- **Confirmación:** desde que termina cada palabra hasta que aparece como texto confirmado.

| Idioma | Ajuste | Primer texto (mediana / máx.) | Confirmación (mediana / p95) | Errores por palabra |
|---|---|---|---|---|
| Inglés | Rápido | 0,71 / 0,77 s | 0,58 / 0,82 s | 0 % |
| Inglés | Equilibrado | 0,89 / 0,92 s | 0,89 / 1,19 s | 0 % |
| Inglés | Preciso | 1,22 / 1,32 s | 1,46 / 1,98 s | 0 % |
| Español | Rápido | 0,61 / 0,91 s | 0,60 / 0,82 s | 0 % |
| Español | Equilibrado | 0,76 / 0,92 s | 0,78 / 1,20 s | 0 % |
| Español | Preciso | 1,10 / 1,16 s | 1,48 / 2,03 s | 0 % |

Con el ajuste por defecto (Equilibrado) se cumplen los objetivos del diseño: el primer texto sale
en menos de 1 s y el texto se confirma en 2 a 3 s o antes. El subtítulo se da por cerrado 0,5 s
después de que acabe la frase.

## Lo que esta medida no cubre

- La voz sintética es mucho más fácil que una película: no hay música, efectos, acentos ni gente
  hablando a la vez. Con contenido real habrá más errores y algo más de retraso.
- Coreano: Windows no trae voz coreana, así que no se ha medido.
- Retraso del propio audio: WASAPI y Firefox añaden unas decenas de milisegundos que aquí no están.
- GPU compartida: con un juego abierto cada pasada tarda más. Si la GPU no da abasto, el motor
  descarta audio antiguo para no acumular retraso.

## 2026-12-11: cierre por fin de frase

En un discurso largo (4 s o más sin pausa), el subtítulo se cierra en cuanto se confirma una
palabra que acaba en `.`, `?` o `!`, sin esperar a la pausa. Así el texto cambia antes y cada
pasada retranscribe menos audio. En frases cortas no se corta: allí la pausa ya las cierra, y
cortar antes hacía que Whisper inventara una palabra («gracias») en el silencio siguiente.
Con esta prueba de voz sintética (frases cortas) las cifras quedan dentro del ruido entre
ejecuciones; el ajuste Rápido varía entre 0 % y 2 % de errores con o sin el cambio.

## 2026-12-11: precisión con ruido

Nueva prueba, fuera del repositorio: voz sintética de Windows con eco, música, voces de
fondo y explosiones al mismo volumen que el diálogo, y una escena en inglés con un personaje que
habla en español. Reloj simulado (la GPU no limita), modelo turbo. Errores por palabra, total de
las 7 situaciones:

| Cambio | Rápido |
|---|---|
| Antes de estos cambios (sin cierre con beam 5) | 28,4 % |
| Con cierre con beam 5 | 24,5 % |
| + filtro de eco e inercia de idioma | 15,8 % |
| + bucles, «gracias» repetidos e idioma acumulado | **12,7 %** |

Con el último motor, Preciso queda en 13,7 % y Equilibrado en 17,4 %. Probado y descartado:
contexto de 500 caracteres (21 %), sin contexto (18,6 %) y cierre con beam 8 (11,8 %, mejora
solo en la situación más extrema a cambio de más GPU).

Qué hace cada cambio:

- **Cierre con beam 5:** al cerrarse una frase se transcribe de nuevo con beam 5 y ese texto es
  el definitivo. Lo provisional sigue saliendo con beam 1, así que el retraso no cambia; la
  pasada extra cuesta unos 0,13 s al final de cada frase. Era la causa de las frases repetidas y
  de los «gracias» inventados con beam 1.
- **Idioma automático solo entre inglés y español.** Con ruido, Whisper confundía el idioma y
  acababa traduciendo (en español con voces de fondo, un 96 % de palabras mal).
- **Inercia de idioma:** el idioma de la sesión sale de varias frases y solo cambia si el otro
  tiene al menos un 75 % (90 % en frases de menos de 2 s). Una frase en japonés en una película
  en inglés ya no deja los subtítulos en japonés durante un minuto.
- **Eco:** se descarta una frase que copia 4 palabras seguidas o más (y al menos el 60 %) de lo
  dicho justo antes; Whisper la saca del contexto cuando no entiende el audio.
- **Bucles:** un trozo de 1 a 4 palabras repetido más de 2 veces seguidas se recorta («no, no,
  no» se deja).
- **Relleno:** un «gracias» o «thank you» suelto igual al subtítulo anterior se descarta. Whisper
  les da la misma seguridad que a uno real, así que no se pueden filtrar por confianza.

Tiempo real con la voz limpia de la tabla de arriba: Rápido confirma en 0,57–0,6 s (antes
0,33–0,58 s; en automático ahora detecta el idioma en cada pasada) con 0–3 % de errores. Queda
algún «thank you» suelto inventado en el silencio final.

## 2026-12-12: lo que se ve mientras se habla

La prueba anterior solo miraba el texto final. El espectador lee también el provisional, y ahí
estaban las «palabras random»: con voces de fondo, Whisper oía frases que nadie decía («we got some
red wine») y las enseñaba hasta que el cierre de la frase las corregía. Nueva medida sobre las
mismas 7 situaciones, en cada actualización del subtítulo: errores de lo mostrado y palabras
inventadas (que no están en lo dicho cerca de ese momento).

| Rápido | Final | En pantalla | Inventadas |
|---|---|---|---|
| 0.3.0 | 12,1 % | 40,5 % | 19,4 % |
| Ahora | **10,7 %** | **13,9 %** | **5,2 %** |

Equilibrado queda en 14,1 / 9,9 / 4,7 % y Preciso en 8,8 / 10,9 / 4,9 %.

Cambios:

- **Seguridad de Whisper:** se descartan las palabras con probabilidad menor de 0,3 y las frases
  cuya media no llega a 0,7. Probado: 0,5 y 0,6 dejaban pasar más; con voz limpia no se pierde nada.
- **Beam 5 en todas las pasadas** de Rápido y Equilibrado (antes beam 1 y beam 5 solo al cerrar).
  Una pasada de 8 s tarda 0,18 s (0,27 s en «Detectar»), así que cabe de sobra.
- Equilibrado con pasos de 0,8 s no mejoraba a Rápido y era más lento; se queda en 0,6 s.

Probado y descartado: `hallucination_silence_threshold`, `no_repeat_ngram_size` y un VAD más
estricto (apenas cambian nada), y mostrar solo lo confirmado (algo menos de basura, pero más
retraso).

Tiempo real con voz limpia: Rápido saca el texto en 0,75–0,8 s y confirma en 0,67–0,69 s, con 0 %
de errores (antes se colaba un «thank you» al final).

## 2026-12-19: voz baja bajo música fuerte

Con la banda sonora alta (Kill Bill) los subtítulos desaparecían: el detector de voz no oía nada
bajo la música y Whisper tampoco. Nueva prueba con música orquestal sintética densa, con
reverberación y percusión, a −6 y −12 dB respecto a la voz, y otra con explosiones, en inglés y
español. Rápido (final / en pantalla / inventadas):

| | Música fuerte | Ruido variado (la prueba de antes) |
|---|---|---|
| 0.3.x | 95,5 / 36,9 / 19,3 % | 10,7 / 13,9 / 5,2 % |
| **0.4.0** | **46,0 / 21,1 / 9,6 %** | **11,1 / 14,8 / 5,0 %** |

Cambio: un separador de voz MDX-Net (`Kim_Vocal_2`, de Ultimate Vocal Remover) en la GPU, sobre
ONNX Runtime. Quita 20–25 dB de música y 13–18 dB de explosiones. En cada paso solo rehace la
última ventana de 5,9 s: unos 95 ms en una RTX 5070 Ti.

- El **detector de voz** escucha siempre la voz separada.
- **Whisper** recibe la voz separada solo si, sin separar, el detector oye menos de la mitad de la
  frase. Con voces de fondo, que el separador deja pasar, el audio original da mejor texto.

Probado y descartado:

| Variante | Música fuerte | Ruido variado | Por qué no |
|---|---|---|---|
| Whisper siempre con la voz separada | 38,0 / 17,7 / 9,5 % | 16,0 / 20,7 / 7,4 % | Empeora con voces de fondo: los artefactos del separador confunden a Whisper. |
| Decidir por energía quitada (umbral ×1, ×2, ×4) | 38–48 / 18–22 / 10–11 % | 12–16 / 18 / 7–9 % | Lo mismo, algo menos. |
| Decidir una vez por frase | 38,0 / 17,7 / 9,5 % | 15,4 / 19,1 / 10,0 % | Peor que decidir en cada pasada. |
| Separar solo para el detector de voz | 79,9 / 57,7 / 44,5 % | 11,1 / 14,8 / 4,9 % | Con música fuerte, Whisper sigue sin entender. |
| `large-v3` en lugar de Turbo | — | 14,6 / 14,3 / 5,1 % | Peor y unas dos veces más lento. |

Con −12 dB la voz queda casi enterrada y el texto final sigue siendo malo (68–76 %), aunque lo que
se muestra apenas inventa.

## 2026-12-19: solo el audio del vídeo

Antes el motor capturaba todo Firefox, así que el sonido de otra pestaña (u otra ventana) acababa
en los subtítulos. Ahora el add-on toma el sonido del propio `<video>`
(`createMediaElementSource`) y se lo pasa al motor, que ya no captura nada del sistema. El vídeo se
sigue oyendo igual, con su volumen.

Los vídeos con DRM, o servidos desde otro sitio sin permiso (CORS), no dejan leer su sonido. Para
ellos se mantiene la captura de Firefox, y los subtítulos se pausan mientras otra pestaña suena.
Antes de redirigir el sonido se comprueba que se puede, para no dejar el vídeo mudo. Si aun así
llegan 10 s de silencio exacto con el vídeo sonando, también se vuelve a la captura de Firefox.
