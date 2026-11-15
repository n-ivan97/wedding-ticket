'use strict';

const jwt = require('jsonwebtoken');
const { pool } = require('./db');

// Durée de connexion : 48 h (le protocole n'est pas déconnecté en pleine soirée).
const SESSION_HOURS = 48;

const COOKIE_NAME = 'billet_admin';

function getSecret() {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 16) {
    console.error(
      '\n[ERREUR] SESSION_SECRET manquant ou trop court. Renseigne une longue chaîne aléatoire dans .env.\n'
    );
    process.exit(1);
  }
  return secret;
}

/**
 * Crée un cookie de session signé (httpOnly) pour un utilisateur.
 */
function issueSession(res, user) {
  const token = jwt.sign(
    { uid: user.id, username: user.username, role: user.role },
    getSecret(),
    { expiresIn: SESSION_HOURS + 'h' }
  );
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'strict',
    secure: process.env.NODE_ENV === 'production',
    maxAge: SESSION_HOURS * 60 * 60 * 1000,
  });
}

function clearSession(res) {
  res.clearCookie(COOKIE_NAME);
}

/**
 * Middleware : bloque l'accès si la session est absente/invalide.
 * Place l'utilisateur dans req.user.
 */
async function requireAuth(req, res, next) {
  const token = req.cookies ? req.cookies[COOKIE_NAME] : null;
  if (!token) {
    return res.status(401).json({ error: 'Non authentifié' });
  }
  let payload;
  try {
    payload = jwt.verify(token, getSecret());
    if (!payload.uid) throw new Error('jeton invalide');
  } catch (_err) {
    return res.status(401).json({ error: 'Session invalide ou expirée' });
  }
  try {
    // Le compte doit toujours exister : un compte supprimé est déconnecté
    // immédiatement, et un changement de rôle s'applique sans reconnexion.
    const { rows } = await pool.query('SELECT username, role FROM users WHERE id = $1', [
      payload.uid,
    ]);
    if (rows.length === 0) {
      return res.status(401).json({ error: 'Compte supprimé' });
    }
    req.user = { id: payload.uid, username: rows[0].username, role: rows[0].role };
    return next();
  } catch (err) {
    console.error('auth:', err.message);
    return res.status(500).json({ error: 'Erreur serveur' });
  }
}

/** Middleware : organisateurs et super-administrateur (pas le protocole). */
function requireAdmin(req, res, next) {
  requireAuth(req, res, () => {
    if (req.user.role !== 'super' && req.user.role !== 'organizer') {
      return res.status(403).json({ error: 'Accès réservé aux organisateurs' });
    }
    return next();
  });
}

/** Middleware : réservé au super-administrateur. */
function requireSuper(req, res, next) {
  requireAuth(req, res, () => {
    if (req.user.role !== 'super') {
      return res.status(403).json({ error: 'Réservé au super-administrateur' });
    }
    return next();
  });
}

module.exports = { issueSession, clearSession, requireAuth, requireAdmin, requireSuper, COOKIE_NAME };
