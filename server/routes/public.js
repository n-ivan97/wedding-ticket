'use strict';

const express = require('express');
const rateLimit = require('express-rate-limit');
const { pool } = require('../db');
const { generateToken } = require('../util');
const { verifyUrl, qrPngBuffer, streamTicketPdf } = require('../ticket-render');
const settings = require('../settings');

const router = express.Router();

// Infos publiques de l'événement (nom / date / couleurs / filigrane).
router.get('/event', async (req, res) => {
  try {
    const s = await settings.getAll();
    res.json(settings.toPublic(s));
  } catch (err) {
    console.error('event:', err.message);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// Limite les tentatives de saisie de code (anti brute-force).
const codeLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 40,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Trop de tentatives. Réessaie dans quelques minutes.' },
});

function normalizeCode(raw) {
  return String(raw || '')
    .toUpperCase()
    .replace(/\s+/g, '')
    .replace(/[^A-Z0-9-]/g, '');
}

/**
 * Charge un code et calcule son état (restant / expiré).
 */
async function loadCodeState(client, code) {
  const { rows } = await client.query(
    `SELECT id, code, label, max_tickets, used_count, expires_at, active
       FROM codes WHERE code = $1`,
    [code]
  );
  if (rows.length === 0) return { found: false };
  const c = rows[0];
  const expiredByDate = c.expires_at && new Date(c.expires_at) < new Date();
  const remaining = Math.max(0, c.max_tickets - c.used_count);
  const usable = c.active && !expiredByDate && remaining > 0;
  return {
    found: true,
    code: c,
    remaining,
    expiredByDate,
    usable,
  };
}

// --- Vérifier un code (sans rien créer) ---
router.post('/verify-code', codeLimiter, async (req, res) => {
  const code = normalizeCode(req.body.code);
  if (!code) return res.status(400).json({ error: 'Code requis' });

  const client = await pool.connect();
  try {
    const state = await loadCodeState(client, code);
    if (!state.found) {
      return res.status(404).json({ valid: false, error: 'Code inconnu' });
    }
    return res.json({
      valid: state.usable,
      remaining: state.remaining,
      maxTickets: state.code.max_tickets,
      expiresAt: state.code.expires_at,
      label: state.code.label,
      reason: !state.usable
        ? state.expiredByDate
          ? 'Ce code a expiré.'
          : state.remaining <= 0
          ? 'Ce code a déjà généré tous ses billets.'
          : 'Ce code est désactivé.'
        : null,
    });
  } catch (err) {
    console.error('verify-code:', err.message);
    return res.status(500).json({ error: 'Erreur serveur' });
  } finally {
    client.release();
  }
});

// --- Générer des billets ---
router.post('/generate', codeLimiter, async (req, res) => {
  const code = normalizeCode(req.body.code);
  // Entrées : soit entries [{name, isCouple}], soit names [] (compat).
  let entries = [];
  if (Array.isArray(req.body.entries)) {
    entries = req.body.entries.map((e) => ({
      name: String((e && e.name) || '').trim().slice(0, 120),
      isCouple: !!(e && e.isCouple),
      blank: !!(e && e.blank),
    }));
  } else if (Array.isArray(req.body.names)) {
    entries = req.body.names.map((n) => ({
      name: String(n || '').trim().slice(0, 120),
      isCouple: false,
    }));
  }
  // Billet « nom au stylo » : nom volontairement vide, à écrire à la main.
  entries = entries
    .map((e) => (e.blank ? { ...e, name: '' } : e))
    .filter((e) => e.blank || e.name.length > 0);

  if (!code) return res.status(400).json({ error: 'Code requis' });
  if (entries.length === 0)
    return res.status(400).json({ error: 'Indique au moins un nom' });
  // Un couple pèse 2 places (quota du code et table).
  const totalWeight = entries.reduce((sum, e) => sum + (e.isCouple ? 2 : 1), 0);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Verrou de ligne : empêche deux requêtes simultanées de dépasser le max.
    const { rows } = await client.query(
      `SELECT c.id, c.code, c.label, c.max_tickets, c.used_count, c.expires_at,
              c.active, tb.name AS table_name
         FROM codes c
         LEFT JOIN tables tb ON tb.id = c.table_id
        WHERE c.code = $1 FOR UPDATE OF c`,
      [code]
    );
    if (rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Code inconnu' });
    }
    const c = rows[0];
    const expiredByDate = c.expires_at && new Date(c.expires_at) < new Date();
    const remaining = Math.max(0, c.max_tickets - c.used_count);

    if (!c.active) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Ce code est désactivé.' });
    }
    if (expiredByDate) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Ce code a expiré.' });
    }
    if (remaining <= 0) {
      await client.query('ROLLBACK');
      return res
        .status(409)
        .json({ error: 'Ce code a déjà généré tous ses billets.' });
    }
    if (totalWeight > remaining) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: `Il ne reste que ${remaining} place(s) sur ce code (un couple compte pour 2).`,
        remaining,
      });
    }

    const { rows: mx } = await client.query(
      `SELECT COALESCE(MAX(seq), 0)::int AS m FROM tickets WHERE code_id = $1`,
      [c.id]
    );
    const created = [];
    let seq = mx[0].m;
    for (const e of entries) {
      seq += 1;
      const token = generateToken();
      await client.query(
        `INSERT INTO tickets (token, code_id, guest_name, seq, is_couple, pen_name)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [token, c.id, e.name, seq, e.isCouple, !!e.blank]
      );
      created.push({ token, guest_name: e.name, seq, is_couple: e.isCouple });
    }

    await client.query(
      `UPDATE codes SET used_count = used_count + $1,
         active = CASE WHEN used_count + $1 >= max_tickets THEN FALSE ELSE active END
       WHERE id = $2`,
      [totalWeight, c.id]
    );

    await client.query('COMMIT');
    return res.json({
      tickets: created,
      remaining: remaining - totalWeight,
      label: c.label,
      tableName: c.table_name || '',
    });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('generate:', err.message);
    return res.status(500).json({ error: 'Erreur serveur' });
  } finally {
    client.release();
  }
});

// --- Charger un billet par jeton ---
async function fetchTicket(token) {
  const { rows } = await pool.query(
    `SELECT t.id, t.token, t.guest_name, t.seq, t.checked_in_at, t.is_couple,
            c.label AS code_label, c.code AS code,
            COALESCE(tt.name, ct.name) AS table_name
       FROM tickets t
       JOIN codes c ON c.id = t.code_id
       LEFT JOIN tables tt ON tt.id = t.table_id
       LEFT JOIN tables ct ON ct.id = c.table_id
      WHERE t.token = $1`,
    [token]
  );
  return rows[0] || null;
}

router.get('/ticket/:token', async (req, res) => {
  try {
    const t = await fetchTicket(req.params.token);
    if (!t) return res.status(404).json({ error: 'Billet introuvable' });
    const s = settings.toPublic(await settings.getAll());
    return res.json({
      token: t.token,
      guestName: t.guest_name,
      seq: t.seq,
      codeLabel: t.code_label,
      tableName: t.table_name || '',
      checkedIn: !!t.checked_in_at,
      isCouple: !!t.is_couple,
      eventName: s.eventName,
      eventDate: s.eventDate,
      eventVenue: s.eventVenue,
      eventTime: s.eventTime,
      watermarkUrl: s.watermarkUrl,
    });
  } catch (err) {
    console.error('ticket:', err.message);
    return res.status(500).json({ error: 'Erreur serveur' });
  }
});

router.get('/ticket/:token/qr.png', async (req, res) => {
  try {
    const t = await fetchTicket(req.params.token);
    if (!t) return res.status(404).send('Introuvable');
    const png = await qrPngBuffer(verifyUrl(req, t.token));
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.send(png);
  } catch (err) {
    console.error('qr:', err.message);
    return res.status(500).send('Erreur');
  }
});

router.get('/ticket/:token/pdf', async (req, res) => {
  try {
    const t = await fetchTicket(req.params.token);
    if (!t) return res.status(404).send('Introuvable');
    const s = settings.toPublic(await settings.getAll());
    await streamTicketPdf(res, {
      ticket: t,
      code: { label: t.code_label, tableName: t.table_name },
      qrText: verifyUrl(req, t.token),
      settings: s,
    });
  } catch (err) {
    console.error('pdf:', err.message);
    if (!res.headersSent) res.status(500).send('Erreur');
  }
});

module.exports = router;
