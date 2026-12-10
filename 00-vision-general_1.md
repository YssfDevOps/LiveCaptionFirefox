# Herramientas personales locales: visión general y decisiones comunes

## Para qué existe esto
Un conjunto de herramientas para el uso diario del dueño en su PC con Windows 11. La razón de fondo es la privacidad: los documentos, contraseñas, archivos y audio del usuario se procesan en su ordenador y no pasan por servidores de terceros. Es para uso personal. Si además sirve para el portfolio o lo usa otra gente, es un extra, no un objetivo de diseño.

## Principio rector
Ningún dato del usuario sale del PC.
- Única excepción: el módulo de descarga de vídeos necesita internet para bajar el vídeo. No envía archivos del usuario a ningún sitio.
- Todo lo demás debe poder funcionar sin conexión y, cuando sea viable, tener la red bloqueada y comprobada.

## Equipo del usuario
- PC: Windows 11, Ryzen 7 7800X3D (el usuario escribió "7780X3D", que no existe; se asume el 7800X3D), 32 GB de RAM, RTX 5070 Ti (16 GB de VRAM).
- Móvil: iPhone 16 Pro. Solo interviene como cliente de la app oficial LocalSend. No se desarrolla app de iOS.

## Repositorios (3)
| Repo | Qué contiene | Stack propuesto | Orden |
|---|---|---|---|
| `local-toolbox` | Centro de mando de Windows con pestañas: Convertir, Descargar, PDF y Enviar (puente con el iPhone) | Tauri 2 (Rust) + TypeScript/React; motores como programas auxiliares | 1.º |
| `local-vault` | Bóveda cifrada de contraseñas y comandos de consola | Tauri 2 (Rust) + TypeScript/React; formato KDBX | 2.º |
| `live-captions-firefox` | Add-on de Firefox + motor local de transcripción en tiempo real | WebExtension + motor en Python con CUDA | 3.º |

Las decisiones técnicas de cada repo están en su propio documento.

## Decisiones comunes (calls del diseñador; el usuario no las ha elegido una a una)
1. **No se hace fork ni se reescriben motores.** Se integran programas existentes (ffmpeg, yt-dlp, Stirling-PDF, etc.) como componentes externos que la app lanza. Las correcciones de seguridad se reciben actualizando el componente.
2. **Sin criptografía propia.** La bóveda usa librerías y formatos auditados.
3. **Solo Windows 11 en la primera versión.**
4. **Sin telemetría, sin cuentas, sin nube.** No hay actualizaciones silenciosas de ningún componente, con una sola excepción: yt-dlp se actualiza solo con hash verificado, registro visible y opción de desactivarlo (ver `local-toolbox`).
5. **Binarios de terceros fijados.** Cada uno figura en un manifiesto con versión, origen oficial y SHA-256. El build descarga y verifica; la app nunca baja ejecutables por su cuenta sin comprobar el hash.
6. **Red bloqueada por ejecutable.** Los motores que no necesitan red (ffmpeg, PDF, convertidores, el motor de subtítulos) se bloquean con reglas de salida del Firewall de Windows (`netsh advfirewall`), creadas por un script de instalación que se ejecuta una vez como administrador.
7. **Verificación de privacidad.** Cada repo incluye un script o prueba que lista las conexiones de red de sus procesos mientras trabajan y falla si aparece alguna inesperada.
8. **Licencias.** Antes de incluir cualquier componente se revisa su LICENSE. Si se publica algún repo, la licencia por defecto es GPL-3.0 (compatible con las compilaciones GPL de ffmpeg); se decide al publicar. No se usan nombres de marca de terceros (iLovePDF, VERT, etc.) en nombres de producto.
9. **Archivos temporales** en una carpeta privada de la app, borrados al terminar cada trabajo y al cerrar la app.

## No-objetivos globales
- Versiones para macOS, Linux o móvil.
- Sincronización o copias en la nube.
- Cualquier función que requiera subir un archivo a un servidor.
- Saltarse protecciones de contenido (DRM).

## Orden de construcción
1. `local-toolbox` hito 1: estructura de la app + Convertir + Descargar.
2. `local-toolbox` hito 2: PDF.
3. `local-toolbox` hito 3: Enviar (protocolo LocalSend).
4. `local-vault`.
5. `live-captions-firefox`.

## Cómo pasárselo a Claude Code
Copia cada documento en `docs/design.md` del repositorio correspondiente y pide primero un plan de implementación por hitos, sin escribir código hasta aprobarlo. Cada documento recoge decisiones tomadas, cosas que quedan a criterio del constructor y preguntas abiertas.
