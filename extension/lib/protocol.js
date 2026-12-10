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
    frames: {}, // frameId -> puntuación de su mejor vídeo, en la pestaña activa
    captionFrame: null, // frame que dibuja los subtítulos; null = todos hasta saberlo
  };
}

function bestFrame(frames) {
  let best = null;
  for (const [frameId, score] of Object.entries(frames)) {
    if (score > 0 && (best === null || score > frames[best])) best = frameId;
  }
  return best === null ? null : Number(best);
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
      const next = { ...state, activeTab: event.tabId, frames: {}, captionFrame: null };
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
      return result({ ...state, activeTab: null, frames: {}, captionFrame: null,
        problem: state.problem === 'token' ? 'token' : null,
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
    case 'frameReady':
      // Un frame recién cargado (recarga, navegación, iframe tardío) aún no sabe que está activo.
      if (event.tabId !== state.activeTab) return result(state);
      return result(state, { toTab: [{ tabId: event.tabId, frameId: event.frameId,
        message: { type: 'settings', settings: state.settings } }] });
    case 'frameScore': {
      if (event.tabId !== state.activeTab) return result(state);
      const frames = { ...state.frames, [event.frameId]: event.score };
      const captionFrame = bestFrame(frames);
      const toTab = state.captionFrame !== null && captionFrame !== state.captionFrame
        ? [{ tabId: state.activeTab, frameId: state.captionFrame, message: { type: 'clear' } }]
        : [];
      return result({ ...state, frames, captionFrame }, { toTab });
    }
    case 'pageLoading':
      if (event.tabId !== state.activeTab) return result(state);
      return result({ ...state, frames: {}, captionFrame: null });
    case 'frameGone': {
      if (event.tabId !== state.activeTab || !(event.frameId in state.frames)) return result(state);
      const frames = { ...state.frames };
      delete frames[event.frameId];
      return result({ ...state, frames, captionFrame: bestFrame(frames) });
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
  const target = state.captionFrame === null ? {} : { frameId: state.captionFrame };
  const toTab = state.activeTab === null ? [] : [{ tabId: state.activeTab, ...target, message: data }];
  if (data.type === 'status') {
    const engine = { state: data.state, source: data.source || '', message: data.message || '' };
    return result({ ...state, engine }, { toTab });
  }
  if (data.type === 'caption') return result(state, { toTab });
  return result(state);
}
