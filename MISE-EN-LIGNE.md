# Mettre l'application en ligne 🌐

Objectif : héberger l'appli à une **adresse publique** (ex. `https://billets-syntyche-ivan.onrender.com`) pour que :
- les invités génèrent leurs billets depuis chez eux ;
- les **QR codes soient scannables le jour J** depuis n'importe quel téléphone.

> ⚠️ **À faire AVANT de distribuer les billets.** Le QR d'un billet contient l'adresse du site au moment où il est créé. Il faut donc être en ligne **avant** de générer/envoyer les billets, sinon les QR pointeront vers `localhost` et ne fonctionneront pas à l'entrée.

Tout ce qui suit utilise des offres **gratuites**. Compte ~30–45 min la première fois. Je peux t'accompagner à chaque étape.

---

## Étape 1 — La base de données (Supabase)

1. Va sur **supabase.com** → *Start your project* → crée un compte (gratuit).
2. *New project* : donne un nom, choisis une région **Europe (West)**, et définis un **mot de passe de base** (note-le).
3. Une fois le projet prêt : *Project Settings* (roue crantée) → *Database* → section **Connection string** → onglet **URI**.
4. Copie la chaîne. Elle ressemble à :
   `postgresql://postgres:[MOT-DE-PASSE]@db.xxxxx.supabase.co:5432/postgres`
   Remplace `[MOT-DE-PASSE]` par le mot de passe défini à l'étape 2. **Garde cette chaîne de côté.**

---

## Étape 2 — Mettre le code sur GitHub

1. Crée un compte sur **github.com** si besoin, puis un **nouveau dépôt privé** (ex. `billet-wedding`).
2. Depuis le dossier du projet, envoie le code (le fichier `.env` reste privé, il est déjà ignoré) :
   ```bash
   git init
   git add .
   git commit -m "Application billets de mariage"
   git branch -M main
   git remote add origin https://github.com/TON-COMPTE/billet-wedding.git
   git push -u origin main
   ```

---

## Étape 3 — Déployer l'application (Render)

1. Va sur **render.com** → crée un compte → *New* → **Web Service**.
2. Connecte ton GitHub et sélectionne le dépôt `billet-wedding`.
3. Renseigne :
   - **Build Command** : `npm install`
   - **Start Command** : `npm start`
4. **Environment Variables** (section *Environment*) — ajoute :

   | Clé | Valeur |
   |-----|--------|
   | `DATABASE_URL` | la chaîne Supabase de l'étape 1 |
   | `DATABASE_SSL` | `true` |
   | `ADMIN_PASSWORD` | un mot de passe **fort** (le tien) |
   | `SESSION_SECRET` | une longue chaîne aléatoire* |
   | `EVENT_NAME` | `Syntyche & Ivan` |
   | `EVENT_DATE` | `Samedi 12 septembre 2026` |
   | `NODE_ENV` | `production` |

   *Pour générer le secret, lance en local :
   ```bash
   node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
   ```
5. Clique **Create Web Service**. Après quelques minutes, Render te donne l'URL publique (ex. `https://billet-wedding.onrender.com`). Les tables se créent automatiquement.

---

## Étape 4 — Une fois en ligne

1. Ouvre `https://TON-URL/admin`, connecte-toi avec `ADMIN_PASSWORD`.
2. Règle les **prénoms, la date et les couleurs** dans *Réglages*.
3. **Génère les codes**, puis distribue-les aux invités : ils créeront leurs billets sur `https://TON-URL/`.
4. Le jour J, scanne les QR → la page `.../verify/...` s'ouvre → *Valider l'entrée*.

> 💤 **Bon à savoir (offre gratuite Render)** : après ~15 min sans visite, le service se met en veille et le **premier** accès suivant prend ~30 s à répondre. Pour le jour du mariage, deux options : ouvrir le site quelques minutes avant l'ouverture des portes pour le « réveiller », ou passer temporairement à l'offre payante de Render (~7 $/mois) pour éviter toute mise en veille.

---

## Alternatives

- **Railway.app** ou **Fly.io** fonctionnent pareil (repo GitHub + variables d'environnement).
- La base **Supabase** peut être remplacée par **Neon.tech** (Postgres gratuit) — même principe de `DATABASE_URL`.

Besoin d'aide sur une étape précise ? Dis-moi où tu en es, je te guide.
