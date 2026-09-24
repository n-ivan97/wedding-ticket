'use strict';

const { pool } = require('./db');

const DEFAULTS = {
  event_name: 'Notre Mariage',
  event_date: '',
  event_venue: 'TAMDJA, Foyer St Albert Legrand',
  event_time: '20:00',
  color_primary: '#e07a2d',
  color_secondary: '#b58f4f',
  watermark_url: '',
  wishlist_groom_msg: 'Cadeau(x) souhaité(s) par le marié',
  wishlist_bride_msg: 'Cadeau(x) souhaité(s) par la mariée',
  wishlist_groom: '',
  wishlist_bride: '',
};

/** Découpe un texte (un cadeau par ligne) en liste nettoyée. */
function toItems(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Renvoie tous les réglages, complétés par les valeurs par défaut. */
async function getAll() {
  const { rows } = await pool.query('SELECT key, value FROM settings');
  const out = { ...DEFAULTS };
  for (const r of rows) out[r.key] = r.value;
  return out;
}

/** Met à jour un ensemble de réglages (clés autorisées uniquement). */
async function setMany(obj) {
  const allowed = Object.keys(DEFAULTS);
  for (const [k, v] of Object.entries(obj)) {
    if (!allowed.includes(k)) continue;
    await pool.query(
      `INSERT INTO settings (key, value) VALUES ($1, $2)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [k, v == null ? '' : String(v)]
    );
  }
}

/** Objet "public" prêt pour le front. */
function toPublic(s) {
  return {
    eventName: s.event_name || 'Notre Mariage',
    eventDate: s.event_date || '',
    eventVenue: s.event_venue || '',
    eventTime: s.event_time || '',
    watermarkUrl: s.watermark_url || '',
    colorPrimary: s.color_primary || DEFAULTS.color_primary,
    colorSecondary: s.color_secondary || DEFAULTS.color_secondary,
    wishlist: {
      groom: {
        message: s.wishlist_groom_msg || DEFAULTS.wishlist_groom_msg,
        items: toItems(s.wishlist_groom),
      },
      bride: {
        message: s.wishlist_bride_msg || DEFAULTS.wishlist_bride_msg,
        items: toItems(s.wishlist_bride),
      },
    },
  };
}

module.exports = { getAll, setMany, toPublic, DEFAULTS };
