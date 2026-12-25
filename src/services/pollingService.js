'use strict';

const env = require('../config/env');
const { getAllConnections } = require('./credentialService');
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
const { classifyError } = require('./errorClassifier');
const { getDiagnosed, resolveFixed, saveIncident } = require('./incidentService');
const { escalateToExposure } = require('./escalationService');
const { notifyUser } = require('../routes/stream');

const RENDER_FAILED = new Set(['build_failed', 'update_failed', 'pre_deploy_failed']);

// Older failures are history: alerting on them floods an account that was just connected
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

const isRecent = (dep) => Date.now() - new Date(dep.createdAt).getTime() < MAX_AGE_MS;

let polling = false;
let pollTimer = null;

/** Saves the incident, alerts its owner and, when it needs a look at the code, sends it to Exposure. */
async function reportFailure(conn, failure) {
  const classification = classifyError(failure.errorText);
  const incident = await saveIncident({
    ...failure,
    userId: conn.user_id,
    connectionId: conn.id,
    provider: conn.provider,
    classification,
  });

  notifyUser(conn.user_id, {
    type: 'incident',
    incidentId: incident.id,
    provider: conn.provider,
    projectName: failure.projectName,
    deploymentId: failure.deploymentId,
    tier: classification.tier,
    classification: classification.type,
    fix: classification.fix || null,
    errorSignature: incident.errorSignature,
    timestamp: new Date().toISOString(),
  });

  if (classification.tier === 'T2') {
    // Not awaited: it can take minutes, and a failure leaves the incident open for a manual retry
    escalateToExposure({
      incidentId: incident.id,
      userId: conn.user_id,
      repo: failure.repo,
      sha: failure.sha,
      errorText: failure.errorText,
    }).catch((err) => console.error(`[Poll] Incident ${incident.id} was not escalated:`, err.message));
  }
}

/** Reports the failed deployments of one project that were not reported before. */
async function reportNewFailures(conn, failed, describe) {
  const diagnosed = await getDiagnosed(conn.id, failed.map((dep) => dep.id));
  for (const dep of failed) {
    if (!diagnosed.has(dep.id)) await reportFailure(conn, await describe(dep));
  }
}

/** Ends the incidents that the latest working deployment fixed. */
async function closeFixed(conn, projectId, deployments, works) {
  const latest = deployments.filter(works).map((dep) => ({ at: dep.finishedAt || dep.createdAt, sha: dep.sha })).sort((a, b) => new Date(b.at) - new Date(a.at))[0];
  if (latest) await resolveFixed(conn.id, projectId, latest);
}

/** Logs that cannot be read must not hide the failed deployment itself. */
async function logsOrEmpty(request, deploymentId) {
  try {
    return await request;
  } catch (err) {
    console.warn(`[Poll] Logs failed for ${deploymentId}:`, err.message);
    return [];
  }
}

const joinMessages = (messages) => messages.filter(Boolean).join('\n');

async function checkVercel(conn) {
  for (const project of await fetchVercelProjects(conn.token)) {
    try {
      const deployments = await fetchVercelDeployments(conn.token, project.id, 3);
      const failed = deployments.filter((dep) => dep.readyState === 'ERROR' && isRecent(dep));
      await reportNewFailures(conn, failed, async (dep) => {
        const [build, runtime] = await Promise.all([
          logsOrEmpty(fetchVercelBuildLogs(conn.token, dep.id), dep.id),
          logsOrEmpty(fetchVercelRuntimeLogs(conn.token, project.id, dep.id), dep.id),
        ]);
        return {
          projectId: project.id,
          projectName: project.name,
          repo: project.repo,
          sha: dep.sha,
          production: dep.production,
          deploymentId: dep.id,
          deploymentUrl: dep.url ? `https://${dep.url}` : null,
          failedAt: dep.createdAt,
          errorText: joinMessages([...build, ...runtime].map((l) => l.message).concat(dep.errorMessage)),
        };
      });
      // A working preview says nothing about the live site
      await closeFixed(conn, project.id, deployments, (dep) => dep.readyState === 'READY' && dep.production);
    } catch (err) {
      console.error(`[Poll] Vercel check failed for project ${project.id}:`, err.message);
    }
  }
}

async function checkRender(conn) {
  for (const service of await fetchRenderServices(conn.token)) {
    try {
      const deploys = await fetchRenderDeploys(conn.token, service.id, 3);
      const failed = deploys.filter((dep) => RENDER_FAILED.has(dep.status) && isRecent(dep));
      await reportNewFailures(conn, failed, async (dep) => {
        const logs = await logsOrEmpty(
          fetchRenderLogs(conn.token, service.id, {
            ownerId: service.ownerId,
            startTime: dep.createdAt,
            endTime: dep.finishedAt,
          }),
          dep.id
        );
        return {
          projectId: service.id,
          projectName: service.name,
          repo: service.repo,
          sha: dep.sha,
          deploymentId: dep.id,
          failedAt: dep.finishedAt || dep.createdAt,
          errorText: joinMessages(logs.map((l) => l.message)) || `Render reported ${dep.status}`,
        };
      });
      await closeFixed(conn, service.id, deploys, (dep) => dep.status === 'live');
    } catch (err) {
      console.error(`[Poll] Render check failed for service ${service.id}:`, err.message);
    }
  }
}

/**
 * Main polling cycle — checks all connected hosting accounts.
 */
async function runPollCycle() {
  if (polling) return;
  polling = true;

  try {
    const connections = await getAllConnections();
    const batchSize = env.maxConcurrentPolls;
    for (let i = 0; i < connections.length; i += batchSize) {
      await Promise.all(connections.slice(i, i + batchSize).map(async (conn) => {
        try {
          await (conn.provider === 'vercel' ? checkVercel(conn) : checkRender(conn));
        } catch (err) {
          console.error(`[Poll] ${conn.provider} account ${conn.id} failed:`, err.message);
        }
      }));
    }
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
