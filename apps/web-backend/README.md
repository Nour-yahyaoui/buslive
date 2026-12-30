# BusLive — Backend web (NestJS + Prisma + Neon)

Port du backend pour le web, adapté à un déploiement serverless sur **Vercel**
avec **Neon** (PostgreSQL standard, sans PostGIS ni Socket.io). Le « temps réel »
est obtenu par rafraîchissement REST : les positions sont stockées en base à
chaque requête, aucune mémoire persistante n'est supposée entre deux appels.

## Développement local

```bash
cp apps/web-backend/.env.example apps/web-backend/.env
# Renseigner DATABASE_URL (Neon) et JWT_ACCESS_SECRET (>= 32 caractères)
pnpm build:shared
pnpm --filter @buslive/web-backend prisma:generate
pnpm --filter @buslive/web-backend prisma:push
pnpm --filter @buslive/web-backend db:seed
pnpm dev:web-backend
```

API disponible sur `http://localhost:3000/api/v1` :

| Route                                                                                                                                 | Description                                        |
| ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `GET /api/v1/health`, `GET /api/v1/health/live`                                                                                       | Santé de l'API et de la base                       |
| `POST /api/v1/auth/login\|refresh\|logout\|logout-all`, `POST /api/v1/auth/me`                                                        | Authentification JWT + refresh opaque              |
| `GET /api/v1/users/me`, `PATCH /api/v1/users/me`, `POST /api/v1/users/me/password`                                                    | Profil                                             |
| `GET /api/v1/network/governorates\|lines\|stops`, `GET /api/v1/network/lines/:id`, `GET /api/v1/network/directions/:id/trips`         | Réseau et horaires                                 |
| `POST /api/v1/live/sessions`, `POST /api/v1/live/sessions/positions`, `DELETE /api/v1/live/sessions/:id`, `GET /api/v1/live/sessions` | Partage de position (connecté)                     |
| `GET /api/v1/live/share/:token`, `GET /api/v1/live/lines/:id/vehicles`                                                                | Lecture publique (bus en direct + lien de partage) |
| `GET /api/v1/reports`, `POST /api/v1/reports`, `POST /api/v1/reports/vote`                                                            | Signalements et votes pondérés                     |

Comptes de démonstration créés par le seed : `demo@buslive.app` (ADMIN) et
`user@buslive.app` (USER), mot de passe `Demo1234`.

## Déploiement Vercel

- **Root Directory** : `apps/web-backend`
- **Framework Preset** : NestJS (détecté automatiquement). Vercel compile
  `src/main.ts` en **une seule fonction serverless** et lui envoie toutes les
  requêtes : pas de handler `api/` ni de `serverless-http` à maintenir.
  ⚠️ `src/main.ts` doit importer `@nestjs/core` directement — la détection de
  Vercel cherche cet import littéral dans le point d'entrée.
- **Build Command** : `cd ../.. && pnpm build:shared` (le paquet
  `@buslive/shared` est compilé avant, il n'a pas de `dist` versionné).
- **Node.js** : 22.x (`engines` du `package.json`), Prisma 7 refusant les
  versions plus récentes (20.19+/22.12+/24).
- Variables d'environnement : `DATABASE_URL`, `JWT_ACCESS_SECRET`, `PUBLIC_URL`,
  `FRONTEND_URL` (URL du frontend pour les liens `/share/:token`), et
  `CORS_ORIGINS` seulement si le navigateur appelle l'API directement.
- Le `postinstall` lance `prisma generate` : le client Prisma est généré dans
  `src/generated/prisma` et ignoré par Git.
- Le schéma n'est pas migré automatiquement : lancer une fois
  `pnpm --filter @buslive/web-backend prisma:push` puis `db:seed` (le CLI Prisma
  a besoin d'accéder à `binaries.prisma.sh`).
