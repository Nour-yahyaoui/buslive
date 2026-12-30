/**
 * Documentation publique du backend web, servie sur GET /api/docs
 * (et son alias versionné GET /api/v1/docs).
 *
 * Le contenu est entièrement statique : aucun accès base de données, aucune
 * authentification requise. La même source (DOCS_ROUTES) alimente le tableau
 * HTML et la spécification JSON (?format=json), pour que les deux vues ne
 * puissent pas diverger.
 */

export type RouteAuth = 'public' | 'user' | 'admin';

export interface DocsRoute {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  /** Chemin complet, préfixe /api/v1 inclus. */
  path: string;
  auth: RouteAuth;
  summary: string;
  detail: string;
  /** Fichier du contrôleur qui implémente la route. */
  file: string;
}

const AUTH_LABEL: Record<RouteAuth, string> = {
  public: 'Public',
  user: 'Utilisateur connecté',
  admin: 'ADMIN',
};

export const DOCS_ROUTES: DocsRoute[] = [
  // --- Santé -----------------------------------------------------------------
  {
    method: 'GET',
    path: '/api/v1/health',
    auth: 'public',
    summary: 'Santé de l’application (sans base)',
    detail: 'Répond { status: "ok", time } immédiatement. Utilisé par les sondes Vercel.',
    file: 'src/health/health.controller.ts',
  },
  {
    method: 'GET',
    path: '/api/v1/health/live',
    auth: 'public',
    summary: 'Santé réelle : requête SELECT 1 sur Neon',
    detail: 'Répond { status: "ok"|"error", database: boolean } selon le résultat Prisma.',
    file: 'src/health/health.controller.ts',
  },
  // --- Authentification --------------------------------------------------------
  {
    method: 'POST',
    path: '/api/v1/auth/login',
    auth: 'public',
    summary: 'Connexion email + mot de passe',
    detail:
      'Corps LoginSchema { email, password } validé par zod. Vérifie le hash argon2id, refuse les comptes suspendus, puis émet une paire { accessToken, refreshToken }.',
    file: 'src/auth/auth.controller.ts',
  },
  {
    method: 'POST',
    path: '/api/v1/auth/refresh',
    auth: 'public',
    summary: 'Renouvellement par jeton opaque (rotation)',
    detail:
      'Corps { refreshToken }. Le jeton est cherché par SHA-256 dans la table refresh_tokens ; s’il est valide, l’ancien enregistrement est supprimé et une nouvelle paire est émise (rotation stricte).',
    file: 'src/auth/auth.controller.ts',
  },
  {
    method: 'POST',
    path: '/api/v1/auth/logout',
    auth: 'public',
    summary: 'Révocation du refresh token présenté',
    detail:
      'Corps { refreshToken }. Supprime l’enregistrement correspondant (deleteMany, idempotent).',
    file: 'src/auth/auth.controller.ts',
  },
  {
    method: 'POST',
    path: '/api/v1/auth/logout-all',
    auth: 'user',
    summary: 'Révocation de toutes les sessions de l’utilisateur',
    detail: 'Supprime tous les refresh tokens de l’utilisateur connecté. Répond { success: true }.',
    file: 'src/auth/auth.controller.ts',
  },
  {
    method: 'POST',
    path: '/api/v1/auth/me',
    auth: 'user',
    summary: 'Utilisateur courant (POST, pas GET)',
    detail:
      'Répond { user } avec { id, email, displayName, role, locale }. POST pour rester cohérent avec le client web existant.',
    file: 'src/auth/auth.controller.ts',
  },
  // --- Utilisateurs ------------------------------------------------------------
  {
    method: 'GET',
    path: '/api/v1/users/me',
    auth: 'user',
    summary: 'Profil complet de l’utilisateur connecté',
    detail:
      'Sérialisé sans passwordHash : { id, email, displayName, role, locale, suspended, createdAt }.',
    file: 'src/users/users.controller.ts',
  },
  {
    method: 'PATCH',
    path: '/api/v1/users/me',
    auth: 'user',
    summary: 'Mettre à jour son profil',
    detail: 'Corps UpdateProfileSchema { displayName? (1..80), locale? ("fr"|"ar") }.',
    file: 'src/users/users.controller.ts',
  },
  {
    method: 'POST',
    path: '/api/v1/users/me/password',
    auth: 'user',
    summary: 'Changer son mot de passe',
    detail:
      'Corps { oldPassword, newPassword (8..200) }. Vérifie l’ancien mot de passe, stocke le nouveau hash argon2id. Les refresh tokens existants ne sont pas révoqués.',
    file: 'src/users/users.controller.ts',
  },
  {
    method: 'GET',
    path: '/api/v1/users',
    auth: 'admin',
    summary: 'Lister tous les utilisateurs (ADMIN)',
    detail: 'findMany trié par createdAt décroissant, sérialisé comme GET /users/me.',
    file: 'src/users/users.controller.ts',
  },
  {
    method: 'PATCH',
    path: '/api/v1/users/:id/role',
    auth: 'admin',
    summary: 'Changer le rôle d’un utilisateur (ADMIN)',
    detail: 'Corps SetRoleSchema { role: "USER"|"MODERATOR"|"ADMIN" }.',
    file: 'src/users/users.controller.ts',
  },
  {
    method: 'POST',
    path: '/api/v1/users/:id/suspend',
    auth: 'admin',
    summary: 'Suspendre un compte (ADMIN)',
    detail:
      'Positionne suspendedAt = maintenant. Le compte est rejeté dès la requête suivante par JwtAuthGuard.',
    file: 'src/users/users.controller.ts',
  },
  {
    method: 'POST',
    path: '/api/v1/users/:id/unsuspend',
    auth: 'admin',
    summary: 'Réactiver un compte (ADMIN)',
    detail: 'Remet suspendedAt à null.',
    file: 'src/users/users.controller.ts',
  },
  // --- Réseau (public) -----------------------------------------------------------
  {
    method: 'GET',
    path: '/api/v1/network/governorates',
    auth: 'public',
    summary: 'Gouvernorats',
    detail: 'Liste des Governorate (code, nameFr, nameAr, isActive).',
    file: 'src/network/network.controller.ts',
  },
  {
    method: 'GET',
    path: '/api/v1/network/lines?governorateId=&search=',
    auth: 'public',
    summary: 'Lignes (filtrage optionnel)',
    detail: 'Query governorateId (UUID) et/ou search (texte libre sur le code/nom).',
    file: 'src/network/network.controller.ts',
  },
  {
    method: 'GET',
    path: '/api/v1/network/lines/:id',
    auth: 'public',
    summary: 'Fiche d’une ligne',
    detail: 'Ligne + ses LineDirection (sens, terminus, tracé GeoJSON) et arrêts ordonnés.',
    file: 'src/network/network.controller.ts',
  },
  {
    method: 'GET',
    path: '/api/v1/network/stops?governorateId=',
    auth: 'public',
    summary: 'Arrêts (filtrage optionnel)',
    detail: 'Query governorateId optionnelle. Coordonnées en latitude/longitude décimales.',
    file: 'src/network/network.controller.ts',
  },
  {
    method: 'GET',
    path: '/api/v1/network/directions/:id/trips?date=',
    auth: 'public',
    summary: 'Horaires d’un sens pour une date',
    detail:
      'Query date optionnelle (AAAA-MM-JJ, défaut aujourd’hui). Chaque départ est projeté sur les arrêts : arrivalMinutes = departureMinutes + minutesFromStart.',
    file: 'src/network/network.controller.ts',
  },
  // --- Live -----------------------------------------------------------------------
  {
    method: 'POST',
    path: '/api/v1/live/sessions',
    auth: 'user',
    summary: 'Démarrer un partage de position (« je suis dans le bus »)',
    detail:
      'Corps CreateSessionSchema { label? (≤80), lineId? (UUID, indice optionnel), position: { lat, lng, accuracy? } }. Le serveur résout la ligne et le sens les plus proches de la position (findNearestDirection), crée un shareToken UUID et répond { sessionId, shareToken, shareUrl, lineId, directionId, distanceAlongMeters, progressMinutes, createdAt }.',
    file: 'src/live/live.controller.ts',
  },
  {
    method: 'POST',
    path: '/api/v1/live/sessions/positions',
    auth: 'user',
    summary: 'Envoyer un lot de positions GPS',
    detail:
      'Corps UpdatePositionsSchema { sessionId (UUID), positions: 1..20 × { latitude, longitude, accuracy, recordedAt (ISO) } }. Chaque point est validé par LIVE_RULES (voir §6.3). Répond { accepted, rejected, onRoute, ... }.',
    file: 'src/live/live.controller.ts',
  },
  {
    method: 'DELETE',
    path: '/api/v1/live/sessions/:id',
    auth: 'user',
    summary: 'Terminer son partage',
    detail: 'Passe la session à ENDED avec endReason USER. Propriétaire uniquement.',
    file: 'src/live/live.controller.ts',
  },
  {
    method: 'GET',
    path: '/api/v1/live/sessions',
    auth: 'user',
    summary: 'Lister ses propres partages',
    detail: 'Sessions de l’utilisateur connecté (actives et terminées).',
    file: 'src/live/live.controller.ts',
  },
  {
    method: 'GET',
    path: '/api/v1/live/share/:token',
    auth: 'public',
    summary: 'Vue publique d’un partage via son lien',
    detail:
      'Sans authentification. Session active : dernière position, progression, sharerName. Session terminée : { status: "ENDED", ... } sans position.',
    file: 'src/live/live.controller.ts',
  },
  {
    method: 'GET',
    path: '/api/v1/live/lines/:id/vehicles',
    auth: 'public',
    summary: 'Bus en direct d’une ligne',
    detail:
      'Agrège les sessions ACTIVE récentes (120 s) : les passagers à moins de 150 m sur le même sens sont regroupés en un seul véhicule (groupIntoVehicles). Le paramètre ?since= est accepté mais ignoré : l’état complet est renvoyé à chaque appel.',
    file: 'src/live/live.controller.ts',
  },
  // --- Signalements -----------------------------------------------------------------
  {
    method: 'POST',
    path: '/api/v1/reports',
    auth: 'user',
    summary: 'Créer un signalement',
    detail:
      'Corps CreateReportSchema { type, lineId, directionId?, stopId?, serviceDate?, scheduledMinutes?, delayMinutes?, reporterLocation? { lat, lng } }. Durée de vie fixe : 90 minutes (REPORT_TTL_MS).',
    file: 'src/reports/reports.controller.ts',
  },
  {
    method: 'GET',
    path: '/api/v1/reports?lineId=&stopId=&directionId=',
    auth: 'public',
    summary: 'Signalements actifs et non expirés',
    detail:
      'Filtres optionnels lineId / stopId / directionId. Les signalements ACTIVE dont expiresAt est passé sont basculés en EXPIRED à la lecture. Point d’attention : la route est @Public, donc le garde n’attache pas l’utilisateur même si un jeton est envoyé — le champ myVote n’est donc jamais renseigné ici.',
    file: 'src/reports/reports.controller.ts',
  },
  {
    method: 'POST',
    path: '/api/v1/reports/vote',
    auth: 'user',
    summary: 'Voter pour / contre un signalement',
    detail:
      'Corps VoteSchema { reportId (UUID), value: "CONFIRM"|"DENY" }. Re-voter remplace le vote précédent (les poids sont recalculés). Le poids du vote dépend du score de confiance (voir §6.4) et peut confirmer ou rejeter le signalement.',
    file: 'src/reports/reports.controller.ts',
  },
  // --- Documentation (cette page) ------------------------------------------------------
  {
    method: 'GET',
    path: '/api/docs',
    auth: 'public',
    summary: 'Documentation du backend (HTML)',
    detail:
      'Cette page. Alias hors préfixe versionné, déclaré en exclusion du préfixe global. Ajouter ?format=json pour obtenir la spécification JSON.',
    file: 'src/docs/docs.controller.ts',
  },
  {
    method: 'GET',
    path: '/api/v1/docs',
    auth: 'public',
    summary: 'Documentation du backend (alias versionné)',
    detail: 'Même contenu que /api/docs, sous le préfixe standard /api/v1.',
    file: 'src/docs/docs.controller.ts',
  },
];

