'use strict';

const { getSupabase } = require('../utils/supabase');

/**
 * Verifies a Supabase JWT token and attaches the user to req.user.
 * Supports both Authorization header and query param (for SSE).
 */
async function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization;
  const queryToken = req.query.token;
  const token = authHeader?.startsWith('Bearer ')
    ? authHeader.split('Bearer ')[1]
    : queryToken;

  if (!token) {
    return res.status(401).json({ error: 'Authentication required.' });
  }

  try {
    const supabase = getSupabase();
    const { data, error } = await supabase.auth.getUser(token);

    if (error || !data?.user) {
      return res.status(401).json({ error: 'Invalid or expired token.' });
    }

    req.user = {
      id: data.user.id,
      uid: data.user.id,
      email: data.user.email,
      token,
    };

    next();
  } catch (err) {
    return res.status(401).json({ error: 'Authentication failed.' });
  }
}

module.exports = { requireAuth };
