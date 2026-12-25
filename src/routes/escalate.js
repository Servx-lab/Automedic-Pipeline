'use strict';

const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { escalateToExposure } = require('../services/escalationService');
const { getIncident } = require('../services/incidentService');

const router = express.Router();

/** "acme/shop" -> { owner: 'acme', repo: 'shop' } */
function repoOf(name) {
  const [owner, repo] = typeof name === 'string' ? name.split('/') : [name?.owner, name?.repo];
  return owner && repo ? { owner, repo } : null;
}

/**
 * POST /api/escalate
 * Manually escalate an incident to the Exposure Analysis service.
 * Body: { incidentId }
 */
router.post('/', requireAuth, async (req, res) => {
  try {
    const { incidentId } = req.body || {};
    if (!incidentId) {
      return res.status(400).json({ error: 'incidentId is required.' });
    }

    const incident = await getIncident(incidentId, req.user.id);
    if (!incident) return res.status(404).json({ error: 'Incident not found.' });

    const exposureResult = await escalateToExposure({
      incidentId,
      userId: req.user.id,
      repo: repoOf(incident.metadata?.repo),
      sha: incident.metadata?.sha,
      errorText: incident.error_stack || incident.error_message || '',
    });

    res.json({ success: true, incidentId, exposureResult });
  } catch (err) {
    console.error('[Escalate] Error:', err.message);
    res.status(502).json({ error: err.message });
  }
});

module.exports = router;
