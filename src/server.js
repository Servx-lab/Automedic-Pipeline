'use strict';

const { createApp } = require('./app');
const env = require('./config/env');
const { startPolling } = require('./services/pollingService');

const app = createApp();

const server = app.listen(env.port, '0.0.0.0', () => {
  console.log(`[AutoMedic] Service listening on port ${env.port}`);
  console.log(`[AutoMedic] Environment: ${env.nodeEnv}`);
  console.log(`[AutoMedic] Frontend URL: ${env.frontendUrl}`);
  console.log(`[AutoMedic] Exposure Service: ${env.exposureServiceUrl || 'not set'}`);
  console.log(`[AutoMedic] Poll interval: ${env.pollIntervalMs / 1000}s`);

  // Start the deployment polling loop
  if (env.supabaseUrl && env.supabaseKey) {
    startPolling();
  } else {
    console.warn('[AutoMedic] Supabase not configured — polling disabled.');
  }
});

// Graceful shutdown
process.on('SIGTERM', () => {
  console.log('[AutoMedic] SIGTERM received, shutting down...');
  server.close(() => {
    console.log('[AutoMedic] Server closed.');
    process.exit(0);
  });
});

process.on('SIGINT', () => {
  console.log('[AutoMedic] SIGINT received, shutting down...');
  server.close(() => {
    console.log('[AutoMedic] Server closed.');
    process.exit(0);
  });
});
