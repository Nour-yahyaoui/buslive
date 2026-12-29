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
- **Framework Preset** : Other
- `api/[[...path]].ts` est le handler catch-all : il encapsule l'instance
  Express de Nest avec `serverless-http`.
- Variables d'environnement : `DATABASE_URL`, `JWT_ACCESS_SECRET`,
  `CORS_ORIGINS`, `PUBLIC_URL`, `FRONTEND_URL` (URL du frontend pour les liens
  `/share/:token`).
- Le `postinstall` lance `prisma generate` : le client Prisma est généré dans
  `src/generated/prisma` et ignoré par Git.
