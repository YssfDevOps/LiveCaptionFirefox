import { describe } from '../lib/status.js';
import { loadSettings } from '../lib/settings.js';

const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
const form = document.getElementById('settings');
const enabled = document.getElementById('enabled');

function render(state) {
  const status = describe(state, tab.id);
  document.getElementById('status').textContent = status.text;
  document.getElementById('detail').textContent = status.detail;
  document.body.classList.toggle('problem', status.problem);
  enabled.checked = state.activeTab === tab.id;
}

const settings = await loadSettings();
for (const [name, value] of Object.entries(settings)) {
  const field = form.elements[name];
  if (field) field.value = String(value);
}

form.addEventListener('change', async () => {
  const data = Object.fromEntries(new FormData(form));
  await browser.storage.local.set({ settings: { ...data, fontScale: Number(data.fontScale) } });
});
enabled.addEventListener('change', async () => {
  render(await browser.runtime.sendMessage({ type: 'toggle', tabId: tab.id }));
});
document.getElementById('options').addEventListener('click', () => browser.runtime.openOptionsPage());
browser.runtime.onMessage.addListener((message) => {
  if (message.type === 'state') render(message.state);
});
render(await browser.runtime.sendMessage({ type: 'getState' }));
