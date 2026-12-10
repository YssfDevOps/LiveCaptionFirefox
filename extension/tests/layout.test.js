import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// layout.js es un script clásico (content script): se evalúa y se lee su global.
const context = {};
vm.runInNewContext(readFileSync(new URL('../lib/layout.js', import.meta.url), 'utf8'), context);
const { pickVideo, overlayBox } = context.LiveCaptionsLayout;

const VIEWPORT = { width: 1280, height: 720 };
const SETTINGS = { fontScale: 1, position: 'bottom' };

test('gana el vídeo visible más grande en reproducción', () => {
  const videos = [
    { width: 1000, height: 560, paused: true, visible: true },
    { width: 400, height: 225, paused: false, visible: true },
    { width: 1200, height: 675, paused: false, visible: false },
  ];
  assert.equal(pickVideo(videos), 1);
});

test('si ninguno se reproduce, el visible más grande', () => {
  assert.equal(pickVideo([{ width: 300, height: 200, paused: true, visible: true },
    { width: 600, height: 300, paused: true, visible: true }]), 1);
});

test('sin vídeos visibles devuelve -1', () => {
  assert.equal(pickVideo([]), -1);
  assert.equal(pickVideo([{ width: 0, height: 0, paused: false, visible: true }]), -1);
});

test('el tamaño es el 4,5 % de la altura por fontScale, entre 16 y 72 px', () => {
  const rect = { left: 0, top: 0, width: 1280, height: 720 };
  assert.equal(overlayBox(rect, VIEWPORT, SETTINGS).fontPx, 32.4);
  assert.equal(overlayBox(rect, VIEWPORT, { ...SETTINGS, fontScale: 2 }).fontPx, 64.8);
  assert.equal(overlayBox({ ...rect, height: 100 }, VIEWPORT, SETTINGS).fontPx, 16);
  assert.equal(overlayBox({ ...rect, height: 2160 }, { width: 3840, height: 2160 }, SETTINGS).fontPx, 72);
});

test('abajo queda dentro del vídeo, sobre su borde inferior', () => {
  const box = overlayBox({ left: 100, top: 50, width: 800, height: 450 }, VIEWPORT, SETTINGS);
  assert.equal(box.left, 100);
  assert.equal(box.width, 800);
  assert.ok(box.bottom > VIEWPORT.height - 500 && box.bottom < VIEWPORT.height - 450);
  assert.equal(box.top, undefined);
});

test('arriba se mide desde el borde superior del vídeo', () => {
  const box = overlayBox({ left: 100, top: 50, width: 800, height: 450 }, VIEWPORT, { ...SETTINGS, position: 'top' });
  assert.ok(box.top > 50 && box.top < 100);
  assert.equal(box.bottom, undefined);
});

test('la caja nunca sale de la ventana', () => {
  const box = overlayBox({ left: -300, top: 500, width: 1000, height: 600 }, VIEWPORT, SETTINGS);
  assert.ok(box.left >= 0 && box.left + box.width <= VIEWPORT.width);
  assert.ok(box.bottom >= 0);
  const top = overlayBox({ left: 0, top: -400, width: 1280, height: 600 }, VIEWPORT, { ...SETTINGS, position: 'top' });
  assert.ok(top.top >= 0);
});

test('videoScore da 0 sin vídeo y prima el que se reproduce', () => {
  const { videoScore } = context.LiveCaptionsLayout;
  assert.equal(videoScore([]), 0);
  const paused = videoScore([{ width: 1000, height: 500, paused: true, visible: true }]);
  const playing = videoScore([{ width: 100, height: 50, paused: false, visible: true }]);
  assert.ok(playing > paused && paused > 0);
});
