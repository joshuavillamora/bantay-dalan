/* Fresh runs share a graph snapshot and leave interactive LPA* state alone. */
import { ALGORITHMS } from '../algorithms/index.js';
import { lpaFresh } from '../algorithms/lpa-star.js';
import { prepareReverseAdjacency, routeMetrics, snapRouteEndpoints, snapRoutePoint } from '../graph/road-graph.js';
import { nextTask, runInSlices } from '../utils/work-slices.js';
import { state, scheduleAfterRoute } from '../state.js';
import { on } from '../events.js';
import { $ } from '../utils/dom.js';
import { costsAgree, matchingRepair, renderRepairReference, renderResults } from '../ui/results-table.js';
import { getClosures, getRoutingGraph } from './closures.js';
import { connectionMessage, noRouteMessage } from './route-status.js';
import { currentTripGraph, prepareTripRegion } from './routing-region.js';
import { createSearchTrace, sameSearchContext } from './search-trace.js';
import { initComparisonReplay } from './comparison-replay.js';

const initialStatus = 'Compare three routing algorithms against the Dijkstra baseline.';

async function measureSearch(key, graph, s, t, mode, keepGoing) {
  const algo = ALGORITHMS[key], trace = createSearchTrace();
  const it = (key === 'lpa' ? lpaFresh : algo.run)(graph, s, t, mode);
  const result = await runInSlices(it, { keepGoing, capture: trace.record });
  if (!result || !keepGoing()) return;
  const { value: path, count, ms } = result;
  return { key, name: algo.name, baseline: algo.baseline, path, count, ms, trace, uniqueNodes: trace.uniqueNodes(),
    directions: key === 'bidir' ? trace.directions() : undefined, ...(path && routeMetrics(graph, path)) };
}

export function initComparison() {
  const replay = initComparisonReplay();
  let base, comparison, initialized, cancelRefresh, running, generation = 0;
  const statusNode = $('comparisonStatus');
  const status = text => { statusNode.textContent = text; };
  function invalidate() {
    cancelRefresh?.();
    cancelRefresh = undefined;
    generation++;
    comparison = undefined;
    running = false;
    replay.set();
    renderResults();
    $('compareBtn').disabled = !base;
  }

  function refresh() {
    invalidate();
    if (!initialized || !base) { status(initialStatus); return; }
    status('Updating comparison…');
    cancelRefresh = scheduleAfterRoute(runComparison, 100);
  }

  on('graph:ready', graph => {
    const changed = base && base !== graph;
    base = graph; $('compareBtn').disabled = false;
    if (changed) refresh();
  });
  on('route:changed', refresh);
  on('closures:changed', refresh);
  on('settings:changed', setting => { if (setting === 'cost') refresh(); });
  on('workspace:changed', mode => replay.setActive(mode === 'compare'));
  on('repair:ready', repair => {
    if (sameSearchContext(repair.context, comparison)) {
      replay.setRepair(repair);
      renderRepairReference(repair, comparison.rows.find(row => row.key === 'lpa'), comparison.rows.find(row => row.baseline));
    } else if (!cancelRefresh && !running) measureRepairReference(repair);
  });
  async function measureRepairReference(repair) {
    const { context } = repair, { s, t, mode, closures } = context;
    const current = () => !running && matchingRepair(context) === repair && getClosures() === closures;
    try {
      await nextTask(); // Publish the repaired route before computing the reference.
      if (!current()) return;
      const graph = getRoutingGraph();
      await prepareReverseAdjacency(graph);
      if (!current()) return;
      const fresh = await measureSearch('lpa', graph, s, t, mode, current);
      if (!fresh) return;
      const result = await runInSlices(ALGORITHMS.dijkstra.run(graph, s, t, mode), { keepGoing: current });
      if (result && current()) {
        const path = result.value;
        renderRepairReference(repair, fresh, { path, ...(path && routeMetrics(graph, path)) });
      }
    } catch (error) {
      if (current()) {
        console.error('Could not measure the LPA* repair reference', error);
        renderRepairReference(repair);
      }
    }
  }
  $('visualize').addEventListener('click', replay.hide);

  async function runComparison() {
    cancelRefresh?.();
    cancelRefresh = undefined;
    if (running) return;
    if (!currentTripGraph()) {
      status(prepareTripRegion().message || initialStatus);
      return;
    }
    const { start, end, mode } = state, closures = getClosures();
    const { s, t } = snapRouteEndpoints(base, start, end);
    if (s < 0 || t < 0) { status(connectionMessage(snapRoutePoint(base, s < 0 ? start : end).reason)); return; }
    const id = ++generation;
    initialized = running = true;
    comparison = undefined;
    $('compareBtn').disabled = true;
    replay.set();
    renderResults();
    status('Updating comparison…');
    try {
      await nextTask();
      if (id !== generation) return;
      const graph = getRoutingGraph();
      await prepareReverseAdjacency(graph);
      if (id !== generation) return;
      const rows = [];
      for (const key of Object.keys(ALGORITHMS)) {
        await nextTask();
        if (id !== generation) return;
        const row = await measureSearch(key, graph, s, t, mode, () => id === generation);
        if (!row || id !== generation) return;
        rows.push(row);
      }
      const baseline = rows.find(row => row.baseline);
      const metric = mode === 'fast' ? 'time' : 'dist';
      for (const row of rows) {
        row.matches = !row.baseline && (row.path && baseline.path
          ? costsAgree(row[metric], baseline[metric])
          : !row.path && !baseline.path);
        const reachability = row.path ? 'Reachable' : 'Unreachable';
        row.verdict = row.baseline ? reachability : row.matches
          ? (row.path ? 'Cost matches' : 'Unreachable · agrees')
          : `${reachability} · differs`;
      }
      comparison = { graph: base, s, t, mode, closures, rows };
      renderResults(rows, comparison);
      replay.set({ graph: base, start, end, closures, rows }, matchingRepair(comparison));
      const disagreement = rows.some(row => !row.baseline && !row.matches);
      const outcome = disagreement ? 'A result differs from the Dijkstra baseline.'
        : baseline.path ? 'All optimized costs agree.' : noRouteMessage(base, s, t, mode, closures.length > 0);
      status(`Comparison completed. ${outcome}`);
    } catch (error) {
      if (id === generation) {
        console.error('Algorithm comparison failed', error);
        status('Could not complete the comparison. Try running it again.');
        const repair = matchingRepair({ graph: base, s, t, mode, closures });
        if (repair) measureRepairReference(repair);
      }
    } finally {
      if (id === generation) {
        running = false;
        $('compareBtn').disabled = false;
      }
    }
  }
  $('compareBtn').onclick = runComparison;
  status(initialStatus);
}
