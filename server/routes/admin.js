'use strict';

const crypto = require('crypto');
const express = require('express');
const rateLimit = require('express-rate-limit');
const { pool } = require('../db');
const { generateCode, ALLOWED_MAX } = require('../util');
const { issueSession, clearSession, requireAdmin } = require('../auth');
const settings = require('../settings');

const router = express.Router();

// --- Réglages de l'événement ---
router.get('/settings', requireAdmin, async (req, res) => {
  try {
    const s = await settings.getAll();
    return res.json({
      eventName: s.event_name,
      eventDate: s.event_date,
      colorPrimary: s.color_primary,
      colorSecondary: s.color_secondary,
      watermarkUrl: s.watermark_url,
      wishlistGroomMsg: s.wishlist_groom_msg,
      wishlistBrideMsg: s.wishlist_bride_msg,
      wishlistGroom: s.wishlist_groom,
      wishlistBride: s.wishlist_bride,
    });
  } catch (err) {
    console.error('get settings:', err.message);
    return res.status(500).json({ error: 'Erreur serveur' });
  }
});

router.post('/settings', requireAdmin, async (req, res) => {
  try {
    const b = req.body || {};
    const update = {};
    if (b.eventName != null) update.event_name = String(b.eventName).slice(0, 120);
    if (b.eventDate != null) update.event_date = String(b.eventDate).slice(0, 120);
    const hex = (v) => (/^#[0-9a-fA-F]{6}$/.test(String(v)) ? String(v) : null);
    if (b.colorPrimary != null && hex(b.colorPrimary)) update.color_primary = hex(b.colorPrimary);
    if (b.colorSecondary != null && hex(b.colorSecondary)) update.color_secondary = hex(b.colorSecondary);
    if (b.wishlistGroomMsg != null) update.wishlist_groom_msg = String(b.wishlistGroomMsg).slice(0, 160);
    if (b.wishlistBrideMsg != null) update.wishlist_bride_msg = String(b.wishlistBrideMsg).slice(0, 160);
    if (b.wishlistGroom != null) update.wishlist_groom = String(b.wishlistGroom).slice(0, 4000);
    if (b.wishlistBride != null) update.wishlist_bride = String(b.wishlistBride).slice(0, 4000);
    await settings.setMany(update);
    const s = await settings.getAll();
    return res.json(settings.toPublic(s));
  } catch (err) {
    console.error('save settings:', err.message);
    return res.status(500).json({ error: 'Erreur serveur' });
  }
});

const loginLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Trop de tentatives de connexion. Réessaie plus tard.' },
});

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

// --- Connexion ---
router.post('/login', loginLimiter, (req, res) => {
  const expected = process.env.ADMIN_PASSWORD || '';
  if (!expected) {
    return res.status(500).json({ error: 'ADMIN_PASSWORD non configuré' });
  }
  if (!safeEqual(req.body.password, expected)) {
    return res.status(401).json({ error: 'Mot de passe incorrect' });
  }
  issueSession(res);
  return res.json({ ok: true });
});

router.post('/logout', (req, res) => {
  clearSession(res);
  return res.json({ ok: true });
});

router.get('/me', requireAdmin, (req, res) => res.json({ admin: true }));

// --- Créer des codes ---
router.post('/codes', requireAdmin, async (req, res) => {
  const maxTickets = Number(req.body.maxTickets);
  const quantity = Math.min(Math.max(Number(req.body.quantity) || 1, 1), 200);
  const label = String(req.body.label || '').trim().slice(0, 120) || null;
  let expiresAt = req.body.expiresAt ? new Date(req.body.expiresAt) : null;
  if (expiresAt && isNaN(expiresAt.getTime())) expiresAt = null;

  if (!ALLOWED_MAX.includes(maxTickets)) {
    return res
      .status(400)
      .json({ error: `maxTickets doit être ${ALLOWED_MAX.join(', ')}.` });
  }

  const client = await pool.connect();
  try {
    const created = [];
    for (let i = 0; i < quantity; i++) {
      // Réessaie en cas de collision improbable de code.
      let inserted = null;
      for (let attempt = 0; attempt < 5 && !inserted; attempt++) {
        const code = generateCode();
        try {
          const { rows } = await client.query(
            `INSERT INTO codes (code, label, max_tickets, expires_at)
             VALUES ($1, $2, $3, $4) RETURNING id, code`,
            [code, label, maxTickets, expiresAt]
          );
          inserted = rows[0];
        } catch (e) {
          if (e.code !== '23505') throw e; // 23505 = unique_violation
        }
      }
      if (inserted) created.push(inserted);
    }
    return res.json({ created });
  } catch (err) {
    console.error('create codes:', err.message);
    return res.status(500).json({ error: 'Erreur serveur' });
  } finally {
    client.release();
  }
});

// --- Lister les codes + stats ---
router.get('/codes', requireAdmin, async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT c.id, c.code, c.label, c.max_tickets, c.used_count,
             c.expires_at, c.active, c.created_at,
             COUNT(t.id) FILTER (WHERE t.checked_in_at IS NOT NULL) AS checked_in
        FROM codes c
        LEFT JOIN tickets t ON t.code_id = c.id
       GROUP BY c.id
       ORDER BY c.created_at DESC
    `);
    return res.json({ codes: rows });
  } catch (err) {
    console.error('list codes:', err.message);
    return res.status(500).json({ error: 'Erreur serveur' });
  }
});

// --- Statistiques globales (le fameux "total des billets générés") ---
router.get('/stats', requireAdmin, async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT
        (SELECT COUNT(*) FROM codes)                                   AS total_codes,
        (SELECT COUNT(*) FROM codes WHERE active)                      AS codes_actifs,
        (SELECT COALESCE(SUM(max_tickets),0) FROM codes)               AS capacite_totale,
        (SELECT COUNT(*) FROM tickets)                                 AS billets_generes,
        (SELECT COUNT(*) FROM tickets WHERE checked_in_at IS NOT NULL) AS billets_valides
    `);
    return res.json(rows[0]);
  } catch (err) {
    console.error('stats:', err.message);
    return res.status(500).json({ error: 'Erreur serveur' });
  }
});

