'use strict';

/**
 * Regex-based error classifier. Zero AI tokens.
 * Classifies deployment errors into tiers:
 *   T1 = Auto-fixable (dependency, env var, config)
 *   T2 = Escalate to Exposure Analysis (build error, runtime crash, deploy fail)
 */

const T1_PATTERNS = [
  {
    pattern: /(?:Cannot find module|MODULE_NOT_FOUND)['"]?\s*[:\s]*['"]?([^'"\s]+)/i,
    type: 'MISSING_DEPENDENCY',
    extract: (m) => m[1],
    fixTemplate: (pkg) => `Install missing package: npm install ${pkg}`,
  },
  {
    pattern: /npm ERR!.*E404.*Package['"]?\s*([^'"\s]+)['"]?\s*not found/i,
    type: 'MISSING_DEPENDENCY',
    extract: (m) => m[1],
    fixTemplate: (pkg) => `Package ${pkg} not found in registry. Check name or remove from package.json.`,
  },
  {
    pattern: /(?:Missing|undefined|not set)\s+(?:env|environment)\s*(?:var|variable)?\s*[:\s]*['"]?([A-Z_][A-Z0-9_]+)/i,
    type: 'MISSING_ENV_VAR',
    extract: (m) => m[1],
    fixTemplate: (varName) => `Add environment variable ${varName} to your hosting provider settings.`,
  },
  {
    pattern: /(?:process\.env\.([A-Z_][A-Z0-9_]+))\s*(?:is undefined|is not defined|is required)/i,
    type: 'MISSING_ENV_VAR',
    extract: (m) => m[1],
    fixTemplate: (varName) => `Add environment variable ${varName} to your hosting provider settings.`,
  },
  {
    pattern: /EADDRINUSE.*port\s*(\d+)/i,
    type: 'PORT_IN_USE',
    extract: (m) => m[1],
    fixTemplate: (port) => `Port ${port} is already in use. Change PORT env var or kill the process using that port.`,
  },
  {
    pattern: /EACCES.*permission denied/i,
    type: 'PERMISSION_DENIED',
    extract: () => null,
    fixTemplate: () => `File permission denied. Check file ownership or deployment user permissions.`,
  },
];

const T2_PATTERNS = [
  {
    pattern: /SyntaxError:/i,
    type: 'SYNTAX_ERROR',
  },
  {
    pattern: /TypeScript(?:\s+compile)?\s*error/i,
    type: 'TYPESCRIPT_ERROR',
  },
  {
    pattern: /TS\d{4}:/i,
    type: 'TYPESCRIPT_ERROR',
  },
  {
    pattern: /Unhandled(?:Promise)?Rejection/i,
    type: 'UNHANDLED_REJECTION',
  },
  {
    pattern: /Heap out of memory|JavaScript heap out of memory/i,
    type: 'OOM_CRASH',
  },
  {
    pattern: /Build failed/i,
    type: 'BUILD_FAILED',
  },
  {
    pattern: /Deploy timed out|Deployment timed out/i,
    type: 'DEPLOY_TIMEOUT',
  },
  {
    pattern: /Error:\s*.+/i,
    type: 'GENERIC_ERROR',
  },
];

/**
 * Classify an error message.
 * @param {string} errorText - The error log text
 * @returns {{tier: 'T1'|'T2', type: string, fix?: string, matchedPattern?: string}}
 */
function classifyError(errorText) {
  if (!errorText || typeof errorText !== 'string') {
    return { tier: 'T2', type: 'UNKNOWN' };
  }

  // Check T1 (auto-fixable) first
  for (const p of T1_PATTERNS) {
    const match = errorText.match(p.pattern);
    if (match) {
      const extracted = p.extract(match);
      return {
        tier: 'T1',
        type: p.type,
        fix: p.fixTemplate(extracted),
        matchedPattern: p.type,
      };
    }
  }

  // Check T2 (escalate)
  for (const p of T2_PATTERNS) {
    if (p.pattern.test(errorText)) {
      return {
        tier: 'T2',
        type: p.type,
      };
    }
  }

  // Default to T2 if we can't classify
  return { tier: 'T2', type: 'UNCLASSIFIED' };
}

/**
 * Generate a SHA-256 signature for an error (for dedup/caching).
 * Uses Node's built-in crypto module.
 */
const crypto = require('crypto');

function errorSignature(errorText) {
  // Normalize: strip timestamps, memory addresses, UUIDs, paths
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
