import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// tap.js es un script clásico (content script): se evalúa y se lee su global.
const context = { btoa, URL };
vm.runInNewContext(readFileSync(new URL('../lib/tap.js', import.meta.url), 'utf8'), context);
const { problem, encode } = context.LiveCaptionsTap;
const PAGE = 'https://cine.example';

test('se puede sacar el audio de un vídeo del propio sitio o de MSE', () => {
  assert.equal(problem({ src: `${PAGE}/peli.mp4`, pageOrigin: PAGE }), null);
  assert.equal(problem({ src: `blob:${PAGE}/1b2c`, pageOrigin: PAGE }), null);
  assert.equal(problem({ src: 'https://cdn.example/peli.mp4', pageOrigin: PAGE, crossOrigin: true }), null);
});

test('con DRM o de otro dominio sin CORS no se toca el vídeo', () => {
  assert.equal(problem({ src: `blob:${PAGE}/1b2c`, pageOrigin: PAGE, drm: true }), 'drm');
  assert.equal(problem({ src: 'https://cdn.example/peli.mp4', pageOrigin: PAGE }), 'crossOrigin');
  assert.equal(problem({ src: '', pageOrigin: PAGE, stream: true }), 'stream');
  assert.equal(problem({ src: '', pageOrigin: PAGE }), 'loading');
});

test('el audio va en mono de 16 bits', () => {
  const left = Float32Array.from([1, -1, 0.5, 0]);
  const right = Float32Array.from([1, -1, -0.5, 1]);
  const bytes = Buffer.from(encode([left, right]), 'base64');
  assert.deepEqual([...new Int16Array(bytes.buffer, bytes.byteOffset, 4)], [32767, -32767, 0, 16384]);
});
