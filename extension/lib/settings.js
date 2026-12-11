export const LANGUAGES = ['auto', 'en', 'es'];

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
  const merged = { ...DEFAULT_SETTINGS, ...settings };
  // El coreano dejó de estar disponible: quien lo tenía guardado vuelve a «Detectar».
  if (!LANGUAGES.includes(merged.language)) merged.language = DEFAULT_SETTINGS.language;
  return merged;
}
