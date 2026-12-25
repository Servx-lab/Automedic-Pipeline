'use strict';

const { getSupabase } = require('../utils/supabase');
const { errorSignature } = require('./errorClassifier');
const { redact } = require('./redact');

/**
 * One row per deployment. ServX's own failure check uses the same id,
 * so this service adds the diagnosis to that row instead of creating a second incident,
 * and leaves a row that ServX has diagnosed itself alone.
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
    .not('metadata->diagnosis', 'is', null);
  if (error) throw new Error(`Could not read incidents: ${error.message}`);
  const ids = new Set(data.map((row) => row.id));
  return new Set(deploymentIds.filter((id) => ids.has(incidentId(connectionId, id))));
}

/**
 * Saves a failed deployment as an incident, in the shape the Auto-Medic page of ServX reads.
 * @param {object} params
 * @param {string} params.userId - Supabase user ID
 * @param {string} params.connectionId - hosting_vault row of the account
 * @param {string} params.provider - 'vercel' | 'render'
 * @param {string} params.projectId - Project/service ID
 * @param {string} params.projectName
 * @param {string} params.deploymentId - Deployment ID
 * @param {string|number} [params.failedAt]
 * @param {string} [params.deploymentUrl]
 * @param {boolean} [params.production] - False for previews
 * @param {{owner: string, repo: string}|null} params.repo - GitHub repo the project is built from
 * @param {string|null} [params.sha] - The commit that was deployed
 * @param {string} params.errorText - The deployment's logs
 * @param {ReturnType<import('./errorClassifier').classifyError>} params.classification
 * @returns {Promise<{id: string, errorSignature: string}>}
 */
async function saveIncident(params) {
  const { classification, repo } = params;
  const signature = errorSignature(params.errorText);
  const lines = params.errorText.split('\n').map((line) => line.trim()).filter(Boolean);
  const lastLine = lines.at(-1) || 'no reason given';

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
        error_message: redact(classification.title || `Deployment failed: ${lastLine}`).slice(0, 500),
        error_stack: redact((classification.excerpt.length ? classification.excerpt : lines.slice(-25)).join('\n')).trim(),
        error_code: 500,
        diagnosis: redact(classification.title || 'The log names no cause Auto-Medic knows. Its last lines are shown here.'),
        suggested_fix: redact(classification.fix || `Read the last lines of the log on ${params.provider}.`),
        severity: params.production === false ? 'medium' : 'critical',
        cached: false,
        status: 'ACTIVE',
        timestamp: new Date(params.failedAt || Date.now()).toISOString(),
        metadata: {
          source: params.provider,
          runId: params.deploymentId,
          group: params.projectId,
          name: params.projectName,
          production: params.production ?? true,
          serviceId: params.projectId,
          detectedAt: new Date().toISOString(),
          url: params.deploymentUrl || null,
          repo: repo ? `${repo.owner}/${repo.repo}` : null,
          sha: params.sha || null,
          diagnosis: { kind: classification.type, file: classification.file || undefined, line: classification.line || undefined },
          tier: classification.tier,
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
 * Ends the open incidents of a project that failed before `worked`, its latest deployment that works.
 * @param {string} connectionId
 * @param {string} projectId
 * @param {{at: string|number, sha?: string|null}} worked
 * @returns {Promise<number>} how many were ended
 */
async function resolveFixed(connectionId, projectId, worked) {
  const at = new Date(worked.at).toISOString();
  const { data, error } = await getSupabase()
    .from('incidents')
    .select('id, metadata')
    .eq('connection_id', connectionId)
    .eq('metadata->>serviceId', projectId)
    .neq('status', 'RESOLVED')
    .lt('timestamp', at);
  if (error) throw new Error(`Could not read open incidents: ${error.message}`);
  for (const row of data) {
    const { error: failed } = await getSupabase()
      .from('incidents')
      .update({
        status: 'RESOLVED',
        updated_at: new Date().toISOString(),
        metadata: { ...row.metadata, fixed: { at, how: 'A later run worked.', sha: worked.sha || null } },
      })
      .eq('id', row.id);
    if (failed) throw new Error(`Could not end incident ${row.id}: ${failed.message}`);
  }
  return data.length;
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
    query = query.eq('metadata->>runId', deploymentId);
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

module.exports = { getDiagnosed, saveIncident, resolveFixed, getIncident, getLatestIncident, updateIncidentStatus };
