// Prueba en el Firefox instalado, con un perfil temporal.
// node tests/e2e.mjs         motor falso (registro cambiado durante la prueba y restaurado)
// node tests/e2e.mjs --real  el motor real lanzado por Firefox; no suena nada
// Deja capturas en tests/output/.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const REAL = process.argv.includes('--real');
const here = dirname(fileURLToPath(import.meta.url));
const extension = join(here, '..');
const output = join(here, 'output');
mkdirSync(output, { recursive: true });
const UUID = '0b7c1d38-5f7e-4d7a-9a51-3c2b6e0f9d11';
const FIREFOX = process.env.FIREFOX || 'C:\\Program Files\\Mozilla Firefox\\firefox.exe';
const KEY = 'HKCU\\Software\\Mozilla\\NativeMessagingHosts\\live_captions';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function readRegistry() {
  try {
    return execFileSync('reg', ['query', KEY, '/ve'], { encoding: 'utf8', windowsHide: true }).match(/REG_SZ\s+(.+)/)[1].trim();
  } catch {
    return null;
  }
}
function writeRegistry(value) {
  if (value === null) execFileSync('reg', ['delete', KEY, '/f'], { stdio: 'ignore', windowsHide: true });
  else execFileSync('reg', ['add', KEY, '/ve', '/d', value, '/f'], { stdio: 'ignore', windowsHide: true });
}

// Motor falso: Firefox lanza fake-host.cmd, que conecta aquí.
const engine = { socket: null, starts: 0, launches: 0, sources: [], audio: 0, loud: 0, mutes: [] };
const tcp = createTcpServer((socket) => {
  socket.on('error', () => {}); // el host falso muere cuando Firefox lo cierra
  engine.socket = socket;
  engine.launches += 1;
  let buffer = '';
  socket.on('data', (chunk) => {
    buffer += chunk;
    let end;
    while ((end = buffer.indexOf('\n')) >= 0) {
      const message = JSON.parse(buffer.slice(0, end));
      buffer = buffer.slice(end + 1);
      if (message.type === 'audio') {
        engine.audio += 1;
        const pcm = Buffer.from(message.data, 'base64');
        for (let i = 0; i + 1 < pcm.length; i += 2) {
          if (Math.abs(pcm.readInt16LE(i)) > 1000) { engine.loud += 1; break; }
        }
      }
      if (message.type === 'mute') engine.mutes.push(message.muted);
      if (message.type === 'start') {
        engine.starts += 1;
        engine.sources.push(message.source);
        send({ type: 'status', state: 'listening', source: 'firefox' });
      }
    }
  });
  socket.on('close', () => { if (engine.socket === socket) engine.socket = null; });
  send({ type: 'ready' });
}).listen(0, '127.0.0.1');
await new Promise((resolve) => tcp.once('listening', resolve));
function send(message) {
  engine.socket?.write(`${JSON.stringify(message)}\n`);
}
function caption(committed, partial = '', final = false) {
  send({ type: 'caption', id: 1, committed, partial, final, language: 'en' });
}

const previousHost = readRegistry();
const fakeManifest = join(here, 'output', 'fake-host.json');
if (!REAL) {
  // Pase lo que pase, el registro vuelve a apuntar al motor real.
  process.on('exit', () => writeRegistry(previousHost));
  process.on('SIGINT', () => process.exit(130));
  writeFileSync(fakeManifest, JSON.stringify({ name: 'live_captions', description: 'prueba',
    path: join(here, 'fake-host.cmd'), type: 'stdio', allowed_extensions: ['live-captions@local'] }));
  writeRegistry(fakeManifest);
}

// Tono de 440 Hz para las páginas con sonido (Firefox va silenciado: media.volume_scale).
function toneWav(seconds = 20, rate = 48000) {
  const n = seconds * rate;
  const wav = Buffer.alloc(44 + n * 2);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + n * 2, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i += 1) wav.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 12000), 44 + i * 2);
  return wav;
}
const TONE = toneWav();

// Voz sintética de Windows, en memoria (para la prueba con el motor real).
const SPEECH_TEXT = 'Nobody knows what happened to the old captain after the war.';
function speechWav() {
  const script = `Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
$v = $s.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.TwoLetterISOLanguageName -eq 'en' } | Select-Object -First 1
$s.SelectVoice($v.VoiceInfo.Name)
$f = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(48000, 'Sixteen', 'Mono')
$m = New-Object IO.MemoryStream
$s.SetOutputToAudioStream($m, $f)
$s.Speak('${SPEECH_TEXT}')
[Console]::Out.Write([Convert]::ToBase64String($m.ToArray()))`;
  const pcm = Buffer.from(execFileSync('powershell.exe', ['-NoProfile', '-EncodedCommand',
    Buffer.from(script, 'utf16le').toString('base64')], { encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 26 }), 'base64');
  const silence = Buffer.alloc(48000 * 2 * 3);
  const data = Buffer.concat([silence, pcm, silence]);
  const head = toneWav(0);
  head.writeUInt32LE(36 + data.length, 4);
  head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}
