import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describe } from '../lib/status.js';

const base = { activeTab: 7, problem: null, engine: { state: 'stopped', source: '', message: '' } };

test('motor sin instalar, con ayuda', () => {
  const status = describe({ ...base, activeTab: null, problem: 'install' }, 7);
  assert.equal(status.text, 'Falta instalar el motor');
  assert.equal(status.help, true);
});
test('página que no admite subtítulos', () => {
  assert.equal(describe({ ...base, activeTab: null, problem: 'page' }, 7).text, 'Esta página no admite subtítulos');
});
test('motor caído: reintentando', () => {
  assert.equal(describe({ ...base, problem: 'engine' }, 7).text, 'Reiniciando el motor');
});
test('escuchando Firefox o todo el sistema', () => {
  assert.equal(describe({ ...base, engine: { state: 'listening', source: 'firefox' } }, 7).text, 'Escuchando Firefox');
  assert.equal(describe({ ...base, engine: { state: 'listening', source: 'system' } }, 7).text, 'Escuchando todo el sistema');
});
test('cargando modelo', () => {
  assert.equal(describe({ ...base, engine: { state: 'loading' } }, 7).text, 'Cargando el modelo');
});
test('el error del motor se muestra tal cual', () => {
  assert.equal(describe({ ...base, engine: { state: 'error', message: 'Falta el modelo' } }, 7).text, 'Falta el modelo');
});
test('apagado y otra pestaña', () => {
  assert.equal(describe({ ...base, activeTab: null }, 7).text, 'Subtítulos apagados');
  assert.equal(describe({ ...base, activeTab: 3 }, 7).text, 'Activos en otra pestaña');
});
