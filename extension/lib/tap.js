// Saca el audio del <video> subtitulado para el motor: así no se cuela el sonido de otras
// pestañas. El vídeo se sigue oyendo igual (mismo volumen); el audio solo viaja en memoria,
// por native messaging, hasta el motor.
globalThis.LiveCaptionsTap = (() => {
  const CHUNK = 4096; // muestras por mensaje (~85 ms a 48 kHz)
  const SILENT_LIMIT_MS = 10000; // ceros exactos tanto tiempo con el vídeo sonando: no deja

  // Por qué no se puede sacar el audio de este vídeo, o null si se puede. Firefox da silencio
  // con DRM y con vídeo de otro dominio sin CORS, y el vídeo dejaría de oírse si se redirige.
  function problem({ src, pageOrigin, crossOrigin, drm, stream }) {
    if (drm) return 'drm';
    if (stream) return 'stream';
    if (!src) return 'loading';
    let url;
    try {
      url = new URL(src);
    } catch {
      return 'url';
    }
    if (url.protocol === 'blob:' || url.protocol === 'data:') return null; // MSE: del propio frame
    if (url.origin === pageOrigin || crossOrigin) return null;
    return 'crossOrigin';
  }

  // Mono de 16 bits en base64: lo que espera el motor.
  function encode(channels) {
    const length = channels[0].length;
    const bytes = new Uint8Array(length * 2);
    const view = new DataView(bytes.buffer);
    for (let i = 0; i < length; i += 1) {
      let sum = 0;
      for (const channel of channels) sum += channel[i];
      const value = Math.max(-1, Math.min(1, sum / channels.length));
      view.setInt16(i * 2, Math.round(value * 32767), true);
    }
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(binary);
  }

  // Redirigir el vídeo a Web Audio no tiene vuelta atrás: el grafo de cada vídeo se queda
  // (sonando por los altavoces) aunque se apaguen los subtítulos.
  const graphs = new WeakMap();

  async function graphFor(video) {
    if (graphs.has(video)) return graphs.get(video);
    const context = new AudioContext();
    if (context.state !== 'running') {
      await Promise.race([context.resume(), new Promise((resolve) => setTimeout(resolve, 1000))]);
    }
    if (context.state !== 'running') {
      // Sin permiso de reproducción el vídeo se quedaría mudo: no se toca.
      context.close();
      return null;
    }
    const source = context.createMediaElementSource(video);
    source.connect(context.destination);
    const graph = { context, source };
    graphs.set(video, graph);
    return graph;
  }

  function createTap({ send, unavailable }) {
    let video = null;
    let node = null;
    let silentSince = null;
    let token = 0;

    function detach() {
      token += 1;
      if (node) {
        node.onaudioprocess = null;
        try {
          graphs.get(video)?.source.disconnect(node);
        } catch {
          // ya desconectado
        }
        node.disconnect();
      }
      node = null;
      video = null;
      silentSince = null;
    }

    async function attach(next) {
      if (next === video) return;
      detach();
      const why = problem({
        src: next.currentSrc || next.src, pageOrigin: location.origin, crossOrigin: next.crossOrigin !== null,
        drm: Boolean(next.mediaKeys), stream: Boolean(next.srcObject),
      });
      if (why === 'loading') return; // se vuelve a intentar al reproducir
      if (why) {
        unavailable(why);
        return;
      }
      const mine = ++token;
      let graph;
      try {
        graph = await graphFor(next);
      } catch {
        graph = null; // otro grafo ya usa este vídeo de forma incompatible
      }
      if (mine !== token) return;
      if (!graph) {
        unavailable('blocked');
        return;
      }
      video = next;
      const { context, source } = graph;
      const buffers = [new Float32Array(CHUNK), new Float32Array(CHUNK)];
      node = context.createScriptProcessor(CHUNK, 2, 1);
      node.onaudioprocess = (event) => {
        const input = event.inputBuffer;
        const channels = buffers.slice(0, Math.min(2, input.numberOfChannels));
        channels.forEach((buffer, i) => input.copyFromChannel(buffer, i));
        if (!video.paused && !video.muted && video.volume > 0) {
          const silent = channels.every((buffer) => buffer.every((x) => x === 0));
          if (!silent) silentSince = null;
          else if (silentSince === null) silentSince = Date.now();
          else if (Date.now() - silentSince > SILENT_LIMIT_MS) {
            detach();
            unavailable('silent');
            return;
          }
        }
        send({ rate: context.sampleRate, data: encode(channels) });
      };
      source.connect(node);
      node.connect(context.destination); // sin salida conectada no llega audio; escribe ceros
    }

    return { attach, detach, get video() { return video; } };
  }

  return { problem, encode, createTap };
})();
