// Cálculos puros del overlay. Script clásico: lo comparten content.js y las pruebas.
globalThis.LiveCaptionsLayout = (() => {
  const MARGIN = 0.06; // separación respecto al borde del vídeo, en fracción de su altura

  function score(video) {
    const area = video.width * video.height;
    if (!video.visible || area <= 0) return 0;
    // Cualquier vídeo en reproducción gana a uno en pausa.
    return area + (video.paused ? 0 : 1e12);
  }

  function pickVideo(videos) {
    let best = -1;
    videos.forEach((video, index) => {
      if (score(video) > 0 && (best < 0 || score(video) > score(videos[best]))) best = index;
    });
    return best;
  }

  function videoScore(videos) {
    return Math.max(0, ...videos.map(score));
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

  return { pickVideo, videoScore, overlayBox };
})();