function esc(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function authBadge(auth: RouteAuth): string {
  const cls = auth === 'public' ? 'pub' : auth === 'admin' ? 'adm' : 'usr';
  return '<span class="badge ' + cls + '">' + AUTH_LABEL[auth] + '</span>';
}

function routesTable(): string {
  const rows = DOCS_ROUTES.map(
    (r) =>
      '<tr><td><span class="m m-' +
      r.method.toLowerCase() +
      '">' +
      r.method +
      '</span></td><td><code>' +
      esc(r.path) +
      '</code><div class="muted">' +
      esc(r.file) +
      '</div></td><td>' +
      authBadge(r.auth) +
      '</td><td><strong>' +
      esc(r.summary) +
      '</strong><br>' +
      esc(r.detail) +
      '</td></tr>',
  ).join('\n');
  return (
    '<table><thead><tr><th>Méthode</th><th>Route</th><th>Accès</th><th>Description</th></tr></thead>' +
    '<tbody>\n' +
    rows +
    '\n</tbody></table>'
  );
}

/** Spécification exploitable par un outil (type OpenAPI, générée depuis DOCS_ROUTES). */
export function buildDocsSpec(): Record<string, unknown> {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const route of DOCS_ROUTES) {
    const cleanPath = route.path.split('?')[0];
    const relative = cleanPath.replace(/^\/api\/v1/, '').replace(/^\/api/, '') || '/';
    const parameters = [...cleanPath.matchAll(/:([A-Za-z]+)/g)].map((m) => ({
      name: m[1],
      in: 'path',
      required: true,
      schema: { type: 'string' },
    }));
    paths[relative] ??= {};
    paths[relative][route.method.toLowerCase()] = {
      summary: route.summary,
      description: route.detail,
      ...(parameters.length > 0 ? { parameters } : {}),
      security: route.auth === 'public' ? [] : [{ bearerAuth: [] }],
      responses: {
        200: { description: 'Succès' },
        400: { description: 'Validation échouée (pipe zod) ou règle métier' },
        401: { description: 'Jeton manquant/invalide, compte suspendu ou rôle insuffisant' },
        404: { description: 'Ressource introuvable' },
      },
    };
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'BusLive Web Backend',
      version: '1.0.0',
      description:
        'API NestJS + Prisma + Neon (sans PostGIS, sans Socket.io). Préfixe /api/v1. Cette spécification est générée depuis src/docs/docs-content.ts : GET /api/v1/docs?format=json.',
    },
    servers: [{ url: '/api/v1' }],
    components: {
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      },
    },
    paths,
  };
}

