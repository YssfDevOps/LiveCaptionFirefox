// Prueba en el Firefox instalado, con un perfil temporal y un motor falso.
// Uso: node tests/e2e.mjs   (deja capturas en tests/output/)
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { WebSocketServer } from 'ws';

const here = dirname(fileURLToPath(import.meta.url));
const extension = join(here, '..');
const output = join(here, 'output');
mkdirSync(output, { recursive: true });
const UUID = '0b7c1d38-5f7e-4d7a-9a51-3c2b6e0f9d11';
const TOKEN = 'token-de-prueba';
const FIREFOX = process.env.FIREFOX || 'C:\\Program Files\\Mozilla Firefox\\firefox.exe';

// Motor falso en el puerto real.
const engine = { socket: null, starts: 0 };
const wss = new WebSocketServer({ host: '127.0.0.1', port: 47653 });
wss.on('connection', (socket, request) => {
  assert.match(request.headers.origin, /^moz-extension:\/\//);
  socket.on('message', (raw) => {
    const message = JSON.parse(raw);
    if (message.type === 'auth') {
      if (message.token !== TOKEN) return socket.close(4401);
      engine.socket = socket;
      socket.send(JSON.stringify({ type: 'ready' }));
    } else if (message.type === 'start') {
      engine.starts += 1;
      socket.send(JSON.stringify({ type: 'status', state: 'listening', source: 'firefox' }));
    }
  });
});
function caption(committed, partial = '', final = false) {
  engine.socket.send(JSON.stringify({ type: 'caption', id: 1, committed, partial, final, language: 'en' }));
}

// Servidor de las páginas de prueba.
const http = createServer((req, res) => {
  const path = req.url.split('?')[0];
  const file = path.startsWith('/ext/') ? join(extension, path.slice(5)) : join(here, 'pages', path.slice(1));
  try {
    res.setHeader('Content-Type', { js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml' }[file.split('.').pop()] || 'text/html');
    res.end(readFileSync(file));
  } catch {
    res.statusCode = 404;
    res.end();
  }
}).listen(0, '127.0.0.1');
await new Promise((resolve) => http.once('listening', resolve));
const site = `http://127.0.0.1:${http.address().port}`;

const profile = mkdtempSync(join(tmpdir(), 'lc-e2e-'));
// Firefox no deja que el driver abra páginas moz-extension://. La copia de prueba
// abre su página de opciones al arrancar; el add-on real no lleva esta línea.
const testCopy = mkdtempSync(join(tmpdir(), 'lc-ext-'));
cpSync(extension, testCopy, { recursive: true, filter: (p) => !/node_modules|[\\/]tests([\\/]|$)/.test(p.slice(extension.length)) });
appendFileSync(join(testCopy, 'background.js'), "\nbrowser.tabs.create({ url: 'options/options.html' });\n");
const browser = await puppeteer.launch({
  browser: 'firefox',
  executablePath: FIREFOX,
  userDataDir: profile,
  headless: false,
  // Solo este Firefox temporal: permite al driver entrar en la página del add-on.
  env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' },
  defaultViewport: { width: 1280, height: 720 },
  extraPrefsFirefox: {
    'extensions.webextensions.uuids': JSON.stringify({ 'live-captions@local': UUID }),
    'full-screen-api.warning.timeout': 0,
    'full-screen-api.transition-duration.enter': '0 0',
    'full-screen-api.transition-duration.leave': '0 0',
    'media.autoplay.default': 0,
  },
});
const results = [];
async function check(name, fn) {
  try {
    await fn();
    results.push(`ok   ${name}`);
  } catch (error) {
    results.push(`FAIL ${name}: ${error.message}`);
  }
}

try {
  await browser.installExtension(testCopy);
  let ext = null;
  for (let i = 0; i < 50 && !ext; i += 1) {
    await new Promise((r) => setTimeout(r, 200));
    for (const candidate of await browser.pages()) {
      const href = await candidate.evaluate(() => location.href).catch(() => '');
      if (href.startsWith(`moz-extension://${UUID}/options`)) ext = candidate;
    }
  }
  assert.ok(ext, 'no se abrió la página de opciones del add-on');
  await ext.type('#token', TOKEN);
  await ext.click('button[type=submit]');
  await ext.waitForFunction(() => document.getElementById('saved').textContent === 'Token guardado.');

  const page = await browser.newPage();
  async function enable(url) {
    await page.goto(url);
    const withVideo = page.frames().find((f) => f.url().endsWith('/normal.html')) || page;
    await withVideo.waitForFunction(() => document.querySelector('video')?.readyState >= 2, { timeout: 10000 });
    // Equivale a pulsar el interruptor del popup para esta pestaña.
    await ext.evaluate(async (target) => {
      const tab = (await browser.tabs.query({})).find((t) => t.url === target);
      const state = await browser.runtime.sendMessage({ type: 'getState' });
      if (state.activeTab !== tab.id) await browser.runtime.sendMessage({ type: 'toggle', tabId: tab.id });
    }, url);
    await page.bringToFront();
    const deadline = Date.now() + 5000;
    while (!engine.socket && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
    await new Promise((r) => setTimeout(r, 300));
  }
  async function overlay(frame = page) {
    return frame.evaluate(() => {
      const host = [...document.documentElement.children].find((el) => el.hasAttribute('popover'));
      if (!host) return null;
      const video = document.querySelector('video').getBoundingClientRect();
      return { open: host.matches(':popover-open'), video: { top: video.top, bottom: video.bottom } };
    });
  }

  await check('página normal', async () => {
    await enable(`${site}/normal.html`);
    caption('The quick brown fox', 'jumps over');
    await new Promise((r) => setTimeout(r, 400));
    const state = await overlay();
    assert.ok(state?.open, 'el overlay no está abierto');
    await page.screenshot({ path: join(output, '1-normal.png') });
  });

  await check('contenedor a pantalla completa', async () => {
    await page.click('#fs');
    await page.evaluate(() => document.getElementById('wrap').requestFullscreen());
    await page.waitForFunction(() => document.fullscreenElement);
    caption('Inside fullscreen container');
    await new Promise((r) => setTimeout(r, 500));
    assert.ok((await overlay())?.open);
    await page.screenshot({ path: join(output, '2-fullscreen-container.png') });
    await page.evaluate(() => document.exitFullscreen());
    await page.waitForFunction(() => !document.fullscreenElement);
  });

  await check('<video> a pantalla completa', async () => {
    await page.click('#fs');
    await page.evaluate(() => document.querySelector('video').requestFullscreen());
    await page.waitForFunction(() => document.fullscreenElement?.tagName === 'VIDEO');
    caption('The video element itself is fullscreen');
    await new Promise((r) => setTimeout(r, 500));
    assert.ok((await overlay())?.open);
    await page.screenshot({ path: join(output, '3-fullscreen-video.png') });
    await page.evaluate(() => document.exitFullscreen());
    await page.waitForFunction(() => !document.fullscreenElement);
  });

  await check('el texto se muestra literal, sin interpretar HTML', async () => {
    caption('<img src=x onerror="document.title=\'xss\'">');
    await new Promise((r) => setTimeout(r, 400));
    assert.notEqual(await page.title(), 'xss');
    assert.equal(await page.evaluate(() => document.querySelectorAll('img').length), 0);
    await page.screenshot({ path: join(output, '4-literal.png') });
  });

  await check('vídeo dentro de un iframe', async () => {
    await ext.evaluate(() => browser.runtime.sendMessage({ type: 'getState' }).then(async (s) => {
      if (s.activeTab !== null) await browser.runtime.sendMessage({ type: 'toggle', tabId: s.activeTab });
    }));
    await enable(`${site}/frame.html`);
    const frame = page.frames().find((f) => f.url().endsWith('/normal.html'));
    await frame.waitForFunction(() => document.querySelector('video')?.readyState >= 2);
    caption('Captions inside an iframe');
    await new Promise((r) => setTimeout(r, 500));
    assert.ok((await overlay(frame))?.open, 'sin overlay en el iframe');
    assert.equal(await overlay(), null, 'overlay en la página sin vídeo');
    await page.screenshot({ path: join(output, '5-iframe.png') });
  });

  await check('tras recargar la página los subtítulos siguen', async () => {
    await page.reload();
    const frame = page.frames().find((f) => f.url().endsWith('/normal.html'));
    await frame.waitForFunction(() => document.querySelector('video')?.readyState >= 2);
    await new Promise((r) => setTimeout(r, 800));
    caption('Still here after a reload');
    await new Promise((r) => setTimeout(r, 500));
    assert.ok((await overlay(frame))?.open, 'sin overlay tras recargar');
  });

  await check('con dos vídeos solo dibuja el frame del que se reproduce', async () => {
    await ext.evaluate(() => browser.runtime.sendMessage({ type: 'getState' }).then(async (s) => {
      if (s.activeTab !== null) await browser.runtime.sendMessage({ type: 'toggle', tabId: s.activeTab });
    }));
    await enable(`${site}/two.html`);
    await new Promise((r) => setTimeout(r, 1500));
    caption('Only one copy of this line');
    await new Promise((r) => setTimeout(r, 500));
    const frame = page.frames().find((f) => f.url().endsWith('/normal.html'));
    assert.ok((await overlay(frame))?.open, 'sin overlay en el iframe que se reproduce');
    const top = await overlay();
    assert.ok(!top?.open, 'overlay duplicado en la página principal');
    await page.screenshot({ path: join(output, '7-two-videos.png') });
  });

  await check('el motor se reinicia y la conexión vuelve sola', async () => {
    const before = engine.starts;
    engine.socket.terminate();
    engine.socket = null;
    const deadline = Date.now() + 5000;
    while (engine.starts === before && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
    assert.equal(engine.starts, before + 1);
  });

  await check('apagar quita el overlay', async () => {
    await ext.evaluate(() => browser.runtime.sendMessage({ type: 'getState' }).then((s) =>
      browser.runtime.sendMessage({ type: 'toggle', tabId: s.activeTab })));
    await new Promise((r) => setTimeout(r, 400));
    const frame = page.frames().find((f) => f.url().endsWith('/normal.html'));
    assert.equal(await overlay(frame), null);
  });
  await check('aspecto del popup', async () => {
    // Las páginas del add-on no admiten capturas: se sirve el popup como página normal
    // con la API del navegador simulada.
    const preview = await browser.newPage();
    await preview.evaluateOnNewDocument(() => {
      const state = { activeTab: 1, problem: null, connection: 'ready', hasToken: true,
        engine: { state: 'listening', source: 'firefox', message: '' } };
      window.browser = {
        tabs: { query: async () => [{ id: 1 }] },
        storage: { local: { get: async () => ({}), set: async () => {} } },
        runtime: { sendMessage: async () => state, onMessage: { addListener() {} }, openOptionsPage() {} },
      };
    });
    await preview.goto(`${site}/ext/popup/popup.html`);
    await preview.waitForFunction(() => document.getElementById('status').textContent === 'Escuchando Firefox');
    await (await preview.$('body')).screenshot({ path: join(output, '6-popup.png') });
    await preview.close();
  });
} finally {
  await browser.close();
  wss.close();
  http.close();
  rmSync(profile, { recursive: true, force: true });
  rmSync(testCopy, { recursive: true, force: true });
}
console.log(results.join('\n'));
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
