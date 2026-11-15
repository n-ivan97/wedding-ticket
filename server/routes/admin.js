'use strict';

const express = require('express');
const rateLimit = require('express-rate-limit');
const { pool } = require('../db');
const { generateCode, ALLOWED_MAX } = require('../util');
const { issueSession, clearSession, requireAuth, requireAdmin, requireSuper } = require('../auth');

const ROLES = ['organizer', 'protocol'];
const { hashPassword, verifyPassword } = require('../password');
const settings = require('../settings');
const APP_VERSION = require('../../package.json').version;

const router = express.Router();

// --- Réglages de l'événement ---
router.get('/settings', requireAdmin, async (req, res) => {
  try {
    const s = await settings.getAll();
    return res.json({
      eventName: s.event_name,
      eventDate: s.event_date,
      eventVenue: s.event_venue,
      eventTime: s.event_time,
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
    if (b.eventVenue != null) update.event_venue = String(b.eventVenue).slice(0, 160);
    if (b.eventTime != null) update.event_time = String(b.eventTime).slice(0, 40);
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

// --- Connexion (identifiant + mot de passe) ---
router.post('/login', loginLimiter, async (req, res) => {
  const username = String(req.body.username || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  if (!username || !password) {
    return res.status(400).json({ error: 'Identifiant et mot de passe requis' });
  }
  try {
    const { rows } = await pool.query(
      'SELECT id, username, password_hash, role FROM users WHERE username = $1',
      [username]
    );
    const user = rows[0];
    if (!user || !verifyPassword(password, user.password_hash)) {
      return res.status(401).json({ error: 'Identifiant ou mot de passe incorrect' });
    }
    issueSession(res, user);
    return res.json({ ok: true, username: user.username, role: user.role });
  } catch (err) {
    console.error('login:', err.message);
    return res.status(500).json({ error: 'Erreur serveur' });
  }
});

router.post('/logout', (req, res) => {
  clearSession(res);
  return res.json({ ok: true });
});

router.get('/me', requireAuth, (req, res) =>
  res.json({
    username: req.user.username,
    role: req.user.role,
    appVersion: APP_VERSION,
  })
);

// --- Changer son propre mot de passe ---
router.post('/account/password', requireAuth, async (req, res) => {
  const current = String(req.body.currentPassword || '');
  const next = String(req.body.newPassword || '');
  if (next.length < 6) {
    return res.status(400).json({ error: 'Le nouveau mot de passe doit faire au moins 6 caractères.' });
  }
  try {
    const { rows } = await pool.query('SELECT password_hash FROM users WHERE id = $1', [
      req.user.id,
    ]);
    if (rows.length === 0) return res.status(404).json({ error: 'Compte introuvable' });
    if (!verifyPassword(current, rows[0].password_hash)) {
      return res.status(401).json({ error: 'Mot de passe actuel incorrect' });
    }
    await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [
      hashPassword(next),
      req.user.id,
    ]);
    return res.json({ ok: true });
  } catch (err) {
    console.error('change password:', err.message);
    return res.status(500).json({ error: 'Erreur serveur' });
  }
});

// --- Comptes organisateurs (super-administrateur uniquement) ---
router.get('/accounts', requireSuper, async (req, res) => {
  try {
    const { rows } = await pool.query(
      'SELECT id, username, role, created_at FROM users ORDER BY role DESC, created_at'
    );
    return res.json({ accounts: rows });
  } catch (err) {
    console.error('accounts list:', err.message);
    return res.status(500).json({ error: 'Erreur serveur' });
  }
});

router.post('/accounts', requireSuper, async (req, res) => {
  const username = String(req.body.username || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const role = ROLES.includes(req.body.role) ? req.body.role : 'organizer';
  if (!/^[a-z0-9_.-]{3,32}$/.test(username)) {
    return res.status(400).json({
      error: "Identifiant : 3 à 32 caractères (lettres, chiffres, . _ -).",
    });
  }
  if (password.length < 6) {
    return res.status(400).json({ error: 'Mot de passe : au moins 6 caractères.' });
  }
  try {
    const { rows } = await pool.query(
      `INSERT INTO users (username, password_hash, role) VALUES ($1, $2, $3)
       RETURNING id, username, role, created_at`,
      [username, hashPassword(password), role]
    );
    return res.json({ account: rows[0] });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'Cet identifiant existe déjà.' });
    }
    console.error('accounts create:', err.message);
    return res.status(500).json({ error: 'Erreur serveur' });
  }
});

router.post('/accounts/:id/password', requireSuper, async (req, res) => {
  const next = String(req.body.newPassword || '');
  if (next.length < 6) {
    return res.status(400).json({ error: 'Mot de passe : au moins 6 caractères.' });
  }
  try {
    const { rows } = await pool.query(
      'UPDATE users SET password_hash = $1 WHERE id = $2 RETURNING username',
      [hashPassword(next), Number(req.params.id)]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Compte introuvable' });
    return res.json({ ok: true });
  } catch (err) {
    console.error('accounts reset:', err.message);
    return res.status(500).json({ error: 'Erreur serveur' });
  }
});

// --- Modifier un compte (identifiant et/ou rôle) — pas le super-admin ---
router.post('/accounts/:id', requireSuper, async (req, res) => {
  const id = Number(req.params.id);
  const username = String(req.body.username || '').trim().toLowerCase();
  const role = req.body.role;
  if (!/^[a-z0-9_.-]{3,32}$/.test(username)) {
    return res.status(400).json({
      error: "Identifiant : 3 à 32 caractères (lettres, chiffres, . _ -).",
    });
  }
  if (!ROLES.includes(role)) return res.status(400).json({ error: 'Rôle invalide.' });
  try {
    const { rows } = await pool.query(
      `UPDATE users SET username = $2, role = $3 WHERE id = $1 AND role <> 'super'
       RETURNING id, username, role`,
      [id, username, role]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Compte introuvable ou protégé' });
    return res.json({ account: rows[0] });
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'Cet identifiant existe déjà.' });
    console.error('accounts update:', err.message);
    return res.status(500).json({ error: 'Erreur serveur' });
  }
});

router.delete('/accounts/:id', requireSuper, async (req, res) => {
  const id = Number(req.params.id);
  if (id === req.user.id) {
    return res.status(400).json({ error: 'Vous ne pouvez pas supprimer votre propre compte.' });
  }
  try {
    const { rows } = await pool.query(
      `DELETE FROM users WHERE id = $1 AND role <> 'super' RETURNING id`,
      [id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Compte introuvable ou protégé' });
    }
    return res.json({ ok: true });
  } catch (err) {
    console.error('accounts delete:', err.message);
    return res.status(500).json({ error: 'Erreur serveur' });
  }
});

// --- Créer des codes ---
router.post('/codes', requireAdmin, async (req, res) => {
  const maxTickets = Number(req.body.maxTickets);
  const quantity = Math.min(Math.max(Number(req.body.quantity) || 1, 1), 200);
  const label = String(req.body.label || '').trim().slice(0, 120) || null;
  let expiresAt = req.body.expiresAt ? new Date(req.body.expiresAt) : null;
  if (expiresAt && isNaN(expiresAt.getTime())) expiresAt = null;
  const tableId = req.body.tableId ? Number(req.body.tableId) : null;

  if (!label) {
    return res.status(400).json({ error: 'L’étiquette est obligatoire (ex : Famille Dupont).' });
  }
  if (!ALLOWED_MAX.includes(maxTickets)) {
    return res
      .status(400)
      .json({ error: `maxTickets doit être ${ALLOWED_MAX.join(', ')}.` });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Réservation de places si une table est choisie.
    if (tableId) {
      const { rows: tr } = await client.query(
        `SELECT seats,
                COALESCE((SELECT SUM(max_tickets) FROM codes WHERE table_id = $1), 0)::int AS reserved
           FROM tables WHERE id = $1 FOR UPDATE`,
        [tableId]
      );
      if (tr.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Table introuvable' });
      }
      const remaining = tr[0].seats - tr[0].reserved;
      const need = quantity * maxTickets;
      if (need > remaining) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          error: `Pas assez de places à cette table : ${remaining} restante(s) pour ${need} demandée(s).`,
          remaining,
        });
      }
    }

    const created = [];
    for (let i = 0; i < quantity; i++) {
      // Réessaie en cas de collision improbable de code.
      let inserted = null;
      for (let attempt = 0; attempt < 5 && !inserted; attempt++) {
        const code = generateCode();
        try {
          const { rows } = await client.query(
            `INSERT INTO codes (code, label, max_tickets, expires_at, table_id)
             VALUES ($1, $2, $3, $4, $5) RETURNING id, code`,
            [code, label, maxTickets, expiresAt, tableId]
          );
          inserted = rows[0];
        } catch (e) {
          if (e.code !== '23505') throw e; // 23505 = unique_violation
        }
      }
      if (inserted) created.push(inserted);
    }
    await client.query('COMMIT');
    return res.json({ created });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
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
             c.expires_at, c.active, c.created_at, c.table_id,
             tb.name AS table_name,
             COUNT(t.id) FILTER (WHERE t.checked_in_at IS NOT NULL) AS checked_in
        FROM codes c
        LEFT JOIN tickets t ON t.code_id = c.id
        LEFT JOIN tables tb ON tb.id = c.table_id
       GROUP BY c.id, tb.name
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

// --- Tables (plan de salle) ---
router.get('/tables', requireAdmin, async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT tb.id, tb.name, tb.seats,
             (
               COALESCE((SELECT SUM(max_tickets) FROM codes WHERE table_id = tb.id), 0)
               + COALESCE((SELECT SUM(CASE WHEN t.is_couple THEN 2 ELSE 1 END) FROM tickets t JOIN codes c2 ON c2.id = t.code_id
                            WHERE t.table_id = tb.id AND c2.table_id IS NULL), 0)
             )::int AS reserved,
             (tb.seats - (
               COALESCE((SELECT SUM(max_tickets) FROM codes WHERE table_id = tb.id), 0)
               + COALESCE((SELECT SUM(CASE WHEN t.is_couple THEN 2 ELSE 1 END) FROM tickets t JOIN codes c2 ON c2.id = t.code_id
                            WHERE t.table_id = tb.id AND c2.table_id IS NULL), 0)
             ))::int AS remaining
        FROM tables tb
       ORDER BY tb.name
    `);
    return res.json({ tables: rows });
  } catch (err) {
    console.error('tables list:', err.message);
    return res.status(500).json({ error: 'Erreur serveur' });
  }
});

router.post('/tables', requireAdmin, async (req, res) => {
  const name = String(req.body.name || '').trim().slice(0, 80);
  const seats = Number(req.body.seats);
  if (!name) return res.status(400).json({ error: 'Nom de table requis.' });
  if (!Number.isInteger(seats) || seats < 1 || seats > 100) {
    return res.status(400).json({ error: 'Nombre de places invalide (1 à 100).' });
  }
  try {
    const { rows } = await pool.query(
      `INSERT INTO tables (name, seats) VALUES ($1, $2) RETURNING id, name, seats`,
      [name, seats]
    );
    return res.json({ table: rows[0] });
  } catch (err) {
    console.error('tables create:', err.message);
    return res.status(500).json({ error: 'Erreur serveur' });
  }
});

// --- Appliquer un même nombre de places à toutes les tables ---
router.post('/tables-seats', requireAdmin, async (req, res) => {
  const seats = Number(req.body.seats);
  if (!Number.isInteger(seats) || seats < 1 || seats > 100) {
    return res.status(400).json({ error: 'Nombre de places invalide (1 à 100).' });
  }
  try {
    const { rows } = await pool.query(`
      SELECT tb.id, tb.name,
             (
               COALESCE((SELECT SUM(max_tickets) FROM codes WHERE table_id = tb.id), 0)
               + COALESCE((SELECT SUM(CASE WHEN t.is_couple THEN 2 ELSE 1 END) FROM tickets t JOIN codes c2 ON c2.id = t.code_id
                            WHERE t.table_id = tb.id AND c2.table_id IS NULL), 0)
             )::int AS reserved
        FROM tables tb ORDER BY tb.name`);
    const skipped = rows.filter((r) => r.reserved > seats);
    const okIds = rows.filter((r) => r.reserved <= seats).map((r) => Number(r.id));
    if (okIds.length) {
      await pool.query(`UPDATE tables SET seats = $1 WHERE id = ANY($2::bigint[])`, [seats, okIds]);
    }
    return res.json({
      updated: okIds.length,
      skipped: skipped.map((r) => ({ name: r.name, reserved: r.reserved })),
    });
  } catch (err) {
    console.error('tables seats all:', err.message);
    return res.status(500).json({ error: 'Erreur serveur' });
  }
});

router.post('/tables/:id', requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const name = String(req.body.name || '').trim().slice(0, 80);
  const seats = Number(req.body.seats);
  if (!name) return res.status(400).json({ error: 'Nom de table requis.' });
  if (!Number.isInteger(seats) || seats < 1 || seats > 100) {
    return res.status(400).json({ error: 'Nombre de places invalide (1 à 100).' });
  }
  try {
    const { rows: rr } = await pool.query(
      `SELECT COALESCE(SUM(max_tickets), 0)::int AS reserved FROM codes WHERE table_id = $1`,
      [id]
    );
    if (seats < rr[0].reserved) {
      return res.status(409).json({
        error: `Impossible : ${rr[0].reserved} place(s) déjà réservée(s) à cette table.`,
      });
    }
    const { rows } = await pool.query(
      `UPDATE tables SET name = $1, seats = $2 WHERE id = $3 RETURNING id, name, seats`,
      [name, seats, id]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Table introuvable' });
    return res.json({ table: rows[0] });
  } catch (err) {
    console.error('tables update:', err.message);
    return res.status(500).json({ error: 'Erreur serveur' });
  }
});

router.delete('/tables/:id', requireAdmin, async (req, res) => {
  try {
    const { rows } = await pool.query(
      `DELETE FROM tables WHERE id = $1 RETURNING id`,
      [Number(req.params.id)]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Introuvable' });
    return res.json({ ok: true });
  } catch (err) {
    console.error('tables delete:', err.message);
    return res.status(500).json({ error: 'Erreur serveur' });
  }
});

// Assigner (ou retirer avec tableId=null) une table à un code.
router.post('/codes/:id/table', requireAdmin, async (req, res) => {
  const codeId = Number(req.params.id);
  const tableId = req.body.tableId ? Number(req.body.tableId) : null;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: cr } = await client.query(
      `SELECT id, max_tickets FROM codes WHERE id = $1 FOR UPDATE`,
      [codeId]
    );
    if (cr.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Code introuvable' });
    }
    if (tableId) {
      // Passage en mode groupe : on retire les tables individuelles de ce code
      // (le groupe prime), puis on vérifie la capacité restante de la table.
      await client.query(`UPDATE tickets SET table_id = NULL WHERE code_id = $1`, [codeId]);
      const { rows: tr } = await client.query(
        `SELECT seats,
                (
                  COALESCE((SELECT SUM(max_tickets) FROM codes WHERE table_id = $1 AND id <> $2), 0)
                  + COALESCE((SELECT SUM(CASE WHEN t.is_couple THEN 2 ELSE 1 END) FROM tickets t JOIN codes c2 ON c2.id = t.code_id
                               WHERE t.table_id = $1 AND c2.table_id IS NULL), 0)
                )::int AS reserved
           FROM tables WHERE id = $1 FOR UPDATE`,
        [tableId, codeId]
      );
      if (tr.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Table introuvable' });
      }
      const remaining = tr[0].seats - tr[0].reserved;
      if (cr[0].max_tickets > remaining) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          error: `Pas assez de places : ${remaining} restante(s), ce code en demande ${cr[0].max_tickets}.`,
        });
      }
    }
    await client.query(`UPDATE codes SET table_id = $1 WHERE id = $2`, [tableId, codeId]);
    await client.query('COMMIT');
    return res.json({ ok: true, tableId });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('assign table:', err.message);
    return res.status(500).json({ error: 'Erreur serveur' });
  } finally {
    client.release();
  }
});

// Assigner (ou retirer) une table à un BILLET individuel (variante).
router.post('/tickets/:token/table', requireAdmin, async (req, res) => {
  const token = req.params.token;
  const tableId = req.body.tableId ? Number(req.body.tableId) : null;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: tk } = await client.query(
      `SELECT t.id, t.code_id, t.is_couple, c.table_id AS code_table_id
         FROM tickets t JOIN codes c ON c.id = t.code_id
        WHERE t.token = $1 FOR UPDATE OF t`,
      [token]
    );
    if (tk.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Billet introuvable' });
    }
    if (tk[0].code_table_id) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'Ce code est déjà placé à une table (mode groupe). Retire d’abord la table du groupe.',
      });
    }
    if (tableId) {
      const { rows: tr } = await client.query(
        `SELECT seats,
                (
                  COALESCE((SELECT SUM(max_tickets) FROM codes WHERE table_id = $1), 0)
                  + COALESCE((SELECT SUM(CASE WHEN t.is_couple THEN 2 ELSE 1 END) FROM tickets t JOIN codes c2 ON c2.id = t.code_id
                               WHERE t.table_id = $1 AND c2.table_id IS NULL AND t.id <> $2), 0)
                )::int AS reserved
           FROM tables WHERE id = $1 FOR UPDATE`,
        [tableId, tk[0].id]
      );
      if (tr.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Table introuvable' });
      }
      if (tr[0].seats - tr[0].reserved < (tk[0].is_couple ? 2 : 1)) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Cette table est complète.' });
      }
    }
    await client.query(`UPDATE tickets SET table_id = $1 WHERE id = $2`, [tableId, tk[0].id]);
    await client.query('COMMIT');
    return res.json({ ok: true, tableId });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('assign ticket table:', err.message);
    return res.status(500).json({ error: 'Erreur serveur' });
  } finally {
    client.release();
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
    const codeId = Number(req.params.id);
    const { rows: cr } = await pool.query(
      `SELECT c.table_id, tb.name AS table_name
         FROM codes c LEFT JOIN tables tb ON tb.id = c.table_id
        WHERE c.id = $1`,
      [codeId]
    );
    const { rows } = await pool.query(
      `SELECT t.token, t.guest_name, t.seq, t.checked_in_at, t.checked_in_by, t.created_at,
              t.table_id, t.is_couple, t.pen_name, tt.name AS ticket_table_name
         FROM tickets t
         LEFT JOIN tables tt ON tt.id = t.table_id
        WHERE t.code_id = $1 ORDER BY t.seq`,
      [codeId]
    );
    return res.json({
      tickets: rows,
      codeTableId: cr.length ? cr[0].table_id : null,
      codeTableName: cr.length ? cr[0].table_name : null,
    });
  } catch (err) {
    console.error('code tickets:', err.message);
    return res.status(500).json({ error: 'Erreur serveur' });
  }
});

// --- Vérifier un billet (page de scan) ---
router.get('/verify/:token', requireAuth, async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT t.token, t.guest_name, t.seq, t.checked_in_at, t.checked_in_by, t.is_couple, c.label,
              COALESCE(tt.name, ct.name) AS table_name
         FROM tickets t
         JOIN codes c ON c.id = t.code_id
         LEFT JOIN tables tt ON tt.id = t.table_id
         LEFT JOIN tables ct ON ct.id = c.table_id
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
router.post('/verify/:token/checkin', requireAuth, async (req, res) => {
  try {
    const { rows } = await pool.query(
      `UPDATE tickets SET checked_in_at = NOW(), checked_in_by = $2
        WHERE token = $1 AND checked_in_at IS NULL
        RETURNING token, guest_name, checked_in_at, checked_in_by`,
      [req.params.token, req.user.username]
    );
    if (rows.length === 0) {
      // Soit déjà validé, soit inexistant.
      const { rows: existing } = await pool.query(
        `SELECT guest_name, checked_in_at, checked_in_by FROM tickets WHERE token = $1`,
        [req.params.token]
      );
      if (existing.length === 0)
        return res.status(404).json({ error: 'Billet introuvable' });
      return res.status(409).json({
        error: 'Billet déjà validé',
        alreadyCheckedIn: true,
        checkedInAt: existing[0].checked_in_at,
        checkedInBy: existing[0].checked_in_by,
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
router.post('/tickets/:token/presence', requireAuth, async (req, res) => {
  const present = !!req.body.present;
  try {
    const { rows } = await pool.query(
      `UPDATE tickets
          SET checked_in_by = CASE WHEN $2 THEN COALESCE(checked_in_by, CASE WHEN checked_in_at IS NULL THEN $3 END) ELSE NULL END,
              checked_in_at = CASE WHEN $2 THEN COALESCE(checked_in_at, NOW()) ELSE NULL END
        WHERE token = $1
        RETURNING token, guest_name, checked_in_at, checked_in_by`,
      [req.params.token, present, req.user.username]
    );
    if (rows.length === 0)
      return res.status(404).json({ error: 'Billet introuvable' });
    return res.json({ ok: true, ...rows[0] });
  } catch (err) {
    console.error('presence:', err.message);
    return res.status(500).json({ error: 'Erreur serveur' });
  }
});

// --- Renseigner / modifier le nom d'un billet « nom au stylo » ---
// Seuls les billets générés avec l'option « nom au stylo » sont modifiables.
// Nom vide = le billet redevient un billet à compléter à la main.
router.post('/tickets/:token/name', requireAdmin, async (req, res) => {
  const name = String((req.body && req.body.name) || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  try {
    const { rows } = await pool.query(
      `SELECT pen_name FROM tickets WHERE token = $1`,
      [req.params.token]
    );
    if (rows.length === 0)
      return res.status(404).json({ error: 'Billet introuvable' });
    if (!rows[0].pen_name)
      return res.status(409).json({
        error: 'Seuls les billets « nom au stylo » peuvent être renommés.',
      });
    const { rows: up } = await pool.query(
      `UPDATE tickets SET guest_name = $2 WHERE token = $1
        RETURNING token, guest_name`,
      [req.params.token, name]
    );
    return res.json({ ok: true, ...up[0] });
  } catch (err) {
    console.error('ticket name:', err.message);
    return res.status(500).json({ error: 'Erreur serveur' });
  }
});

// --- Marquer / annuler "couple" sur un billet (un couple = 2 places) ---
router.post('/tickets/:token/couple', requireAdmin, async (req, res) => {
  const makeCouple = !!req.body.isCouple;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: tk } = await client.query(
      `SELECT t.id, t.code_id, t.is_couple, t.table_id,
              c.table_id AS code_table_id, c.max_tickets
         FROM tickets t JOIN codes c ON c.id = t.code_id
        WHERE t.token = $1 FOR UPDATE OF t`,
      [req.params.token]
    );
    if (tk.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Billet introuvable' });
    }
    const t = tk[0];
    if (!!t.is_couple === makeCouple) {
      await client.query('ROLLBACK');
      return res.json({ ok: true, isCouple: makeCouple });
    }

    if (makeCouple) {
      // Quota du code : used_count (en poids) ne doit pas dépasser max_tickets.
      const { rows: q } = await client.query(
        `SELECT COALESCE(SUM(CASE WHEN is_couple THEN 2 ELSE 1 END),0)::int AS used
           FROM tickets WHERE code_id = $1`,
        [t.code_id]
      );
      if (q[0].used + 1 > t.max_tickets) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          error: `Quota du code atteint : passer ce billet en couple dépasserait ${t.max_tickets} place(s).`,
        });
      }
      // Si le billet est placé individuellement à une table, vérifier +1 place.
      if (!t.code_table_id && t.table_id) {
        const { rows: tr } = await client.query(
          `SELECT seats,
                  (
                    COALESCE((SELECT SUM(max_tickets) FROM codes WHERE table_id = $1), 0)
                    + COALESCE((SELECT SUM(CASE WHEN t.is_couple THEN 2 ELSE 1 END)
                                  FROM tickets t JOIN codes c2 ON c2.id = t.code_id
                                 WHERE t.table_id = $1 AND c2.table_id IS NULL), 0)
                  )::int AS reserved
             FROM tables WHERE id = $1 FOR UPDATE`,
          [t.table_id]
        );
        if (tr.length && tr[0].seats - tr[0].reserved < 1) {
          await client.query('ROLLBACK');
          return res.status(409).json({
            error: 'La table de ce billet est pleine : impossible de le passer en couple (2 places).',
          });
        }
      }
    }

    await client.query(`UPDATE tickets SET is_couple = $2 WHERE id = $1`, [t.id, makeCouple]);
    await client.query(
      `UPDATE codes c SET used_count = sub.cnt,
         active = CASE
           WHEN sub.cnt < c.max_tickets AND (c.expires_at IS NULL OR c.expires_at > NOW())
           THEN TRUE ELSE c.active END
       FROM (SELECT COALESCE(SUM(CASE WHEN is_couple THEN 2 ELSE 1 END),0)::int AS cnt
               FROM tickets WHERE code_id = $1) sub
      WHERE c.id = $1`,
      [t.code_id]
    );
    await client.query('COMMIT');
    return res.json({ ok: true, isCouple: makeCouple });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('couple toggle:', err.message);
    return res.status(500).json({ error: 'Erreur serveur' });
  } finally {
    client.release();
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
         FROM (SELECT COALESCE(SUM(CASE WHEN is_couple THEN 2 ELSE 1 END),0)::int AS cnt FROM tickets WHERE code_id = $1) sub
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

// --- Modifier l'étiquette d'un code (les billets déjà générés la récupèrent) ---
router.post('/codes/:id/label', requireAdmin, async (req, res) => {
  const label = String(req.body.label || '').trim().slice(0, 120);
  if (!label) return res.status(400).json({ error: 'L’étiquette est obligatoire.' });
  try {
    const { rows } = await pool.query(
      `UPDATE codes SET label = $2 WHERE id = $1 RETURNING id, label`,
      [Number(req.params.id), label]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Code introuvable' });
    return res.json({ ok: true, ...rows[0] });
  } catch (err) {
    console.error('code label:', err.message);
    return res.status(500).json({ error: 'Erreur serveur' });
  }
});

// --- Présence : billets regroupés par table (pour le protocole) ---
router.get('/presence', requireAuth, async (req, res) => {
  try {
    const { rows: tables } = await pool.query(
      `SELECT id, name, seats FROM tables ORDER BY name`
    );
    const { rows: tickets } = await pool.query(
      `SELECT t.token, t.guest_name, t.seq, t.is_couple, t.checked_in_at, t.checked_in_by,
              c.label, COALESCE(t.table_id, c.table_id) AS table_id
         FROM tickets t
         JOIN codes c ON c.id = t.code_id
        ORDER BY c.label NULLS LAST, t.guest_name, t.seq`
    );
    const byTable = new Map(tables.map((tb) => [tb.id, { ...tb, tickets: [] }]));
    const noTable = { id: null, name: 'Sans table', seats: null, tickets: [] };
    for (const t of tickets) {
      const tgt = (t.table_id != null && byTable.get(t.table_id)) || noTable;
      tgt.tickets.push({
        token: t.token,
        guestName: t.guest_name,
        seq: t.seq,
        isCouple: !!t.is_couple,
        label: t.label || '',
        present: !!t.checked_in_at,
        checkedInAt: t.checked_in_at,
        checkedInBy: t.checked_in_by || '',
      });
    }
    const out = Array.from(byTable.values());
    if (noTable.tickets.length) out.push(noTable);
    return res.json({ tables: out });
  } catch (err) {
    console.error('presence list:', err.message);
    return res.status(500).json({ error: 'Erreur serveur' });
  }
});

module.exports = router;
