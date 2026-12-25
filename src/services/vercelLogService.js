'use strict';

/**
 * Fetches deployment status and logs from Vercel API.
 * Docs: https://vercel.com/docs/rest-api
 */

const VERCEL_API = 'https://api.vercel.com';
const TIMEOUT_MS = 15000;
// Vercel streams runtime logs and can keep the connection open, so stop reading after this long
const STREAM_MS = 8000;

function vercelGet(token, path) {
  return fetch(`${VERCEL_API}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
}

/** Reads newline-separated JSON until the stream ends or the time is up. */
async function readLines(body, maxMs) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  const timer = setTimeout(() => reader.cancel().catch(() => {}), maxMs);
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    clearTimeout(timer);
  }
  return text.split('\n').flatMap((line) => {
    try {
      return line.trim() ? [JSON.parse(line)] : [];
    } catch {
      return []; // the last line can be cut off
    }
  });
}

/**
 * Fetch recent deployments for a project.
 * @param {string} token - Vercel bearer token
 * @param {string} projectId - Vercel project ID
 * @param {number} limit - Max deployments to fetch (default 5)
 * @returns {Promise<Array<{id, readyState, url, createdAt, errorMessage, projectId, production, sha}>>}
 */
async function fetchVercelDeployments(token, projectId, limit = 5) {
  const params = new URLSearchParams({ projectId, limit: String(limit) });
  const res = await vercelGet(token, `/v7/deployments?${params}`);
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
    production: d.target === 'production',
    sha: d.meta?.githubCommitSha || null,
  }));
  return deployments;
}

/**
 * Fetch build-time events/logs for a specific deployment.
 * @param {string} token
 * @param {string} deploymentId
 * @returns {Promise<Array<{type, level, message, created}>>}
 */
async function fetchVercelBuildLogs(token, deploymentId) {
  const res = await vercelGet(
    token,
    `/v3/deployments/${encodeURIComponent(deploymentId)}/events?builds=1&direction=backward&limit=200`
  );
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Vercel build logs fetch failed (${res.status}): ${text}`);
  }
  const data = await res.json();
  // Newest first from Vercel; an event's text sits either on the event or in its payload
  return (Array.isArray(data) ? data : [])
    .map((e) => ({
      type: e.type || 'build',
      level: e.level || (e.type === 'fatal' ? 'error' : 'info'),
      message: e.text || e.payload?.text || '',
      created: e.created,
    }))
    .filter((e) => e.message)
    .reverse();
}

/**
 * Fetch runtime logs for a specific deployment.
 * @param {string} token
 * @param {string} projectId
 * @param {string} deploymentId
 * @returns {Promise<Array<{level, message, requestPath, responseStatusCode, source, timestamp}>>}
 */
async function fetchVercelRuntimeLogs(token, projectId, deploymentId) {
  const res = await vercelGet(
    token,
    `/v1/projects/${encodeURIComponent(projectId)}/deployments/${encodeURIComponent(deploymentId)}/runtime-logs`
  );
  if (!res.ok) {
    // Runtime logs may not be available for all deployment types
    if (res.status === 404 || res.status === 400) return [];
    const text = await res.text();
    throw new Error(`Vercel runtime logs fetch failed (${res.status}): ${text}`);
  }
  const logs = await readLines(res.body, STREAM_MS);
  return logs.filter((l) => l.level === 'error' || l.level === 'fatal').map((l) => ({
    level: l.level,
    message: l.message || '',
    requestPath: l.requestPath || null,
    responseStatusCode: l.responseStatusCode || null,
    source: l.source || 'unknown',
    timestamp: l.timestampInMs,
  }));
}

/**
 * Fetch all projects for a token (to discover project IDs).
 * @param {string} token
 * @returns {Promise<Array<{id, name, framework, repo: {owner, repo}|null}>>}
 */
async function fetchVercelProjects(token) {
  const res = await vercelGet(token, '/v9/projects?limit=100');
  if (!res.ok) {
    throw new Error(`Vercel projects fetch failed (${res.status})`);
  }
  const data = await res.json();
  return (data.projects || []).map((p) => ({
    id: p.id,
    name: p.name || 'Unnamed',
    framework: p.framework || 'unknown',
    repo: p.link?.type?.startsWith('github') && p.link.org && p.link.repo
      ? { owner: p.link.org, repo: p.link.repo }
      : null,
  }));
}

module.exports = {
  fetchVercelDeployments,
  fetchVercelBuildLogs,
  fetchVercelRuntimeLogs,
  fetchVercelProjects,
};
