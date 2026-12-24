'use strict';

/**
 * Fetches deployment status and logs from Render API.
 * Docs: https://api.render.com/v1
 */

const RENDER_API = 'https://api.render.com/v1';
const TIMEOUT_MS = 15000;

async function renderGet(token, path) {
  const res = await fetch(`${RENDER_API}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`Render request failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
  }
  return res.json();
}

/** "https://github.com/acme/shop" -> { owner: 'acme', repo: 'shop' }; null for anything else. */
function parseGithubRepo(url) {
  const match = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(url || '');
  return match ? { owner: match[1], repo: match[2] } : null;
}

/**
 * Fetch the services of an account.
 * @param {string} token - Render API key
 * @returns {Promise<Array<{id, name, type, status, ownerId, repo: {owner, repo}|null}>>}
 */
async function fetchRenderServices(token) {
  const data = await renderGet(token, '/services?limit=100');
  return data.map(({ service }) => ({
    id: service.id,
    name: service.name || 'Unnamed',
    type: service.type || 'unknown',
    status: service.suspended === 'suspended' ? 'suspended' : 'active',
    ownerId: service.ownerId,
    repo: parseGithubRepo(service.repo),
  }));
}

/**
 * Fetch recent deploys for a service.
 * @param {string} token
 * @param {string} serviceId
 * @param {number} limit
 * @returns {Promise<Array<{id, status, createdAt, finishedAt, commit}>>}
 */
async function fetchRenderDeploys(token, serviceId, limit = 5) {
  const data = await renderGet(token, `/services/${encodeURIComponent(serviceId)}/deploys?limit=${limit}`);
  return data.map(({ deploy }) => ({
    id: deploy.id,
    status: deploy.status || 'unknown',
    createdAt: deploy.createdAt,
    finishedAt: deploy.finishedAt || null,
    commit: deploy.commit ? { id: deploy.commit.id, message: deploy.commit.message } : null,
  }));
}

/**
 * Fetch build and app logs for a service.
 * @param {string} token
 * @param {string} serviceId
 * @param {object} [opts]
 * @param {string} [opts.ownerId] - Workspace of the service. Looked up when missing; Render requires it
 * @param {string} [opts.startTime]
 * @param {string} [opts.endTime]
 * @param {number} [opts.limit]
 * @returns {Promise<Array<{message, timestamp, type}>>} - Oldest first
 */
async function fetchRenderLogs(token, serviceId, opts = {}) {
  const ownerId = opts.ownerId
    || (await renderGet(token, `/services/${encodeURIComponent(serviceId)}`)).ownerId;
  const params = new URLSearchParams({ ownerId, resource: serviceId, limit: String(opts.limit || 100) });
  params.append('type', 'build');
  params.append('type', 'app');
  if (opts.startTime) params.set('startTime', opts.startTime);
  if (opts.endTime) params.set('endTime', opts.endTime);

  const data = await renderGet(token, `/logs?${params}`);
  return (data.logs || [])
    .map((l) => ({
      message: (l.message || '').replace(/\x1b\[[0-9;]*m/g, ''),
      timestamp: l.timestamp,
      type: l.labels?.find((label) => label.name === 'type')?.value || 'app',
    }))
    .sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp)));
}

module.exports = {
  fetchRenderServices,
  fetchRenderDeploys,
  fetchRenderLogs,
  parseGithubRepo,
};
