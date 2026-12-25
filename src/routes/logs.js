'use strict';

const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { getHostingCredentials } = require('../services/credentialService');
const {
  fetchVercelProjects,
  fetchVercelDeployments,
  fetchVercelBuildLogs,
  fetchVercelRuntimeLogs,
} = require('../services/vercelLogService');
const {
  fetchRenderServices,
  fetchRenderDeploys,
  fetchRenderLogs,
} = require('../services/renderLogService');

const router = express.Router();

/**
 * GET /api/logs/vercel
 * Query: projectId (optional), deploymentId (optional)
 * Returns: Vercel projects + deployments + logs
 */
router.get('/vercel', requireAuth, async (req, res) => {
  try {
    const creds = await getHostingCredentials(req.user.id, 'vercel');
    if (!creds?.token) {
      return res.status(400).json({ error: 'Vercel not connected.' });
    }

    const { projectId, deploymentId } = req.query;

    if (deploymentId && projectId) {
      // Fetch logs for specific deployment
      const [buildLogs, runtimeLogs] = await Promise.allSettled([
        fetchVercelBuildLogs(creds.token, deploymentId),
        fetchVercelRuntimeLogs(creds.token, projectId, deploymentId),
      ]);

      return res.json({
        buildLogs: buildLogs.status === 'fulfilled' ? buildLogs.value : [],
        runtimeLogs: runtimeLogs.status === 'fulfilled' ? runtimeLogs.value : [],
      });
    }

    if (projectId) {
      // Fetch deployments for a project
      const deployments = await fetchVercelDeployments(creds.token, projectId, 10);
      return res.json({ deployments });
    }

    // Fetch all projects
    const projects = await fetchVercelProjects(creds.token);
    return res.json({ projects });
  } catch (err) {
    console.error('[Logs] Vercel logs error:', err.message);
    res.status(500).json({ error: 'This did not work. Try again.' });
  }
});

/**
 * GET /api/logs/render
 * Query: serviceId (optional), deployId (optional)
 * Returns: Render services + deploys + logs
 */
router.get('/render', requireAuth, async (req, res) => {
  try {
    const creds = await getHostingCredentials(req.user.id, 'render');
    if (!creds?.token) {
      return res.status(400).json({ error: 'Render not connected.' });
    }

    const { serviceId } = req.query;

    if (serviceId) {
      const [deploys, logs] = await Promise.allSettled([
        fetchRenderDeploys(creds.token, serviceId, 10),
        fetchRenderLogs(creds.token, serviceId, { limit: 50 }),
      ]);

      return res.json({
        deploys: deploys.status === 'fulfilled' ? deploys.value : [],
        logs: logs.status === 'fulfilled' ? logs.value : [],
      });
    }

    // Fetch all services
    const services = await fetchRenderServices(creds.token);
    return res.json({ services });
  } catch (err) {
    console.error('[Logs] Render logs error:', err.message);
    res.status(500).json({ error: 'This did not work. Try again.' });
  }
});

module.exports = router;
