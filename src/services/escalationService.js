'use strict';

const env = require('../config/env');

/**
 * Forwards a T2 incident to the Exposure Analysis service.
 * The Exposure service will fetch repo files from GitHub and map
 * the error to the specific file/line/commit that caused it.
 *
 * @param {object} payload
 * @param {string} payload.incidentId
 * @param {string} payload.userId
 * @param {string} payload.provider - 'vercel' | 'render'
 * @param {string} payload.projectId
 * @param {string} payload.deploymentId
 * @param {string} [payload.deploymentUrl]
 * @param {Array} payload.errorLogs
 * @param {string} payload.errorSignature
 * @param {string} payload.classification
 * @returns {Promise<object|null>} - Response from Exposure service
 */
async function escalateToExposure(payload) {
  if (!env.exposureServiceUrl) {
    console.warn('[Escalation] EXPOSURE_SERVICE_URL not set. Skipping escalation.');
    return null;
  }

  const url = `${env.exposureServiceUrl}/api/escalate-incident`;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Service-Token': env.serviceAuthToken },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15000),
    });

    if (!res.ok) {
      const text = await res.text();
      console.error(`[Escalation] Exposure service returned ${res.status}: ${text}`);
      return null;
    }

    const data = await res.json();
    // The response holds code and commit patches from the user's repo, so it is not logged
    console.log(`[Escalation] Exposure service accepted incident ${payload.incidentId}`);
    return data;
  } catch (err) {
    console.error('[Escalation] Failed to reach Exposure service:', err.message);
    return null;
  }
}

module.exports = { escalateToExposure };
