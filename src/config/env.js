'use strict';

const dotenv = require('dotenv');
dotenv.config();

function required(key, fallback) {
  const val = process.env[key];
  if (val === undefined || val === '') {
    if (fallback !== undefined) return fallback;
    console.warn(`[ENV] Missing env var: ${key}`);
    return undefined;
  }
  return val;
}

module.exports = {
  port: Number(required('PORT', 3001)),
  nodeEnv: required('NODE_ENV', 'development'),
  frontendUrl: required('FRONTEND_URL', 'http://localhost:5173'),

  supabaseUrl: required('SUPABASE_URL'),
  supabaseKey: required('SUPABASE_KEY'),

  exposureServiceUrl: required('EXPOSURE_SERVICE_URL', ''),

  serviceAuthToken: required('SERVICE_AUTH_TOKEN', ''),

  pollIntervalMs: Number(required('POLL_INTERVAL_MS', 30000)),
  maxConcurrentPolls: Number(required('MAX_CONCURRENT_POLLS', 50)),
};
