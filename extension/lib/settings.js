export const DEFAULT_SETTINGS = {
  language: 'auto',
  preset: 'balanced',
  model: 'large-v3-turbo',
  fontScale: 1,
  position: 'bottom',
};

// Todo queda en este PC: storage.local, nunca storage.sync.
export async function loadSettings() {
  const { settings } = await browser.storage.local.get('settings');
  return { ...DEFAULT_SETTINGS, ...settings };
}