const CSS = [
  ':root{--ink:#0b2136;--ink-soft:#334e68;--ocean:#0e7490;--ocean-dark:#0b5c73;--sand:#f7f5f0;--sun:#f59e0b;--mint:#10b981;--border:#d9e2e6;--bg:#eef3f4}',
  '*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;background:var(--bg);color:var(--ink);line-height:1.55}',
  'header{background:var(--ink);color:#fff;padding:44px 20px 34px}header .wrap{max-width:1080px;margin:auto}',
  '.kicker{color:var(--sun);font-weight:700;letter-spacing:.12em;font-size:12px;text-transform:uppercase}',
  'h1{margin:8px 0 6px;font-size:36px;line-height:1.15}header p{color:#cfe0e8;margin:0;max-width:760px}',
  '.chips{margin-top:16px;display:flex;flex-wrap:wrap;gap:8px}.chip{background:#12314d;color:#dcebf2;border:1px solid #1f4a6b;border-radius:999px;padding:5px 12px;font-size:13px}',
  'main{max-width:1080px;margin:24px auto 60px;padding:0 20px}',
  'nav.toc{background:#fff;border:1px solid var(--border);border-radius:14px;padding:16px 20px;margin-bottom:20px}',
  'nav.toc a{color:var(--ocean-dark);text-decoration:none;margin-right:14px;font-size:14px}nav.toc a:hover{text-decoration:underline}',
  'section{background:#fff;border:1px solid var(--border);border-radius:14px;padding:26px 28px;margin-bottom:20px}',
  'h2{margin:0 0 14px;font-size:23px;color:var(--ocean-dark);border-bottom:2px solid var(--sun);padding-bottom:8px;display:inline-block}',
  'h3{margin:22px 0 8px;font-size:17px;color:var(--ink)}p{margin:8px 0}ul{margin:8px 0;padding-left:22px}li{margin:4px 0}',
  'table{border-collapse:collapse;width:100%;margin:12px 0;font-size:14px}th{background:var(--ocean);color:#fff;text-align:left;padding:8px 10px}td{border:1px solid var(--border);padding:8px 10px;vertical-align:top}tr:nth-child(even) td{background:#f2f7f8}',
  'code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:13px;color:var(--ocean-dark);word-break:break-word}',
  'pre{background:var(--ink);color:#e8f1f5;border-radius:10px;padding:16px;overflow-x:auto;font-size:13px;line-height:1.5}pre code{color:inherit}',
  '.muted{color:var(--ink-soft);font-size:12px}.note{background:var(--sand);border-left:4px solid var(--sun);border-radius:8px;padding:12px 16px;margin:14px 0}',
  '.badge{display:inline-block;border-radius:999px;padding:2px 10px;font-size:12px;font-weight:600;white-space:nowrap}.badge.pub{background:#e6f4ea;color:#0b7a5e}.badge.usr{background:#e3f0f7;color:var(--ocean-dark)}.badge.adm{background:#fdf0e1;color:#9a5b00}',
  '.m{font-weight:700;font-size:12px}.m-get{color:#0b7a5e}.m-post{color:var(--ocean)}.m-patch{color:#9a5b00}.m-delete{color:#b42335}',
  'footer{max-width:1080px;margin:0 auto 40px;padding:0 20px;color:var(--ink-soft);font-size:13px}',
  '@media(max-width:720px){section{padding:20px 16px}h1{font-size:28px}table{font-size:13px}}',
].join('\n');

function section(id: string, title: string, body: string): string {
  return '<section id="' + id + '"><h2>' + title + '</h2>' + body + '</section>';
}

