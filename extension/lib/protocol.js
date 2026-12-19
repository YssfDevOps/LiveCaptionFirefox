// Lógica de conexión con el motor, sin acceso al navegador: recibe un evento y devuelve
// qué enviar al motor y a las pestañas. background.js aplica los efectos.

const ENGINE_KEYS = ['language', 'preset', 'model'];
export const IDLE_MS = 5 * 60 * 1000; // tras apagar, el motor sigue abierto este tiempo

export function nextDelay(attempt) {
  return Math.min(500 * 2 ** attempt, 5000);
}

export function initialState(settings) {
  return {
    settings,
    activeTab: null,
    connection: 'closed', // closed | starting | ready
    attempt: 0,
    problem: null, // null | 'install' | 'engine' | 'page'
    engine: { state: 'stopped', source: '', message: '' },
    frames: {}, // frameId -> puntuación de su mejor vídeo, en la pestaña activa
    captionFrame: null, // frame que dibuja los subtítulos; null = todos hasta saberlo
    // De dónde saca el motor el audio: 'tab' = solo el <video> subtitulado (lo manda el content
    // script); 'process' = todo lo que suena en Firefox, si el vídeo no deja (DRM, otro dominio).
    audio: 'tab',
    otherAudible: false, // suena otra pestaña: con 'process' se mezclaría en los subtítulos
  };
}

function bestFrame(frames) {
  let best = null;
  for (const [frameId, score] of Object.entries(frames)) {
    if (score > 0 && (best === null || score > frames[best])) best = frameId;
  }
  return best === null ? null : Number(best);
}

function startMessage(settings, audio = 'tab') {
  return { type: 'start', language: settings.language, preset: settings.preset, model: settings.model,
    source: audio };
}

// Tras arrancar el motor: con la captura de Firefox, silenciar si ya suena otra pestaña.
function startMessages(state) {
  const send = [startMessage(state.settings, state.audio)];
  if (state.audio === 'process' && state.otherAudible) send.push({ type: 'mute', muted: true });
  return send;
}

function captureMessages(state, previous) {
  if (state.captionFrame === previous) return [];
  const out = [];
  if (previous !== null) out.push({ tabId: state.activeTab, frameId: previous, message: { type: 'capture', on: false } });
  if (state.captionFrame !== null) {
    out.push({ tabId: state.activeTab, frameId: state.captionFrame, message: { type: 'capture', on: true } });
  }
  return out;
}

const STOPPED = { state: 'stopped', source: '', message: '' };

// Lo que muestra el popup; si no cambia, no hace falta avisarle.
function publicKey(state) {
  return JSON.stringify([state.activeTab, state.problem, state.engine, state.connection, state.settings]);
}

function result(before, state, extra = {}) {
  return {
    state, send: [], toTab: [], connect: false, disconnect: false, reconnectIn: null, idleIn: null,
    changed: publicKey(before) !== publicKey(state), ...extra,
  };
}

function connectIfNeeded(state) {
  if (state.activeTab === null || state.connection !== 'closed' || state.problem === 'install') {
    return { state, connect: false };
  }
  return { state: { ...state, connection: 'starting' }, connect: true };
}

