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
  const os = require('os');
  const { PGlite } = await import('@electric-sql/pglite');

  // Instantané stocké DANS le dossier projet (le dossier n'est plus synchronisé
  // par OneDrive, donc plus de verrou/EPERM). On garde une sauvegarde résiliente
  // au cas où (voir persistNow).
  const snapPath = path.join(__dirname, '..', '.localdb.tar.gz');

  // Migration : on charge l'instantané le plus récent parmi les emplacements
  // connus (dossier projet + ancien emplacement %LOCALAPPDATA%), puis on
  // repart toujours du dossier projet.
  const altBase =
    process.env.BILLET_DATA_DIR ||
    process.env.LOCALAPPDATA ||
    process.env.XDG_STATE_HOME ||
    os.tmpdir();
  const altPath = path.join(altBase, 'billet-wedding', 'localdb.tar.gz');

  let source = null;
  for (const p of [snapPath, altPath]) {
    if (fs.existsSync(p) && (!source || fs.statSync(p).mtimeMs > fs.statSync(source).mtimeMs)) {
      source = p;
    }
  }

  const opts = {};
  const loaded = !!source;
  if (source) {
    opts.loadDataDir = new Blob([fs.readFileSync(source)]);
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
    try {
      fs.renameSync(tmp, snapPath); // remplacement atomique
    } catch (_e) {
      // Si le remplacement est verrouillé (sync cloud), écriture directe.
      fs.writeFileSync(snapPath, buf);
      try { fs.unlinkSync(tmp); } catch (_e2) {}
    }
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

  // Tables (plan de salle) : nom + nombre de places.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS tables (
      id         BIGSERIAL PRIMARY KEY,
      name       TEXT NOT NULL,
      seats      INTEGER NOT NULL CHECK (seats > 0),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  // Un code peut être rattaché à une table (mode groupe : réserve max_tickets).
  await pool.query(
    `ALTER TABLE codes ADD COLUMN IF NOT EXISTS table_id BIGINT
       REFERENCES tables(id) ON DELETE SET NULL;`
  );

  // Variante : un billet peut avoir sa propre table (réserve 1 place),
  // uniquement si son code n'est pas déjà rattaché à une table (mode groupe).
  await pool.query(
    `ALTER TABLE tickets ADD COLUMN IF NOT EXISTS table_id BIGINT
       REFERENCES tables(id) ON DELETE SET NULL;`
  );

  // Un billet "couple" compte pour 2 (quota du code + places à table).
  await pool.query(
    `ALTER TABLE tickets ADD COLUMN IF NOT EXISTS is_couple BOOLEAN NOT NULL DEFAULT FALSE;`
  );

  // Billet « nom au stylo » : reste marqué comme tel même après que
  // l'organisateur a renseigné le nom depuis l'admin (nom modifiable).
  await pool.query(
    `ALTER TABLE tickets ADD COLUMN IF NOT EXISTS pen_name BOOLEAN NOT NULL DEFAULT FALSE;`
  );
  // Rattrapage : les billets déjà générés sans nom sont des billets « stylo ».
  await pool.query(
    `UPDATE tickets SET pen_name = TRUE WHERE guest_name = '' AND pen_name = FALSE;`
  );

  // Compte qui a validé l'entrée (scan ou pointage manuel).
  await pool.query(
    `ALTER TABLE tickets ADD COLUMN IF NOT EXISTS checked_in_by TEXT;`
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
    wishlist_groom_msg: 'Cadeau(x) souhaité(s) par le marié',
    wishlist_bride_msg: 'Cadeau(x) souhaité(s) par la mariée',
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

  // Comptes (super-administrateur + organisateurs).
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id            BIGSERIAL PRIMARY KEY,
      username      TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role          TEXT NOT NULL DEFAULT 'organizer',
      created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  // Amorçage du super-administrateur au premier démarrage.
  const { rows: uCount } = await pool.query('SELECT COUNT(*)::int AS n FROM users');
  if (uCount[0].n === 0) {
    const { hashPassword } = require('./password');
    const superUser = (process.env.SUPER_ADMIN_USER || 'admin').trim().toLowerCase();
    const superPass =
      process.env.SUPER_ADMIN_PASSWORD || process.env.ADMIN_PASSWORD || 'mariage2026';
    await pool.query(
      `INSERT INTO users (username, password_hash, role) VALUES ($1, $2, 'super')`,
      [superUser, hashPassword(superPass)]
    );
    console.log(`  • Super-administrateur créé : identifiant « ${superUser} »`);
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
