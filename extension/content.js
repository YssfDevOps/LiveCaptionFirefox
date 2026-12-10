// Dibuja los subtítulos sobre el vídeo de esta página o de este frame.
(() => {
  const { pickVideo, overlayBox } = globalThis.LiveCaptionsLayout;
  const FINAL_LINGER_MS = 4000;
  const REFRESH_MS = 250;

  let settings = null; // null: subtítulos apagados en esta pestaña
  let host = null;
  let box = null;
  let committedEl = null;
  let partialEl = null;
  let hideTimer = null;
  let refreshTimer = null;

  const STYLE = `
    :host { all: initial; }
    .box {
      position: fixed;
      display: flex;
      justify-content: center;
      pointer-events: none;
    }
    .text {
      /* Solo caben dos líneas: alineado abajo, lo que sobra se recorta por arriba. */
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
    document.addEventListener('fullscreenchange', raise);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, { passive: true });
    refreshTimer = setInterval(place, REFRESH_MS);
  }

  function raise() {
    // La capa superior se apila por orden: volver a mostrarlo lo pone encima de la pantalla completa.
    if (!host) return;
    if (host.matches(':popover-open')) host.hidePopover();
    host.showPopover();
    place();
  }

  function isVisible(rect) {
    return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.right > 0
      && rect.top < window.innerHeight && rect.left < window.innerWidth;
  }

  function place() {
    if (!host || !settings) return;
    const videos = [...document.querySelectorAll('video')];
    const rects = videos.map((video) => video.getBoundingClientRect());
    const index = pickVideo(videos.map((video, i) => ({
      width: rects[i].width, height: rects[i].height, paused: video.paused, visible: isVisible(rects[i]),
    })));
    box.hidden = index < 0;
    if (index < 0) return;
    const layout = overlayBox(rects[index], { width: window.innerWidth, height: window.innerHeight }, settings);
    box.style.left = `${layout.left}px`;
    box.style.width = `${layout.width}px`;
    box.style.top = layout.top === undefined ? '' : `${layout.top}px`;
    box.style.bottom = layout.bottom === undefined ? '' : `${layout.bottom}px`;
    box.style.fontSize = `${layout.fontPx}px`;
  }

  function showCaption(caption) {
    if (!settings || !document.querySelector('video')) return;
    ensureHost();
    if (!host.matches(':popover-open')) raise();
    clearTimeout(hideTimer);
    committedEl.textContent = caption.committed;
    partialEl.textContent = caption.partial && caption.committed ? ` ${caption.partial}` : caption.partial;
    if (caption.final) {
      hideTimer = setTimeout(() => {
        committedEl.textContent = '';
        partialEl.textContent = '';
      }, FINAL_LINGER_MS);
    }
  }

  function remove() {
    settings = null;
    clearTimeout(hideTimer);
    clearInterval(refreshTimer);
    document.removeEventListener('fullscreenchange', raise);
    window.removeEventListener('resize', place);
    window.removeEventListener('scroll', place);
    host?.remove();
    host = null;
  }

  browser.runtime.onMessage.addListener((message) => {
    if (message.type === 'settings') {
      settings = message.settings;
      place();
    } else if (message.type === 'caption') {
      showCaption(message);
    } else if (message.type === 'hide') {
      remove();
    }
  });
})();