export function reduce(state, event) {
  const r = (next, extra) => result(state, next, extra);
  switch (event.type) {
    case 'enable': {
      if (event.blocked) return r({ ...state, problem: 'page' });
      const toTab = [];
      if (state.activeTab !== null && state.activeTab !== event.tabId) {
        toTab.push({ tabId: state.activeTab, message: { type: 'hide' } });
      }
      toTab.push({ tabId: event.tabId, message: { type: 'settings', settings: state.settings } });
      const problem = state.problem === 'install' ? 'install' : null;
      const restart = state.connection === 'ready' && (state.activeTab === null || state.audio !== 'tab');
      const { state: next, connect } = connectIfNeeded({
        ...state, activeTab: event.tabId, frames: {}, captionFrame: null, problem, audio: 'tab',
      });
      const send = restart ? startMessages(next) : [];
      return r(next, { toTab, send, connect });
    }
    case 'disable':
    case 'tabClosed':
    case 'navigated': {
      if (state.activeTab === null || (event.tabId !== undefined && event.tabId !== state.activeTab)) {
        return r(state);
      }
      const toTab = event.type === 'tabClosed' ? [] : [{ tabId: state.activeTab, message: { type: 'hide' } }];
      const send = state.connection === 'ready' ? [{ type: 'stop' }] : [];
      return r({ ...state, activeTab: null, frames: {}, captionFrame: null, engine: STOPPED,
        problem: state.problem === 'install' ? 'install' : null },
      { send, toTab, idleIn: state.connection === 'closed' ? null : IDLE_MS });
    }
    case 'idle':
      if (state.activeTab !== null || state.connection === 'closed') return r(state);
      return r({ ...state, connection: 'closed', engine: STOPPED }, { disconnect: true });
    case 'disconnected': {
      if (event.missing) {
        return r({ ...state, connection: 'closed', problem: 'install', engine: STOPPED });
      }
      const next = { ...state, connection: 'closed', attempt: state.attempt + 1, engine: STOPPED,
        problem: state.activeTab === null ? null : 'engine' };
      return r(next, { reconnectIn: state.activeTab === null ? null : nextDelay(state.attempt) });
    }
    case 'reconnect': {
      const { state: next, connect } = connectIfNeeded(state);
      return r(next, { connect });
    }
    case 'settings': {
      const restart = ENGINE_KEYS.some((key) => state.settings[key] !== event.settings[key]);
      const next = { ...state, settings: event.settings };
      if (state.activeTab === null) return r(next);
      return r(next, {
        send: restart && state.connection === 'ready' ? startMessages(next) : [],
        toTab: [{ tabId: state.activeTab, message: { type: 'settings', settings: event.settings } }],
      });
    }
    case 'frameReady':
      // Un frame recién cargado (recarga, navegación, iframe tardío) aún no sabe que está activo.
      if (event.tabId !== state.activeTab) return r(state);
      return r(state, { toTab: [{ tabId: event.tabId, frameId: event.frameId,
        message: { type: 'settings', settings: state.settings } }] });
    case 'frameScore': {
      if (event.tabId !== state.activeTab) return r(state);
      const frames = { ...state.frames, [event.frameId]: event.score };
      const captionFrame = bestFrame(frames);
      const toTab = state.captionFrame !== null && captionFrame !== state.captionFrame
        ? [{ tabId: state.activeTab, frameId: state.captionFrame, message: { type: 'clear' } }]
        : [];
      const next = { ...state, frames, captionFrame };
      return r(next, { toTab: [...toTab, ...captureMessages(next, state.captionFrame)] });
    }
    case 'pageLoading':
      if (event.tabId !== state.activeTab) return r(state);
      return r({ ...state, frames: {}, captionFrame: null });
    case 'frameGone': {
      if (event.tabId !== state.activeTab || !(event.frameId in state.frames)) return r(state);
      const frames = { ...state.frames };
      delete frames[event.frameId];
      const next = { ...state, frames, captionFrame: bestFrame(frames) };
      return r(next, { toTab: captureMessages(next, state.captionFrame).filter((m) => m.frameId !== event.frameId) });
    }
    case 'tabAudio': {
      // El vídeo no deja sacar su audio (DRM, otro dominio): el motor captura Firefox.
      if (event.tabId !== state.activeTab || event.frameId !== state.captionFrame || state.audio !== 'tab') {
        return r(state);
      }
      const next = { ...state, audio: 'process' };
      return r(next, { send: state.connection === 'ready' ? startMessages(next) : [] });
    }
    case 'audible': {
      const next = { ...state, otherAudible: event.other };
      const send = state.audio === 'process' && state.connection === 'ready' && event.other !== state.otherAudible
        ? [{ type: 'mute', muted: event.other }] : [];
      return r(next, { send });
    }
    case 'message':
      return onEngineMessage(state, event.data);
    default:
      return r(state);
  }
}

function onEngineMessage(state, data) {
  const r = (next, extra) => result(state, next, extra);
  if (data.type === 'ready') {
    const next = { ...state, connection: 'ready', attempt: 0, problem: null };
    return r(next, { send: state.activeTab === null ? [] : startMessages(state) });
  }
  const target = state.captionFrame === null ? {} : { frameId: state.captionFrame };
  const toTab = state.activeTab === null ? [] : [{ tabId: state.activeTab, ...target, message: data }];
  if (data.type === 'status') {
    const engine = { state: data.state, source: data.source || '', message: data.message || '', code: data.code || '' };
    return r({ ...state, engine }, { toTab });
  }
  if (data.type === 'caption') return r(state, { toTab });
  return r(state);
}
