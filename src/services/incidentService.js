'use strict';

const { getSupabase } = require('../utils/supabase');
const { errorSignature } = require('./errorClassifier');

// Room for the logs that matter; the end of a build log holds the error
const MAX_LOG_CHARS = 20000;

/**
 * One row per deployment. ServX's own failure check uses the same id,
 * so this service adds the diagnosis to that row instead of creating a second incident.
 */
const incidentId = (connectionId, deploymentId) => `DEP-${connectionId}-${deploymentId}`;

/**
 * Of these deployments, the ones already diagnosed. They must not be alerted again on every poll.
 * @param {string} connectionId
 * @param {string[]} deploymentIds
 * @returns {Promise<Set<string>>}
 */
async function getDiagnosed(connectionId, deploymentIds) {
  if (deploymentIds.length === 0) return new Set();
  const { data, error } = await getSupabase()
    .from('incidents')
    .select('id')
    .in('id', deploymentIds.map((id) => incidentId(connectionId, id)))
    .not('metadata->>error_signature', 'is', null);
  if (error) throw new Error(`Could not read incidents: ${error.message}`);
  const ids = new Set(data.map((row) => row.id));
  return new Set(deploymentIds.filter((id) => ids.has(incidentId(connectionId, id))));
}

/**
 * Save an incident to the Supabase incidents table.
 * @param {object} params
 * @param {string} params.userId - Supabase user ID
 * @param {string} params.connectionId - hosting_vault row of the account
 * @param {string} params.provider - 'vercel' | 'render'
 * @param {string} params.projectId - Project/service ID
 * @param {string} params.projectName
 * @param {string} params.deploymentId - Deployment ID
 * @param {string|number} [params.failedAt]
 * @param {string} [params.deploymentUrl]
 * @param {{owner: string, repo: string}|null} params.repo - GitHub repo the project is built from
 * @param {string} params.errorText - The deployment's logs
 * @param {{type: string, tier: string, fix?: string}} params.classification
 * @returns {Promise<{id: string, errorSignature: string}>}
 */
async function saveIncident(params) {
  const { classification } = params;
  const logs = params.errorText.slice(-MAX_LOG_CHARS);
  const signature = errorSignature(params.errorText);
  const lines = logs.split('\n').map((line) => line.trim()).filter(Boolean);
  const errorLine = lines.find((line) => /error|failed|cannot find/i.test(line)) || lines.at(-1) || 'Unknown error';

  const { data, error } = await getSupabase()
    .from('incidents')
    .upsert(
      {
        id: incidentId(params.connectionId, params.deploymentId),
        user_id: params.userId,
        connection_id: params.connectionId,
        // ServX shows failed deployments by this method
        method: 'DEPLOY',
        path: `${params.provider} - ${params.projectName}`,
        error_message: `Deployment failed: ${errorLine.slice(0, 500)}`,
        error_stack: logs,
        error_code: 500,
        diagnosis: classification.type,
        suggested_fix: classification.fix || `Check the build logs on ${params.provider}.`,
        severity: 'critical',
        cached: false,
        status: 'ACTIVE',
        timestamp: new Date(params.failedAt || Date.now()).toISOString(),
        metadata: {
          provider: params.provider,
          project_id: params.projectId,
          deployment_id: params.deploymentId,
          deployment_url: params.deploymentUrl || null,
          repo: params.repo,
          tier: classification.tier,
          classification: classification.type,
          error_signature: signature,
        },
      },
      { onConflict: 'id' }
    )
    .select('id')
    .single();

  if (error) throw new Error(`Could not save the incident: ${error.message}`);
  return { id: data.id, errorSignature: signature };
}

/**
 * Get one of the user's own incidents.
 * @returns {Promise<object|null>}
 */
async function getIncident(id, userId) {
  const { data, error } = await getSupabase()
    .from('incidents')
    .select('*')
    .eq('id', id)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw new Error(`Could not read the incident: ${error.message}`);
  return data;
}

/**
 * Get the latest incident for a user.
 * @param {string} userId
 * @param {string} [deploymentId] - Optional deployment ID filter
 * @returns {Promise<object|null>}
 */
async function getLatestIncident(userId, deploymentId) {
  const supabase = getSupabase();
  let query = supabase
    .from('incidents')
    .select('*')
    .eq('user_id', userId)
    .eq('method', 'DEPLOY')
    .order('timestamp', { ascending: false });

  if (deploymentId) {
    query = query.eq('metadata->>deployment_id', deploymentId);
  }

  const { data, error } = await query.limit(1).maybeSingle();
  if (error) throw new Error(`Could not read incidents: ${error.message}`);
  return data;
}

/**
 * Update the status of one of the user's own incidents.
 * @param {string} id
 * @param {string} userId
 * @param {string} status - 'ACTIVE' | 'RESOLVED' | 'ESCALATED'
 * @returns {Promise<boolean>} false when the user has no such incident
 */
async function updateIncidentStatus(id, userId, status) {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('incidents')
    .update({ status, updated_at: new Date().toISOString() })
    .eq('id', id)
    .eq('user_id', userId)
    .select('id');
  if (error) throw error;
  return data.length > 0;
}

module.exports = { getDiagnosed, saveIncident, getIncident, getLatestIncident, updateIncidentStatus };