export function buildDocsHtml(): string {
  const body = [
    section(
      'vue-ensemble',
      '1. Vue d’ensemble',
      '<p><strong>BusLive Web Backend</strong> est l’API du projet web : elle sert le réseau de bus (gouvernorats, lignes, arrêts, horaires), le suivi en direct des bus par les passagers, et les signalements communautaires avec votes pondérés par la confiance. C’est le backend sur lequel le prochain développeur continuera le travail — notamment pour construire le futur panneau d’administration.' +
        '<table><thead><tr><th>Élément</th><th>Choix</th><th>Détail</th></tr></thead><tbody>' +
        '<tr><td>Runtime</td><td>NestJS 12 sur Express</td><td>Point d’entrée unique <code>src/main.ts</code> (local) et <code>src/serverless.ts</code> (Vercel).</td></tr>' +
        '<tr><td>Base</td><td>PostgreSQL Neon via Prisma 7</td><td>Modèle <code>prisma/schema.prisma</code> : 17 modèles, 12 énumérations. <strong>Aucun PostGIS</strong> : les tracés sont du GeoJSON stocké en <code>Json</code> (<code>[[lng, lat], …]</code>), les calculs géographiques sont faits en TypeScript.</td></tr>' +
        '<tr><td>Temps réel</td><td>REST + polling, base en source de vérité</td><td>Pas de WebSocket ni de mémoire serveur : chaque appel relit/agrège les sessions en base. Indispensable en serverless (instances éphémères).</td></tr>' +
        '<tr><td>Auth</td><td>JWT Bearer + refresh opaques</td><td>Access token court (défaut 15 min), refresh token opaque à rotation dont seul le hash SHA-256 est stocké.</td></tr>' +
        '<tr><td>Validation</td><td>Zod, à la frontière</td><td>Chaque corps de requête passe par <code>ZodValidationPipe</code> avec un schéma <code>src/**/*.schemas.ts</code>.</td></tr>' +
        '<tr><td>Partagé</td><td><code>@buslive/shared</code></td><td>Règles pures (live, confiance, reports, geo) dans <code>packages/shared/src/</code>, importées par le backend — et par le frontend.</td></tr>' +
        '</tbody></table>' +
        '<p>Versionnée sous le préfixe <code>/api/v1</code>, l’API compte <strong>28 routes métier</strong> : 13 publiques, 11 pour utilisateur connecté, 4 réservées ADMIN — plus la documentation elle-même (§5).</p>',
    ),
    section(
      'demarrage',
      '2. Démarrage local et configuration',
      '<h3>Prérequis et commandes</h3>' +
        '<pre><code>node --version          # 22.x requis (engines)\npnpm install\ncp apps/web-backend/.env.example apps/web-backend/.env   # puis remplir les valeurs\npnpm --filter @buslive/web-backend run dev        # tsc-watch + node dist/main.js (port 3000)\npnpm --filter @buslive/web-backend run typecheck  # prisma generate + tsc (src + api/)\npnpm --filter @buslive/web-backend run build      # nest build → dist/serverless via build:vercel</code></pre>' +
        '<p>Le serveur démarre sur <code>http://localhost:3000/api/v1</code> et journalise l’URL au démarrage. La santé de l’API se vérifie sur <code>GET /api/v1/health</code> (sans base) et <code>GET /api/v1/health/live</code> (avec <code>SELECT 1</code>).</p>' +
        '<h3>Variables d’environnement (noms uniquement)</h3>' +
        '<p>Validées au démarrage par zod (<code>src/config/env.schema.ts</code>) : l’application refuse de démarrer si la configuration est invalide. Aucun secret n’est documenté ici — voir <code>.env.example</code>.</p>' +
        '<table><thead><tr><th>Variable</th><th>Obligatoire</th><th>Défaut / règle</th><th>Rôle</th></tr></thead><tbody>' +
        '<tr><td><code>DATABASE_URL</code></td><td>Oui</td><td>URL <code>postgresql://…</code></td><td>Connexion Neon, chargée via <code>dotenv/config</code> dans <code>prisma.config.ts</code>, passée à l’adaptateur <code>PrismaPg</code>.</td></tr>' +
        '<tr><td><code>JWT_ACCESS_SECRET</code></td><td>Oui</td><td>≥ 32 caractères (<code>openssl rand -hex 32</code>)</td><td>Signature des access tokens.</td></tr>' +
        '<tr><td><code>JWT_ACCESS_TTL_SECONDS</code></td><td>Non</td><td>900 (15 min)</td><td>Durée de vie de l’access token.</td></tr>' +
        '<tr><td><code>JWT_REFRESH_TTL_DAYS</code></td><td>Non</td><td>30</td><td>Durée de vie du refresh token.</td></tr>' +
        '<tr><td><code>CORS_ORIGINS</code></td><td>Non</td><td>Vide</td><td>Liste séparée par virgules. Si vide, on retombe sur <code>FRONTEND_URL</code> (voir <code>src/app-server.ts</code>).</td></tr>' +
        '<tr><td><code>FRONTEND_URL</code></td><td>Non</td><td>Absent = chaîne vide</td><td>URL publique du frontend ; sert à construire les liens de partage <code>/share/:token</code>.</td></tr>' +
        '<tr><td><code>PUBLIC_URL</code></td><td>Non</td><td><code>http://localhost:3000</code></td><td>URL publique de ce backend.</td></tr>' +
        '<tr><td><code>NODE_ENV</code> / <code>PORT</code></td><td>Non</td><td><code>development</code> / <code>3000</code></td><td>Environnement et port du serveur local.</td></tr>' +
        '</tbody></table>' +
        '<h3>Données de démonstration</h3>' +
        '<p><code>pnpm --filter @buslive/web-backend run db:seed</code> charge le seed de Mahdia (TN-53) : 4 localités, 14 arrêts, 4 lignes (<code>1</code>, <code>2</code>, <code>10</code>, <code>11</code>), 3 calendriers de service et les comptes de démonstration (un ADMIN, un USER — identifiants dans <code>prisma/seed.ts</code>). <code>prisma db push</code> synchronise le schéma ; <code>prisma generate</code> régénère le client dans <code>src/generated/prisma</code>.</p>',
    ),
    section(
      'architecture',
      '3. Architecture et cycle d’une requête',
      '<pre><code>Navigateur / frontend\n  │  GET /api/v1/…\n  ▼\nVercel : vercel.json réécrit /api/(.*) → fonction api/index.ts\n  │  charge dist/serverless.bundle.js (CommonJS, build:vercel)\n  ▼\nNest (getExpressHandler : une instanciation par instance chaude)\n  │  helmet() → CORS (CORS_ORIGINS sinon FRONTEND_URL) → préfixe global /api/v1\n  ▼\nJwtAuthGuard (global) ── @Public() ? on continue : Bearer vérifié + utilisateur rechargé en base\n  ▼\nRolesGuard (global) ─── @MinRole(rôle) ? hasMinRole(hiérarchie USER &lt; MODERATOR &lt; ADMIN)\n  ▼\nContrôleur ── ZodValidationPipe (schéma du module) ──► Service ──► Prisma ──► Neon PostgreSQL</code></pre>' +
        '<h3>Modules (src/)</h3>' +
        '<table><thead><tr><th>Module</th><th>Responsabilité</th><th>Fichiers clés</th></tr></thead><tbody>' +
        '<tr><td><code>auth</code></td><td>Connexion, jetons, gardes globaux, décorateurs @Public/@MinRole/@CurrentUser. Module <strong>global</strong> : les gardes s’appliquent à toute l’API.</td><td><code>auth.service.ts</code>, <code>guards/</code>, <code>password.service.ts</code> (argon2id)</td></tr>' +
        '<tr><td><code>users</code></td><td>Profil, mot de passe, et les 4 routes ADMIN (liste, rôle, suspension).</td><td><code>users.service.ts</code></td></tr>' +
        '<tr><td><code>network</code></td><td>Lecture publique du réseau : gouvernorats, lignes, arrêts, horaires projetés.</td><td><code>network.service.ts</code> (projection <code>arrivalMinutes</code>)</td></tr>' +
        '<tr><td><code>live</code></td><td>Partages de position en base, validation GPS, agrégation en véhicules, lien public.</td><td><code>live.service.ts</code> (396 lignes)</td></tr>' +
        '<tr><td><code>reports</code></td><td>Signalements 90 min, votes pondérés, événements de confiance.</td><td><code>reports.service.ts</code></td></tr>' +
        '<tr><td><code>health</code></td><td>Sondes de santé (application et base).</td><td><code>health.controller.ts</code></td></tr>' +
        '<tr><td><code>docs</code></td><td>Cette documentation (statique, publique).</td><td><code>docs.controller.ts</code>, <code>docs-content.ts</code></td></tr>' +
        '<tr><td><code>prisma</code> / <code>common</code> / <code>config</code></td><td>Client Prisma, pipe de validation zod et calculs de tracé, schéma d’environnement.</td><td><code>prisma.service.ts</code>, <code>common/geo/polyline.ts</code></td></tr>' +
        '</tbody></table>' +
        '<div class="note"><strong>Serverless, donc sans état.</strong> Toute l’application est instanciée une fois par conteneur chaud (<code>handlerPromise</code> dans <code>app-server.ts</code>) et réutilisée entre requêtes. Ne jamais stocker d’état en mémoire : les sessions live vivent en base, c’est ce qui rend l’expiration et l’agrégation possibles à chaque appel.</div>',
    ),
    section(
      'auth',
      '4. Authentification et autorisation',
      '<h3>Mécanique des jetons</h3>' +
        '<ul>' +
        '<li><strong>Access token</strong> : JWT signé avec <code>JWT_ACCESS_SECRET</code>, claim <code>sub</code> = identifiant utilisateur, expiration <code>JWT_ACCESS_TTL_SECONDS</code> (900 s par défaut). En-tête : <code>Authorization: Bearer &lt;token&gt;</code>.</li>' +
        '<li><strong>Refresh token</strong> : chaîne aléatoire opaque (48 octets hex) ; seule son empreinte SHA-256 est stockée (<code>refresh_tokens.tokenHash</code>, unique), avec <code>expiresAt</code> (30 jours par défaut).</li>' +
        '<li><strong>Rotation</strong> : <code>POST /auth/refresh</code> supprime l’ancien enregistrement puis émet une nouvelle paire. Un refresh token ne peut donc être utilisé qu’une fois.</li>' +
        '<li><strong>Mots de passe</strong> : hash argon2id via <code>@node-rs/argon2</code> (<code>PasswordService</code>).</li>' +
        '</ul>' +
        '<pre><code># Connexion\ncurl -X POST /api/v1/auth/login -H "Content-Type: application/json" \\\n  -d \'{"email":"…","password":"…"}\'\n# → { "accessToken": "…", "refreshToken": "…" }\n\n# Appel authentifié\ncurl /api/v1/users/me -H "Authorization: Bearer &lt;accessToken&gt;"</code></pre>' +
        '<h3>Gardes globaux (dans l’ordre)</h3>' +
        '<ul>' +
        '<li><code>JwtAuthGuard</code> (<code>src/auth/guards/jwt-auth.guard.ts</code>) : si la route est <code>@Public()</code>, accès libre (et l’utilisateur n’est <strong>pas</strong> attaché à la requête, même si un jeton est fourni). Sinon : en-tête Bearer obligatoire, signature vérifiée, puis utilisateur <strong>rechargé en base à chaque requête</strong> — un compte suspendu (<code>suspendedAt</code>) ou supprimé est rejeté immédiatement, et <code>@CurrentUser()</code> reçoit <code>{ id, email, displayName, role, locale }</code>.</li>' +
        '<li><code>RolesGuard</code> (<code>src/auth/guards/roles.guard.ts</code>) : si la route porte <code>@MinRole(rôle)</code>, vérifie la hiérarchie <code>USER &lt; MODERATOR &lt; ADMIN</code> (<code>hasMinRole</code>, <code>packages/shared/src/user.ts</code>). Rôle insuffisant → 401 « Droits insuffisants. ».</li>' +
        '</ul>' +
        '<h3>Messages d’erreur 401 à connaître</h3>' +
        '<table><thead><tr><th>Message</th><th>Cause</th></tr></thead><tbody>' +
        '<tr><td><code>Token d’accès manquant.</code></td><td>Pas d’en-tête <code>Authorization: Bearer …</code></td></tr>' +
        '<tr><td><code>Token invalide ou expiré.</code></td><td>Signature fausse ou access token expiré → renouveler via <code>/auth/refresh</code>.</td></tr>' +
        '<tr><td><code>Compte inconnu ou suspendu.</code></td><td>Utilisateur supprimé ou <code>suspendedAt</code> renseigné.</td></tr>' +
        '<tr><td><code>Identifiants invalides.</code></td><td>Email inconnu ou mot de passe faux (<code>login</code>).</td></tr>' +
        '<tr><td><code>Compte suspendu.</code></td><td>Login d’un compte suspendu.</td></tr>' +
        '<tr><td><code>Session expirée.</code></td><td>Refresh token inconnu ou dépassé.</td></tr>' +
        '<tr><td><code>Droits insuffisants.</code></td><td>Rôle inférieur au <code>@MinRole</code> de la route.</td></tr>' +
        '</tbody></table>' +
        '<h3>Ajouter une route (le geste du repreneur)</h3>' +
        '<pre><code>// 1. schéma zod dans src/&lt;module&gt;/&lt;module&gt;.schemas.ts\n// 2. contrôleur : décorateurs selon le besoin\n@MinRole("ADMIN")          // ou @Public(), ou rien (utilisateur connecté)\n@Get("stats")\nstats(@CurrentUser() user: AuthenticatedUser) { return this.service.stats(user.id); }\n// 3. service Prisma ; 4. enregistrer le module dans src/app.module.ts</code></pre>' +
        '<p>Les rôles existent déjà (<code>USER</code>, <code>MODERATOR</code>, <code>ADMIN</code>) et <code>PATCH /users/:id/role</code> permet de les attribuer. Il n’existe aujourd’hui <strong>aucune route <code>/admin/*</code></strong> : le futur panneau d’administration devra créer ses endpoints sur ce même patron (module dédié, <code>@MinRole("MODERATOR")</code> ou <code>"ADMIN"</code>, schémas zod dans le module).</p>',
    ),
    section(
      'routes',
      '5. Catalogue des routes',
      '<p>28 routes métier + 2 routes de documentation. Préfixe commun <code>/api/v1</code> (sauf l’alias <code>/api/docs</code>). Version JSON de cette page : <code>GET /api/v1/docs?format=json</code>.</p>' +
        routesTable(),
    ),
    section(
      'domaines',
      '6. Détail par domaine',
      '<h3>6.1 Network (public, lecture seule)</h3>' +
        '<p>Schemas Prisma <code>Governorate</code>, <code>Locality</code>, <code>Operator</code>, <code>Line</code>, <code>LineDirection</code>, <code>Stop</code>, <code>LineStop</code>, <code>ServiceCalendar</code>, <code>Departure</code>. Le tracé d’un sens (<code>LineDirection.shape</code>) est un GeoJSON <code>{ type: "LineString", coordinates: [[lng, lat], …] }</code> stocké en <code>Json</code> nullable.</p>' +
        '<p>Horaires : <code>GET /network/directions/:id/trips</code> projette chaque <code>Departure</code> sur les arrêts du sens — <code>arrivalMinutes = departureMinutes + minutesFromStart</code> (<code>minutesFromStart</code> vient de <code>LineStop</code>). Point d’attention : les listes publiques ne filtrent ni <code>Line.status</code> ni <code>Governorate.isActive</code> — des données en attente/archivées peuvent donc être publiées.</p>' +
        '<h3>6.2 Utilisateurs</h3>' +
        '<p>Profil sérialisé sans <code>passwordHash</code> : <code>{ id, email, displayName, role, locale, suspended, createdAt }</code>. Les routes ADMIN sont les seules du backend à exiger <code>ADMIN</code> ; <code>MODERATOR</code> n’a aujourd’hui aucune route dédiée (le rôle est reconnu par <code>hasMinRole</code> et peut être attribué).</p>' +
        '<h3>6.3 Live (« je suis dans le bus »)</h3>' +
        '<p>Création : le client envoie sa position ; le serveur trouve le sens le plus proche (<code>NetworkService.findNearestDirection</code>, tracé comparé par <code>common/geo/polyline.ts</code>, projection équirectangulaire), projette la position sur le tracé (<code>distanceAlongMeters</code>, <code>progressMinutes</code>) et crée une session ACTIVE avec <code>shareToken</code> (UUID) et <code>shareUrl</code> construite sur <code>FRONTEND_URL</code> (repli <code>PUBLIC_URL</code>).</p>' +
        '<table><thead><tr><th>Règle (LIVE_RULES)</th><th>Valeur</th><th>Effet</th></tr></thead><tbody>' +
        '<tr><td>Précision GPS maximale</td><td>100 m</td><td>Point rejeté si accuracy &gt; 100.</td></tr>' +
        '<tr><td>Intervalle minimal</td><td>5 s</td><td>Point rejeté s’il est trop proche temporellement du précédent accepté.</td></tr>' +
        '<tr><td>Vitesse maximale plausible</td><td>120 km/h (contrôle dès 50 m)</td><td>Point rejeté si le déplacement impliqué est impossible.</td></tr>' +
        '<tr><td>Distance maximale au tracé</td><td>300 m</td><td>Point hors parcours → <code>onRoute: false</code> (compté en refus).</td></tr>' +
        '<tr><td>Lot maximal</td><td>20 positions</td><td>Validé par zod (<code>UpdatePositionsSchema</code>).</td></tr>' +
        '<tr><td>Refus « hors fenêtre »</td><td>3</td><td>Après 3 refus dans un lot, la session passe ENDED (endReason INACTIVE). Ce compteur n’est pas persisté entre les appels.</td></tr>' +
        '<tr><td>Session inactive</td><td>10 min sans position</td><td>Expiration paresseuse (balayage à la lecture) → ENDED / INACTIVE.</td></tr>' +
        '<tr><td>Durée maximale</td><td>180 min</td><td>Fin automatique (avec les règles d’inactivité).</td></tr>' +
        '<tr><td>Obsolescence d’affichage</td><td>120 s</td><td>Un véhicule n’est plus exposé si sa dernière position date de plus de 120 s.</td></tr>' +
        '<tr><td>Regroupement « même bus »</td><td>150 m</td><td>Deux passagers sur le même sens à moins de 150 m le long du tracé = un seul véhicule (<code>groupIntoVehicles</code>).</td></tr>' +
        '</tbody></table>' +
        '<p>Fin de session : <code>endReason</code> ∈ <code>USER</code> (DELETE), <code>INACTIVE</code>, <code>MAX_DURATION</code>, <code>TERMINUS</code>, <code>REPLACED</code> (énumération Prisma ; le backend web ne produit aujourd’hui que <code>USER</code> et <code>INACTIVE</code>). La vue publique <code>/live/share/:token</code> expose <code>sharerName</code>, <code>shareLabel</code>, la ligne et la progression — jamais l’email ni l’identifiant du passager.</p>' +
        '<h3>6.4 Reports et confiance</h3>' +
        '<p>Types de signalement : <code>NOT_CAME</code> (bus non venu), <code>PASSED</code> (passé trop tôt), <code>FULL</code> (plein), <code>DELAYED</code> (retard), <code>BREAKDOWN</code> (panne), <code>STOP_MOVED</code> (arrêt déplacé). Le backend web fixe la durée de vie à <strong>90 minutes</strong> pour tous les types (<code>REPORT_TTL_MS</code>) ; les durées par type de <code>@buslive/shared</code> ne sont pas appliquées ici.</p>' +
        '<table><thead><tr><th>Règle de confiance (TRUST_RULES)</th><th>Valeur</th></tr></thead><tbody>' +
        '<tr><td>Poids d’un vote</td><td><code>clamp(1 + score/50, 0.25 … 3)</code> — un nouveau compte pèse 1, un expert (score ≥ 100) approche 3.</td></tr>' +
        '<tr><td>Confirmation d’un signalement</td><td>Poids « pour » ≥ 3 <strong>et</strong> au moins un avis indépendant de l’auteur (ou preuve « bus passé ») — personne ne confirme seul.</td></tr>' +
        '<tr><td>Rejet d’un signalement</td><td>Poids « contre » ≥ poids « pour » + 2.</td></tr>' +
        '<tr><td>Points auteur</td><td>Signalement confirmé +10 ; rejeté −15.</td></tr>' +
        '<tr><td>Points votant</td><td>Vote juste +2 ; vote faux −3 (événements <code>TrustEvent</code>, score clampé −100…1000).</td></tr>' +
        '<tr><td>Niveaux affichés</td><td>NEW (&lt; 20), TRUSTED (20–99), EXPERT (≥ 100).</td></tr>' +
        '</tbody></table>' +
        '<p>Chaque vote est stocké (<code>ReportVote</code>, source <code>USER</code>) avec son poids au moment du vote ; re-voter remplace l’ancien avis et recalcule <code>confirmWeight</code>/<code>denyWeight</code>. Les transitions de statut écrivent des <code>TrustEvent</code> sur les comptes concernés.</p>',
    ),
    section(
      'base',
      '7. Base de données',
      '<p><code>apps/web-backend/prisma/schema.prisma</code> — provider <code>postgresql</code>, client généré (Prisma 7, sortie <code>src/generated/prisma</code>, moduleFormat <code>cjs</code>). 17 modèles :</p>' +
        '<table><thead><tr><th>Modèle (table)</th><th>Champs clés</th><th>Relations</th></tr></thead><tbody>' +
        '<tr><td><code>User</code> (users)</td><td>email unique, passwordHash, displayName, role, locale, trustScore (0), suspendedAt</td><td>1→N RefreshToken, LiveSession, Report, ReportVote, TrustEvent</td></tr>' +
        '<tr><td><code>RefreshToken</code> (refresh_tokens)</td><td>tokenHash unique (SHA-256), expiresAt, lastUsedAt</td><td>N→1 User (Cascade)</td></tr>' +
        '<tr><td><code>Governorate</code> (governorates)</td><td>code unique (ex. TN-53), nameFr, nameAr, isActive (défaut false)</td><td>1→N Locality, Line, Stop</td></tr>' +
        '<tr><td><code>Locality</code> (localities)</td><td>code unique, nameFr, nameAr</td><td>N→1 Governorate ; 1→N Stop</td></tr>' +
        '<tr><td><code>Operator</code> (operators)</td><td>code unique, name</td><td>1→N Line</td></tr>' +
        '<tr><td><code>Line</code> (lines)</td><td>(governorateId, code) unique, nameFr/Ar, type, color, status</td><td>1→N LineDirection, LiveSession, Report</td></tr>' +
        '<tr><td><code>LineDirection</code> (line_directions)</td><td>(lineId, direction) unique, headsignFr/Ar, shape GeoJSON?</td><td>1→N LineStop, Departure, LiveSession, Report</td></tr>' +
        '<tr><td><code>Stop</code> (stops)</td><td>code unique, nameFr/Ar, latitude, longitude</td><td>N→1 Locality/Governorate ; 1→N LineStop</td></tr>' +
        '<tr><td><code>LineStop</code> (line_stops)</td><td>minutesFromStart, l’ordre des arrêts du sens</td><td>LineDirection ↔ Stop</td></tr>' +
        '<tr><td><code>ServiceCalendar</code> (service_calendars)</td><td>dates de validité du service</td><td>1→N Departure</td></tr>' +
        '<tr><td><code>Departure</code> (departures)</td><td>departureMinutes (depuis minuit)</td><td>N→1 LineDirection, ServiceCalendar</td></tr>' +
        '<tr><td><code>LiveSession</code> (live_sessions)</td><td>shareToken unique, status, endReason, dernière position/progression, acceptedPositions</td><td>N→1 User, Line, LineDirection</td></tr>' +
        '<tr><td><code>Report</code> (reports)</td><td>type, status, confirm/denyWeight, expiresAt</td><td>N→1 User, Line ; 1→N ReportVote</td></tr>' +
        '<tr><td><code>ReportVote</code> (report_votes)</td><td>value (CONFIRM/DENY), weight, source</td><td>N→1 Report, User?</td></tr>' +
        '<tr><td><code>TrustEvent</code> (trust_events)</td><td>reason, points, balanceAfter</td><td>N→1 User</td></tr>' +
        '<tr><td><code>FavoriteLine</code> / <code>FavoriteStop</code></td><td>Modèles présents au schéma</td><td><strong>Non utilisés</strong> par l’API web actuelle (aucune route).</td></tr>' +
        '</tbody></table>' +
        '<p>12 énumérations : <code>Role</code> (USER, MODERATOR, ADMIN), <code>Locale</code> (fr, ar), <code>ModerationStatus</code>, <code>LineType</code> (URBAN, SUBURBAN, INTERCITY), <code>Direction</code> (OUTBOUND, INBOUND), <code>LiveSessionStatus</code>, <code>LiveSessionEndReason</code>, <code>ReportType</code>, <code>ReportStatus</code>, <code>VoteValue</code>, <code>VoteSource</code>, <code>TrustEventReason</code>. Aucune table d’audit ni de journal de modération n’existe côté web.</p>' +
        '<pre><code>pnpm --filter @buslive/web-backend run prisma:generate   # client TS dans src/generated/prisma\npnpm --filter @buslive/web-backend run prisma:push       # synchronise le schéma (db push)\npnpm --filter @buslive/web-backend run db:seed           # données de démo idempotentes</code></pre>',
    ),
    section(
      'erreurs',
      '8. Erreurs et validation',
      '<ul>' +
        '<li><strong>400 — validation</strong> : <code>ZodValidationPipe</code> transforme chaque échec zod en message <code>Validation échouée — champ : message ; …</code> (format d’exception Nest standard : <code>{ statusCode, message, error }</code>).</li>' +
        '<li><strong>400 — règle métier</strong> : messages explicites en français (« Partage terminé. », « Locale invalide. », « Rôle invalide. », « Ancien mot de passe incorrect. »…).</li>' +
        '<li><strong>401</strong> : jeton manquant/invalide/expiré, compte suspendu, rôle insuffisant (voir §4).</li>' +
        '<li><strong>404</strong> : ressource introuvable (« Utilisateur introuvable. », « Partage introuvable. ») et route inconnue (réponse Nest par défaut).</li>' +
        '<li>Les exceptions non gérées côté serverless renvoient un JSON <code>BOOT_FAILED</code> explicite (message + pile limitée) plutôt qu’un 500 opaque de la plateforme.</li>' +
        '</ul>',
    ),
    section(
      'frontend',
      '9. Contrat avec le frontend et points d’attention',
      '<p>Le frontend Next.js (<code>apps/web-frontend</code>) appelle l’API en relatif <code>/api/v1/…</code> (proxy <code>BACKEND_URL</code> côté Next, pas de CORS en production démo) et rafraîchit par polling : véhicules ~3 s, partages ~5–7 s, signalements ~15 s, page d’accueil ~60 s. Le futur panneau d’administration doit partir de <strong>ce contrat réel</strong> — en particulier, trois schémas du backend diffèrent des schémas « partagés » de <code>@buslive/shared</code> :</p>' +
        '<table><thead><tr><th>Écran</th><th>Backend réel (fait foi)</th><th>Écart connu</th></tr></thead><tbody>' +
        '<tr><td><code>POST /live/sessions</code></td><td><code>{ label?, lineId?, position }</code> — le sens est résolu par le serveur.</td><td><code>StartLiveSessionSchema</code> (shared) exige <code>lineId</code> + <code>directionId</code> : à aligner avant tout nouvel écran live.</td></tr>' +
        '<tr><td><code>POST /live/sessions/positions</code></td><td><code>{ sessionId, positions[] }</code></td><td><code>PositionBatchSchema</code> (shared) utilise <code>{ points }</code> sans sessionId.</td></tr>' +
        '<tr><td><code>POST /reports</code></td><td><code>reporterLocation { lat, lng }</code></td><td>Le schéma shared utilise <code>position</code>.</td></tr>' +
        '<tr><td><code>GET /reports</code> (public)</td><td>Liste publique filtrée.</td><td><code>myVote</code> jamais renseigné : la route @Public ne fait pas attacher l’utilisateur.</td></tr>' +
        '<tr><td><code>GET /live/lines/:id/vehicles</code></td><td>État complet recalculé à chaque appel.</td><td><code>?since=</code> accepté mais ignoré.</td></tr>' +
        '<tr><td><code>GET /network/…</code></td><td>Listes publiques.</td><td>Pas de filtre <code>status/isActive</code> : les données non publiées peuvent fuiter.</td></tr>' +
        '</tbody></table>' +
        '<div class="note"><strong>À connaître avant de coder l’administration :</strong> il n’existe pas d’endpoint de statistiques, de modération des signalements, ni d’écriture réseau (CRUD lignes/arrêts/horaires) dans ce backend. La seule surface ADMIN est la gestion des utilisateurs (§6.2). Tout le reste est à construire sur le patron décrit au §4.</div>',
    ),
    section(
      'deploiement',
      '10. Déploiement et CI',
      '<ul>' +
        '<li><strong>Vercel</strong> (<code>apps/web-backend/vercel.json</code>) : la commande de build enchaîne build du package partagé, <code>prisma db push</code>, <code>db:seed</code>, puis <code>build:vercel</code> (<code>nest build</code> + bundle CommonJS <code>dist/serverless.bundle.js</code>, car Nest 12 est ESM et le runtime exige du CJS). Réécritures : <code>/api/(.*)</code> → la fonction, et <code>/health</code> → <code>/api/v1/health</code>.</li>' +
        '<li><strong>Attention déploiement</strong> : <code>db push</code> + <code>seed</code> rejoués à chaque déploiement = toute donnée de réseau modifiée manuellement dans Neon est resynchronisée par le seed au prochain déploiement. À découpler avant un usage réel.</li>' +
        '<li><strong>CI</strong> (<code>.github/workflows/ci.yml</code>) : job <code>web</code> (typecheck + build du backend, build du frontend), job de formatage Prettier sur tout le dépôt, et jobs historiques. Node épinglé (22.22.3+) à cause de <code>engine-strict</code>.</li>' +
        '<li><strong>Local</strong> : <code>pnpm dev</code> (tsc-watch) sert le même <code>createApp()</code> que le serverless — le comportement local et production est identique.</li>' +
        '</ul>',
    ),
  ].join('\n');

  return (
    '<!DOCTYPE html>\n<html lang="fr">\n<head>\n<meta charset="utf-8">\n' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
    '<title>BusLive Web Backend — Documentation API</title>\n<style>\n' +
    CSS +
    '\n</style>\n</head>\n<body>\n' +
    '<header><div class="wrap">' +
    '<div class="kicker">BusLive · Backend web</div>' +
    '<h1>Documentation du backend</h1>' +
    '<p>API NestJS + Prisma + Neon du projet web BusLive, documentée pour le développeur qui reprend le code : architecture, authentification, les 28 routes métier, règles live et de confiance, schéma de données, déploiement.</p>' +
    '<div class="chips"><span class="chip">Préfixe /api/v1</span><span class="chip">28 routes métier</span><span class="chip">17 modèles Prisma</span><span class="chip">Sans PostGIS · Sans WebSocket</span><span class="chip">JSON : /api/v1/docs?format=json</span></div>' +
    '</div></header>\n<main>\n' +
    '<nav class="toc"><strong>Sommaire :</strong> ' +
    '<a href="#vue-ensemble">Vue d’ensemble</a><a href="#demarrage">Démarrage</a><a href="#architecture">Architecture</a><a href="#auth">Authentification</a><a href="#routes">Routes</a><a href="#domaines">Domaines</a><a href="#base">Base de données</a><a href="#erreurs">Erreurs</a><a href="#frontend">Contrat frontend</a><a href="#deploiement">Déploiement</a>' +
    '</nav>\n' +
    body +
    '\n</main>\n<footer>Source : <code>apps/web-backend/src/docs/docs-content.ts</code> — page statique, sans accès base ni authentification. URL versionnée équivalente : <code>/api/v1/docs</code>.</footer>\n</body>\n</html>'
  );
}

export function getDocsBody(format: string | undefined): { contentType: string; body: string } {
  if (format === 'json') {
    return {
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify(buildDocsSpec(), null, 2),
    };
  }
  return { contentType: 'text/html; charset=utf-8', body: buildDocsHtml() };
}
