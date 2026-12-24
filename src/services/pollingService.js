'use strict';

const env = require('../config/env');
const { getAllConnectedUsers } = require('./credentialService');
const {
  fetchVercelProjects,
  fetchVercelDeployments,
  fetchVercelBuildLogs,
  fetchVercelRuntimeLogs,
} = require('./vercelLogService');
const {
  fetchRenderServices,
  fetchRenderDeploys,
  fetchRenderLogs,
} = require('./renderLogService');
const { classifyError, errorSignature } = require('./errorClassifier');
const { saveIncident } = require('./incidentService');
const { escalateToExposure } = require('./escalationService');
const { notifyUser } = require('../routes/stream');

const FAILED_STATES = new Set([
  'ERROR', 'CANCELED', 'FAILED', 'DEPLOY_FAILED', 'BUILD_FAILED',
  'crashed', 'failed', 'error',
]);

let polling = false;
let pollTimer = null;

/**
 * Check a single user's Vercel deployments for failures.
 */
async function checkVercelDeployments(user) {
  const { token, user_id } = user;
  let projects;
  try {
    projects = await fetchVercelProjects(token);
  } catch (err) {
    console.error(`[Poll] Vercel projects fetch failed for user ${user_id}:`, err.message);
    return;
  }

  for (const project of projects) {
    try {
      const deployments = await fetchVercelDeployments(token, project.id, 3);

      for (const dep of deployments) {
        if (!FAILED_STATES.has(dep.readyState)) continue;

        // Fetch logs for the failed deployment
        let buildLogs = [];
        let runtimeLogs = [];
        try {
          buildLogs = await fetchVercelBuildLogs(token, dep.id);
        } catch (e) {
          console.warn(`[Poll] Vercel build logs failed for ${dep.id}:`, e.message);
        }
        try {
          runtimeLogs = await fetchVercelRuntimeLogs(token, project.id, dep.id);
        } catch (e) {
          console.warn(`[Poll] Vercel runtime logs failed for ${dep.id}:`, e.message);
        }

        const allLogs = [...buildLogs, ...runtimeLogs];
        if (allLogs.length === 0 && !dep.errorMessage) continue;

        const errorText = [
          dep.errorMessage || '',
          ...allLogs.map((l) => l.message),
        ].join('\n');

        const classification = classifyError(errorText);
        const sig = errorSignature(errorText);

        const incident = await saveIncident({
          userId: user_id,
          provider: 'vercel',
          projectId: project.id,
          deploymentId: dep.id,
          deploymentUrl: dep.url ? `https://${dep.url}` : null,
          errorLogs: allLogs.length > 0 ? allLogs : [{ message: dep.errorMessage || 'Unknown error' }],
          classification: classification.type,
          tier: classification.tier,
          fix: classification.fix,
        });

        // Broadcast via SSE
        notifyUser(user_id, {
          type: 'incident',
          incidentId: incident?.id,
          provider: 'vercel',
          projectName: project.name,
          deploymentId: dep.id,
          tier: classification.tier,
          classification: classification.type,
          fix: classification.fix || null,
          errorSignature: sig,
          timestamp: new Date().toISOString(),
        });

        // Escalate T2 to Exposure service
        if (classification.tier === 'T2' && incident) {
          escalateToExposure({
            incidentId: incident.id,
            userId: user_id,
            provider: 'vercel',
            projectId: project.id,
            deploymentId: dep.id,
            deploymentUrl: dep.url ? `https://${dep.url}` : null,
            errorLogs: allLogs,
            errorSignature: sig,
            classification: classification.type,
          }).catch((err) => {
            console.error('[Poll] Escalation failed:', err.message);
          });
        }
      }
    } catch (err) {
      console.error(`[Poll] Vercel check failed for project ${project.id}:`, err.message);
    }
  }
}

/**
 * Check a single user's Render services for failed deploys.
 */
async function checkRenderDeploys(user) {
  const { token, user_id } = user;
  let services;
  try {
    services = await fetchRenderServices(token);
  } catch (err) {
    console.error(`[Poll] Render services fetch failed for user ${user_id}:`, err.message);
    return;
  }

  for (const service of services) {
    try {
      const deploys = await fetchRenderDeploys(token, service.id, 3);

      for (const dep of deploys) {
        if (!FAILED_STATES.has(dep.status)) continue;

        let logs = [];
        try {
          logs = await fetchRenderLogs(token, service.id, {
            type: 'build',
            severity: 'error',
            limit: 50,
          });
        } catch (e) {
          console.warn(`[Poll] Render logs failed for ${service.id}:`, e.message);
        }

        if (logs.length === 0) continue;

        const errorText = logs.map((l) => l.message).join('\n');
        const classification = classifyError(errorText);
        const sig = errorSignature(errorText);

        const incident = await saveIncident({
          userId: user_id,
          provider: 'render',
          projectId: service.id,
          deploymentId: dep.id,
          errorLogs: logs,
          classification: classification.type,
          tier: classification.tier,
          fix: classification.fix,
        });

        notifyUser(user_id, {
          type: 'incident',
          incidentId: incident?.id,
          provider: 'render',
          serviceName: service.name,
          deploymentId: dep.id,
          tier: classification.tier,
          classification: classification.type,
          fix: classification.fix || null,
          errorSignature: sig,
          timestamp: new Date().toISOString(),
        });

        if (classification.tier === 'T2' && incident) {
          escalateToExposure({
            incidentId: incident.id,
            userId: user_id,
            provider: 'render',
            projectId: service.id,
            deploymentId: dep.id,
            errorLogs: logs,
            errorSignature: sig,
            classification: classification.type,
          }).catch((err) => {
            console.error('[Poll] Escalation failed:', err.message);
          });
        }
      }
    } catch (err) {
      console.error(`[Poll] Render check failed for service ${service.id}:`, err.message);
    }
  }
}

/**
 * Main polling cycle — checks all connected users.
 */
async function runPollCycle() {
  if (polling) return;
  polling = true;

  try {
    const users = await getAllConnectedUsers();
    if (users.length === 0) return;

    // Group by user_id to avoid checking same user twice
    const userMap = new Map();
    for (const u of users) {
      if (!userMap.has(u.user_id)) {
        userMap.set(u.user_id, { user_id: u.user_id, vercel: null, render: null });
      }
      const entry = userMap.get(u.user_id);
      if (u.provider === 'vercel') entry.vercel = u;
      if (u.provider === 'render') entry.render = u;
    }

    // Check each user's deployments
    const promises = [];
    for (const [, { vercel, render }] of userMap) {
      if (vercel) promises.push(checkVercelDeployments(vercel).catch(() => {}));
      if (render) promises.push(checkRenderDeploys(render).catch(() => {}));
    }
    await Promise.allSettled(promises);
  } catch (err) {
    console.error('[Poll] Polling cycle error:', err.message);
  } finally {
    polling = false;
  }
}

/**
 * Start the polling loop.
 */
function startPolling() {
  const interval = env.pollIntervalMs;
  console.log(`[Poll] Starting deployment polling every ${interval / 1000}s`);

  // Run immediately, then on interval
  runPollCycle().catch(() => {});
  pollTimer = setInterval(() => {
    runPollCycle().catch(() => {});
  }, interval);
}

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
    console.log('[Poll] Polling stopped');
  }
}

module.exports = { startPolling, stopPolling, runPollCycle };
