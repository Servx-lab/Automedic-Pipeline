'use strict';

/**
 * Fetches deployment status and logs from Vercel API.
 * Docs: https://vercel.com/docs/rest-api
 */

const VERCEL_API = 'https://api.vercel.com';

/**
 * Fetch recent deployments for a project.
 * @param {string} token - Vercel bearer token
 * @param {string} projectId - Vercel project ID
 * @param {number} limit - Max deployments to fetch (default 5)
 * @returns {Promise<Array<{id, readyState, url, createdAt, errorMessage, projectId}>>}
 */
async function fetchVercelDeployments(token, projectId, limit = 5) {
  const url = `${VERCEL_API}/v13/deployments?projectId=${projectId}&limit=${limit}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Vercel deployments fetch failed (${res.status}): ${text}`);
  }
  const data = await res.json();
  const deployments = (data.deployments || []).map((d) => ({
    id: d.uid || d.id,
    readyState: d.readyState || d.state || 'unknown',
    url: d.url,
    createdAt: d.created,
    errorMessage: d.errorMessage || null,
    projectId: d.projectId || projectId,
  }));
  return deployments;
}

/**
 * Fetch build-time events/logs for a specific deployment.
 * @param {string} token
 * @param {string} deploymentId
 * @returns {Promise<Array<{type, message, created, statusCode}>>}
 */
async function fetchVercelBuildLogs(token, deploymentId) {
  const url = `${VERCEL_API}/v3/deployments/${deploymentId}/events?levels=error`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Vercel build logs fetch failed (${res.status}): ${text}`);
  }
  const data = await res.json();
  return (data || []).map((e) => ({
    type: e.type || 'build',
    message: e.text || e.message || '',
    created: e.created,
    statusCode: e.statusCode || null,
  }));
}

/**
 * Fetch runtime logs for a specific deployment.
 * @param {string} token
 * @param {string} projectId
 * @param {string} deploymentId
 * @returns {Promise<Array<{level, message, requestPath, responseStatusCode, source, timestamp}>>}
 */
async function fetchVercelRuntimeLogs(token, projectId, deploymentId) {
  const url = `${VERCEL_API}/v1/projects/${projectId}/deployments/${deploymentId}/runtime-logs?level=error`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    // Runtime logs may not be available for all deployment types
    if (res.status === 404 || res.status === 400) return [];
    const text = await res.text();
    throw new Error(`Vercel runtime logs fetch failed (${res.status}): ${text}`);
  }
  const data = await res.json();
  return (data.logs || []).map((l) => ({
    level: l.level || 'error',
    message: l.message || '',
    requestPath: l.requestPath || null,
    responseStatusCode: l.responseStatusCode || null,
    source: l.source || 'unknown',
    timestamp: l.timestamp,
  }));
}

/**
 * Fetch all projects for a token (to discover project IDs).
 * @param {string} token
 * @returns {Promise<Array<{id, name, framework}>>}
 */
async function fetchVercelProjects(token) {
  const res = await fetch(`${VERCEL_API}/v9/projects`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    throw new Error(`Vercel projects fetch failed (${res.status})`);
  }
  const data = await res.json();
  return (data.projects || []).map((p) => ({
    id: p.id,
    name: p.name || 'Unnamed',
    framework: p.framework || 'unknown',
  }));
}

module.exports = {
  fetchVercelDeployments,
  fetchVercelBuildLogs,
  fetchVercelRuntimeLogs,
  fetchVercelProjects,
};
