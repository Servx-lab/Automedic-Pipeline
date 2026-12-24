'use strict';

const express = require('express');
const cors = require('cors');
const env = require('./config/env');

const logsRouter = require('./routes/logs');
const incidentsRouter = require('./routes/incidents');
const streamModule = require('./routes/stream');
const escalateRouter = require('./routes/escalate');

function createApp() {
  const app = express();

  // CORS — allow Main-UI frontend
  const allowedOrigins = [
    env.frontendUrl,
    'http://localhost:5173',
    'http://localhost:8080',
  ].filter(Boolean);

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || allowedOrigins.includes(origin) || origin.endsWith('.vercel.app')) {
          callback(null, true);
        } else {
          callback(null, true); // Permissive for now — tighten in production
        }
      },
      credentials: true,
    })
  );

  app.use(express.json({ limit: '2mb' }));

  // Request logging
  app.use((req, _res, next) => {
    // Path only: the query can hold a login token
    console.log(`[${new Date().toISOString()}] ${req.method} ${req.path}`);
    next();
  });

  // Health check
  app.get('/health', (_req, res) => {
    res.status(200).json({
      status: 'nominal',
      service: 'automedic-pipeline',
      timestamp: new Date().toISOString(),
    });
  });

  // API routes
  app.use('/api/logs', logsRouter);
  app.use('/api/incidents', incidentsRouter);
  app.use('/api', streamModule.router); // mounts /api/automedic/stream
  app.use('/api/escalate', escalateRouter);

  // Error handler
  app.use((err, _req, res, _next) => {
    console.error('[App] Unhandled error:', err);
    res.status(500).json({ error: err.message || 'Internal server error' });
  });

  return app;
}

module.exports = { createApp };
