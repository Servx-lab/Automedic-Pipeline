'use strict';

/**
 * Fetches deployment status and logs from Render API.
 * Docs: https://api.render.com/v1
 */

const RENDER_API = 'https://api.render.com/v1';

/**
 * Fetch all services for a token.
 * @param {string} token - Render API key
 * @returns {Promise<Array<{id, name, type, status}>>}
 */
async function fetchRenderServices(token) {
  const res = await fetch(`${RENDER_API}/services`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    throw new Error(`Render services fetch failed (${res.status})`);
  }
  const data = await res.json();
  return (data || []).map((s) => {
    const svc = s.service || s;
    const suspended = svc.suspended === 'suspended' || s.suspended === 'suspended';
    return {
      id: svc.id || s.id,
      name: svc.name || s.name || 'Unnamed',
      type: svc.type || s.type || 'unknown',
      status: suspended ? 'suspended' : 'active',
    };
  });
}

/**
 * Fetch recent deploys for a service.
 * @param {string} token
 * @param {string} serviceId
 * @param {number} limit
 * @returns {Promise<Array<{id, status, createdAt, finishedAt, commit}>>}
 */
async function fetchRenderDeploys(token, serviceId, limit = 5) {
  const url = `${RENDER_API}/services/${serviceId}/deploys?limit=${limit}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Render deploys fetch failed (${res.status}): ${text}`);
  }
  const data = await res.json();
  return (data || []).map((d) => ({
    id: d.id,
    status: d.status || 'unknown',
    createdAt: d.createdAt,
    finishedAt: d.finishedAt || null,
    commit: d.commit
      ? { id: d.commit.id, message: d.commit.message, author: d.commit.author }
      : null,
  }));
}

/**
 * Fetch logs for a service from Render.
 * @param {string} token
 * @param {string} serviceId
 * @param {object} opts - { type: 'build'|'app'|'request', severity: 'error'|'warn', limit }
 * @returns {Promise<Array<{severity, message, timestamp, type}>>}
 */
async function fetchRenderLogs(token, serviceId, opts = {}) {
  const params = new URLSearchParams();
  params.set('resource', serviceId);
  if (opts.type) params.set('type', opts.type);
  if (opts.severity) params.set('severity', opts.severity);
  params.set('limit', String(opts.limit || 50));

  const url = `${RENDER_API}/logs?${params.toString()}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Render logs fetch failed (${res.status}): ${text}`);
  }
  const data = await res.json();
  return (data || []).map((l) => ({
    severity: l.severity || 'info',
    message: l.message || l.text || '',
    timestamp: l.timestamp,
    type: l.type || 'app',
  }));
}

module.exports = {
  fetchRenderServices,
  fetchRenderDeploys,
  fetchRenderLogs,
};
