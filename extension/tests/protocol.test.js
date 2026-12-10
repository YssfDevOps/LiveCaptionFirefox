import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initialState, nextDelay, reduce } from '../lib/protocol.js';

const SETTINGS = { language: 'auto', preset: 'balanced', model: 'large-v3-turbo', fontScale: 1, position: 'bottom' };
const START = { type: 'start', language: 'auto', preset: 'balanced', model: 'large-v3-turbo' };

function run(events, state = initialState('tok', SETTINGS)) {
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

test('activar una pestaña abre la conexión', () => {
  const out = run([{ type: 'enable', tabId: 7 }]);
  assert.equal(out.connect, true);
  assert.deepEqual(out.send, []);
});

test('auth se envía al abrir', () => {
  const out = run([{ type: 'enable', tabId: 7 }, { type: 'socketOpen' }]);
  assert.deepEqual(out.send, [{ type: 'auth', token: 'tok' }]);
});

test('start solo tras ready', () => {
  const out = run([{ type: 'enable', tabId: 7 }, { type: 'socketOpen' }, { type: 'message', data: { type: 'ready' } }]);
  assert.deepEqual(out.send, [START]);
});

test('sin token no se conecta y lo pide', () => {
  const out = run([{ type: 'enable', tabId: 7 }], initialState('', SETTINGS));
  assert.equal(out.connect, false);
  assert.equal(out.state.problem, 'token');
});

test('los subtítulos van solo a la pestaña activa', () => {
  const caption = { type: 'caption', id: 1, committed: 'hola', partial: '', final: false, language: 'es' };
  const out = run([{ type: 'enable', tabId: 7 }, { type: 'socketOpen' }, { type: 'message', data: { type: 'ready' } },
    { type: 'message', data: caption }]);
  assert.deepEqual(out.toTab, [{ tabId: 7, message: caption }]);
});

test('si la conexión cae, al volver se reenvía start sin intervención', () => {
  const open = [{ type: 'enable', tabId: 7 }, { type: 'socketOpen' }, { type: 'message', data: { type: 'ready' } }];
  const dropped = run([...open, { type: 'socketClosed', code: 1006 }]);
  assert.equal(dropped.reconnectIn, 500);
  assert.equal(dropped.state.problem, 'engine');
  const back = run([{ type: 'socketOpen' }, { type: 'message', data: { type: 'ready' } }], dropped.state);
  assert.deepEqual(back.send, [START]);
  assert.equal(back.state.problem, null);
});

test('los reintentos se espacian', () => {
  const out = run([{ type: 'enable', tabId: 7 }, { type: 'socketClosed', code: 1006 }, { type: 'socketClosed', code: 1006 },
    { type: 'socketClosed', code: 1006 }]);
  assert.equal(out.reconnectIn, 2000);
});

test('sin pestaña activa no se reintenta', () => {
  const out = run([{ type: 'enable', tabId: 7 }, { type: 'disable' }, { type: 'socketClosed', code: 1006 }]);
  assert.equal(out.reconnectIn, null);
});

test('activar la pestaña B oculta la A', () => {
  const out = run([{ type: 'enable', tabId: 7 }, { type: 'socketOpen' }, { type: 'message', data: { type: 'ready' } },
    { type: 'enable', tabId: 9 }]);
  assert.deepEqual(out.toTab, [{ tabId: 7, message: { type: 'hide' } }, { tabId: 9, message: { type: 'settings', settings: SETTINGS } }]);
  assert.equal(out.state.activeTab, 9);
  assert.deepEqual(out.send, []);
});

for (const event of [{ type: 'tabClosed', tabId: 7 }, { type: 'navigated', tabId: 7 }, { type: 'disable' }]) {
  test(`${event.type} en la pestaña activa envía stop`, () => {
    const out = run([{ type: 'enable', tabId: 7 }, { type: 'socketOpen' }, { type: 'message', data: { type: 'ready' } }, event]);
    assert.deepEqual(out.send, [{ type: 'stop' }]);
    assert.equal(out.state.activeTab, null);
  });
}

test('cerrar otra pestaña no afecta', () => {
  const out = run([{ type: 'enable', tabId: 7 }, { type: 'socketOpen' }, { type: 'message', data: { type: 'ready' } },
    { type: 'tabClosed', tabId: 3 }]);
  assert.deepEqual(out.send, []);
  assert.equal(out.state.activeTab, 7);
});

test('un cierre 4401 no reintenta y pide el token', () => {
  const out = run([{ type: 'enable', tabId: 7 }, { type: 'socketOpen' }, { type: 'socketClosed', code: 4401 }]);
  assert.equal(out.reconnectIn, null);
  assert.equal(out.state.problem, 'token');
});

test('un token nuevo reconecta enseguida', () => {
  const rejected = run([{ type: 'enable', tabId: 7 }, { type: 'socketOpen' }, { type: 'socketClosed', code: 4401 }]);
  const out = run([{ type: 'token', token: 'nuevo' }], rejected.state);
  assert.equal(out.connect, true);
  assert.equal(out.state.problem, null);
});

test('cambiar ajustes reinicia la sesión y avisa a la pestaña', () => {
  const settings = { ...SETTINGS, preset: 'fast', fontScale: 1.5 };
  const out = run([{ type: 'enable', tabId: 7 }, { type: 'socketOpen' }, { type: 'message', data: { type: 'ready' } },
    { type: 'settings', settings }]);
  assert.deepEqual(out.send, [{ ...START, preset: 'fast' }]);
  assert.deepEqual(out.toTab, [{ tabId: 7, message: { type: 'settings', settings } }]);
});

test('cambiar solo el aspecto no reinicia la sesión', () => {
  const out = run([{ type: 'enable', tabId: 7 }, { type: 'socketOpen' }, { type: 'message', data: { type: 'ready' } },
    { type: 'settings', settings: { ...SETTINGS, position: 'top' } }]);
  assert.deepEqual(out.send, []);
});

test('el estado del motor llega a la pestaña y se guarda', () => {
  const status = { type: 'status', state: 'listening', source: 'system' };
  const out = run([{ type: 'enable', tabId: 7 }, { type: 'socketOpen' }, { type: 'message', data: { type: 'ready' } },
    { type: 'message', data: status }]);
  assert.deepEqual(out.state.engine, { state: 'listening', source: 'system', message: '' });
  assert.deepEqual(out.toTab, [{ tabId: 7, message: status }]);
});

const READY = [{ type: 'enable', tabId: 7 }, { type: 'socketOpen' }, { type: 'message', data: { type: 'ready' } }];
const CAPTION = { type: 'caption', id: 1, committed: 'hola', partial: '', final: false, language: 'es' };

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

test('si se olvida el único frame, los subtítulos vuelven a ir a todos', () => {
  const out = run([...READY, { type: 'frameScore', tabId: 7, frameId: 5, score: 9000 },
    { type: 'frameGone', tabId: 7, frameId: 5 }, { type: 'message', data: CAPTION }]);
  assert.deepEqual(out.toTab, [{ tabId: 7, message: CAPTION }]);
});

test('al recargar la pestaña activa se olvidan sus frames', () => {
  const out = run([...READY, { type: 'frameScore', tabId: 7, frameId: 5, score: 9000 },
    { type: 'pageLoading', tabId: 7 }, { type: 'message', data: CAPTION }]);
  assert.deepEqual(out.toTab, [{ tabId: 7, message: CAPTION }]);
  assert.equal(out.state.activeTab, 7);
});
