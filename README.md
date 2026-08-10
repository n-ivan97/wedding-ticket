# Billet Wedding 💍🎟️

Application web sécurisée pour générer les billets d'un mariage à partir de **codes d'invitation**.

- L'organisateur crée des **codes**. Chaque code a une **capacité max** (2, 4, 8, 10 ou 20 billets) et peut avoir une **date d'expiration**.
- Un code expire **soit** quand tous ses billets sont générés, **soit** à la date limite.
- L'invité saisit son code, entre son/ses nom(s) et obtient ses **billets** : **QR code unique**, **téléchargement PDF** et **version imprimable**.
- L'organisateur dispose d'un **tableau de bord protégé** : total des billets générés, détail par code, activation/désactivation, et **validation des entrées** (check-in en scannant le QR).

## 🔐 Sécurité (le point clé)

Les invités ne touchent **jamais** à la base de données. Seul le **serveur** détient la connexion Postgres (via `DATABASE_URL` dans `.env`, jamais exposé au navigateur). Le serveur valide chaque opération :

- transactions avec **verrou de ligne** (`FOR UPDATE`) → impossible de dépasser le max, même en cas de clics simultanés ;
- **jetons de billet** aléatoires non devinables (QR) ;
- espace admin protégé par **mot de passe** + session **cookie httpOnly signée** ;
- **rate-limiting** sur la saisie des codes et la connexion admin ;
- en-têtes de sécurité HTTP de base.

## 🚀 Installation

1. **Node.js 18+** requis. Installe les dépendances :
   ```bash
   npm install
   ```

2. **Base Postgres (Supabase)** — crée un projet gratuit sur supabase.com, puis récupère la chaîne de connexion :
   `Project Settings → Database → Connection string → URI`.

3. **Configuration** — copie `.env.example` en `.env` et remplis les valeurs :
   ```bash
   cp .env.example .env
   ```
   - `DATABASE_URL` : la chaîne de connexion Postgres/Supabase.
   - `DATABASE_SSL=true` pour Supabase.
   - `ADMIN_PASSWORD` : ton mot de passe organisateur.
   - `SESSION_SECRET` : une longue chaîne aléatoire. Génère-la avec :
     ```bash
     node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
     ```
   - `EVENT_NAME`, `EVENT_DATE` : ce qui s'affiche sur les billets.

4. **Démarrage** :
   ```bash
   npm start
   ```
   Les tables sont créées automatiquement au premier lancement.

## 🧭 Utilisation

- **Invités** : `http://localhost:3000/`
- **Organisateur** : `http://localhost:3000/admin`
- **Contrôle à l'entrée** : scanner le QR d'un billet ouvre `…/verify/<jeton>` ; connecté en organisateur, tu peux **valider l'entrée** (un billet ne peut être validé qu'une seule fois).

## ☁️ Mise en ligne

Déploie sur n'importe quel hébergeur Node (Render, Railway, Fly.io, un VPS…). Définis les mêmes variables d'environnement que dans `.env`. L'app écoute sur `PORT`.

> Ne commite jamais le fichier `.env` (déjà ignoré par `.gitignore`).

## 🗂️ Structure

```
server/
  index.js            point d'entrée Express
  db.js               pool Postgres + création des tables
  auth.js             session admin (JWT cookie httpOnly)
  util.js             génération des codes / jetons
  ticket-render.js    QR (PNG) + billet PDF
  routes/public.js    API invités (vérifier code, générer, billet, QR, PDF)
  routes/admin.js     API admin (login, codes, stats, check-in)
public/
  index.html / app.js         site invités
  ticket.html / ticket.js     affichage d'un billet
  verify.html                 contrôle d'entrée (scan)
  admin.html / admin.js       tableau de bord organisateur
  styles.css
```
