'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { afterEach, test } = require('node:test');

const { decrypt } = require('../src/utils/crypto');
const { fetchRenderDeploys, fetchRenderLogs, fetchRenderServices } = require('../src/services/renderLogService');
const { fetchVercelBuildLogs, fetchVercelProjects, fetchVercelRuntimeLogs } = require('../src/services/vercelLogService');

const realFetch = global.fetch;
afterEach(() => { global.fetch = realFetch; });

/** Answers with the response shapes from the providers' API specs. */
function stubFetch(routes) {
  const urls = [];
  global.fetch = async (url) => {
    urls.push(new URL(url));
    const route = Object.keys(routes).find((path) => new URL(url).pathname === path);
    assert.ok(route, `unexpected request: ${url}`);
    const body = routes[route];
    return new Response(typeof body === 'string' ? body : JSON.stringify(body));
  };
  return urls;
}

test('reads accounts that ServX encrypted', () => {
  const key = 'ab'.repeat(32);
  process.env.ENCRYPTION_KEY = key;
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-256-cbc', Buffer.from(key, 'hex'), iv);
  const content = cipher.update('{"token":"t"}', 'utf8', 'hex') + cipher.final('hex');
  assert.equal(decrypt({ iv: iv.toString('hex'), content }), '{"token":"t"}');
});

test('Render: finds the repo, the deploy status and the logs', async () => {
  const urls = stubFetch({
    '/v1/services': [
      { service: { id: 'srv-1', name: 'api', ownerId: 'tea-1', repo: 'https://github.com/acme/shop.git' } },
      { service: { id: 'srv-2', name: 'image', ownerId: 'tea-1' } },
    ],
    '/v1/services/srv-1/deploys': [{ deploy: { id: 'dep-1', status: 'build_failed' }, cursor: 'c' }],
    '/v1/logs': {
      logs: [
        { message: 'second', timestamp: '2026-01-01T00:00:02Z', labels: [{ name: 'type', value: 'build' }] },
        { message: '\u001b[31mfirst\u001b[0m', timestamp: '2026-01-01T00:00:01Z', labels: [] },
      ],
    },
  });

  const services = await fetchRenderServices('t');
  assert.deepEqual(services.map((s) => s.repo), [{ owner: 'acme', repo: 'shop' }, null]);
  const [deploy] = await fetchRenderDeploys('t', 'srv-1');
  assert.deepEqual([deploy.id, deploy.status], ['dep-1', 'build_failed']);
  const logs = await fetchRenderLogs('t', 'srv-1', { ownerId: 'tea-1' });
  assert.deepEqual(logs.map((l) => l.message), ['first', 'second']);
  assert.equal(urls.at(-1).searchParams.get('ownerId'), 'tea-1');
});

test('Vercel: finds the repo and reads both log formats', async () => {
  stubFetch({
    '/v9/projects': {
      projects: [
        { id: 'p1', name: 'web', link: { type: 'github', org: 'acme', repo: 'shop' } },
        { id: 'p2', name: 'other', link: { type: 'gitlab', projectName: 'x' } },
      ],
    },
    '/v3/deployments/d1/events': [
      { type: 'stderr', payload: { text: 'newest' } },
      { type: 'stdout', text: 'oldest' },
    ],
    '/v1/projects/p1/deployments/d1/runtime-logs':
      '{"level":"info","message":"ok"}\n{"level":"error","message":"boom","timestampInMs":5}\n{"level":"err',
  });

  assert.deepEqual((await fetchVercelProjects('t')).map((p) => p.repo), [{ owner: 'acme', repo: 'shop' }, null]);
  assert.deepEqual((await fetchVercelBuildLogs('t', 'd1')).map((l) => l.message), ['oldest', 'newest']);
  assert.deepEqual((await fetchVercelRuntimeLogs('t', 'p1', 'd1')).map((l) => l.message), ['boom']);
});
