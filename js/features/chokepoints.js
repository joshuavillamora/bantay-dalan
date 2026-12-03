/* Run the sampled impact analysis and tie results to the closure snapshot it used. */
import { showChokepoints, focusChokepoint, clearChokepoints, setChokepointsVisible } from '../map/chokepoint-view.js';
import { $, setMessage } from '../utils/dom.js';
import { esc, fmtClosureCount } from '../utils/format.js';
import { PLACES, CHOKEPOINTS } from '../config.js';
import { nearestRoadVertex } from '../graph/road-graph.js';
import { findChokepoints } from '../analysis/chokepoints.js';
import { getClosures, getRoutingGraph, addLinkClosure } from './closures.js';
import { on } from '../events.js';
import { regionLabel } from '../ui/region-labels.js';
import { scheduleAfterRoute } from '../state.js';

let base, results = [], controller, cached, initialized, cancelRefresh, selected;
let shown = true, active = false;
const status = (text, announcedOnly = false) => {
  $('chokeHint').classList.toggle('sr', announcedOnly);
  $('chokeHint').textContent = text;
};
const mins = s => (s / 60).toFixed(1);

function render() {
  $('chokeClear').hidden = !results.length;
  $('chokeClear').textContent = shown ? 'Hide highlights' : 'Show highlights';
  $('chokeList').innerHTML = results.map((c, i) => {
    const name = c.name;
    const detour = c.rerouted ? `+${mins(c.avgExtra)} min average delay on detours` : '';
    return `<li><span class="rank" aria-hidden="true">${i + 1}</span>
      <button type="button" class="choke-preview" data-preview="${i}" aria-pressed="${c.key === selected}">
        <strong>${esc(name)}</strong>
        <small>Affected trips · ${c.used}/${c.total} · Unreachable trips · ${c.cut}</small>
        ${detour ? `<small>${detour}</small>` : ''}
        <small class="impact-score">Impact score · ${mins(c.score)} min</small>
      </button>
      <button type="button" class="quiet" data-close="${i}" aria-label="Simulate closure of ${esc(name)}">Simulate</button>
      <details class="link-detail"><summary>Technical details</summary><p>Graph link <code>${esc(c.key)}</code></p></details>
    </li>`;
  }).join('');
}

async function analyze() {
  cancelRefresh?.();
  cancelRefresh = undefined;
  if (controller || !base) return;
  const closures = getClosures();
  if (cached?.closures === closures) return;
  initialized = true;
  const network = base;
  const job = controller = new AbortController();
  const { signal } = job;
  $('chokeBtn').disabled = true;
  $('chokeCancel').hidden = false;
  status('Preparing sampled trips…');
  try {
    const graph = getRoutingGraph();
    const points = base.region?.demand;
    const demand = points
      ? points.map((i, index) => ({ name: `Sample ${index + 1}`, i }))
      : CHOKEPOINTS.places.map(name => ({ name, i: nearestRoadVertex(graph, PLACES[name], base).i })).filter(d => d.i >= 0);
    const { chokepoints, trips, examined } = await findChokepoints(graph, demand, {
      candidates: CHOKEPOINTS.candidates, topK: CHOKEPOINTS.topK, penalty: CHOKEPOINTS.disconnectPenaltySec, signal,
      onProgress: (what, done, total) => { if (!signal.aborted && getClosures() === closures) status(`${what}… ${done}/${total}`); }
    });
    if (signal.aborted || network !== base || getClosures() !== closures) return;
    display(cached = { closures, chokepoints, trips, examined });
  } catch {
    if (!signal.aborted) status('Could not analyze the road network. Try finding critical roads again.');
  } finally {
    if (controller === job) {
      const restoreFocus = document.activeElement === $('chokeCancel');
      controller = null;
      $('chokeCancel').hidden = true;
      $('chokeBtn').disabled = false;
      if (restoreFocus) $('chokeBtn').focus();
    }
  }
}

function display({ closures, chokepoints, trips, examined }) {
  results = chokepoints;
  const index = results.findIndex(result => result.key === selected);
  if (index < 0) selected = undefined;
  render();
  $('linksTested').textContent = examined;
  $('sampledTrips').textContent = trips;
  $('analysisClosures').textContent = closures.length;
  $('analysisMetrics').hidden = false;
  showChokepoints(results);
  setChokepointsVisible(active && shown);
  if (index >= 0) focusChokepoint(index, false);
  const scope = `${examined} links tested · ${trips} routed trips · ${fmtClosureCount(closures.length)}.`;
  status(results.length ? scope : `${scope} No tested closure increased the score.`, !!results.length);
}

function refresh() {
  cancelRefresh?.();
  controller?.abort();
  controller = cached = undefined;
  results = []; render(); clearChokepoints();
  $('chokeCancel').hidden = true;
  $('chokeBtn').disabled = !base;
  $('analysisMetrics').hidden = true;
  status(initialized ? 'Updating critical roads…' : '');
  if (initialized) cancelRefresh = scheduleAfterRoute(analyze, 175);
}

export function initChokepoints() {
  on('graph:ready', g => {
    if (base === g) return;
    base = g;
    selected = undefined;
    $('analysisScope').textContent = g.region?.demand
      ? `Rank tested links for ${regionLabel(g.region)} using ${g.region.demand.length} sampled road points.`
      : 'Rank tested road links by their impact on sampled trips between Iloilo landmarks.';
    refresh();
  });
  on('workspace:changed', mode => {
    active = mode === 'analyze';
    setChokepointsVisible(active && shown);
  });
  on('closures:changed', refresh);

  $('chokeBtn').onclick = analyze;
  $('chokeCancel').onclick = () => { controller?.abort(); status('Analysis cancelled.'); };
  $('chokeClear').onclick = () => {
    shown = !shown;
    setChokepointsVisible(active && shown);
    $('chokeClear').textContent = shown ? 'Hide highlights' : 'Show highlights';
  };
  $('chokeList').onclick = e => {
    const close = e.target.closest('[data-close]');
    if (close) {
      const c = results[+close.dataset.close];
      if (addLinkClosure(c.keys, c.name)) {
        setMessage(`Closed ${c.name}. Open Disrupt to review the closure and route impact.`);
        $('chokeBtn').focus();
      }
      return;
    }
    const preview = e.target.closest('[data-preview]');
    if (preview) {
      if (!shown) {
        shown = true;
        setChokepointsVisible(active);
        $('chokeClear').textContent = 'Hide highlights';
      }
      $('chokeList').querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
      preview.setAttribute('aria-pressed', 'true');
      selected = results[+preview.dataset.preview].key;
      focusChokepoint(+preview.dataset.preview);
    }
  };
}
