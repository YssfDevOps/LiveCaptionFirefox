import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe } from '../lib/status.js';

const base = { activeTab: 7, problem: null, engine: { state: 'stopped', source: '', message: '' } };
const locales = ['en', 'es'].map((l) => JSON.parse(readFileSync(new URL(`../_locales/${l}/messages.json`, import.meta.url))));

test('motor sin instalar, con ayuda', () => {
  const status = describe({ ...base, activeTab: null, problem: 'install' }, 7);
  assert.deepEqual([status.text, status.detail, status.help], ['statusInstall', 'detailInstall', true]);
});
test('página que no admite subtítulos', () => {
  assert.equal(describe({ ...base, activeTab: null, problem: 'page' }, 7).text, 'statusPage');
});
test('motor caído: reintentando', () => {
  assert.equal(describe({ ...base, problem: 'engine' }, 7).text, 'statusRestarting');
});
test('escuchando Firefox o todo el sistema', () => {
  assert.equal(describe({ ...base, engine: { state: 'listening', source: 'tab' } }, 7).text, 'statusTab');
  assert.equal(describe({ ...base, engine: { state: 'listening', source: 'firefox' } }, 7).text, 'statusFirefox');
  assert.equal(describe({ ...base, engine: { state: 'listening', source: 'system' } }, 7).text, 'statusSystem');
});
test('cargando modelo', () => {
  assert.equal(describe({ ...base, engine: { state: 'loading' } }, 7).text, 'statusLoading');
});
test('un error del motor con código se traduce', () => {
  const status = describe({ ...base, engine: { state: 'error', code: 'gpu', message: 'No se pudo' } }, 7);
  assert.equal(status.text, 'error_gpu');
});
test('un error del motor sin código conocido se muestra tal cual', () => {
  const status = describe({ ...base, engine: { state: 'error', message: 'Falta el modelo' } }, 7);
  assert.deepEqual([status.text, status.literal], ['Falta el modelo', true]);
});
test('apagado y otra pestaña', () => {
  assert.equal(describe({ ...base, activeTab: null }, 7).text, 'statusOff');
  assert.equal(describe({ ...base, activeTab: 3 }, 7).text, 'statusOtherTab');
});
test('cada texto existe en inglés y en español', () => {
  const states = [
    [{ ...base, activeTab: null, problem: 'install' }], [{ ...base, activeTab: null, problem: 'page' }],
    [{ ...base, activeTab: null }], [{ ...base, activeTab: 3 }], [{ ...base, problem: 'engine' }],
    [{ ...base, engine: { state: 'error' } }],
    ...['model_missing', 'gpu', 'capture', 'audio_lost', 'settings'].map((code) => [{ ...base, engine: { state: 'error', code } }]), [{ ...base, engine: { state: 'listening', source: 'system' } }],
    [{ ...base, engine: { state: 'listening', source: 'firefox' } }], [{ ...base, engine: { state: 'listening', source: 'tab' } }],
    [{ ...base, engine: { state: 'loading' } }], [base],
  ];
  for (const [state] of states) {
    const status = describe(state, 7);
    for (const key of [status.text, status.detail].filter(Boolean)) {
      for (const messages of locales) assert.ok(messages[key]?.message, key);
    }
  }
});
test('el popup solo usa claves que existen', () => {
  const html = readFileSync(new URL('../popup/popup.html', import.meta.url), 'utf8');
  for (const [, key] of html.matchAll(/data-i18n="(\w+)"/g)) {
    for (const messages of locales) assert.ok(messages[key]?.message, key);
  }
  assert.deepEqual(Object.keys(locales[0]).sort(), Object.keys(locales[1]).sort());
});
