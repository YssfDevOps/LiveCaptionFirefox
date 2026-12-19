import { initialState, reduce } from './lib/protocol.js';
import { loadSettings } from './lib/settings.js';

const HOST = 'live_captions';
const SCRIPTS = ['lib/layout.js', 'lib/tap.js', 'content.js'];
const ICON_ON = { path: 'icons/on.svg' };

let port = null;
let reconnectTimer = null;
let idleTimer = null;
let activeOrigin = null;
let state = initialState(await loadSettings());

function originOf(url) {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

// Firefox arranca el motor (native messaging) y solo deja hablar con él a este add-on.
function connect() {
  const current = browser.runtime.connectNative(HOST);
  port = current;
  current.onMessage.addListener((data) => {
    if (port === current && data && typeof data === 'object') dispatch({ type: 'message', data });
  });
  current.onDisconnect.addListener((closed) => {
    if (port !== current) return;
    port = null;
    const missing = /no such native application/i.test(closed.error?.message || '');
    dispatch({ type: 'disconnected', missing });
  });
}

function dispatch(event) {
  const previousTab = state.activeTab;
  const out = reduce(state, event);
  state = out.state;
  for (const message of out.send) port?.postMessage(message);
  for (const { tabId, frameId, message } of out.toTab) {
    const options = frameId === undefined ? undefined : { frameId };
    browser.tabs.sendMessage(tabId, message, options).catch(() => {
      // Ese frame ya no existe (recarga, navegación): se elige otro.
      if (frameId !== undefined) dispatch({ type: 'frameGone', tabId, frameId });
    });
  }
  if (out.connect && !port) connect();
  if (out.disconnect && port) {
    port.disconnect(); // el motor termina y libera la tarjeta gráfica
    port = null;
  }
  if (out.reconnectIn !== null) {
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(() => dispatch({ type: 'reconnect' }), out.reconnectIn);
  }
  if (out.idleIn !== null) {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => dispatch({ type: 'idle' }), out.idleIn);
  }
  if (previousTab !== state.activeTab) updateIcons(previousTab);
  if (out.changed) browser.runtime.sendMessage({ type: 'state', state: publicState() }).catch(() => {});
}

function updateIcons(previousTab) {
  if (previousTab !== null) browser.browserAction.setIcon({ tabId: previousTab, path: null }).catch(() => {});
  if (state.activeTab !== null) browser.browserAction.setIcon({ tabId: state.activeTab, ...ICON_ON }).catch(() => {});
}

function publicState() {
  const { activeTab, problem, engine, connection, settings, frames, captionFrame, audio } = state;
  return { activeTab, problem, engine, connection, settings, frames, captionFrame, audio };
}

// El script de los subtítulos solo entra en la pestaña donde se activan, nunca en las demás.
async function inject(tabId, frameId) {
  const target = frameId === undefined ? { allFrames: true } : { frameId };
  for (const file of SCRIPTS) {
    await browser.tabs.executeScript(tabId, { file, runAt: 'document_idle', ...target });
  }
}

async function toggle(tabId) {
  if (state.activeTab === tabId) {
    dispatch({ type: 'disable' });
    return;
  }
  const tab = await browser.tabs.get(tabId);
  try {
    await inject(tabId);
  } catch {
    dispatch({ type: 'enable', tabId, blocked: true }); // about:, tienda de add-ons…
    return;
  }
  activeOrigin = originOf(tab.url);
  dispatch({ type: 'enable', tabId });
  checkAudible().catch(() => {});
}

// Solo pasa al motor el audio del frame que subtitula, en la pestaña activa.
function forwardAudio(message, sender) {
  if (sender.tab?.id !== state.activeTab || sender.frameId !== state.captionFrame) return;
  if (state.audio !== 'tab' || state.connection !== 'ready' || !port) return;
  if (typeof message.data !== 'string' || !Number.isInteger(message.rate)) return;
  port.postMessage({ type: 'audio', rate: message.rate, data: message.data });
}

async function checkAudible() {
  const tabs = await browser.tabs.query({ audible: true });
  dispatch({ type: 'audible', other: tabs.some((tab) => tab.id !== state.activeTab) });
}

browser.runtime.onMessage.addListener((message, sender) => {
  if (sender.id !== browser.runtime.id) return undefined;
  if (message.type === 'audio') {
    forwardAudio(message, sender);
    return undefined;
  }
  if (sender.tab && message.type === 'tabAudio') {
    dispatch({ type: 'tabAudio', tabId: sender.tab.id, frameId: sender.frameId });
    return undefined;
  }
  if (message.type === 'getState') return Promise.resolve(publicState());
  if (message.type === 'toggle') return toggle(message.tabId).then(publicState);
  if (sender.tab && message.type === 'frameScore' && Number.isFinite(message.score)) {
    dispatch({ type: 'frameScore', tabId: sender.tab.id, frameId: sender.frameId, score: message.score });
  }
  return undefined;
});

browser.commands.onCommand.addListener(async (command) => {
  if (command !== 'toggle-captions') return;
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (tab) await toggle(tab.id);
});

browser.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.settings) {
    loadSettings().then((settings) => dispatch({ type: 'settings', settings }));
  }
});

browser.tabs.onRemoved.addListener((tabId) => {
  dispatch({ type: 'tabClosed', tabId });
  checkAudible().catch(() => {});
});

browser.tabs.onUpdated.addListener((tabId, change) => {
  if ('audible' in change && state.activeTab !== null) checkAudible().catch(() => {});
  if (tabId !== state.activeTab) return;
  if (change.status === 'loading') dispatch({ type: 'pageLoading', tabId });
  // Cambiar de vídeo dentro del mismo sitio no apaga los subtítulos; salir del sitio sí.
  if (change.url && originOf(change.url) !== activeOrigin) dispatch({ type: 'navigated', tabId });
});

// Recargas, navegación en el mismo sitio e iframes que cargan tarde en la pestaña activa.
browser.webNavigation.onCompleted.addListener(({ tabId, frameId }) => {
  if (tabId !== state.activeTab) return;
  inject(tabId, frameId)
    .then(() => dispatch({ type: 'frameReady', tabId, frameId }))
    .catch(() => {});
});
