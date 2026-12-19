// Dibuja los subtítulos sobre el vídeo de esta página o de este frame. Solo se inyecta en la
// pestaña donde se activan, y apagado no hace nada: ni temporizadores ni observadores.
(() => {
  if (globalThis.__liveCaptions) return; // ya inyectado (recarga del script, varios avisos)
  globalThis.__liveCaptions = true;

  const { pickVideo, videoScore, overlayBox } = globalThis.LiveCaptionsLayout;
  const tap = globalThis.LiveCaptionsTap.createTap({
    send: ({ rate, data }) => browser.runtime.sendMessage({ type: 'audio', rate, data }).catch(() => {}),
    unavailable: (reason) => browser.runtime.sendMessage({ type: 'tabAudio', reason }).catch(() => {}),
  });
  const FINAL_LINGER_MS = 4000;
  const NEW_VIDEO_POLL_MS = 2000; // por si la página añade un vídeo sin moverse nada

  let settings = null; // null: subtítulos apagados en esta pestaña
  let host = null;
  let box = null;
  let committedEl = null;
  let partialEl = null;
  let hideTimer = null;
  let pollTimer = null;
  let frame = 0;
  let watched = null;
  let reportedScore = -1;
  let capturing = false; // el background elige un solo frame para sacar el audio
  const resizes = new ResizeObserver(() => schedule());

  const STYLE = `
    :host { all: initial; }
    .box { position: fixed; display: flex; justify-content: center; pointer-events: none; }
    .text {
      /* Dos líneas como máximo: alineado abajo, lo que sobra se recorta por arriba. */
      display: flex;
      flex-direction: column;
      justify-content: flex-end;
      max-width: 88%;
      max-height: 2.6em;
      overflow: hidden;
      padding: 0.1em 0.45em;
      border-radius: 0.15em;
      background: rgb(0 0 0 / 0.72);
      color: #fff;
      font: 600 1em/1.3 "Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif;
      text-align: center;
      text-shadow: 0 0 2px #000;
      overflow-wrap: anywhere;
    }
    .inner { unicode-bidi: plaintext; }
    .partial { color: rgb(255 255 255 / 0.62); }
    .box:not(:has(.inner > span:not(:empty))), .box[hidden] { display: none; }
  `;

  function isVisible(rect) {
    return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.right > 0
      && rect.top < window.innerHeight && rect.left < window.innerWidth;
  }

  function measure() {
    const videos = [...document.querySelectorAll('video')];
    const rects = videos.map((video) => video.getBoundingClientRect());
    const list = videos.map((video, i) => ({
      width: rects[i].width, height: rects[i].height, paused: video.paused, visible: isVisible(rects[i]),
    }));
    return { videos, rects, list };
  }

  // Todo cambio (scroll, tamaño, play/pause) acaba aquí, como mucho una vez por fotograma.
  function schedule() {
    if (settings && !frame) frame = requestAnimationFrame(update);
  }

  function update() {
    frame = 0;
    if (!settings) return;
    const { videos, rects, list } = measure();
    const score = videoScore(list);
    if (score !== reportedScore) {
      // El background elige un solo frame (el del mejor vídeo) para dibujar los subtítulos.
      reportedScore = score;
      browser.runtime.sendMessage({ type: 'frameScore', score }).catch(() => {});
    }
    const index = pickVideo(list);
    if (videos[index] !== watched) {
      if (watched) resizes.unobserve(watched);
      watched = videos[index] || null;
      if (watched) resizes.observe(watched);
    }
    updateTap();
    if (!host) return;
    box.hidden = index < 0;
    if (index < 0) return;
    const layout = overlayBox(rects[index], { width: window.innerWidth, height: window.innerHeight }, settings);
    box.style.left = `${layout.left}px`;
    box.style.width = `${layout.width}px`;
    box.style.top = layout.top === undefined ? '' : `${layout.top}px`;
    box.style.bottom = layout.bottom === undefined ? '' : `${layout.bottom}px`;
    box.style.fontSize = `${layout.fontPx}px`;
  }

  // El audio se saca del vídeo vigilado en cuanto suena; si cambia de vídeo, del nuevo.
  function updateTap() {
    if (!capturing || !watched) tap.detach();
    else if (!watched.paused) tap.attach(watched);
  }

  function onFullscreen() {
    // La capa superior se apila por orden: volver a mostrarlo lo pone encima de la pantalla completa.
    if (host?.matches(':popover-open')) {
      host.hidePopover();
      host.showPopover();
    }
    schedule();
  }

  const LISTENERS = [
    [window, 'resize'], [window, 'scroll'], [document, 'play'], [document, 'pause'],
    [document, 'loadedmetadata'], [document, 'emptied'],
  ];

  function activate(next) {
    if (!settings) {
      for (const [target, type] of LISTENERS) target.addEventListener(type, schedule, { capture: true, passive: true });
      document.addEventListener('fullscreenchange', onFullscreen);
      pollTimer = setInterval(schedule, NEW_VIDEO_POLL_MS);
    }
    settings = next;
    reportedScore = -1; // el background puede haber olvidado este frame (recarga): se vuelve a avisar
    schedule();
  }

  function ensureHost() {
    if (host) return;
    host = document.createElement('div');
    host.setAttribute('popover', 'manual');
    // El popover vive en la capa superior: se ve incluso si el <video> está a pantalla completa.
    host.style.cssText = 'all: initial; position: fixed; inset: 0; width: 100vw; height: 100vh;'
      + 'margin: 0; padding: 0; border: 0; background: transparent; overflow: visible; pointer-events: none;';
    const shadow = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = STYLE;
    box = document.createElement('div');
    box.className = 'box';
    const text = document.createElement('div');
    text.className = 'text';
    const inner = document.createElement('span');
    inner.className = 'inner';
    committedEl = document.createElement('span');
    partialEl = document.createElement('span');
    partialEl.className = 'partial';
    inner.append(committedEl, partialEl);
    text.append(inner);
    box.append(text);
    shadow.append(style, box);
    document.documentElement.append(host);
    host.showPopover();
    schedule();
  }

  function showCaption(caption) {
    if (!settings || !watched) return;
    ensureHost();
    clearTimeout(hideTimer);
    committedEl.textContent = caption.committed;
    partialEl.textContent = caption.partial && caption.committed ? ` ${caption.partial}` : caption.partial;
    if (caption.final) hideTimer = setTimeout(clear, FINAL_LINGER_MS);
  }

  function clear() {
    clearTimeout(hideTimer);
    if (committedEl) {
      committedEl.textContent = '';
      partialEl.textContent = '';
    }
  }

  function deactivate() {
    if (!settings) return;
    settings = null;
    reportedScore = -1;
    capturing = false;
    tap.detach();
    clear();
    clearInterval(pollTimer);
    cancelAnimationFrame(frame);
    frame = 0;
    resizes.disconnect();
    watched = null;
    for (const [target, type] of LISTENERS) target.removeEventListener(type, schedule, { capture: true });
    document.removeEventListener('fullscreenchange', onFullscreen);
    host?.remove();
    host = null;
  }

  browser.runtime.onMessage.addListener((message) => {
    if (message.type === 'settings') activate(message.settings);
    else if (message.type === 'caption') showCaption(message);
    else if (message.type === 'clear') clear();
    else if (message.type === 'capture') {
      capturing = Boolean(message.on) && settings !== null;
      updateTap();
    }
    else if (message.type === 'hide') deactivate();
  });
})();
