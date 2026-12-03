import { $ } from '../utils/dom.js';
import { esc, fmtClosureCount, fmtRouteDistance, fmtRouteTime } from '../utils/format.js';
import { costName } from './dashboard.js';
import { ALGORITHMS, searchSwatch } from '../algorithms/index.js';
import { sameSearchContext } from '../features/search-trace.js';

const fmtMs = ms => ms < .01 ? '<0.01 ms' : `${ms.toFixed(2)} ms`;
const searchTotals = ({ count, uniqueNodes }) => `${count.toLocaleString()} search events · ${uniqueNodes.toLocaleString()} unique nodes explored`;
export const costsAgree = (actual, reference) => Math.abs(actual - reference) <= Math.max(1e-6, Math.abs(reference) * 1e-8);

const names = Object.fromEntries(Object.entries(ALGORITHMS).map(([key, algo]) => [key, algo.name]));
let repair;

export function renderResults(rows = [], context) {
  $('comparisonContext').textContent = context
    ? `${costName(context.mode)} · ${context.closures.length} ${context.closures.length === 1 ? 'closure' : 'closures'}` : '';
  const allReachable = rows.length > 0 && rows.every(row => row.path);
  const allAgree = allReachable && rows.every(row => row.baseline || row.matches);
  // Cost agreement checks the chosen objective. Shared totals require both measurements to agree.
  const reference = rows[0];
  const sharedTotals = allReachable && rows.every(row =>
    sameTotal(row.dist, reference.dist) && sameTotal(row.time, reference.time));
  $('sharedTotals').hidden = !sharedTotals;
  $('sharedDistance').textContent = sharedTotals ? fmtRouteDistance(rows[0].dist) : '';
  $('sharedTime').textContent = sharedTotals ? fmtRouteTime(rows[0].time) : '';
  $('comparisonStatus').classList.toggle('comparison-success', allAgree);
  $('resBox').hidden = !rows.length;
  $('benchmarkMethod').hidden = !rows.length;
  $('res').innerHTML = rows.length ? `<table>
    <thead><tr><th scope="col">Algorithm</th><th scope="col" class="num">Search events</th>
      <th scope="col" class="num" aria-describedby="uniqueNodesHelp" title="${esc($('uniqueNodesHelp').textContent)}">Unique Nodes Explored</th>
      <th scope="col" class="num">Compute time</th>${sharedTotals ? '' : '<th scope="col" class="num">Route totals</th>'}</tr></thead>
    <tbody>${rows.map(row => `<tr>
      <th scope="row"><i class="algorithm-swatch" style="background:${searchSwatch(ALGORITHMS[row.key])}" aria-hidden="true"></i><abbr title="${esc(names[row.key])}">${names[row.key]}</abbr>${row.baseline ? '<small>Baseline</small>' : row.key === 'lpa' ? '<small>Fresh search</small>' : ''}
      ${allAgree ? '' : `<small class="${row.matches ? 'verified' : ''}">${row.verdict}</small>`}</th>
      <td class="num">${row.count.toLocaleString()}${row.directions ? `<small>Forward ${row.directions.forward.toLocaleString()}</small><small>Backward ${row.directions.backward.toLocaleString()}</small>` : ''}</td>
      <td class="num">${row.uniqueNodes.toLocaleString()}</td><td class="num">${esc(fmtMs(row.ms))}</td>
      ${sharedTotals ? '' : `<td class="num">${row.path ? fmtRouteDistance(row.dist) : '—'}${row.path ? `<small>${fmtRouteTime(row.time)} est.</small>` : ''}</td>`}
    </tr>`).join('')}</tbody>
  </table>` : '';
  renderEffort(allAgree ? rows : []);
  const baseline = rows.find(row => row.baseline);
  const relative = $('comparisonDeltas');
  relative.hidden = !allAgree || !baseline?.count;
  $('comparisonDeltaList').replaceChildren(...(relative.hidden ? [] : rows.filter(row => !row.baseline).map(row => {
    const difference = (row.count - baseline.count) / baseline.count * 100;
    const item = document.createElement('li');
    const delta = difference === 0 ? 'same event count' : `${Math.abs(difference).toFixed(1)}% ${difference < 0 ? 'fewer' : 'more'} events`;
    const swatch = document.createElement('i');
    swatch.className = 'algorithm-swatch';
    swatch.style.background = searchSwatch(ALGORITHMS[row.key]);
    item.append(swatch, `${names[row.key]} · ${delta}`);
    return item;
  })));
  const matched = matchingRepair(context);
  if (matched) renderRepairReference(matched, rows.find(row => row.key === 'lpa'), baseline);
}

