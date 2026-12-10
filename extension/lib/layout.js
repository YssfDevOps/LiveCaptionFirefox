// Cálculos puros del overlay. Script clásico: lo comparten content.js y las pruebas.
globalThis.LiveCaptionsLayout = (() => {
  const MARGIN = 0.06; // separación respecto al borde del vídeo, en fracción de su altura

  function pickVideo(videos) {
    let best = -1;
    let bestScore = 0;
    videos.forEach((video, index) => {
      const area = video.width * video.height;
      if (!video.visible || area <= 0) return;
      // Cualquier vídeo en reproducción gana a uno en pausa.
      const score = area + (video.paused ? 0 : 1e12);
      if (score > bestScore) {
        best = index;
        bestScore = score;
      }
    });
    return best;
  }

  function overlayBox(rect, viewport, settings) {
    const fontPx = Math.round(Math.min(72, Math.max(16, rect.height * 0.045 * settings.fontScale)) * 10) / 10;
    const left = Math.max(0, rect.left);
    const right = Math.min(viewport.width, rect.left + rect.width);
    const margin = rect.height * MARGIN;
    const box = { left, width: Math.max(0, right - left), fontPx };
    if (settings.position === 'top') {
      box.top = Math.max(0, rect.top + margin);
    } else {
      box.bottom = Math.max(0, viewport.height - (rect.top + rect.height) + margin);
    }
    return box;
  }

  return { pickVideo, overlayBox };
})();
