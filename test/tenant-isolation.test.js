'use strict';

const assert = require('node:assert/strict');
const http = require('node:http');
const { after, before, beforeEach, test } = require('node:test');

process.env.SERVICE_AUTH_TOKEN = 'shared-token';

// In-memory stand-in for Supabase: the login token is the user id
let incidents;
const supabase = {
  auth: { getUser: async (token) => ({ data: { user: { id: token, email: `${token}@example.test` } } }) },
  from: () => {
    const filters = [];
    let values;
    const run = () => {
      const rows = incidents.filter((row) => filters.every(([column, value]) => row[column] === value));
      if (values) rows.forEach((row) => Object.assign(row, values));
      return { data: rows, error: null };
    };
    const query = {
      update(next) { values = next; return query; },
      select: () => query,
      eq(column, value) { filters.push([column, value]); return query; },
      maybeSingle: async () => ({ data: run().data[0] || null, error: null }),
      then: (resolve) => resolve(run()),
    };
    return query;
  },
};
require('../src/utils/supabase').getSupabase = () => supabase;

const env = require('../src/config/env');
const { createApp } = require('../src/app');
const { notifyUser } = require('../src/routes/stream');
const { escalateToExposure } = require('../src/services/escalationService');

let server;
let base;
before(async () => {
  server = createApp().listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.closeAllConnections(); server.close(); });
beforeEach(() => { incidents = [{ id: 'INC-1', user_id: 'alice', status: 'ACTIVE' }]; });

const resolveAs = (user) => fetch(`${base}/api/incidents/INC-1/status`, {
  method: 'PATCH',
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user}` },
  body: JSON.stringify({ status: 'RESOLVED' }),
});

test('only the owner can change an incident', async () => {
  assert.equal((await resolveAs('bob')).status, 404);
  assert.equal(incidents[0].status, 'ACTIVE');
  assert.equal((await resolveAs('alice')).status, 200);
  assert.equal(incidents[0].status, 'RESOLVED');
});

test("a user cannot escalate someone else's incident", async () => {
  const res = await fetch(`${base}/api/escalate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer bob' },
    body: JSON.stringify({ incidentId: 'INC-1' }),
  });
  assert.equal(res.status, 404);
  assert.equal(incidents[0].status, 'ACTIVE');
});

test('the live stream only carries the user\'s own incidents', async () => {
  const open = async (user) => {
    const res = await fetch(`${base}/api/automedic/stream?token=${user}`);
    const reader = res.body.getReader();
    await reader.read(); // the "connected" message
    return reader;
  };
  const alice = await open('alice');
  const bob = await open('bob');

  notifyUser('alice', { note: 'for alice' });
  notifyUser('bob', { note: 'for bob' });

  const next = async (reader) => new TextDecoder().decode((await reader.read()).value);
  assert.match(await next(alice), /for alice/);
  assert.match(await next(bob), /for bob/);
  await Promise.all([alice.cancel(), bob.cancel()]);
});

test('an escalation sends the service token and the GitHub repo', async () => {
  let token;
  let body = '';
  const exposure = http.createServer((req, res) => {
    token = req.headers['x-service-token'];
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      res.end('{}');
    });
  }).listen(0);
  await new Promise((resolve) => exposure.once('listening', resolve));
  env.exposureServiceUrl = `http://127.0.0.1:${exposure.address().port}`;
  try {
    await escalateToExposure({
      incidentId: 'INC-1',
      userId: 'alice',
      repo: { owner: 'acme', repo: 'shop' },
      errorText: 'TypeError: boom',
    });
  } finally {
    exposure.closeAllConnections();
    exposure.close();
  }

  assert.equal(token, 'shared-token');
  assert.deepEqual(JSON.parse(body), {
    incidentId: 'INC-1',
    userId: 'alice',
    owner: 'acme',
    repo: 'shop',
    errorLogs: [{ message: 'TypeError: boom' }],
  });
  assert.equal(incidents[0].status, 'ESCALATED');
});

test('an incident without a GitHub repo stays open and says why', async () => {
  await assert.rejects(
    escalateToExposure({ incidentId: 'INC-1', userId: 'alice', repo: null, errorText: 'boom' }),
    /not connected to a GitHub repository/
  );
  assert.equal(incidents[0].status, 'ACTIVE');
});