function sameTotal(actual, reference) {
  return Math.abs(actual - reference) <= Math.max(1e-8, Math.abs(reference) * 1e-12);
}

function renderEffort(rows) {
  const effort = $('comparisonEffort');
  effort.replaceChildren();
  if (!rows.length) return;
  const measures = [
    ['Fewest search events', row => row.count],
    // Treat measurements that round to the same displayed precision as ties.
    ['Lowest compute time', row => Math.round(row.ms * 100)]
  ];
  for (const [label, measure] of measures) {
    const best = Math.min(...rows.map(measure));
    const line = document.createElement('span');
    const title = document.createElement('span');
    const result = document.createElement('strong');
    title.textContent = label;
    result.textContent = rows.filter(row => measure(row) === best).map(row => names[row.key]).join(', ');
    line.append(title, result);
    effort.append(line);
  }
}

export function renderInitialLpa(run) {
  const result = $('initialLpaResult');
  result.hidden = !run;
  result.textContent = run ? `LPA* initial search · ${searchTotals(run)}` : '';
}

export function renderLpaPhase(phase = 'unavailable') {
  if (repair) return;
  $('initLpa').hidden = phase !== 'unavailable';
  $('repairResult').textContent = {
    unavailable: 'No compatible previous search state. Initialize LPA* before changing a closure.',
    initializing: 'Initializing LPA* for this trip…',
    ready: 'LPA* is ready. Apply or reopen a closure to measure a repair.',
    repairing: 'Repairing from the previous LPA* search…'
  }[phase];
}

export function renderRepair(run, phase) {
  repair = run;
  const metrics = $('repairMetrics'), detail = $('repairComparison');
  metrics.hidden = true;
  metrics.replaceChildren();
  detail.hidden = !run;
  detail.textContent = run ? 'Measuring fresh LPA* and Dijkstra on the updated network…' : '';
  if (!run) { renderLpaPhase(phase); return; }
  $('initLpa').hidden = true;
  $('repairResult').textContent = `${costName(run.context.mode)} · ${fmtClosureCount(run.context.closures.length)}. Reused search state for the same trip.`;
}

export const matchingRepair = context => sameSearchContext(repair?.context, context) ? repair : undefined;

export function renderRepairReference(run, fresh, baseline) {
  const metrics = $('repairMetrics');
  if (run !== repair || !metrics.hidden) return;
  const detail = $('repairComparison');
  if (!fresh || !baseline) {
    detail.textContent = 'Could not measure the fresh reference. Run comparison to complete this result.';
    return;
  }
  const shortest = run.context.mode === 'short';
  const metric = shortest ? 'dist' : 'time';
  const cost = row => row.path ? `${row[metric].toFixed(3)} ${shortest ? 'm' : 's'}` : 'Unreachable';
  const matches = (a, b) => !!a.path === !!b.path && (!a.path || costsAgree(a[metric], b[metric]));
  const verdict = matches(fresh, baseline) && matches(run, baseline)
    ? (baseline.path ? 'Both optimal costs match Dijkstra.' : 'Both agree with Dijkstra that the trip is unreachable.')
    : 'A result differs from the Dijkstra baseline.';
  const metricsRows = [
    ['Search events', fresh.count.toLocaleString(), run.count.toLocaleString()],
    ['Unique nodes explored', fresh.uniqueNodes.toLocaleString(), run.uniqueNodes.toLocaleString()],
    ['Compute time', fmtMs(fresh.ms), fmtMs(run.ms)],
    ['Optimized route cost', cost(fresh), cost(run)]
  ];
  metrics.innerHTML = `<table aria-labelledby="repair-title">
    <thead><tr><th scope="col">Metric</th><th scope="col" class="num">Fresh LPA*</th><th scope="col" class="num">Incremental repair</th></tr></thead>
    <tbody>${metricsRows.map(([label, reference, actual]) => `<tr><th scope="row">${label}</th>
      <td class="num">${esc(reference)}</td><td class="num">${esc(actual)}</td></tr>`).join('')}</tbody>
    </table>`;
  detail.textContent = `Repair · ${repairDelta(fresh.count, run.count, 'search events', 'fewer')} · ${repairDelta(fresh.ms, run.ms, 'compute time', 'less')}. ${verdict}`;
  metrics.hidden = false;
}

function repairDelta(fresh, actual, label, reduction) {
  if (fresh === actual) return `same ${label}`;
  if (!fresh) return `${label} increased (zero fresh baseline)`;
  const change = (actual - fresh) / fresh * 100;
  return `${Math.abs(change).toFixed(1)}% ${change < 0 ? reduction : 'more'} ${label}`;
}
