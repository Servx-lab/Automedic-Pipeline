'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { afterEach, beforeEach, test } = require('node:test');

process.env.ENCRYPTION_KEY = 'ab'.repeat(32);

// In-memory stand-in for Supabase
let db;
const value = (row, column) => column.split(/->>?/).reduce((at, key) => at?.[key], row) ?? null;
const supabase = {
  from: (table) => {
    const filters = [];
    let change;
    const run = () => {
      const rows = db[table].filter((row) => filters.every((f) => f(row)));
      if (change) rows.forEach((row) => Object.assign(row, change));
      return { data: structuredClone(rows), error: null };
    };
    const query = {
      select: () => query,
      eq: (c, v) => (filters.push((row) => value(row, c) === v), query),
      neq: (c, v) => (filters.push((row) => value(row, c) !== v), query),
      lt: (c, v) => (filters.push((row) => new Date(value(row, c)) < new Date(v)), query),
      in: (c, v) => (filters.push((row) => v.includes(value(row, c))), query),
      not: (c) => (filters.push((row) => value(row, c) !== null), query),
      update: (row) => ((change = row), query),
      upsert: (row) => {
        const old = db[table].find((r) => r.id === row.id);
        if (old) Object.assign(old, row);
        else db[table].push(structuredClone(row));
        filters.push((r) => r.id === row.id);
        return query;
      },
      single: async () => ({ data: run().data[0], error: null }),
      then: (resolve) => resolve(run()),
    };
    return query;
  },
};
require('../src/utils/supabase').getSupabase = () => supabase;

const env = require('../src/config/env');
const { classifyError } = require('../src/services/errorClassifier');
const { runPollCycle } = require('../src/services/pollingService');

const realFetch = global.fetch;
let deploys;
let log;
let escalated;

const account = (provider) => {
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-256-cbc', Buffer.from(process.env.ENCRYPTION_KEY, 'hex'), iv);
  return { id: 'c1', user_id: 'u1', provider, iv: iv.toString('hex'), encrypted_config: cipher.update('{"token":"t"}', 'utf8', 'hex') + cipher.final('hex') };
};
const deploy = (id, status, minutes) => ({ id, status, commit: { id: `sha-${id}` }, createdAt: new Date(Date.now() - minutes * 60000).toISOString(), finishedAt: new Date(Date.now() - minutes * 60000 + 30000).toISOString() });

beforeEach(() => {
  db = { hosting_vault: [account('Render')], incidents: [] };
  deploys = [deploy('d1', 'build_failed', 5)];
  log = ['DB_PASSWORD=hunter22222', "src/cart.ts(4,7): error TS2322: Type 'string' is not assignable to type 'number'."];
  escalated = [];
  env.exposureServiceUrl = 'http://exposure.test';
  env.serviceAuthToken = 'shared';
  global.fetch = async (url, options) => {
    const { pathname, hostname } = new URL(url);
    if (hostname === 'exposure.test') return escalated.push(JSON.parse(options.body)), new Response('{}');
    if (pathname === '/v1/services') return new Response(JSON.stringify([{ service: { id: 's1', name: 'api', ownerId: 'o', repo: 'https://github.com/acme/shop' } }]));
    if (pathname.endsWith('/deploys')) return new Response(JSON.stringify(deploys.map((d) => ({ deploy: d }))));
    return new Response(JSON.stringify({ logs: log.map((message, i) => ({ message, timestamp: `2026-01-01T00:00:0${i}Z` })) }));
  };
});
afterEach(() => { global.fetch = realFetch; });

const poll = async () => {
  await runPollCycle();
  await new Promise((resolve) => setTimeout(resolve, 20));
};

test('a failed deployment becomes one incident with its cause, and goes to Exposure once', async () => {
  await poll();
  await poll();
  assert.equal(db.incidents.length, 1);
  const [incident] = db.incidents;
  assert.equal(incident.id, 'DEP-c1-d1');
  assert.equal(incident.diagnosis, "TypeScript: Type 'string' is not assignable to type 'number'.");
  assert.equal(incident.metadata.repo, 'acme/shop');
  assert.deepEqual(incident.metadata.diagnosis, { kind: 'type-error', file: 'src/cart.ts', line: 4 });
  assert.equal(incident.status, 'ESCALATED');
  assert.equal(escalated.length, 1);
  assert.equal(escalated[0].sha, 'sha-d1');
});

test('passwords in the log are neither stored nor sent on', async () => {
  await poll();
  assert.doesNotMatch(JSON.stringify([db.incidents, escalated]), /hunter/);
});

test('a cause that needs no change of the code is not sent to Exposure', async () => {
  log = ['Error: DATABASE_URL is not set'];
  await poll();
  assert.equal(db.incidents[0].metadata.tier, 'T1');
  assert.equal(db.incidents[0].status, 'ACTIVE');
  assert.equal(escalated.length, 0);
});

test('the incident ends when a later deployment works, and not because of an earlier one', async () => {
  deploys.push(deploy('d0', 'live', 60));
  await poll();
  assert.equal(db.incidents[0].status, 'ESCALATED');
  deploys.unshift(deploy('d2', 'live', 1));
  await poll();
  assert.equal(db.incidents[0].status, 'RESOLVED');
  assert.equal(db.incidents[0].metadata.fixed.sha, 'sha-d2');
  assert.equal(db.incidents[0].metadata.diagnosis.kind, 'type-error');
});

test('a row that ServX has diagnosed itself is left alone', async () => {
  db.incidents = [{ id: 'DEP-c1-d1', status: 'ACTIVE', connection_id: 'c1', timestamp: new Date(0).toISOString(), diagnosis: 'known', metadata: { diagnosis: { kind: 'crash' } } }];
  await poll();
  assert.equal(db.incidents[0].diagnosis, 'known');
});

for (const [name, kind, tier] of [
  ['tsc', 'type-error', 'T2'], ['vite-package', 'missing-package', 'T1'], ['node-env', 'missing-variable', 'T1'], ['npm-ci', 'lockfile', 'T1'],
  ['jest-reason', 'test-failed', 'T2'], ['playwright', 'test-failed', 'T2'], ['node-tap', 'test-failed', 'T2'],
  ['trap-warning', 'crash', 'T2'], ['vitest', 'test-failed', 'T2'], ['render-port', 'no-open-port', 'T1'], ['nothing', 'unknown', 'T2'],
]) {
  test(`reads the log "${name}"`, () => {
    const found = classifyError(readFileSync(join(__dirname, 'failures', `${name}.txt`), 'utf8'));
    assert.deepEqual([found.type, found.tier], [kind, tier]);
  });
}
