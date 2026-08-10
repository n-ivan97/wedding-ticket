'use strict';

const crypto = require('crypto');

// Hachage de mot de passe avec scrypt (intégré à Node, aucune dépendance).
// Format stocké : "sel_hex:hash_hex".

function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const dk = crypto.scryptSync(String(pw), salt, 64);
  return salt.toString('hex') + ':' + dk.toString('hex');
}

function verifyPassword(pw, stored) {
  const [saltHex, hashHex] = String(stored || '').split(':');
  if (!saltHex || !hashHex) return false;
  const salt = Buffer.from(saltHex, 'hex');
  const expected = Buffer.from(hashHex, 'hex');
  const dk = crypto.scryptSync(String(pw), salt, 64);
  return dk.length === expected.length && crypto.timingSafeEqual(dk, expected);
}

module.exports = { hashPassword, verifyPassword };
