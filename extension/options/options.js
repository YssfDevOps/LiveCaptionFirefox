const input = document.getElementById('token');
const saved = document.getElementById('saved');
const { token } = await browser.storage.local.get('token');
if (token) saved.textContent = 'Ya hay un token guardado.';

document.getElementById('pair').addEventListener('submit', async (event) => {
  event.preventDefault();
  const value = input.value.trim();
  if (!value) {
    saved.textContent = 'Pega el token antes de guardar.';
    return;
  }
  await browser.storage.local.set({ token: value });
  input.value = '';
  saved.textContent = 'Token guardado.';
});
