'use strict';

const env = require('../config/env');
const { redact } = require('./redact');
const { updateIncidentStatus } = require('./incidentService');

// Exposure reads up to 60 files from GitHub before it answers, and may have to wake up first
const TIMEOUT_MS = 120000;

/**
 * Sends a T2 incident to the Exposure Analysis service, which maps the error
 * to the file, line and commit that caused it. Marks the incident as escalated.
 *
 * @param {object} payload
 * @param {string} payload.incidentId
 * @param {string} payload.userId
 * @param {{owner: string, repo: string}|null} payload.repo - GitHub repo the project is built from
 * @param {string|null} [payload.sha] - The commit that failed
 * @param {string} payload.errorText
 * @returns {Promise<object>} - Response from Exposure service
 * @throws when the incident could not be handed over
 */
async function escalateToExposure({ incidentId, userId, repo, sha, errorText }) {
  if (!env.exposureServiceUrl) throw new Error('EXPOSURE_SERVICE_URL is not set.');
  if (!env.serviceAuthToken) throw new Error('SERVICE_AUTH_TOKEN is not set.');
  if (!repo) throw new Error('This project is not connected to a GitHub repository.');

  const res = await fetch(`${env.exposureServiceUrl}/api/escalate-incident`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Service-Token': env.serviceAuthToken },
    body: JSON.stringify({
      incidentId,
      userId,
      owner: repo.owner,
      repo: repo.repo,
      // The commit that failed, so that Exposure reads the code as it was then
      sha: sha || undefined,
      errorLogs: [{ message: redact(errorText) }],
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`Exposure service returned ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }

  // The response holds code from the user's repo, so it is not logged
  const result = await res.json();
  await updateIncidentStatus(incidentId, userId, 'ESCALATED');
  console.log(`[Escalation] Exposure service accepted incident ${incidentId}`);
  return result;
}

module.exports = { escalateToExposure };
