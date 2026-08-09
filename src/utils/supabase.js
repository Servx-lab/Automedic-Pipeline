'use strict';

const { createClient } = require('@supabase/supabase-js');
const env = require('../config/env');

let client = null;

function getSupabase() {
  if (client) return client;
  if (!env.supabaseUrl || !env.supabaseKey) {
    throw new Error('Supabase URL and KEY must be set in environment.');
  }
  client = createClient(env.supabaseUrl, env.supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return client;
}

module.exports = { getSupabase };
