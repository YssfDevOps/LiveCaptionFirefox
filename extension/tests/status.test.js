import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describe } from '../lib/status.js';

const base = { activeTab: 7, problem: null, engine: { state: 'stopped', source: '', message: '' } };

test('motor cerrado', () => {
  assert.equal(describe({ ...base, problem: 'engine' }, 7).text, 'El motor no está abierto');
});
test('escuchando Firefox o todo el sistema', () => {
  assert.equal(describe({ ...base, engine: { state: 'listening', source: 'firefox' } }, 7).text, 'Escuchando Firefox');
  assert.equal(describe({ ...base, engine: { state: 'listening', source: 'system' } }, 7).text, 'Escuchando todo el sistema');
});
test('cargando modelo', () => {
  assert.equal(describe({ ...base, engine: { state: 'loading' } }, 7).text, 'Cargando modelo');
});
test('falta token aunque no haya pestaña activa', () => {
  assert.equal(describe({ ...base, activeTab: null, problem: 'token' }, 7).problem, true);
});
test('el error del motor se muestra tal cual', () => {
  assert.equal(describe({ ...base, engine: { state: 'error', message: 'Falta el modelo' } }, 7).text, 'Falta el modelo');
});
test('otra pestaña', () => {
  assert.equal(describe({ ...base, activeTab: 3 }, 7).text, 'Activos en otra pestaña');
});
