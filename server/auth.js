'use strict';

const jwt = require('jsonwebtoken');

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
    { expiresIn: '12h' }
  );
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'strict',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 12 * 60 * 60 * 1000,
  });
}

function clearSession(res) {
  res.clearCookie(COOKIE_NAME);
}

/**
 * Middleware : bloque l'accès si la session est absente/invalide.
 * Place l'utilisateur dans req.user.
 */
function requireAdmin(req, res, next) {
  const token = req.cookies ? req.cookies[COOKIE_NAME] : null;
  if (!token) {
    return res.status(401).json({ error: 'Non authentifié' });
  }
  try {
    const payload = jwt.verify(token, getSecret());
    if (!payload.uid) throw new Error('jeton invalide');
    req.user = { id: payload.uid, username: payload.username, role: payload.role };
    return next();
  } catch (_err) {
    return res.status(401).json({ error: 'Session invalide ou expirée' });
  }
}

/** Middleware : réservé au super-administrateur. */
function requireSuper(req, res, next) {
  requireAdmin(req, res, () => {
    if (req.user.role !== 'super') {
      return res.status(403).json({ error: 'Réservé au super-administrateur' });
    }
    return next();
  });
}

module.exports = { issueSession, clearSession, requireAdmin, requireSuper, COOKIE_NAME };