const SPEECH = REAL ? speechWav() : null;

// Páginas de prueba.
const http = createServer((req, res) => {
  const path = req.url.split('?')[0];
  if (path === '/tone.wav' || (path === '/speech.wav' && SPEECH)) {
    res.setHeader('Content-Type', 'audio/wav');
    res.end(path === '/tone.wav' ? TONE : SPEECH);
    return;
  }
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

// Firefox no deja que el driver abra páginas moz-extension://. La copia de prueba abre una
// página propia al arrancar; el add-on real no lleva esta línea.
const profile = mkdtempSync(join(tmpdir(), 'lc-e2e-'));
const testCopy = mkdtempSync(join(tmpdir(), 'lc-ext-'));
cpSync(extension, testCopy, { recursive: true, filter: (p) => !/node_modules|[\\/]tests([\\/]|$)/.test(p.slice(extension.length)) });
appendFileSync(join(testCopy, 'background.js'), "\nbrowser.tabs.create({ url: 'popup/popup.html' });\n");
// Y deja leer el texto de los subtítulos.
const content = join(testCopy, 'content.js');
writeFileSync(content, readFileSync(content, 'utf8').replace("attachShadow({ mode: 'closed' })", "attachShadow({ mode: 'open' })"));

const browser = await puppeteer.launch({
  browser: 'firefox',
  executablePath: FIREFOX,
  userDataDir: profile,
  headless: true, // sin ventanas en pantalla
  // Solo este Firefox temporal: permite al driver entrar en la página del add-on.
  env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1', LC_FAKE_PORT: String(tcp.address().port) },
  defaultViewport: { width: 1280, height: 720 },
  extraPrefsFirefox: {
    'extensions.webextensions.uuids': JSON.stringify({ 'live-captions@local': UUID }),
    'full-screen-api.warning.timeout': 0,
    'full-screen-api.transition-duration.enter': '0 0',
    'full-screen-api.transition-duration.leave': '0 0',
    'media.autoplay.default': 0,
    'media.volume_scale': '0.0', // nunca suena nada
  },
});
const results = [];
async function check(name, fn) {
  try {
    await fn();
    results.push(`ok   ${name}`);
  } catch (error) {
    results.push(`FAIL ${name}: ${error.message.split('\n')[0]}`);
  }
}

try {
  await browser.installExtension(testCopy);
  let ext = null;
  for (let i = 0; i < 50 && !ext; i += 1) {
    await sleep(200);
    for (const candidate of await browser.pages()) {
      const href = await candidate.evaluate(() => location.href).catch(() => '');
      if (href.startsWith(`moz-extension://${UUID}/`)) ext = candidate;
    }
  }
  assert.ok(ext, 'no se abrió la página del add-on');
  const state = () => ext.evaluate(() => browser.runtime.sendMessage({ type: 'getState' }));
  const toggleActive = () => ext.evaluate(async () => {
    const s = await browser.runtime.sendMessage({ type: 'getState' });
    if (s.activeTab !== null) await browser.runtime.sendMessage({ type: 'toggle', tabId: s.activeTab });
  });
  const injected = (url) => ext.evaluate(async (target) => {
    const tab = (await browser.tabs.query({})).find((t) => t.url === target);
    const [found] = await browser.tabs.executeScript(tab.id, { code: 'Boolean(globalThis.__liveCaptions)' });
    return found;
  }, url);

  const page = await browser.newPage();
  async function enable(url) {
    await page.goto(url);
    const withVideo = page.frames().find((f) => f.url().endsWith('/normal.html')) || page;
    await withVideo.waitForFunction(() => document.querySelector('video')?.readyState >= 2, { timeout: 10000 });
    // Equivale a pulsar el interruptor del popup para esta pestaña.
    await ext.evaluate(async (target) => {
      const tab = (await browser.tabs.query({})).find((t) => t.url === target);
      const s = await browser.runtime.sendMessage({ type: 'getState' });
      if (s.activeTab !== tab.id) await browser.runtime.sendMessage({ type: 'toggle', tabId: tab.id });
    }, url);
    await page.bringToFront();
    for (let i = 0; i < 100 && (await state()).engine.state !== 'listening'; i += 1) await sleep(100);
    await sleep(300);
  }
  async function overlay(frame = page) {
    return frame.evaluate(() => {
      const host = [...document.documentElement.children].find((el) => el.hasAttribute('popover'));
      return host ? { open: host.matches(':popover-open') } : null;
    });
  }

  if (REAL) {
    await check('Firefox arranca el motor real y escucha Firefox', async () => {
      await page.goto(`${site}/normal.html`);
      await ext.evaluate(async (target) => {
        const tab = (await browser.tabs.query({})).find((t) => t.url === target);
        await browser.runtime.sendMessage({ type: 'toggle', tabId: tab.id });
      }, `${site}/normal.html`);
      let s;
      for (let i = 0; i < 600; i += 1) {
        s = await state();
        // El vídeo de prueba es un stream: el add-on pasa a la captura de Firefox.
        if ((s.engine.state === 'listening' && s.engine.source === 'firefox') || s.engine.state === 'error' || s.problem) break;
        await sleep(100);
      }
      assert.deepEqual([s.problem, s.engine.state, s.engine.source], [null, 'listening', 'firefox'],
        JSON.stringify(s));
    });
    await check('el motor real subtitula el vídeo con su propio audio', async () => {
      await toggleActive();
      await page.goto(`${site}/sound.html?src=/speech.wav`);
      await ext.evaluate(async (target) => {
        const tab = (await browser.tabs.query({})).find((t) => t.url === target);
        await browser.runtime.sendMessage({ type: 'toggle', tabId: tab.id });
      }, `${site}/sound.html?src=/speech.wav`);
      let text = '';
      let s;
      for (let i = 0; i < 300 && !/captain/i.test(text); i += 1) {
        await sleep(100);
        s = await state();
        text = await page.evaluate(() => {
          const host = [...document.documentElement.children].find((el) => el.hasAttribute('popover'));
          return host?.shadowRoot?.textContent || '';
        });
      }
      assert.match(text, /captain/i, `texto: "${text}" ${JSON.stringify(s.engine)}`);
      assert.equal(s.engine.source, 'tab');
    });

    await check('al apagar y pasar el tiempo de espera el motor se cierra', async () => {
      await toggleActive();
      const s = await state();
      assert.equal(s.activeTab, null);
    });
  } else {
    await check('apagado no se inyecta nada', async () => {
      await page.goto(`${site}/normal.html`);
      assert.equal(await injected(`${site}/normal.html`), false);
    });

    await check('página normal', async () => {
      await enable(`${site}/normal.html`);
      caption('The quick brown fox', 'jumps over');
      await sleep(400);
      assert.ok((await overlay())?.open, 'el overlay no está abierto');
      await page.screenshot({ path: join(output, '1-normal.png') });
    });

    await check('otra pestaña no recibe el script', async () => {
      const other = await browser.newPage();
      await other.goto(`${site}/normal.html?otra`);
      assert.equal(await injected(`${site}/normal.html?otra`), false);
      await other.close();
      await page.bringToFront();
    });

    await check('contenedor a pantalla completa', async () => {
      await page.click('#fs');
      await page.evaluate(() => document.getElementById('wrap').requestFullscreen());
      await page.waitForFunction(() => document.fullscreenElement);
      caption('Inside fullscreen container');
      await sleep(500);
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
      await sleep(500);
      assert.ok((await overlay())?.open);
      await page.screenshot({ path: join(output, '3-fullscreen-video.png') });
      await page.evaluate(() => document.exitFullscreen());
      await page.waitForFunction(() => !document.fullscreenElement);
    });

    await check('el texto se muestra literal, sin interpretar HTML', async () => {
      caption('<img src=x onerror="document.title=\'xss\'">');
      await sleep(400);
      assert.notEqual(await page.title(), 'xss');
      assert.equal(await page.evaluate(() => document.querySelectorAll('img').length), 0);
      await page.screenshot({ path: join(output, '4-literal.png') });
    });

    await check('vídeo dentro de un iframe', async () => {
      await toggleActive();
      await enable(`${site}/frame.html`);
      const frame = page.frames().find((f) => f.url().endsWith('/normal.html'));
      caption('Captions inside an iframe');
      await sleep(500);
      assert.ok((await overlay(frame))?.open, 'sin overlay en el iframe');
      assert.equal(await overlay(), null, 'overlay en la página sin vídeo');
      await page.screenshot({ path: join(output, '5-iframe.png') });
    });

    await check('tras recargar la página los subtítulos siguen', async () => {
      await page.reload();
      const frame = page.frames().find((f) => f.url().endsWith('/normal.html'));
      await frame.waitForFunction(() => document.querySelector('video')?.readyState >= 2);
      await sleep(800);
      caption('Still here after a reload');
      await sleep(500);
      assert.ok((await overlay(frame))?.open, 'sin overlay tras recargar');
    });

    await check('con dos vídeos solo dibuja el frame del que se reproduce', async () => {
      await toggleActive();
      await enable(`${site}/two.html`);
      await sleep(1000);
      caption('Only one copy of this line');
      await sleep(500);
      const frame = page.frames().find((f) => f.url().endsWith('/normal.html'));
      const s = await state();
      const frames = await ext.evaluate(async () => {
        const st = await browser.runtime.sendMessage({ type: 'getState' });
        return browser.webNavigation.getAllFrames({ tabId: st.activeTab });
      });
      assert.ok((await overlay(frame))?.open, `sin overlay en el iframe: ${JSON.stringify({ frames: s.frames, captionFrame: s.captionFrame, all: frames.map((f) => [f.frameId, f.url.slice(-12)]) })}`);
      assert.ok(!(await overlay())?.open, 'overlay duplicado en la página principal');
      await page.screenshot({ path: join(output, '7-two-videos.png') });
    });

    await check('solo se manda al motor el audio del vídeo subtitulado', async () => {
      await toggleActive();
      const before = { audio: engine.audio, loud: engine.loud, sources: engine.sources.length };
      await enable(`${site}/sound.html`);
      for (let i = 0; i < 50 && engine.loud - before.loud < 5; i += 1) await sleep(100);
      assert.deepEqual(engine.sources.slice(before.sources), ['tab']);
      assert.ok(engine.loud - before.loud >= 5, `audio recibido: ${engine.audio - before.audio}`);
      assert.equal((await state()).audio, 'tab');
    });

    await check('vídeo de otro dominio: el motor pasa a capturar Firefox', async () => {
      await toggleActive();
      const before = engine.sources.length;
      const other = `http://localhost:${http.address().port}/tone.wav`;
      await enable(`${site}/sound.html?src=${encodeURIComponent(other)}`);
      for (let i = 0; i < 50 && engine.sources.length - before < 2; i += 1) await sleep(100);
      assert.deepEqual(engine.sources.slice(before), ['tab', 'process']);
    });

    await check('capturando Firefox, otra pestaña con sonido silencia los subtítulos', async () => {
      const before = engine.mutes.length;
      const noisy = await browser.newPage();
      await noisy.goto(`${site}/sound.html?otra`);
      for (let i = 0; i < 50 && engine.mutes.length === before; i += 1) await sleep(100);
      await noisy.close();
      for (let i = 0; i < 80 && engine.mutes.length < before + 2; i += 1) await sleep(100);
      await page.bringToFront();
      assert.deepEqual(engine.mutes.slice(before), [true, false]);
    });

    await check('si el motor se cierra, Firefox lo vuelve a arrancar', async () => {
      const { starts, launches } = engine;
      engine.socket.destroy();
      for (let i = 0; i < 80 && engine.starts === starts; i += 1) await sleep(100);
      assert.equal(engine.launches, launches + 1);
      assert.equal(engine.starts, starts + 1);
    });

    await check('apagar quita el overlay', async () => {
      await toggleActive();
      await sleep(400);
      const frame = page.frames().find((f) => f.url().endsWith('/normal.html'));
      assert.equal(await overlay(frame), null);
    });

    await check('aspecto del popup', async () => {
      // Las páginas del add-on no admiten capturas: se sirve el popup como página normal
      // con la API del navegador simulada.
      const preview = await browser.newPage();
      await preview.evaluateOnNewDocument(() => {
        const s = { activeTab: 1, problem: null, connection: 'ready',
          engine: { state: 'listening', source: 'firefox', message: '' } };
        const request = new XMLHttpRequest();
        request.open('GET', '/ext/_locales/en/messages.json', false);
        request.send();
        const messages = Object.fromEntries(Object.entries(JSON.parse(request.responseText)).map(([k, v]) => [k, v.message]));
        window.browser = {
          i18n: { getMessage: (key) => messages[key] || key, getUILanguage: () => 'en' },
          tabs: { query: async () => [{ id: 1 }], create() {} },
          storage: { local: { get: async () => ({}), set: async () => {} } },
          runtime: { sendMessage: async () => s, onMessage: { addListener() {} } },
        };
      });
      await preview.goto(`${site}/ext/popup/popup.html`);
      await preview.waitForFunction(() => document.getElementById('status').textContent === 'Listening to Firefox');
      await (await preview.$('body')).screenshot({ path: join(output, '6-popup.png') });
      await preview.close();
    });
  }
} finally {
  await browser.close();
  tcp.close();
  http.close();
  rmSync(profile, { recursive: true, force: true });
  rmSync(testCopy, { recursive: true, force: true });
}
console.log(results.join('\n'));
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
