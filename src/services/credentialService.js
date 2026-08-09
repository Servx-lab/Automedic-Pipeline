'use strict';

const { getSupabase } = require('../utils/supabase');

/**
 * Retrieves decrypted hosting credentials for a user from the hosting_vault table.
 * @param {string} userId - Supabase user ID
 * @param {'vercel'|'render'} provider
 * @returns {Promise<{token: string, edgeConfigId?: string}|null>}
 */
async function getHostingCredentials(userId, provider) {
  const supabase = getSupabase();
  const dbName = provider === 'vercel' ? 'Vercel' : 'Render';

  const { data, error } = await supabase
    .from('hosting_vault')
    .select('*')
    .eq('user_id', userId)
    .eq('provider', dbName)
    .single();

  if (!data || error) return null;

  try {
    let rawConfig = data.encrypted_config;
    if (data.iv && data.iv !== '') {
      const { decrypt } = require('@servx/crypto');
      rawConfig = decrypt({ iv: data.iv, content: data.encrypted_config });
    }
    const parsed = JSON.parse(rawConfig);
    const token = parsed.token || parsed.apiKey;
    return token ? { token, edgeConfigId: parsed.edgeConfigId } : null;
  } catch {
    return null;
  }
}

/**
 * Gets all users who have hosting connections.
 * Returns array of { user_id, provider, token, edgeConfigId? }
 */
async function getAllConnectedUsers() {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('hosting_vault')
    .select('user_id, provider, encrypted_config, iv');

  if (error || !data) return [];

  const results = [];
  for (const conn of data) {
    try {
      let rawConfig = conn.encrypted_config;
      if (conn.iv && conn.iv !== '') {
        const { decrypt } = require('@servx/crypto');
        rawConfig = decrypt({ iv: conn.iv, content: conn.encrypted_config });
      }
      const parsed = JSON.parse(rawConfig);
      const token = parsed.token || parsed.apiKey;
      if (token) {
        results.push({
          user_id: conn.user_id,
          provider: conn.provider.toLowerCase(),
          token,
          edgeConfigId: parsed.edgeConfigId,
        });
      }
    } catch {
      // skip unparseable
    }
  }
  return results;
}

module.exports = { getHostingCredentials, getAllConnectedUsers };
