// Qué muestra el popup en cada estado: claves de _locales (text, detail), salvo los errores del
// motor, que llegan ya escritos (literal).
const ERROR_CODES = ['model_missing', 'gpu', 'capture', 'audio_lost', 'settings'];

export function describe(state, tabId) {
  if (state.problem === 'install') {
    return { text: 'statusInstall', detail: 'detailInstall', problem: true, help: true };
  }
  if (state.problem === 'page' && state.activeTab === null) {
    return { text: 'statusPage', detail: '', problem: true };
  }
  if (state.activeTab !== tabId) {
    return { text: state.activeTab === null ? 'statusOff' : 'statusOtherTab', detail: '', problem: false };
  }
  if (state.problem === 'engine') return { text: 'statusRestarting', detail: '', problem: true };
  const { engine } = state;
  if (engine.state === 'error') {
    if (ERROR_CODES.includes(engine.code)) return { text: `error_${engine.code}`, detail: '', problem: true };
    return engine.message
      ? { text: engine.message, detail: '', problem: true, literal: true }
      : { text: 'statusEngineError', detail: '', problem: true };
  }
  if (engine.state === 'listening') {
    if (engine.source === 'tab') return { text: 'statusTab', detail: '', problem: false };
    return engine.source === 'firefox'
      ? { text: 'statusFirefox', detail: 'detailFirefox', problem: false }
      : { text: 'statusSystem', detail: 'detailSystem', problem: false };
  }
  if (engine.state === 'loading') return { text: 'statusLoading', detail: 'detailLoading', problem: false };
  return { text: 'statusStarting', detail: '', problem: false };
}
