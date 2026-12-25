'use strict';

const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { getLatestIncident, updateIncidentStatus } = require('../services/incidentService');

const router = express.Router();

/**
 * GET /api/incidents/latest
 * Query: deploymentId (optional)
 */
router.get('/latest', requireAuth, async (req, res) => {
  try {
    const deploymentId = req.query.deploymentId;
    const incident = await getLatestIncident(req.user.id, deploymentId);
    res.json({ incident });
  } catch (err) {
    console.error('[Incidents] Latest fetch error:', err.message);
    res.status(500).json({ error: 'This did not work. Try again.' });
  }
});

/**
 * PATCH /api/incidents/:id/status
 * Body: { status: 'ACTIVE' | 'RESOLVED' | 'ESCALATED' }
 */
router.patch('/:id/status', requireAuth, async (req, res) => {
  try {
    const { status } = req.body;
    if (!['ACTIVE', 'RESOLVED', 'ESCALATED'].includes(status)) {
      return res.status(400).json({ error: 'Invalid status.' });
    }
    const updated = await updateIncidentStatus(req.params.id, req.user.id, status);
    if (!updated) return res.status(404).json({ error: 'Incident not found.' });
    res.json({ success: true, id: req.params.id, status });
  } catch (err) {
    console.error('[Incidents] Status update error:', err.message);
    res.status(500).json({ error: 'This did not work. Try again.' });
  }
});

module.exports = router;
