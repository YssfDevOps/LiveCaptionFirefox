import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IDLE_MS, initialState, nextDelay, reduce } from '../lib/protocol.js';

const SETTINGS = { language: 'auto', preset: 'balanced', model: 'large-v3-turbo', fontScale: 1, position: 'bottom' };
const START = { type: 'start', language: 'auto', preset: 'balanced', model: 'large-v3-turbo' };
const CAPTION = { type: 'caption', id: 1, committed: 'hola', partial: '', final: false, language: 'es' };
const READY = [{ type: 'enable', tabId: 7 }, { type: 'message', data: { type: 'ready' } }];

function run(events, state = initialState(SETTINGS)) {
  let last;
  for (const event of events) {
    last = reduce(state, event);
    state = last.state;
  }
  return last;
}

test('nextDelay crece y se queda en 5 s', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 9].map(nextDelay), [500, 1000, 2000, 4000, 5000, 5000]);
});

test('activar una pestaña arranca el motor y avisa a la pestaña', () => {
  const out = run([{ type: 'enable', tabId: 7 }]);
  assert.equal(out.connect, true);
  assert.deepEqual(out.toTab, [{ tabId: 7, message: { type: 'settings', settings: SETTINGS } }]);
});

test('start solo cuando el motor está listo', () => {
  assert.deepEqual(run([{ type: 'enable', tabId: 7 }]).send, []);
  assert.deepEqual(run(READY).send, [START]);
});

test('con el motor ya abierto, activar envía start enseguida', () => {
  const out = run([...READY, { type: 'disable' }, { type: 'enable', tabId: 9 }]);
  assert.equal(out.connect, false);
  assert.deepEqual(out.send, [START]);
});

test('una página que no admite scripts no arranca nada', () => {
  const out = run([{ type: 'enable', tabId: 7, blocked: true }]);
  assert.equal(out.connect, false);
  assert.equal(out.state.problem, 'page');
  assert.equal(out.state.activeTab, null);
});

test('motor no instalado: lo dice y no reintenta', () => {
  const out = run([{ type: 'enable', tabId: 7 }, { type: 'disconnected', missing: true }]);
  assert.equal(out.state.problem, 'install');
  assert.equal(out.reconnectIn, null);
});

test('si el motor se cierra, se vuelve a arrancar y se reenvía start', () => {
  const dropped = run([...READY, { type: 'disconnected', missing: false }]);
  assert.equal(dropped.reconnectIn, 500);
  assert.equal(dropped.state.problem, 'engine');
  const again = run([{ type: 'reconnect' }], dropped.state);
  assert.equal(again.connect, true);
  const back = run([{ type: 'message', data: { type: 'ready' } }], again.state);
  assert.deepEqual(back.send, [START]);
  assert.equal(back.state.problem, null);
});

test('los reintentos se espacian', () => {
  const out = run([{ type: 'enable', tabId: 7 }, { type: 'disconnected' }, { type: 'reconnect' },
    { type: 'disconnected' }, { type: 'reconnect' }, { type: 'disconnected' }]);
  assert.equal(out.reconnectIn, 2000);
});

test('sin pestaña activa no se reintenta', () => {
  const out = run([...READY, { type: 'disable' }, { type: 'disconnected' }]);
  assert.equal(out.reconnectIn, null);
});

test('al apagar se programa el cierre del motor y se cierra si sigue apagado', () => {
  const off = run([...READY, { type: 'disable' }]);
  assert.equal(off.idleIn, IDLE_MS);
  const idle = run([{ type: 'idle' }], off.state);
  assert.equal(idle.disconnect, true);
  assert.equal(idle.state.connection, 'closed');
});

test('si se vuelve a activar antes, el motor no se cierra', () => {
  const out = run([...READY, { type: 'disable' }, { type: 'enable', tabId: 7 }, { type: 'idle' }]);
  assert.equal(out.disconnect, false);
});

test('activar la pestaña B oculta la A', () => {
  const out = run([...READY, { type: 'enable', tabId: 9 }]);
  assert.deepEqual(out.toTab, [{ tabId: 7, message: { type: 'hide' } },
    { tabId: 9, message: { type: 'settings', settings: SETTINGS } }]);
  assert.equal(out.state.activeTab, 9);
});

for (const event of [{ type: 'tabClosed', tabId: 7 }, { type: 'navigated', tabId: 7 }, { type: 'disable' }]) {
  test(`${event.type} en la pestaña activa envía stop`, () => {
    const out = run([...READY, event]);
    assert.deepEqual(out.send, [{ type: 'stop' }]);
    assert.equal(out.state.activeTab, null);
  });
}

