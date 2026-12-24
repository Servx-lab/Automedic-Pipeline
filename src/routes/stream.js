'use strict';

const express = require('express');
const { getSupabase } = require('../utils/supabase');

const router = express.Router();

// SSE client list
let clients = [];

/**
 * Send an event to one user's connected SSE clients. Incidents never go to anyone else.
 * @param {string} userId - Owner of the incident
 * @param {object} message
 */
function notifyUser(userId, message) {
  const data = `data: ${JSON.stringify(message)}\n\n`;
  for (const client of clients) {
    if (client.userId !== userId) continue;
    try {
      client.res.write(data);
    } catch {
      // client disconnected, will be cleaned up on close event
    }
  }
}

/**
 * GET /api/automedic/stream
 * SSE endpoint for real-time AutoMedic alerts.
 * Auth via query param token (SSE standard — can't set headers in EventSource).
 */
router.get('/automedic/stream', async (req, res) => {
  const token = req.query.token;

  if (!token) {
    return res.status(401).json({ error: 'Token query parameter required.' });
  }

  // Verify token
  let userEmail = 'system@servx.dev';
  let userId = null;
  try {
    const supabase = getSupabase();
    const { data, error } = await supabase.auth.getUser(token);
    if (error || !data?.user) {
      return res.status(401).json({ error: 'Invalid token.' });
    }
    userEmail = data.user.email;
    userId = data.user.id;
  } catch {
    return res.status(401).json({ error: 'Auth failed.' });
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'Access-Control-Allow-Origin': '*',
  });

  // Initial heartbeat
  res.write(`data: ${JSON.stringify({
    type: 'connected',
    message: 'AutoMedic stream connected.',
    timestamp: new Date().toISOString(),
  })}\n\n`);

  const clientId = Date.now() + Math.random();
  const client = { id: clientId, res, userId, userEmail };
  clients.push(client);

  // Heartbeat every 30s
  const heartbeat = setInterval(() => {
    try {
      res.write(`data: ${JSON.stringify({ type: 'heartbeat', timestamp: new Date().toISOString() })}\n\n`);
    } catch {
      // will be cleaned up
    }
  }, 30000);

  req.on('close', () => {
    clearInterval(heartbeat);
    clients = clients.filter((c) => c.id !== clientId);
  });
});

module.exports = { router, notifyUser };
