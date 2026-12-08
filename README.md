# AJIR Cameroun 2027 — Plateforme Cloudflare Workers & D1

Plateforme officielle et billetterie de la Conférence inaugurale **AJIR Cameroun** (*Alliance des Jeunes Investisseurs pour la Renaissance africaine*), prévue le **27 février 2027** au Krystal Palace, Douala (capacité stricte : 400 participants).

## Pile technique

- **Runtime** : Cloudflare Workers (Hono, Web Crypto PBKDF2/HMAC/TOTP, Assets statiques)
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

## Déploiement Cloudflare Workers & D1

1. Créer la base D1 : `npx wrangler d1 create ajir-cameroun-db` et renseigner `database_id` dans `wrangler.jsonc`.
2. Appliquer les migrations en production : `npx wrangler d1 migrations apply ajir-cameroun-db --remote`.
3. Définir les secrets (`SESSION_SECRET`, `QR_SIGNING_SECRET`, `CINETPAY_*`, `GROQ_API_KEY`, `RESEND_API_KEY`/`BREVO_API_KEY`) via `npx wrangler secret put <NOM>` ou le tableau de bord Cloudflare.
4. Connecter ce dépôt GitHub dans **Cloudflare Dashboard → Workers & Pages** (Build command : `npm run build`, Deploy command : `npx wrangler deploy`) ou lancer `npm run deploy`.

## Comptes initiaux (environnement local de développement)

Les mots de passe ci-dessous correspondent aux empreintes PBKDF2-SHA256 (100 000 itérations) insérées par `migrations/0002_seed.sql`. Changez-les impérativement avant toute mise en production.

| Utilisateur | Rôle | Mot de passe dev | Accès |
| :--- | :--- | :--- | :--- |
| `elizabeth` | `FINANCE_ADMIN` (Pôle 2) | `AjirFinance2027!` | Back-office complet, actions finance, scanner QR |
| `armel` | `TECH_ADMIN` (Pôle 6) | `AjirTech2027!` | Back-office supervision, config, scanner QR |
| `accueil` | `CHECKIN_OPERATOR` | `AjirScan2027!` | Scanner QR Jour J (`/checkin/`) uniquement |
