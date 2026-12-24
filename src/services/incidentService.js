'use strict';

const { getSupabase } = require('../utils/supabase');
const { errorSignature } = require('./errorClassifier');

/**
 * Save an incident to the Supabase incidents table.
 * @param {object} params
 * @param {string} params.userId - Supabase user ID
 * @param {string} params.provider - 'vercel' | 'render'
 * @param {string} params.projectId - Project/service ID
 * @param {string} params.deploymentId - Deployment ID
 * @param {string} params.deploymentUrl - Optional deployment URL
 * @param {Array} params.errorLogs - Array of error log entries
 * @param {string} params.classification - T1/T2 type string
 * @param {string} params.tier - 'T1' | 'T2'
 * @param {string} [params.fix] - Suggested fix (T1 only)
 * @returns {Promise<{id: string}|null>}
 */
async function saveIncident(params) {
  const supabase = getSupabase();
  const logsText = (params.errorLogs || [])
    .map((l) => `[${l.level || l.type || 'error'}] ${l.message || l.text || ''}`)
    .join('\n');

  const sig = errorSignature(logsText);
  // The user is part of the id: two users can connect the same project, and must not take over each other's row
  const incidentId = `INC-${params.provider.toUpperCase()}-${params.projectId}-${params.deploymentId}-${sig.slice(0, 8)}-${params.userId}`;

  const { data, error } = await supabase
    .from('incidents')
    .upsert(
      {
        id: incidentId,
        user_id: params.userId,
        provider: params.provider,
        project_id: params.projectId,
        deployment_id: params.deploymentId,
        deployment_url: params.deploymentUrl || null,
        error_logs: logsText,
        error_signature: sig,
        classification: params.classification,
        tier: params.tier,
        suggested_fix: params.fix || null,
        status: 'ACTIVE',
        timestamp: new Date().toISOString(),
      },
      { onConflict: 'id' }
    )
    .select('id')
    .single();

  if (error) {
    console.error('[IncidentService] Failed to save incident:', error.message);
    return null;
  }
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
    .order('timestamp', { ascending: false });

  if (deploymentId) {
    query = query.eq('deployment_id', deploymentId);
  }

  const { data, error } = await query.limit(1).single();

  if (error && error.code !== 'PGRST116') {
    console.error('[IncidentService] Failed to fetch incident:', error.message);
    return null;
  }
  return data || null;
}

/**
 * Update the status of one of the user's own incidents.
 * @param {string} incidentId
 * @param {string} userId
 * @param {string} status - 'ACTIVE' | 'RESOLVED' | 'ESCALATED'
 * @returns {Promise<boolean>} false when the user has no such incident
 */
async function updateIncidentStatus(incidentId, userId, status) {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('incidents')
    .update({ status, updated_at: new Date().toISOString() })
    .eq('id', incidentId)
    .eq('user_id', userId)
    .select('id');
  if (error) throw error;
  return data.length > 0;
}

module.exports = { saveIncident, getLatestIncident, updateIncidentStatus };
