// Texto del popup para cada estado: dice qué pasa y qué hacer.
export function describe(state, tabId) {
  if (state.problem === 'install') {
    return { text: 'Falta instalar el motor', detail: 'ejecuta Instalar.cmd', problem: true, help: true };
  }
  if (state.problem === 'page' && state.activeTab === null) {
    return { text: 'Esta página no admite subtítulos', detail: '', problem: true };
  }
  if (state.activeTab !== tabId) {
    return state.activeTab === null
      ? { text: 'Subtítulos apagados', detail: '', problem: false }
      : { text: 'Activos en otra pestaña', detail: '', problem: false };
  }
  if (state.problem === 'engine') return { text: 'Reiniciando el motor', detail: '', problem: true };
  const { engine } = state;
  if (engine.state === 'error') return { text: engine.message || 'Error en el motor', detail: '', problem: true };
  if (engine.state === 'listening') {
    return engine.source === 'firefox'
      ? { text: 'Escuchando Firefox', detail: '', problem: false }
      : { text: 'Escuchando todo el sistema', detail: 'también otros programas', problem: false };
  }
  if (engine.state === 'loading') return { text: 'Cargando el modelo', detail: 'unos segundos', problem: false };
  return { text: 'Arrancando el motor', detail: '', problem: false };
}
