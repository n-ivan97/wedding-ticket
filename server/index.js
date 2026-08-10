'use strict';

require('dotenv').config();

const path = require('path');
const express = require('express');
const cookieParser = require('cookie-parser');

const { initSchema } = require('./db');
const publicRoutes = require('./routes/public');
const adminRoutes = require('./routes/admin');

const app = express();
app.set('trust proxy', 1); // pour les en-têtes X-Forwarded-* derrière un proxy/hébergeur

app.use(express.json({ limit: '64kb' }));
app.use(cookieParser());

// En-têtes de sécurité de base (sans dépendance externe).
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});

// API
app.use('/api', publicRoutes);
app.use('/api/admin', adminRoutes);

// Fichiers statiques (front)
const publicDir = path.join(__dirname, '..', 'public');
app.use(express.static(publicDir));

// Pages spécifiques
app.get('/verify/:token', (req, res) =>
  res.sendFile(path.join(publicDir, 'verify.html'))
);
app.get('/t/:token', (req, res) =>
  res.sendFile(path.join(publicDir, 'ticket.html'))
);
app.get('/admin', (req, res) =>
  res.sendFile(path.join(publicDir, 'admin.html'))
);

const PORT = Number(process.env.PORT) || 3000;

initSchema()
  .then((kind) => {
    app.listen(PORT, () => {
      const dbLabel =
        kind === 'pglite'
          ? 'base locale embarquée (PGlite) — pour la mise en ligne, ajoute DATABASE_URL'
          : 'Postgres distant';
      console.log(`\n✓ Billet Wedding démarré : http://localhost:${PORT}`);
      console.log(`  • Base    : ${dbLabel}`);
      console.log(`  • Invités : http://localhost:${PORT}/`);
      console.log(`  • Admin   : http://localhost:${PORT}/admin\n`);
    });
  })
  .catch((err) => {
    console.error('\n[ERREUR] Impossible d’initialiser la base :', err.message);
    console.error('Vérifie DATABASE_URL / DATABASE_SSL dans .env.\n');
    process.exit(1);
  });
