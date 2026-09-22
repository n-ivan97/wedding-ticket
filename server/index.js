'use strict';

const { app, ready } = require('./app');

const PORT = Number(process.env.PORT) || 3000;

ready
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
  .catch(() => {
    process.exit(1);
  });
