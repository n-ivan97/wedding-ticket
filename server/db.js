'use strict';

const path = require('path');

// Driver actif (rempli par initSchema). Les routes utilisent `pool` sans
// se soucier de l'implémentation (Postgres distant OU base locale embarquée).
const driver = { impl: null, kind: null };

const pool = {
  query: (...args) => driver.impl.query(...args),
  connect: (...args) => driver.impl.connect(...args),
};

// ---- Driver 1 : Postgres distant (Supabase / Neon / ...) via `pg` ----
function createPgPool() {
  const { Pool } = require('pg');
  const useSsl = String(process.env.DATABASE_SSL || '').toLowerCase() === 'true';
  const pgPool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: useSsl ? { rejectUnauthorized: false } : false,
    max: 10,
  });
  pgPool.on('error', (err) =>
    console.error('[pg] erreur inattendue du pool:', err.message)
  );
  return pgPool;
}

// ---- Driver 2 : base locale embarquée (PGlite) — aucun serveur requis ----
// La base tourne en mémoire (Postgres compilé en WebAssembly) et son état est
// sauvegardé dans un instantané compressé qui survit aux redémarrages. On évite
// le mode "dossier vivant" de PGlite, peu fiable sur certaines versions de Node.
async function createPgliteAdapter() {
  const fs = require('fs');
  const { PGlite } = await import('@electric-sql/pglite');
  const snapPath = path.join(__dirname, '..', '.localdb.tar.gz');

  const opts = {};
  const loaded = fs.existsSync(snapPath);
  if (loaded) {
    opts.loadDataDir = new Blob([fs.readFileSync(snapPath)]);
  }
  const db = new PGlite(opts);
  await db.waitReady;

  // Sérialise toutes les opérations (PGlite = une seule connexion logique) :
  // requêtes ET sauvegardes passent par la même file pour ne jamais s'entrelacer.
  let chain = Promise.resolve();
  const enqueue = (fn) => {
    const next = chain.then(fn);
    chain = next.catch(() => {});
    return next;
  };

  // Sauvegarde différée (coalescée) après chaque écriture.
  let timer = null;
  let dirty = false;
  const isWrite = (t) => /^\s*(insert|update|delete|create|drop|alter)/i.test(t);

  async function persistNow() {
    const blob = await db.dumpDataDir('gzip');
    const buf = Buffer.from(await blob.arrayBuffer());
    const tmp = snapPath + '.tmp';
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, snapPath); // remplacement atomique
  }
  function schedulePersist() {
    dirty = true;
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      if (!dirty) return;
      dirty = false;
      enqueue(persistNow).catch((e) =>
        console.error('[pglite] sauvegarde:', e.message)
      );
    }, 300);
  }

  const run = (text, params) => {
    const p = enqueue(() => db.query(text, params || []));
    if (isWrite(text)) schedulePersist();
    return p;
  };

  // Flush garanti (attend la fin des écritures en file) puis sauvegarde.
  const flush = () => enqueue(persistNow);

  // Sauvegarde de dernière minute à l'arrêt.
  let exiting = false;
  const flushOnExit = () => {
    if (exiting) return;
    exiting = true;
    flush().catch(() => {}).finally(() => process.exit(0));
  };
  process.once('SIGINT', flushOnExit);
  process.once('SIGTERM', flushOnExit);

  return {
    loaded,
    flush,
    query: (text, params) => run(text, params),
    connect: async () => ({
      query: (text, params) => run(text, params),
      release: () => {},
    }),
  };
}

async function createDriver() {
  if (process.env.DATABASE_URL) {
    driver.kind = 'postgres';
    driver.impl = createPgPool();
  } else {
    driver.kind = 'pglite';
    driver.impl = await createPgliteAdapter();
  }
}

/**
 * Initialise le driver puis crée les tables si besoin. Idempotent.
 */
async function initSchema() {
  await createDriver();

  await pool.query(`
    CREATE TABLE IF NOT EXISTS codes (
      id            BIGSERIAL PRIMARY KEY,
      code          TEXT NOT NULL UNIQUE,
      label         TEXT,
      max_tickets   INTEGER NOT NULL CHECK (max_tickets > 0),
      used_count    INTEGER NOT NULL DEFAULT 0 CHECK (used_count >= 0),
      expires_at    TIMESTAMPTZ,
      active        BOOLEAN NOT NULL DEFAULT TRUE,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tickets (
      id            BIGSERIAL PRIMARY KEY,
      token         TEXT NOT NULL UNIQUE,
      code_id       BIGINT NOT NULL REFERENCES codes(id) ON DELETE CASCADE,
      guest_name    TEXT NOT NULL,
      seq           INTEGER NOT NULL,
      checked_in_at TIMESTAMPTZ,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pool.query(
    `CREATE INDEX IF NOT EXISTS idx_tickets_code_id ON tickets(code_id);`
  );

  // Réglages de l'événement (modifiables depuis l'espace organisateur).
  await pool.query(`
    CREATE TABLE IF NOT EXISTS settings (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL DEFAULT ''
    );
  `);

  const wmEnv = (process.env.EVENT_WATERMARK || '').trim();
  const defaults = {
    event_name: process.env.EVENT_NAME || 'Notre Mariage',
    event_date: process.env.EVENT_DATE || '',
    color_primary: '#e07a2d',
    color_secondary: '#b58f4f',
    watermark_url: wmEnv ? '/' + wmEnv.replace(/^\/+/, '') : '',
    wishlist_groom_msg: 'Ceci est la wishlist du marié',
    wishlist_bride_msg: 'Ceci est la wishlist de la mariée',
    wishlist_groom: '',
    wishlist_bride: '',
  };
  for (const [k, v] of Object.entries(defaults)) {
    await pool.query(
      `INSERT INTO settings (key, value) VALUES ($1, $2)
       ON CONFLICT (key) DO NOTHING`,
      [k, v]
    );
  }

  // Base locale : trace ce qui a été chargé et garantit un instantané valide.
  if (driver.kind === 'pglite') {
    const { rows } = await pool.query('SELECT COUNT(*)::int AS n FROM codes');
    console.log(
      `  • Instantané ${driver.impl.loaded ? 'chargé' : 'nouveau'} — ${rows[0].n} code(s) en base`
    );
    await driver.impl.flush().catch(() => {});
  }

  return driver.kind;
}

module.exports = { pool, initSchema, driver };
