// Lógica de conexión con el motor, sin acceso al navegador: recibe un evento y
// devuelve qué enviar al motor y a las pestañas. background.js aplica los efectos.

const ENGINE_KEYS = ['language', 'preset', 'model'];

export function nextDelay(attempt) {
  return Math.min(500 * 2 ** attempt, 5000);
}

export function initialState(token, settings) {
  return {
    token,
    settings,
    activeTab: null,
    socket: 'closed', // closed | connecting | open | ready
    attempt: 0,
    problem: null, // null | 'engine' | 'token'
    engine: { state: 'stopped', source: '', message: '' },
  };
}

function startMessage(settings) {
  return { type: 'start', language: settings.language, preset: settings.preset, model: settings.model };
}

function result(state, extra = {}) {
  return { state, send: [], toTab: [], connect: false, reconnectIn: null, ...extra };
}

function wantsConnection(state) {
  return state.activeTab !== null && state.socket === 'closed' && Boolean(state.token);
}

export function reduce(state, event) {
  switch (event.type) {
    case 'enable': {
      if (!state.token) return result({ ...state, activeTab: event.tabId, problem: 'token' });
      const toTab = [];
      if (state.activeTab !== null && state.activeTab !== event.tabId) {
        toTab.push({ tabId: state.activeTab, message: { type: 'hide' } });
      }
      toTab.push({ tabId: event.tabId, message: { type: 'settings', settings: state.settings } });
      const next = { ...state, activeTab: event.tabId };
      const send = state.socket === 'ready' && state.activeTab === null ? [startMessage(state.settings)] : [];
      const connect = wantsConnection(next);
      return result(connect ? { ...next, socket: 'connecting' } : next, { toTab, send, connect });
    }
    case 'disable':
    case 'tabClosed':
    case 'navigated': {
      if (state.activeTab === null || (event.tabId !== undefined && event.tabId !== state.activeTab)) {
        return result(state);
      }
      const toTab = event.type === 'tabClosed' ? [] : [{ tabId: state.activeTab, message: { type: 'hide' } }];
      const send = state.socket === 'ready' ? [{ type: 'stop' }] : [];
      return result({ ...state, activeTab: null, problem: state.problem === 'token' ? 'token' : null,
        engine: { state: 'stopped', source: '', message: '' } }, { send, toTab });
    }
    case 'socketOpen':
      return result({ ...state, socket: 'open' }, { send: [{ type: 'auth', token: state.token }] });
    case 'socketClosed': {
      if (event.code === 4401) {
        return result({ ...state, socket: 'closed', problem: 'token' });
      }
      const next = { ...state, socket: 'closed', attempt: state.attempt + 1,
        problem: state.activeTab === null ? null : 'engine' };
      const reconnectIn = state.activeTab === null ? null : nextDelay(state.attempt);
      return result(next, { reconnectIn });
    }
    case 'reconnect': {
      const connect = wantsConnection(state);
      return result(connect ? { ...state, socket: 'connecting' } : state, { connect });
    }
    case 'token': {
      const next = { ...state, token: event.token, problem: null, attempt: 0 };
      const connect = wantsConnection(next);
      return result(connect ? { ...next, socket: 'connecting' } : next, { connect });
    }
    case 'settings': {
      const restart = ENGINE_KEYS.some((key) => state.settings[key] !== event.settings[key]);
      const next = { ...state, settings: event.settings };
      if (state.activeTab === null) return result(next);
      return result(next, {
        send: restart && state.socket === 'ready' ? [startMessage(event.settings)] : [],
        toTab: [{ tabId: state.activeTab, message: { type: 'settings', settings: event.settings } }],
      });
    }
    case 'message':
      return onEngineMessage(state, event.data);
    default:
      return result(state);
  }
}

function onEngineMessage(state, data) {
  if (data.type === 'ready') {
    const next = { ...state, socket: 'ready', attempt: 0, problem: null };
    return result(next, { send: state.activeTab === null ? [] : [startMessage(state.settings)] });
  }
  const toTab = state.activeTab === null ? [] : [{ tabId: state.activeTab, message: data }];
  if (data.type === 'status') {
    const engine = { state: data.state, source: data.source || '', message: data.message || '' };
    return result({ ...state, engine }, { toTab });
  }
  if (data.type === 'caption') return result(state, { toTab });
  return result(state);
}
