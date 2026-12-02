'use strict';

// Public workflow metadata only. This site never requests or stores credentials.
const repository = 'johnAzani/Trading-bot';
const workflows = [
  ['deriv-synthetic-readiness.yml', 'Volatility 100 readiness'],
  ['deriv-synthetic-trade.yml', 'Volatility 100 demo trade'],
  ['deriv-demo-strategy-check.yml', 'EUR/USD readiness check'],
  ['deriv-demo-trade.yml', 'Demo strategy cycle'],
  ['deriv-demo-reconcile.yml', 'Trade reconciliation'],
  ['deriv-demo-report.yml', 'Demo report'],
];
const statusNode = document.querySelector('#run-status');
const runsNode = document.querySelector('#runs');
const refreshButton = document.querySelector('#refresh');

function displayRun(run, label) {
  const link = document.createElement('a');
  link.className = 'run-row';
  // Construct the URL ourselves; do not trust URLs returned by the API.
  link.href = `https://github.com/${repository}/actions/runs/${run.id}`;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  const dot = document.createElement('span');
  const state = run.status === 'completed' ? (run.conclusion || 'unknown') : run.status;
  dot.className = `run-dot ${['success', 'failure', 'cancelled', 'timed_out', 'queued', 'in_progress', 'waiting'].includes(state) ? state : ''}`;
  dot.setAttribute('aria-hidden', 'true');
  const copy = document.createElement('span');
  copy.className = 'run-copy';
  const name = document.createElement('strong');
  name.textContent = label;
  const date = document.createElement('small');
  const timestamp = new Date(run.created_at);
  date.textContent = Number.isNaN(timestamp.getTime()) ? 'Date unavailable' : timestamp.toLocaleString(undefined, {dateStyle: 'medium', timeStyle: 'short'});
  copy.append(name, date);
  const badge = document.createElement('span');
  badge.className = 'run-state';
  badge.textContent = String(state || 'unknown').replaceAll('_', ' ');
  link.append(dot, copy, badge);
  return link;
}

async function refreshRuns() {
  refreshButton.disabled = true;
  statusNode.textContent = 'Loading recent runs…';
  runsNode.replaceChildren();
  try {
    const results = await Promise.all(workflows.map(async ([file, label]) => {
      const response = await fetch(`https://api.github.com/repos/${repository}/actions/workflows/${file}/runs?branch=main&event=workflow_dispatch&per_page=1`, {headers: {Accept: 'application/vnd.github+json'}, cache: 'no-store'});
      if (!response.ok) throw new Error('Could not load activity');
      const data = await response.json();
      if (!Array.isArray(data.workflow_runs)) throw new Error('Unexpected activity response');
      const run = data.workflow_runs[0];
      return run && Number.isSafeInteger(run.id) && run.id > 0 ? {run, label} : null;
    }));
    const available = results.filter(Boolean).sort((a, b) => Date.parse(b.run.created_at) - Date.parse(a.run.created_at));
    statusNode.textContent = available.length ? '' : 'No manual runs found yet.';
    available.forEach(({run, label}) => runsNode.append(displayRun(run, label)));
  } catch (_) {
    statusNode.textContent = 'Activity unavailable right now. You can still open the workflows on GitHub.';
  } finally {
    refreshButton.disabled = false;
  }
}
refreshButton.addEventListener('click', refreshRuns);
refreshRuns();