// --- Activer / désactiver un code ---
router.post('/codes/:id/toggle', requireAdmin, async (req, res) => {
  try {
    const { rows } = await pool.query(
      `UPDATE codes SET active = NOT active WHERE id = $1 RETURNING id, active`,
      [Number(req.params.id)]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Introuvable' });
    return res.json(rows[0]);
  } catch (err) {
    console.error('toggle:', err.message);
    return res.status(500).json({ error: 'Erreur serveur' });
  }
});

// --- Détail des billets d'un code ---
router.get('/codes/:id/tickets', requireAdmin, async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT token, guest_name, seq, checked_in_at, created_at
         FROM tickets WHERE code_id = $1 ORDER BY seq`,
      [Number(req.params.id)]
    );
    return res.json({ tickets: rows });
  } catch (err) {
    console.error('code tickets:', err.message);
    return res.status(500).json({ error: 'Erreur serveur' });
  }
});

// --- Vérifier un billet (page de scan) ---
router.get('/verify/:token', requireAdmin, async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT t.token, t.guest_name, t.seq, t.checked_in_at, c.label
         FROM tickets t JOIN codes c ON c.id = t.code_id
        WHERE t.token = $1`,
      [req.params.token]
    );
    if (rows.length === 0)
      return res.status(404).json({ error: 'Billet introuvable' });
    return res.json(rows[0]);
  } catch (err) {
    console.error('admin verify:', err.message);
    return res.status(500).json({ error: 'Erreur serveur' });
  }
});

// --- Valider l'entrée (check-in) ---
router.post('/verify/:token/checkin', requireAdmin, async (req, res) => {
  try {
    const { rows } = await pool.query(
      `UPDATE tickets SET checked_in_at = NOW()
        WHERE token = $1 AND checked_in_at IS NULL
        RETURNING token, guest_name, checked_in_at`,
      [req.params.token]
    );
    if (rows.length === 0) {
      // Soit déjà validé, soit inexistant.
      const { rows: existing } = await pool.query(
        `SELECT guest_name, checked_in_at FROM tickets WHERE token = $1`,
        [req.params.token]
      );
      if (existing.length === 0)
        return res.status(404).json({ error: 'Billet introuvable' });
      return res.status(409).json({
        error: 'Billet déjà validé',
        alreadyCheckedIn: true,
        checkedInAt: existing[0].checked_in_at,
        guestName: existing[0].guest_name,
      });
    }
    return res.json({ ok: true, ...rows[0] });
  } catch (err) {
    console.error('checkin:', err.message);
    return res.status(500).json({ error: 'Erreur serveur' });
  }
});

// --- Marquer / annuler une présence (check-in manuel par nom) ---
router.post('/tickets/:token/presence', requireAdmin, async (req, res) => {
  const present = !!req.body.present;
  try {
    const { rows } = await pool.query(
      `UPDATE tickets
          SET checked_in_at = CASE WHEN $2 THEN COALESCE(checked_in_at, NOW()) ELSE NULL END
        WHERE token = $1
        RETURNING token, guest_name, checked_in_at`,
      [req.params.token, present]
    );
    if (rows.length === 0)
      return res.status(404).json({ error: 'Billet introuvable' });
    return res.json({ ok: true, ...rows[0] });
  } catch (err) {
    console.error('presence:', err.message);
    return res.status(500).json({ error: 'Erreur serveur' });
  }
});

// --- Supprimer un billet (libère une place sur le code) ---
router.delete('/tickets/:token', requireAdmin, async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `DELETE FROM tickets WHERE token = $1 RETURNING code_id`,
      [req.params.token]
    );
    if (rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Billet introuvable' });
    }
    const codeId = rows[0].code_id;
    // Recalcule le compteur et réactive le code s'il n'est plus plein/expiré.
    await client.query(
      `UPDATE codes c
          SET used_count = sub.cnt,
              active = CASE
                WHEN sub.cnt < c.max_tickets
                     AND (c.expires_at IS NULL OR c.expires_at > NOW())
                THEN TRUE ELSE c.active END
         FROM (SELECT COUNT(*)::int AS cnt FROM tickets WHERE code_id = $1) sub
        WHERE c.id = $1`,
      [codeId]
    );
    await client.query('COMMIT');
    return res.json({ ok: true });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('delete ticket:', err.message);
    return res.status(500).json({ error: 'Erreur serveur' });
  } finally {
    client.release();
  }
});

// --- Supprimer un code (et tous ses billets) ---
router.delete('/codes/:id', requireAdmin, async (req, res) => {
  try {
    const { rows } = await pool.query(
      `DELETE FROM codes WHERE id = $1 RETURNING id`,
      [Number(req.params.id)]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Introuvable' });
    return res.json({ ok: true });
  } catch (err) {
    console.error('delete code:', err.message);
    return res.status(500).json({ error: 'Erreur serveur' });
  }
});

module.exports = router;
