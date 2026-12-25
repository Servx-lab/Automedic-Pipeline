'use strict';

const crypto = require('node:crypto');
const { diagnose } = require('./diagnose');

/** Causes that a change of settings or packages fixes. Everything else needs a look at the code. */
const NO_CODE_NEEDED = new Set([
  'missing-package', 'unknown-package', 'unknown-version', 'package-conflict', 'lockfile', 'missing-script', 'missing-command',
  'missing-variable', 'port-in-use', 'no-open-port', 'no-permission', 'no-connection', 'out-of-memory', 'disk-full',
]);

/**
 * Reads the log of a failure. Works with rules, so it costs nothing and gives the same answer every time.
 * T1: a setting or package fixes it. T2: goes to the Exposure Analysis service, which finds the code.
 * @param {string} errorText
 * @returns {{tier: 'T1'|'T2', type: string, title: string|null, fix: string|null, file: string|null, line: number|null, excerpt: string[]}}
 */
function classifyError(errorText) {
  const found = diagnose(errorText || '');
  if (!found) return { tier: 'T2', type: 'unknown', title: null, fix: null, file: null, line: null, excerpt: [] };
  return {
    tier: NO_CODE_NEEDED.has(found.kind) ? 'T1' : 'T2',
    type: found.kind,
    title: found.title,
    fix: found.fix,
    file: found.file || null,
    line: found.line || null,
    excerpt: found.excerpt,
  };
}

/** The same for two failures with the same log, whatever their times, ids and folders. */
function errorSignature(errorText) {
  const normalized = errorText
    .replace(/\d{4}-\d{2}-\d{2}T[\d:.Z+-]+/g, '<ts>')
    .replace(/0x[0-9a-fA-F]+/g, '<addr>')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<uuid>')
    .replace(/\/[A-Za-z]:[^\s]+/g, '<path>')
    .replace(/\/(?:home|usr|var|tmp|app|root)[^\s]+/g, '<path>')
    .trim();
  return crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 32);
}

module.exports = { classifyError, errorSignature };
