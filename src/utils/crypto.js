'use strict';

const crypto = require('crypto');

/** Same key rules as ServX's packages/crypto: 64 hex characters, or plain text padded to 32 bytes. */
function encryptionKey() {
  const raw = (process.env.ENCRYPTION_KEY || '').trim();
  if (!raw) throw new Error('ENCRYPTION_KEY is not set, so saved hosting accounts cannot be read.');
  return /^[0-9a-fA-F]{64}$/.test(raw)
    ? Buffer.from(raw, 'hex')
    : Buffer.from(raw.padEnd(32, '0').slice(0, 32), 'utf8');
}

/** Reads a value that ServX encrypted (AES-256-CBC, hex). */
function decrypt({ iv, content }) {
  const decipher = crypto.createDecipheriv('aes-256-cbc', encryptionKey(), Buffer.from(iv, 'hex'));
  return Buffer.concat([decipher.update(Buffer.from(content, 'hex')), decipher.final()]).toString('utf8');
}

module.exports = { decrypt };
