'use strict';

const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { escalateToExposure } = require('../services/escalationService');
const { updateIncidentStatus } = require('../services/incidentService');

const router = express.Router();

/**
 * POST /api/escalate
 * Manually escalate an incident to the Exposure Analysis service.
 * Body: { incidentId, provider, projectId, deploymentId, errorLogs, errorSignature, classification }
 */
router.post('/', requireAuth, async (req, res) => {
  try {
    const body = req.body;
    if (!body.incidentId) {
      return res.status(400).json({ error: 'incidentId is required.' });
    }

    // Mark incident as escalated
    const updated = await updateIncidentStatus(body.incidentId, req.user.id, 'ESCALATED');
    if (!updated) return res.status(404).json({ error: 'Incident not found.' });

    // Forward to Exposure service
    const result = await escalateToExposure({
      ...body,
      userId: req.user.id,
    });

    res.json({
      success: true,
      incidentId: body.incidentId,
      exposureResult: result,
    });
  } catch (err) {
    console.error('[Escalate] Error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
