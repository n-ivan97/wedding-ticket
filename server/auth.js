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
 * Crée un cookie de session admin signé (httpOnly).
 */
function issueSession(res) {
  const token = jwt.sign({ role: 'admin' }, getSecret(), { expiresIn: '12h' });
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
 * Middleware : bloque l'accès si la session admin est absente/invalide.
 */
function requireAdmin(req, res, next) {
  const token = req.cookies ? req.cookies[COOKIE_NAME] : null;
  if (!token) {
    return res.status(401).json({ error: 'Non authentifié' });
  }
  try {
    const payload = jwt.verify(token, getSecret());
    if (payload.role !== 'admin') throw new Error('rôle invalide');
    req.admin = true;
    return next();
  } catch (_err) {
    return res.status(401).json({ error: 'Session invalide ou expirée' });
  }
}

module.exports = { issueSession, clearSession, requireAdmin, COOKIE_NAME };
