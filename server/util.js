'use strict';

const crypto = require('crypto');

// Alphabet sans caractères ambigus (pas de 0/O/1/I) pour les codes lisibles.
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/**
 * Génère un code court, aléatoire et lisible (ex: "K7P2-Q9MZ").
 */
function generateCode(len = 8) {
  const bytes = crypto.randomBytes(len);
  let out = '';
  for (let i = 0; i < len; i++) {
    out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return `${out.slice(0, 4)}-${out.slice(4)}`;
}

/**
 * Jeton secret non devinable pour un billet (URL du QR, téléchargement...).
 */
function generateToken() {
  return crypto.randomBytes(24).toString('base64url');
}

// Valeurs autorisées pour la capacité d'un code.
const ALLOWED_MAX = [2, 4, 8, 10, 20];

/** Deux initiales du couple à partir du nom : "Syntyche & Ivan" -> ["S","I"]. */
function coupleInitials(name) {
  if (!name) return [];
  let parts = String(name)
    .split(/\s*&\s*|\s+et\s+/i)
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length < 2) parts = String(name).trim().split(/\s+/);
  return parts.slice(0, 2).map((p) => (p[0] || '').toUpperCase());
}

module.exports = { generateCode, generateToken, ALLOWED_MAX, coupleInitials };
