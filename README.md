# AJIR Cameroun 2027 — Plateforme Cloudflare Workers & D1

Plateforme officielle et billetterie de la Conférence inaugurale **AJIR Cameroun** (*Alliance des Jeunes Investisseurs pour la Renaissance africaine*), prévue le **27 février 2027** au Krystal Palace, Douala (capacité stricte : 400 participants), ainsi que le formulaire officiel d'adhésion au mouvement AJIR (`/rejoindre/`).

## Pile technique

- **Runtime** : Cloudflare Workers (Hono, Web Crypto PBKDF2/HMAC/TOTP, Assets statiques, nonces CSP par requête)
- **Base de données** : Cloudflare D1 (SQLite avec triggers stricts d'intégrité des quotas et gouvernance)
- **Documents & QR** : `pdf-lib` + `@pdf-lib/fontkit` (`Lora` & `Source Sans 3`), `qrcode`, `fflate`
- **Tests** : Vitest + `@cloudflare/vitest-plugin` (Miniflare / workerd)

## Commandes principales

```bash
npm install
npm run build
npm run db:migrate:local
npm run types
npm run typecheck
npm run test
npm run dev
npm run deploy:dry
```

## Développement local (`.dev.vars`)

Copiez `.dev.vars.example` vers `.dev.vars` (fichier ignoré par Git) et définissez trois secrets locaux aléatoires **distincts** d'au moins 32 caractères (`SESSION_SECRET`, `QR_SIGNING_SECRET`, `DOWNLOAD_SIGNING_SECRET`), ainsi que `ENVIRONMENT=development` et `CINETPAY_SANDBOX_SIMULATOR=true` uniquement en local.

Provisionner un administrateur local :

```bash
node scripts/provision-user.mjs --username admin --role FINANCE_ADMIN --first-name "Prénom" --last-name "Nom" --email "finance@ajir-cameroun.com" --local
```

## Déploiement Cloudflare Workers & D1 (Production)

Par défaut, `wrangler.jsonc` impose un comportement sécurisé (*fail-closed*) : `ENVIRONMENT="production"`, `CINETPAY_SANDBOX_SIMULATOR="false"` et `REQUIRE_ADMIN_2FA="true"`.

1. Créer la base D1 : `npx wrangler d1 create ajir-cameroun-db` et renseigner `database_id` dans `wrangler.jsonc`.
2. Appliquer les migrations en production : `npx wrangler d1 migrations apply ajir-cameroun-db --remote`.
3. Poser obligatoirement **trois secrets cryptographiques distincts (>= 32 caractères, 256 bits recommandés)** ainsi que les clés applicatives via `npx wrangler secret put <NOM>` :
   - `SESSION_SECRET`
   - `QR_SIGNING_SECRET`
   - `DOWNLOAD_SIGNING_SECRET`
   - `CINETPAY_API_KEY`, `CINETPAY_API_PASSWORD`, `CINETPAY_SITE_ID`, `CINETPAY_SECRET_KEY`
   - `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`
   - `GROQ_API_KEY`, `RESEND_API_KEY` / `BREVO_API_KEY`
4. Provisionner les comptes Back-Office et Opérateurs Accueil (mots de passe aléatoires générés à la volée, jamais stockés en clair) :
   ```bash
   node scripts/provision-user.mjs --username elizabeth --role FINANCE_ADMIN --first-name "Élizabeth" --last-name "Bineli" --email "finance@ajir-cameroun.com" --remote
   node scripts/provision-user.mjs --username armel --role TECH_ADMIN --first-name "Armel" --last-name "Pôle Technique" --email "tech@ajir-cameroun.com" --remote
   node scripts/provision-user.mjs --username accueil --role CHECKIN_OPERATOR --first-name "Équipe" --last-name "Accueil" --email "accueil@ajir-cameroun.com" --remote
   ```
   Pour renouveler un mot de passe et révoquer toutes les sessions actives :
   ```bash
   node scripts/provision-user.mjs --username elizabeth --rotate --remote
   ```
5. Enrôler la double authentification **TOTP 2FA** (`REQUIRE_ADMIN_2FA="true"`) dès la première connexion des comptes administrateurs (`FINANCE_ADMIN` / `TECH_ADMIN`) sur `/backoffice/2fa/`.
6. Déployer : `npm run build && npx wrangler deploy`.