test('cerrar otra pestaña no afecta', () => {
  const out = run([...READY, { type: 'tabClosed', tabId: 3 }]);
  assert.deepEqual(out.send, []);
  assert.equal(out.state.activeTab, 7);
});

test('cambiar ajustes del motor reinicia la sesión y avisa a la pestaña', () => {
  const settings = { ...SETTINGS, preset: 'fast', fontScale: 1.5 };
  const out = run([...READY, { type: 'settings', settings }]);
  assert.deepEqual(out.send, [{ ...START, preset: 'fast' }]);
  assert.deepEqual(out.toTab, [{ tabId: 7, message: { type: 'settings', settings } }]);
});

test('cambiar solo el aspecto no reinicia la sesión', () => {
  assert.deepEqual(run([...READY, { type: 'settings', settings: { ...SETTINGS, position: 'top' } }]).send, []);
});

test('el estado del motor llega a la pestaña y se guarda', () => {
  const status = { type: 'status', state: 'listening', source: 'system' };
  const out = run([...READY, { type: 'message', data: status }]);
  assert.deepEqual(out.state.engine, { state: 'listening', source: 'system', message: '', code: '' });
  assert.deepEqual(out.toTab, [{ tabId: 7, message: status }]);
});

test('un frame nuevo de la pestaña activa recibe los ajustes (recarga, iframe tardío)', () => {
  const out = run([...READY, { type: 'frameReady', tabId: 7, frameId: 4 }]);
  assert.deepEqual(out.toTab, [{ tabId: 7, frameId: 4, message: { type: 'settings', settings: SETTINGS } }]);
});

test('un frame de otra pestaña no recibe nada', () => {
  assert.deepEqual(run([...READY, { type: 'frameReady', tabId: 3, frameId: 0 }]).toTab, []);
});

test('los subtítulos van solo al frame con el mejor vídeo', () => {
  const out = run([...READY, { type: 'frameScore', tabId: 7, frameId: 0, score: 1000 },
    { type: 'frameScore', tabId: 7, frameId: 5, score: 9000 }, { type: 'message', data: CAPTION }]);
  assert.deepEqual(out.toTab, [{ tabId: 7, frameId: 5, message: CAPTION }]);
});

test('cuando otro frame pasa a tener el mejor vídeo, el anterior se limpia', () => {
  const out = run([...READY, { type: 'frameScore', tabId: 7, frameId: 0, score: 1000 },
    { type: 'frameScore', tabId: 7, frameId: 5, score: 9000 }]);
  assert.deepEqual(out.toTab, [{ tabId: 7, frameId: 0, message: { type: 'clear' } }]);
});

test('un frame que se queda sin vídeo deja de recibir', () => {
  const out = run([...READY, { type: 'frameScore', tabId: 7, frameId: 0, score: 1000 },
    { type: 'frameScore', tabId: 7, frameId: 5, score: 9000 }, { type: 'frameScore', tabId: 7, frameId: 5, score: 0 },
    { type: 'message', data: CAPTION }]);
  assert.deepEqual(out.toTab, [{ tabId: 7, frameId: 0, message: CAPTION }]);
});

test('al cambiar de pestaña se olvidan los frames', () => {
  const out = run([...READY, { type: 'frameScore', tabId: 7, frameId: 5, score: 9000 },
    { type: 'enable', tabId: 9 }, { type: 'message', data: CAPTION }]);
  assert.deepEqual(out.toTab, [{ tabId: 9, message: CAPTION }]);
});

test('un frame que ya no existe se olvida', () => {
  const out = run([...READY, { type: 'frameScore', tabId: 7, frameId: 5, score: 9000 },
    { type: 'frameScore', tabId: 7, frameId: 8, score: 1000 }, { type: 'frameGone', tabId: 7, frameId: 5 },
    { type: 'message', data: CAPTION }]);
  assert.deepEqual(out.toTab, [{ tabId: 7, frameId: 8, message: CAPTION }]);
});

test('al recargar la pestaña activa se olvidan sus frames', () => {
  const out = run([...READY, { type: 'frameScore', tabId: 7, frameId: 5, score: 9000 },
    { type: 'pageLoading', tabId: 7 }, { type: 'message', data: CAPTION }]);
  assert.deepEqual(out.toTab, [{ tabId: 7, message: CAPTION }]);
  assert.equal(out.state.activeTab, 7);
});

test('solo cambia lo público cuando cambia algo que el popup muestra', () => {
  const out = run([...READY, { type: 'message', data: CAPTION }]);
  assert.equal(out.changed, false);
  assert.equal(run(READY).changed, true);
});
