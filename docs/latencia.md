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
