import { initialState, reduce } from './lib/protocol.js';
import { loadSettings } from './lib/settings.js';

const ENGINE_URL = 'ws://127.0.0.1:47653';

let socket = null;
let reconnectTimer = null;
let activeOrigin = null;
const { token } = await browser.storage.local.get('token');
let state = initialState(token || '', await loadSettings());

function originOf(url) {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

function connect() {
  socket = new WebSocket(ENGINE_URL);
  const current = socket;
  current.onopen = () => dispatch({ type: 'socketOpen' });
  current.onmessage = (event) => {
    try {
      dispatch({ type: 'message', data: JSON.parse(event.data) });
    } catch {
      // Un mensaje ilegible del motor se ignora.
    }
  };
  current.onclose = (event) => {
    if (socket === current) {
      socket = null;
      dispatch({ type: 'socketClosed', code: event.code });
    }
  };
}

function dispatch(event) {
  const previousTab = state.activeTab;
  const out = reduce(state, event);
  state = out.state;
  for (const message of out.send) {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  }
  for (const { tabId, frameId, message } of out.toTab) {
    const options = frameId === undefined ? undefined : { frameId };
    browser.tabs.sendMessage(tabId, message, options).catch(() => {
      // Ese frame ya no existe (recarga, navegación): se elige otro.
      if (frameId !== undefined) dispatch({ type: 'frameGone', tabId, frameId });
    });
  }
  if (out.connect && !socket) connect();
  if (out.reconnectIn !== null) {
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(() => dispatch({ type: 'reconnect' }), out.reconnectIn);
  }
  if (previousTab !== state.activeTab) updateBadges(previousTab);
  browser.runtime.sendMessage({ type: 'state', state: publicState() }).catch(() => {});
}

function updateBadges(previousTab) {
  if (previousTab !== null) browser.browserAction.setBadgeText({ text: '', tabId: previousTab }).catch(() => {});
  if (state.activeTab !== null) {
    browser.browserAction.setBadgeBackgroundColor({ color: '#2F6FDB' });
    browser.browserAction.setBadgeText({ text: 'CC', tabId: state.activeTab }).catch(() => {});
  }
}

function publicState() {
  const { activeTab, problem, engine, socket: connection, settings } = state;
  return { activeTab, problem, engine, connection, settings, hasToken: Boolean(state.token) };
}

async function toggle(tabId) {
  if (state.activeTab === tabId) {
    dispatch({ type: 'disable' });
    return;
  }
  const tab = await browser.tabs.get(tabId);
  activeOrigin = originOf(tab.url);
  dispatch({ type: 'enable', tabId });
}

browser.runtime.onMessage.addListener((message, sender) => {
  if (sender.id !== browser.runtime.id) return undefined;
  if (message.type === 'getState') return Promise.resolve(publicState());
  if (message.type === 'toggle') return toggle(message.tabId).then(publicState);
  if (sender.tab && message.type === 'frameReady') {
    dispatch({ type: 'frameReady', tabId: sender.tab.id, frameId: sender.frameId });
  } else if (sender.tab && message.type === 'frameScore' && Number.isFinite(message.score)) {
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
  if (area !== 'local') return;
  if (changes.token) dispatch({ type: 'token', token: changes.token.newValue || '' });
  if (changes.settings) loadSettings().then((settings) => dispatch({ type: 'settings', settings }));
});

browser.tabs.onRemoved.addListener((tabId) => dispatch({ type: 'tabClosed', tabId }));

browser.tabs.onUpdated.addListener((tabId, change) => {
  if (change.status === 'loading') dispatch({ type: 'pageLoading', tabId });
  // Cambiar de vídeo dentro del mismo sitio no apaga los subtítulos; salir del sitio sí.
  if (tabId === state.activeTab && change.url && originOf(change.url) !== activeOrigin) {
    dispatch({ type: 'navigated', tabId });
  }
});
