'use strict';

const { getSupabase } = require('../utils/supabase');
const { decrypt } = require('../utils/crypto');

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
    // A user can connect several accounts of one provider: use the newest
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw new Error(`Could not read hosting accounts: ${error.message}`);
  if (!data) return null;

  const rawConfig = data.iv
    ? decrypt({ iv: data.iv, content: data.encrypted_config })
    : data.encrypted_config;
  const parsed = JSON.parse(rawConfig);
  const token = parsed.token || parsed.apiKey;
  return token ? { token, edgeConfigId: parsed.edgeConfigId } : null;
}

/**
 * Gets every hosting account that can be polled.
 * @returns {Promise<Array<{id, user_id, provider, token}>>}
 */
async function getAllConnections() {
  const { data, error } = await getSupabase()
    .from('hosting_vault')
    .select('id, user_id, provider, encrypted_config, iv')
    .in('provider', ['Vercel', 'Render']);
  if (error) throw new Error(`Could not read hosting accounts: ${error.message}`);

  return data.flatMap((conn) => {
    try {
      const rawConfig = conn.iv
        ? decrypt({ iv: conn.iv, content: conn.encrypted_config })
        : conn.encrypted_config;
      const parsed = JSON.parse(rawConfig);
      const token = parsed.token || parsed.apiKey;
      return token ? [{ id: conn.id, user_id: conn.user_id, provider: conn.provider.toLowerCase(), token }] : [];
    } catch (err) {
      console.error(`[Credentials] Could not read hosting account ${conn.id}:`, err.message);
      return [];
    }
  });
}

module.exports = { getHostingCredentials, getAllConnections };
