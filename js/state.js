/* Shared route, settings and playback state. Leaflet layers stay in map modules. */
export const state = {
  start: null, end: null,
  names: { s: '', e: '' },
  mode: 'fast',
  run: null, paused: false, raf: null, runId: 0,
  graphReady: false, route: null, original: null
};

// Give immediate route updates the first turn before starting background work.
export function scheduleAfterRoute(refresh, delay) {
  let timer = setTimeout(check, delay);
  function check() {
    const run = state.run;
    if (run && !state.paused && (!run.animate || run.skip)) timer = setTimeout(check, 75);
    else refresh();
  }
  return () => clearTimeout(timer);
}
