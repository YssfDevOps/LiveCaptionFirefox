import { describe } from '../lib/status.js';
import { loadSettings } from '../lib/settings.js';

const GUIDE = 'https://github.com/YssfDevOps/LiveCaptionFirefox#install';
const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
const form = document.getElementById('settings');
const enabled = document.getElementById('enabled');

const t = (key) => (key ? browser.i18n.getMessage(key) : '');
for (const element of document.querySelectorAll('[data-i18n]')) element.textContent = t(element.dataset.i18n);
document.documentElement.lang = browser.i18n.getUILanguage();

function render(state) {
  const status = describe(state, tab.id);
  document.getElementById('status').textContent = status.literal ? status.text : t(status.text);
  document.getElementById('detail').textContent = t(status.detail);
  document.getElementById('help').hidden = !status.help;
  document.body.classList.toggle('problem', status.problem);
  enabled.checked = state.activeTab === tab.id;
}

// La línea de la pantalla hace de vista previa del tamaño del texto.
function preview(scale) {
  document.querySelector('.line').style.fontSize = `${Math.round(15 * Math.min(1.6, Math.max(0.7, scale)))}px`;
}

const settings = await loadSettings();
for (const [name, value] of Object.entries(settings)) {
  const field = form.elements[name];
  if (field) field.value = String(value);
}
preview(settings.fontScale);

form.elements.fontScale.addEventListener('input', (event) => preview(Number(event.target.value)));
form.addEventListener('change', async () => {
  const data = Object.fromEntries(new FormData(form));
  await browser.storage.local.set({ settings: { ...data, fontScale: Number(data.fontScale) } });
});
enabled.addEventListener('change', async () => {
  render(await browser.runtime.sendMessage({ type: 'toggle', tabId: tab.id }));
});
document.getElementById('help').addEventListener('click', () => {
  browser.tabs.create({ url: GUIDE });
  window.close();
});
browser.runtime.onMessage.addListener((message) => {
  if (message.type === 'state') render(message.state);
});
render(await browser.runtime.sendMessage({ type: 'getState' }));
