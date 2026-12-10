// Texto del popup para cada estado: dice qué pasa y qué hacer.
export function describe(state, tabId) {
  if (state.problem === 'token') {
    return { text: 'Falta emparejar con el motor', detail: 'pulsa el enlace de abajo', problem: true };
  }
  if (state.activeTab !== tabId) {
    return state.activeTab === null
      ? { text: 'Subtítulos apagados', detail: '', problem: false }
      : { text: 'Activos en otra pestaña', detail: '', problem: false };
  }
  if (state.problem === 'engine') {
    return { text: 'El motor no está abierto', detail: 'ejecuta scripts\\start.ps1', problem: true };
  }
  const { engine } = state;
  if (engine.state === 'error') return { text: engine.message || 'Error en el motor', detail: '', problem: true };
  if (engine.state === 'listening') {
    return engine.source === 'firefox'
      ? { text: 'Escuchando Firefox', detail: '', problem: false }
      : { text: 'Escuchando todo el sistema', detail: 'también otros programas', problem: false };
  }
  if (engine.state === 'loading') return { text: 'Cargando modelo', detail: 'unos segundos', problem: false };
  return { text: 'Conectando con el motor', detail: '', problem: false };
}
