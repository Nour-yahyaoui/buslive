# Cahier des charges — BusLive Web

**Projet :** BusLive — suivi des bus en temps réel par les passagers (Tunisie)  
**Périmètre documenté :** `apps/web-backend` (API web) et `apps/web-frontend` (application web),
**État du document :** descriptif de l'existant et cadrage des écarts — établi par inspection directe du dépôt  
**Date :** 29 décembre 2026

---

## Légende et méthode d'inspection

Toutes les affirmations techniques de ce document reposent sur la lecture effective des fichiers du dépôt. Afin qu'un développeur nouveau puisse distinguer ce qui tourne déjà de ce qui reste à construire, chaque exigence est qualifiée :

| Marqueur       | Signification                                                                            |
| -------------- | ---------------------------------------------------------------------------------------- |
| **[EXISTANT]** | Implémenté et vérifié dans le code source (chemin de fichier indiqué).                   |
| **[DÉDUIT]**   | Nécessité logique déduite de l'architecture existante, sans invention de fonctionnalité. |
| **[PROPOSÉ]**  | Amélioration ou fonctionnalité manquante recommandée, à valider avant développement.     |

**Points de vigilance sur le périmètre :**

- Le dépôt contient deux applications web documentées ici : `apps/web-backend` et `apps/web-frontend` (le « projet web », déployés sur Vercel).
- Le futur panneau d'administration **n'existe pas encore** : il sera construit par le repreneur sur cette API (voir §11). La documentation intégrée au backend (`GET /api/docs`) est sa référence d'API.
- Aucune capture d'écran n'est versionnée dans le dépôt : les descriptions d'interface renvoient aux routes et aux composants réels (`apps/web-frontend/src/app/...`, `apps/web-frontend/src/components/...`).
- Aucun secret n'est reproduit dans ce document : seuls les **noms** de variables d'environnement et les valeurs factices des fichiers `.env.example` sont cités.

---

## 1. Présentation du projet et objectifs

### 1.1 Concept métier [EXISTANT]

BusLive est une application de transport en commun pour la Tunisie, lancée à titre de démonstration à **Mahdia, Ksour Essef et Salakta** (`README.md`, `apps/web-frontend/src/app/page.tsx`). Le principe, formulé dans l'accueil : « Savoir où est son bus, grâce aux passagers ».

- Un passager **dans le bus** partage la position de son téléphone ; cette position devient la position du bus pour tous les autres usagers, agrégée anonymement.
- La communauté **signale** les incidents (bus non venu, passé trop tôt, plein, retard, panne, arrêt déplacé) et **vote** pour confirmer ou infirmer chaque alerte.
- Le système calcule une **confiance** par utilisateur à partir de l'issue des signalements et des votes (`apps/web-backend/src/reports/reports.service.ts`, `packages/shared/src/trust.ts`).

### 1.2 Objectifs du sous-système web [EXISTANT]

Le projet web est un **port du backend mobile vers une architecture serverless** (`apps/web-backend/README.md`, `apps/web-backend/prisma/schema.prisma`) :

| Objectif                          | Réalisation effective                                                                                                                                                             |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Déploiement serverless sur Vercel | Une fonction unique `api/index.ts` charge `dist/serverless.bundle.js` (CommonJS) produit par `build:vercel` ; réécriture `/api/*` via `vercel.json`.                              |
| Base PostgreSQL sans PostGIS      | Neon (PostgreSQL standard) ; tracés stockés en GeoJSON `Json`, calculs géographiques en TypeScript (`packages/shared/src/geo.ts`, `apps/web-backend/src/common/geo/polyline.ts`). |
| Temps réel sans WebSocket         | Rafraîchissement REST périodique (3 s à 7 s côté client) ; **état des sessions en base**, aucune mémoire persistante supposée entre deux appels.                                  |
| Expérience web grand public       | Next.js 16 + React 19 + Tailwind CSS 4 + Leaflet, interface en français, données de démonstration accessibles hors ligne.                                                         |

### 1.3 Adresses de démonstration [EXISTANT]

| Application            | URL documentée dans `README.md`                                 |
| ---------------------- | --------------------------------------------------------------- |
| Frontend web (Next.js) | `https://buslive-web.vercel.app`                                |
| API web (NestJS)       | `https://buslive-web-backend.vercel.app/api/v1/health`          |
| Documentation de l'API | `GET /api/docs` sur le backend (alias versionné `/api/v1/docs`) |

Comptes du seed (`apps/web-backend/prisma/seed.ts`) : `demo@buslive.app` (rôle `ADMIN`) et `user@buslive.app` (rôle `USER`), mot de passe de démonstration `Demo1234`.

> **Attention [DÉDUIT] :** les lignes, arrêts et horaires du seed sont **fictifs** (`apps/web-backend/prisma/seed.ts`, `README.md`). Le script Vercel de build du backend relance `prisma db push` puis `db:seed` (idempotents) à chaque déploiement : toute donnée de réseau modifiée manuellement dans Neon est resynchronisée avec le seed lors du prochain déploiement.

---

## 2. Périmètre et utilisateurs cibles

### 2.1 Périmètre fonctionnel du web [EXISTANT]

**Inclus :** consultation du réseau (gouvernorats, lignes, arrêts, horaires), suivi des bus en direct, partage de position avec lien public, signalements communautaires avec votes pondérés, authentification par email/mot de passe, profil et gestion des rôles utilisateurs (côté API).

**Hors périmètre du web (non couvert par `apps/web-backend` / `apps/web-frontend`) :** favoris, alertes et notifications push Firebase, covoiturage, stations de louage, propositions d'arrêts, modération humaine des signalements, journal de modération, cartes de passages « prochains passages » temps réel via Socket.io, paiements (`docs/ARCHITECTURE.md`).

### 2.2 Utilisateurs cibles [EXISTANT / DÉDUIT]

| Profil                         | Besoins                                                                                                                                                                                        | Accès actuel                                                                                              |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| **Passager anonyme**           | Voir les lignes, les arrêts, les bus en direct, les signalements actifs, ouvrir un lien `/share/:token`.                                                                                       | Routes `@Public()` de l'API ; toutes les pages sauf `/share` (démarrage) et `/reports` (formulaire/vote). |
| **Passager connecté (`USER`)** | Démarrer/arrêter un partage de position, créer un signalement, voter, gérer son profil et son mot de passe.                                                                                    | JWT Bearer ; `POST /live/sessions`, `POST /reports`, `POST /reports/vote`, `/users/me`.                   |
| **Modérateur (`MODERATOR`)**   | [EXISTANT API] Rôle reconnu par `hasMinRole` et `@MinRole` ; **aucune route dédiée dans `apps/web-backend`**. le rôle est prêt pour les futures routes du panneau d'administration (voir §11). | Voir §4 et §11.                                                                                           |
| **Administrateur (`ADMIN`)**   | [EXISTANT API] Lister les utilisateurs, changer les rôles, suspendre/réactiver. [PROPOSÉ] Servir de base au futur panneau d'administration (réseau, modération, statistiques — voir §11).      | 4 routes `@MinRole('ADMIN')` dans `apps/web-backend/src/users/users.controller.ts`.                       |

---

## 3. Exigences fonctionnelles

### 3.1 Consultation du réseau [EXISTANT]

- **RF-01** Afficher les gouvernorats, lignes (avec couleur, code, type, gouvernorat et sens) et arrêts (`GET /network/governorates`, `/network/lines`, `/network/stops`).
- **RF-02** Rechercher une ligne par code, nom français ou nom arabe (`?search=`), filtrer par gouvernorat (`?governorateId=`) — `apps/web-backend/src/network/network.service.ts`.
- **RF-03** Afficher la fiche d'une ligne : tracé GeoJSON par sens, liste ordonnée des arrêts avec minutes depuis le terminus, calendriers et départs (`GET /network/lines/:id`, `GET /network/directions/:id/trips?date=`).
- **RF-04** Projeter un horaire de départ en une liste de « trips » journaliers : un départ = `departureMinutes` rattaché à un `ServiceCalendar` (jours booléens + plage de dates) ; les heures d'arrêt sont calculées par `departureMinutes + minutesFromStart` (`NetworkService.getTrips`).

### 3.2 Suivi des bus en direct [EXISTANT]

- **RF-05** Récupérer les bus actifs d'une ligne (`GET /live/lines/:id/vehicles`), calculés à chaque appel depuis `LiveSession` et regroupés par `groupIntoVehicles` (`packages/shared/src/live.ts`).
- **RF-06** Considérer comme « bus » un groupe de passagers distants de **moins de 150 m** sur le même sens, avec position moyenne pondérée par la confiance et identifiant stable `vehicle-<plus petit sessionId>`.
- **RF-07** Masquer les positions vieilles de plus de **120 s** (`staleAfterSeconds`) et clôturer automatiquement les sessions inactives depuis **10 min** ou dépassant **180 min** (`LiveService.expireInactiveSessions`).
- **RF-08** Afficher le nombre de passagers partageant chaque bus (`sharers`), **sans jamais exposer leur identité** sur la carte publique (`apps/web-backend/src/live/live.service.ts`).

### 3.3 Partage de position (« Je suis dans le bus ») [EXISTANT]

- **RF-09** Exiger une session authentifiée pour démarrer un partage (`POST /live/sessions`). La direction est déduite automatiquement de la position GPS la plus proche (`NetworkService.findNearestDirection`), avec restriction optionnelle à une ligne.
- **RF-10** Générer un jeton public `shareToken` (UUID) et une URL `${FRONTEND_URL || PUBLIC_URL}/share/:token`, avec libellé libre optionnel (`≤ 80` caractères).
- **RF-11** Accepter des lots de **1 à 20 positions** (`POST /live/sessions/positions`) en appliquant les règles de `LIVE_RULES` (`packages/shared/src/live.ts`) :

| Règle                      | Valeur                                  | Effet                                                    |
| -------------------------- | --------------------------------------- | -------------------------------------------------------- |
| Précision GPS maximale     | `100 m`                                 | Rejet si `accuracy > 100`                                |
| Intervalle minimal         | `5 s`                                   | Rejet si deux positions trop rapprochées dans le temps   |
| Vitesse maximale plausible | `120 km/h` (contrôle au-delà de `50 m`) | Rejet si déplacement impossible                          |
| Distance maximale au tracé | `300 m`                                 | Rejet si le point est hors corridor                      |
| Refus « hors fenêtre »     | `3` consécutifs                         | Clôture automatique de la session (`endReason=INACTIVE`) |
| Taille maximale d'un lot   | `20` positions                          | Validation Zod                                           |

- **RF-12** Permettre l'arrêt manuel (`DELETE /live/sessions/:id`, `endReason=USER`) et consulter ses 20 dernières sessions (`GET /live/sessions`).
- **RF-13** Exposer une vue publique par jeton (`GET /live/share/:token`) avec statut `ACTIVE` ou `ENDED`, nom du partageur, position, avancement en minutes et tracé/arrêts ; **sans authentification**.

### 3.4 Signalements et confiance [EXISTANT]

- **RF-14** Créer un signalement authentifié (`POST /reports`) parmi 6 types (`REPORT_TYPES` dans `packages/shared/src/reports.ts`) : `NOT_CAME`, `PASSED`, `FULL`, `DELAYED`, `BREAKDOWN`, `STOP_MOVED`. Champs optionnels : `directionId`, `stopId`, `serviceDate`, `scheduledMinutes`, `delayMinutes`, `reporterLocation`.
- **RF-15** Calculer `reporterDistanceMeters` (distance entre le GPS du rapporteur et l'arrêt déclaré) et fixer une durée de vie de **90 minutes** (`REPORT_TTL_MS`).
- **RF-16** Lister les signalements **actifs et non expirés**, avec filtres `lineId`, `stopId`, `directionId`, et indication `myVote` si l'utilisateur est connecté (`GET /reports`, `@Public()`).
- **RF-17** Vote pondéré (`POST /reports/vote`, `CONFIRM` ou `DENY`) : un seul vote par utilisateur (remplaçable), interdiction de voter son propre signalement ; poids `clamp(1 + trustScore/20, 0.5, 3)`.
- **RF-18** Résolution automatique dès qu'un seuil de **3** est atteint en poids (`CONFIRM_THRESHOLD`, `DENY_THRESHOLD`) : statut `CONFIRMED` ou `REJECTED`, `+5` ou `-3` de confiance pour le rapporteur et `+1` pour le votant, avec écritures `TrustEvent` (`REPORT_CONFIRMED`, `REPORT_REJECTED`, `VOTE_CORRECT`). Les signalements non résolus passent `EXPIRED` après 90 min.

### 3.5 Authentification et profil [EXISTANT]

- **RF-19** Connexion email/mot de passe (`POST /auth/login`), vérification Argon2id (`@node-rs/argon2`), blocage des comptes suspendus.
- **RF-20** Émettre un couple JWT d'accès (**900 s** par défaut) + jeton de rafraîchissement opaque (`randomBytes(48)` dont seul le hash SHA-256 est stocké en base, **30 jours** par défaut).
- **RF-21** Rotation du refresh à chaque `POST /auth/refresh` (l'ancien jeton est supprimé), déconnexion unitaire (`POST /auth/logout`) ou globale (`POST /auth/logout-all`).
- **RF-22** Consulter et modifier son profil (`GET/PATCH /users/me` : `displayName ≤ 80`, `locale` `fr|ar`) et changer son mot de passe (`POST /users/me/password`, ancien mot de passe vérifié, nouveau `8..200` caractères).

### 3.6 Documentation API et amorce d'administration [EXISTANT / PROPOSÉ]

- **RF-23 [EXISTANT]** `GET /users`, `PATCH /users/:id/role`, `POST /users/:id/suspend`, `POST /users/:id/unsuspend`, tous protégés par `@MinRole('ADMIN')`.
- **RF-24 [EXISTANT]** Documentation intégrée au backend : `GET /api/docs` (alias `GET /api/v1/docs`, `?format=json` pour la spécification JSON), servie par `src/docs/` — architecture, authentification, catalogue des routes, règles live/confiance, schéma de données.
- **RF-25 [PROPOSÉ]** Futur panneau d'administration construit par le repreneur sur `/api/v1/admin/*` (voir §11) : tableau de bord, modération, gestion du réseau, journal d'audit.

---

## 4. Rôles et permissions

### 4.1 Modèle de rôles [EXISTANT]

Défini dans `packages/shared/src/user.ts` et `apps/web-backend/prisma/schema.prisma` :

```ts
export const ROLES = ['USER', 'MODERATOR', 'ADMIN'] as const;
export function hasMinRole(role: Role, minRole: Role): boolean {
  return ROLES.indexOf(role) >= ROLES.indexOf(minRole);
}
```

La hiérarchie est donc `USER < MODERATOR < ADMIN`. Deux gardes globales sont enregistrées dans `AuthModule` (`APP_GUARD`) : `JwtAuthGuard` (toutes les routes sauf `@Public()`) puis `RolesGuard` (vérifie `@MinRole`, décorateur défini dans `src/auth/decorators/min-role.decorator.ts`).

### 4.2 Matrice des permissions réelles de `apps/web-backend` [EXISTANT]

| Famille de routes                                                                                                | Public | `USER` | `MODERATOR` | `ADMIN` |
| ---------------------------------------------------------------------------------------------------------------- | :----: | :----: | :---------: | :-----: |
| `GET /health`, `/health/live`                                                                                    |   ✔    |   ✔    |      ✔      |    ✔    |
| `POST /auth/login`, `/refresh`, `/logout`                                                                        |   ✔    |   ✔    |      ✔      |    ✔    |
| `GET /network/*`, `GET /reports`, `GET /live/share/:token`, `GET /live/lines/:id/vehicles`                       |   ✔    |   ✔    |      ✔      |    ✔    |
| `POST /auth/me`, `/logout-all`, `GET/PATCH /users/me`, `POST /users/me/password`                                 |   ✘    |   ✔    |      ✔      |    ✔    |
| `POST /live/sessions*`, `DELETE /live/sessions/:id`, `GET /live/sessions`, `POST /reports`, `POST /reports/vote` |   ✘    |   ✔    |      ✔      |    ✔    |
| `GET /users`, `PATCH /users/:id/role`, `POST /users/:id/suspend`, `/unsuspend`                                   |   ✘    |   ✘    |      ✘      |    ✔    |

**Constat important [EXISTANT] :** le rôle `MODERATOR` n'ouvre **aucune route supplémentaire** dans `apps/web-backend` par rapport à `USER`. Il n'existe aucun décorateur `@MinRole('MODERATOR')` dans ce package. Le rôle est néanmoins prêt à être exigé par de futures routes (`@MinRole('MODERATOR')`) du panneau d'administration.

**Faiblesse à corriger [PROPOSÉ] :** `UsersService.suspendUser` et `setRole` ne bloquent pas l'auto-modification ni la rétrogradation du dernier `ADMIN`. Par ailleurs, la suspension ne révoque pas les jetons d'accès JWT déjà émis (validité jusqu'à 15 min) ni les refresh tokens en base.

---

## 5. Description détaillée des pages

### 5.1 Application web `apps/web-frontend` [EXISTANT]

Routes Next.js App Router (tous les fichiers sont sous `apps/web-frontend/src/app/`) :

| Route            | Fichier                  | Finalité                                                                                                   | Authentification                         |
| ---------------- | ------------------------ | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `/`              | `page.tsx`               | Accueil : héros, état du service, carte du réseau, recherche de lignes, statistiques, signalements récents | Publique                                 |
| `/lines/[id]`    | `lines/[id]/page.tsx`    | Fiche détaillée d'une ligne : tracé, sens, arrêts, départs, bus en direct, signalements                    | Publique                                 |
| `/share`         | `share/page.tsx`         | Démarrer/arrêter le partage de position, lien public, historique et statistiques                           | Requise (écran de connexion sinon)       |
| `/share/[token]` | `share/[token]/page.tsx` | Suivi public d'un partage par jeton, rafraîchi toutes les 3 s                                              | Publique                                 |
| `/reports`       | `reports/page.tsx`       | Formulaire de signalement + liste filtrable des alertes actives avec votes                                 | Lecture publique ; écriture/vote requise |
| `/login`         | `login/page.tsx`         | Connexion email/mot de passe, redirection `?next=` (par défaut `/share`)                                   | Publique                                 |

#### `/` — Accueil

- **Héros** (`bg-gradient-to-br from-ink via-[#103655] to-ocean`, grille `hero-grid`) : pastille géographique « Mahdia · Ksour Essef · Salakta », pastille d'état (`StatusPill` : `Connexion au service…`, `En direct · données à jour`, `API en ligne · base indisponible`, `Service indisponible · aperçu démo`), titre, sous-titre, deux CTA (« Je suis dans le bus » jaune `sun`, « Signaler un problème » translucide).
- **Compteurs** : nombre de lignes suivies, d'arrêts référencés et de bus en direct (grille 3 colonnes, `stat-value` en chiffres tabulaires).
- **Carte** (`MapPanel` → `MapCanvas`) : tracés `OUTBOUND` de toutes les lignes, arrêts, marqueurs de bus ; centre par défaut `[35.47, 11.02]`, zoom 12, `fitBounds` automatique.
- **Lignes et horaires** : champ de recherche (`Rechercher une ligne…`), bouton d'actualisation, grille `sm:grid-cols-2 lg:grid-cols-4` de `LineCard` (code coloré, pastille « N bus en direct » / « Aucun bus partagé », type de ligne, nombre d'arrêts, lien vers la fiche).
- **Signalements récents** : 4 `ReportCard` maximum, lien « Tout voir ».
- **Rafraîchissement** : bus et signalements toutes les **5 s** (`Promise.allSettled` sur `api.vehicles(line.id)`), horodatage « Dernière mise à jour ».
- **Mode dégradé** : si l'API ne répond pas, `status='demo'` affiche `DEMO_LINES` / `DEMO_STOPS` (`src/lib/demo-data.ts`, 4 lignes et 14 arrêts) avec bannière explicite et **aucune position live simulée**.

#### `/lines/[id]` — Fiche ligne

- Fil d'Ariane « Toutes les lignes », en-tête avec pastille de code colorée, nom, gouvernorat, nombre de sens/arrêts, CTA « Je suis dans ce bus » (pré-remplit `?lineId=&directionId=`).
- Sélecteur de sens (boutons `headsignFr`, actif en `bg-ink`).
- Carte Leaflet de 460 px de haut avec bouton de géolocalisation « Afficher ma position » (`Crosshair`) et légende « N bus en direct sur ce sens ».
- Trois panneaux latéraux (`card p-5`) : « Passagers en direct » (nombre de passagers par bus et avancement), « Prochains départs aujourd'hui » (jusqu'à 8 horaires calculés depuis `api.trips`), « Arrêts du parcours » (timeline verticale nom + « +X min depuis le terminus »).
- Section « Signalements sur cette ligne » (`ReportCard` en grille 2 colonnes).
- Polling : bus **3 s**, signalements **15 s** ; départs chargés au changement de sens.

#### `/share` — Partage de position

- Écran « Connectez-vous pour partager votre position » si anonyme (`Lock`, lien `/login?next=/share`).
- Formulaire « Démarrer un nouveau partage » : sélection ligne + sens, libellé optionnel (`maxLength=80`), encart de rappel des règles GPS, bouton « Démarrer le partage ».
- Géolocalisation : `getCurrentPosition` puis `watchPosition` (`enableHighAccuracy`, `maximumAge=3000`, `timeout=15000`) ; mise en tampon des échantillons et envoi par lots **toutes les 7 s** (ou dès `maxBatchSize=20`), avec espacement `minIntervalSeconds=5`.
- État « Partage en cours » (fond vert dégradé) : lien public copiable (`navigator.clipboard`), bouton « Voir » (nouvel onglet), 4 indicateurs (précision GPS, positions acceptées, ignorées, avancement), bouton rouge « Arrêter le partage ».
- Alertes `Notice` : précision GPS faible, position à plus de 300 m du tracé, erreur réseau.
- Historique des sessions : `GET /live/sessions` (20 dernières), dont sessions `ACTIVE` et `ENDED`.

#### `/share/[token]` — Lien public

- Polling toutes les **3 s** (`usePolling`) sur `GET /live/share/:token`.
- État `ACTIVE` : pastille « En direct », nom de la ligne, « Partagé par … », libellé, dernière mise à jour relative, carte rectangulaire 460 px, encart d'avancement « X min d'avancement sur le parcours », `Notice` explicative (disparition à la fin ou après 10 min d'inactivité).
- État `ENDED` : écran « Ce partage est terminé » avec lien vers l'accueil et vers `/share`.
- Jeton inconnu : « Partage introuvable ».

#### `/reports` — Signalements

- Formulaire « Nouveau signalement » (connecté uniquement) : grille de 6 boutons de type avec emoji + libellé (`REPORT_LABELS`), sélection ligne, arrêt (filtré sur les arrêts de la ligne), retard estimé (`0..240` min), récupération opportuniste de la position GPS (timeout 4 s), bouton « Publier le signalement ».
- Liste « Alertes actives (N) » : filtre « Toutes les lignes », rafraîchissement manuel + polling **15 s**, grille 2 colonnes de `ReportCard`.
- `ReportCard` : emoji + libellé, lien vers la ligne, retard approximatif, distance au arrêt, horodatage relatif, compteurs Confirmer / Non et poids de confiance, boutons « Confirmer » / « Non » (ou lien de connexion).

#### `/login` — Connexion

- Formulaire email + mot de passe (`autoComplete`), `Notice` d'erreur, bouton « Se connecter », bloc « Comptes de démonstration ».
- Après succès : `router.push(next)` si `next` commence par `/`, sinon `/share`.

---

## 6. Parcours utilisateurs et flux métier

### 6.1 Parcours « Je suis dans le bus » [EXISTANT]

```text
Passager → /login (POST /auth/login → accessToken + refreshToken)
         → /share : choix ligne/sens + libellé → "Démarrer le partage"
         → getCurrentPosition → POST /live/sessions
              └─ findNearestDirection + projectOnRoute → création LiveSession + shareToken
         → watchPosition → tampon → POST /live/sessions/positions (toutes les 7 s)
              └─ filtres accuracy / intervalle / vitesse / distance au tracé
              └─ mise à jour lastLatitude, lastProgressMinutes, compteurs accepted/rejected
         → lien /share/:token copié et envoyé
         → autres usagers : GET /live/lines/:id/vehicles (3 s) → groupIntoVehicles → carte
         → arrêt manuel DELETE /live/sessions/:id (ou expiration 10 min / 180 min)
```

### 6.2 Parcours « Signalement communautaire » [EXISTANT]

```text
Passager → /reports → type + ligne + arrêt + retard (optionnel) + GPS
         → POST /reports (confiance du rapporteur = 1, TTL 90 min, status ACTIVE)
         → autres usagers : GET /reports (15 s) → ReportCard
         → POST /reports/vote { CONFIRM | DENY }
              └─ poids = clamp(1 + trustScore/20, 0.5, 3)
              └─ si confirmWeight >= 3 → CONFIRMED (+5 rapporteur, +1 votant)
              └─ si denyWeight >= 3    → REJECTED  (-3 rapporteur, +1 votant)
         → sinon expiration automatique à 90 min → EXPIRED
```

### 6.3 Parcours « Consultation d'une ligne » [EXISTANT]

```text
Visiteur → / → GET /network/lines + /network/stops + /health/live
         → recherche locale (code / nomFr / gouvernorat) → clic LineCard
         → /lines/:id → GET /network/lines/:id + GET /network/directions/:id/trips
         → polling GET /live/lines/:id/vehicles (3 s) et GET /reports?lineId= (15 s)
         → changement de sens → rechargement des départs + filtrage des bus par directionId
```

### 6.4 Parcours « Prise en main par le développeur repreneur » [EXISTANT]

Le développeur qui reprend le projet ouvre `GET /api/docs` sur le backend local ou déployé : architecture, authentification, catalogue des 28 routes, règles live/confiance, schéma Prisma et points d'attention du contrat frontend. Il peut alors ajouter des routes protégées dans le même patron (`@MinRole`, schéma zod, service) pour construire le futur panneau d'administration (§11).

---

## 7. Spécifications UI/UX et design

### 7.1 Système de design [EXISTANT]

Défini dans `apps/web-frontend/src/app/globals.css` (`@import 'tailwindcss'` + `@theme`) et `apps/web-frontend/tailwind.config` implicite (Tailwind 4) :

| Jeton                | Valeur    | Usage observé                                        |
| -------------------- | --------- | ---------------------------------------------------- |
| `--color-ink`        | `#0b2136` | Texte principal, bouton secondaire, bandeaux sombres |
| `--color-ink-soft`   | `#334e68` | Textes secondaires, libellés, métadonnées            |
| `--color-ocean`      | `#0e7490` | Couleur primaire, liens, marqueurs d'arrêt, focus    |
| `--color-ocean-dark` | `#0b5c73` | Survol du bouton primaire                            |
| `--color-sand`       | `#f7f5f0` | Fond de page, encarts, pistes de formulaire          |
| `--color-sun`        | `#f59e0b` | CTA « Je suis dans le bus », accents du héros        |
| `--color-mint`       | `#10b981` | Pastilles « en direct », état de service             |
| Fond carte Leaflet   | `#e8f1f2` | `.buslive-map`                                       |

**Typographie [EXISTANT] :** pile système `system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif` ; hiérarchie `text-4xl/5xl` (titre héros), `text-2xl/3xl` (titres de page), `text-xl` (sections), `text-sm`/`text-xs` (métadonnées), graisses `font-extrabold` / `font-bold` / `font-semibold` ; `font-variant-numeric: tabular-nums` pour les compteurs.

**Composants et espacements [EXISTANT] :**

- `.card` : fond blanc, bordure `1px rgb(11 33 54 / 8%)`, `border-radius: 1.25rem`, ombre `0 4px 20px rgb(11 33 54 / 5%)`.
- `.btn-primary` / `.btn-secondary` : `border-radius: 0.85rem`, `padding: 0.7rem 1.2rem`, `font-weight: 600`, transition 150 ms ; état `:disabled` (`opacity 0.55`).
- `.input` : `border-radius: 0.75rem`, focus `border-color: ocean` + halo `3px rgb(14 116 144 / 15%)`.
- `.chip` : pilule `9999px`, `0.75rem`, `font-weight: 600`.
- `.skeleton` / `.skeleton-dark` : dégradé animé (`1.5 s`), animation désactivée si `prefers-reduced-motion: reduce`.
- Cartes Leaflet : `.bus-marker` 40×40 px cercle ocean avec l'icône bus et pulsation `bus-pulse 2.2 s`, `.stop-marker` 12 px blanc bordé ocean, `.user-marker` 18 px bleu `#2563eb`, popups arrondis 14 px.

### 7.2 Navigation et structure [EXISTANT]

- `AppShell.tsx` : en-tête `sticky top-0 z-[500]` avec logo « BusLive », 3 liens (`Accueil`, `Partager`, `Signalements`), séparateur, puis état utilisateur (nom + bouton déconnexion) ou bouton « Connexion » ; libellés masqués sous `sm` (icônes seules).
- Pied de page : « BusLive · Mahdia & Ksour Essef — « Savoir où est son bus, grâce aux passagers » » + « Réseau de démonstration · lignes et horaires fictifs ».
- Conteneur central `max-w-6xl` (1152 px), `px-4 sm:px-6`.

### 7.3 Responsive et accessibilité [EXISTANT]

- Grilles adaptatives : `grid-cols-2 sm:grid-cols-3`, `grid-cols-2 sm:grid-cols-2 lg:grid-cols-4` (lignes), `md:grid-cols-2` (signalements), `lg:grid-cols-[1.6fr_1fr]` (fiche ligne), `sm:grid-cols-2` (formulaire de partage), `sm:flex-row` (pied de page).
- Squelettes de chargement calqués sur la géométrie réelle, avec `aria-busy="true"`, `aria-live="polite"` et texte `sr-only` (`Skeleton.tsx`, `page.tsx`, `share/page.tsx`).
- `focus-visible:outline-2 outline-ocean` sur `LineCard`, `aria-label` sur la recherche, `prefers-reduced-motion`.
- **[PROPOSÉ] :** les pages `/share/[token]` et `/lines/[id]` n'ont pas encore de `metadata` spécifiques (seul `layout.tsx` définit le titre par défaut) ; aucune traduction arabe n'est branchée côté web bien que `locale: 'ar'` existe en base.

---

## 8. Architecture technique

### 8.1 Monorepo pnpm [EXISTANT]

```
buslive/                       packageManager pnpm@10.34.7, Node >= 22.18 (.nvmrc: 22.19.0)
├── apps/
│   ├── web-backend/           NestJS 12 + Prisma 7 + Express + Zod → Vercel (serverless)
│   ├── web-frontend/          Next.js 16 + React 19 + Tailwind 4 + Leaflet → Vercel
├── packages/shared/           Types, schémas Zod, règles métier pures (LIVE_RULES, TRUST_RULES…)
├── deploy/                    Dockerfiles, Caddy, Compose production, sauvegardes
└── .github/workflows/ci.yml   4 jobs : quality, e2e, deploy, web
```

- Scripts racine (`package.json`) : `pnpm dev:web-backend` (port 3000), `pnpm dev:web` (port 3001), `pnpm build:shared`, `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm test`, `pnpm build`.
- `.npmrc` : `engine-strict=true`, `shell-emulator=true`, `save-prefix=^`. La CI utilise Node `22.22.3` pour satisfaire les moteurs du lockfile (voir `.github/workflows/ci.yml`), tandis que `.nvmrc` et les images Docker restent à `22.19.0`.

### 8.2 Backend `apps/web-backend` [EXISTANT]

| Couche        | Fichiers                                                                                   | Responsabilité                                                                                                                                                                                                                       |
| ------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Entrée locale | `src/main.ts` → `src/app-server.ts`                                                        | `createApp()` : Helmet, CORS (`CORS_ORIGINS` ou `FRONTEND_URL`), préfixe global `api/v1`, écoute `PORT` (3000) sur `0.0.0.0`.                                                                                                        |
| Entrée Vercel | `api/index.ts` → `dist/serverless.bundle.js` → `src/serverless.ts` → `getExpressHandler()` | Une fonction serverless unique, bundle CJS (Nest 12 étant ESM), initialisation paresseuse mise en cache sur instance chaude, erreur `BOOT_FAILED` JSON explicite.                                                                    |
| Modules       | `src/app.module.ts`                                                                        | `ConfigModule.forRoot({ validate: validateEnv })`, `PrismaModule` (global), `HealthModule`, `AuthModule` (global), `UsersModule`, `NetworkModule`, `LiveModule`, `ReportsModule`, `DocsModule` (documentation publique `/api/docs`). |
| Validation    | `src/common/validation/zod-validation.pipe.ts` + `*.schemas.ts` + `@buslive/shared`        | Rejet `400 BadRequestException` avec détail des champs.                                                                                                                                                                              |
| Accès données | `src/prisma/prisma.service.ts`                                                             | `PrismaClient` avec `PrismaPg` (driver adapter `pg`) ; `$connect()` en `onModuleInit` sans faire échouer le boot serverless si la base est momentanément injoignable.                                                                |

> **Note de maintenance [EXISTANT] :** les commentaires de `src/main.ts` et `src/serverless.ts` mentionnent encore une ancienne architecture (`api/[...path].ts`, « preset NestJS non utilisé »), alors que l'entrée active est `api/index.ts` + `build:vercel` (`nest build && build:serverless`). À mettre à jour pour éviter d'induire un développeur en erreur.

### 8.3 Frontend `apps/web-frontend` [EXISTANT]

- `next.config.ts` : `reactStrictMode: true` ; `rewrites()` proxie `/api/:path*` vers `${BACKEND_URL || 'http://127.0.0.1:3000'}/api/:path*`. Sans `NEXT_PUBLIC_API_URL`, le navigateur n'appelle que des URL relatives `/api/v1/...` (pas de CORS).
- `src/lib/api.ts` : client `fetch` avec `ApiError`, `NetworkError`, `refreshTokens()` en _single-flight_ (`refreshPromise`), rejeu unique d'une requête après `401`, fin de suffixe `/api/v1`.
- `src/lib/auth-context.tsx` : `AuthProvider` (user, loading, login, logout, refreshUser) ; en cas de `NetworkError` au chargement, l'utilisateur n'est pas déconnecté.
- `src/lib/use-polling.ts` : polling générique avec nettoyage de l'intervalle à la démonte.
- `src/lib/demo-data.ts` : jeu hors ligne (4 lignes : `1`, `2`, `10`, `11` ; 14 arrêts) reproduisant le seed.
- `src/lib/types.ts` : DTOs TypeScript alignés sur les réponses JSON du backend ; `src/lib/format.ts` : minutes → `HH:MM`, durées, dates relatives `fr-FR`, libellés des types de signalements et de lignes.

### 8.4 Intégrations externes [EXISTANT]

| Service                           | Rôle                                                                | Référence                                                   |
| --------------------------------- | ------------------------------------------------------------------- | ----------------------------------------------------------- |
| **Neon** (PostgreSQL standard)    | Persistance unique de la pile web (`DATABASE_URL`)                  | `apps/web-backend/.env.example`, `prisma.config.ts`         |
| **Vercel**                        | Hébergement des deux projets `buslive-web` et `buslive-web-backend` | `apps/web-frontend/README.md`, `apps/web-backend/README.md` |
| **OpenStreetMap**                 | Tuiles cartographiques Leaflet (`{s}.tile.openstreetmap.org`)       | `MapCanvas.tsx`                                             |
| **Geolocation API** du navigateur | `getCurrentPosition` / `watchPosition`                              | `share/page.tsx`, `lines/[id]/page.tsx`, `reports/page.tsx` |
| **Clipboard API**                 | Copie du lien de partage public                                     | `share/page.tsx`                                            |
| `@buslive/shared`                 | Règles et schémas partagés (Zod, géométrie, constantes)             | `packages/shared/src/`                                      |

Aucune intégration Firebase, Brevo, Stripe ou GTFS automatique n'est présente dans `apps/web-backend` / `apps/web-frontend`.

### 8.5 Configuration et variables d'environnement [EXISTANT — noms uniquement]

| Application         | Variables                                                                                                                                               | Détail non sensible                                                                                                                                                                                                                                        |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/web-backend`  | `NODE_ENV`, `PORT`, `DATABASE_URL`, `CORS_ORIGINS`, `JWT_ACCESS_SECRET`, `JWT_ACCESS_TTL_SECONDS`, `JWT_REFRESH_TTL_DAYS`, `PUBLIC_URL`, `FRONTEND_URL` | Validées au démarrage par `src/config/env.schema.ts` (Zod) ; `JWT_ACCESS_SECRET` ≥ 32 caractères ; TTL par défaut 900 s / 30 j. `FRONTEND_URL` sert à construire `shareUrl` et est lu au démarrage de la fonction → redéploiement requis après changement. |
| `apps/web-frontend` | `BACKEND_URL`, `NEXT_PUBLIC_API_URL`                                                                                                                    | `BACKEND_URL` cible du rewrite serveur (défaut `http://127.0.0.1:3000`) ; `NEXT_PUBLIC_API_URL` force un appel direct navigateur (nécessite `CORS_ORIGINS`).                                                                                               |

⚠️ **Vercel Deployment Protection [EXISTANT, documenté]** : si la protection reste active sur le projet backend, le proxy server-side de Next reçoit un 401 ; il faut la désactiver ou utiliser un domaine personnalisé (`apps/web-frontend/README.md`, `apps/web-backend/README.md`).

---

## 9. Spécifications backend et API

### 9.1 Conventions [EXISTANT]

- Préfixe global : **`/api/v1`** (`API_PREFIX = 'api'` + `setGlobalPrefix('api/v1')`), **seule exception** : `GET /api/docs` hors préfixe (documentation publique).
- Entrées validées par `ZodValidationPipe` ; erreurs HTTP standard NestJS (`400`, `401`, `404`) avec message en français.
- Authentification : en-tête `Authorization: Bearer <accessToken>` ; `JwtAuthGuard` recharge l'utilisateur en base à **chaque requête** et rejette les comptes suspendus.
- `@Public()` contourne `JwtAuthGuard` ; `@MinRole('ADMIN')` ajoute la vérification hiérarchique via `RolesGuard`.

### 9.2 Catalogue complet des routes [EXISTANT]

| Méthode & chemin                    | Accès     | Corps / paramètres                                       | Réponse (résumé)                                                                                            | Source                          |
| ----------------------------------- | --------- | -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------- |
| `GET /health`                       | Public    | —                                                        | `{ status: 'ok', time }`                                                                                    | `health/health.controller.ts`   |
| `GET /health/live`                  | Public    | —                                                        | `{ status: 'ok'\|'error', database }` (`SELECT 1`)                                                          | `health/health.controller.ts`   |
| `POST /auth/login`                  | Public    | `{ email, password }`                                    | `{ accessToken, refreshToken }`                                                                             | `auth/auth.controller.ts`       |
| `POST /auth/refresh`                | Public    | `{ refreshToken }`                                       | nouvelle paire (rotation)                                                                                   | `auth/auth.service.ts`          |
| `POST /auth/logout`                 | Public    | `{ refreshToken }`                                       | suppression du jeton                                                                                        | `auth/auth.service.ts`          |
| `POST /auth/logout-all`             | Auth      | —                                                        | `{ success: true }`                                                                                         | `auth/auth.controller.ts`       |
| `POST /auth/me`                     | Auth      | —                                                        | `{ user }`                                                                                                  | `auth/auth.controller.ts`       |
| `GET /users/me`                     | Auth      | —                                                        | profil sérialisé                                                                                            | `users/users.controller.ts`     |
| `PATCH /users/me`                   | Auth      | `{ displayName?, locale? }`                              | profil sérialisé                                                                                            | `users/users.controller.ts`     |
| `POST /users/me/password`           | Auth      | `{ oldPassword, newPassword }`                           | `{ success: true }`                                                                                         | `users/users.service.ts`        |
| `GET /users`                        | **ADMIN** | —                                                        | liste de tous les utilisateurs sérialisés                                                                   | `users/users.controller.ts`     |
| `PATCH /users/:id/role`             | **ADMIN** | `{ role: USER\|MODERATOR\|ADMIN }`                       | utilisateur sérialisé                                                                                       | `users/users.controller.ts`     |
| `POST /users/:id/suspend`           | **ADMIN** | —                                                        | utilisateur sérialisé (`suspended: true`)                                                                   | `users/users.controller.ts`     |
| `POST /users/:id/unsuspend`         | **ADMIN** | —                                                        | utilisateur sérialisé (`suspended: false`)                                                                  | `users/users.controller.ts`     |
| `GET /network/governorates`         | Public    | —                                                        | `Governorate[]` triés par `nameFr`                                                                          | `network/network.controller.ts` |
| `GET /network/lines`                | Public    | `?governorateId=&search=`                                | `Line[]` + `governorate` + `directions.stops`                                                               | `network/network.service.ts`    |
| `GET /network/lines/:id`            | Public    | `id` (UUID)                                              | `Line` + directions + `stops.stop` + `departures`                                                           | `network/network.service.ts`    |
| `GET /network/stops`                | Public    | `?governorateId=`                                        | `Stop[]` triés par `nameFr`                                                                                 | `network/network.service.ts`    |
| `GET /network/directions/:id/trips` | Public    | `?date=YYYY-MM-DD` (défaut aujourd'hui UTC)              | `{ directionId, trips[] }`                                                                                  | `network/network.service.ts`    |
| `POST /live/sessions`               | Auth      | `{ label?, lineId?, position: { lat, lng, accuracy? } }` | `{ sessionId, shareToken, shareUrl, lineId, directionId, distanceAlongMeters, progressMinutes, createdAt }` | `live/live.service.ts`          |
| `POST /live/sessions/positions`     | Auth      | `{ sessionId, positions[1..20] }`                        | `{ accepted, rejected, onRoute, progressMinutes, distanceAlongMeters, directionId }`                        | `live/live.service.ts`          |
| `DELETE /live/sessions/:id`         | Auth      | `id`                                                     | `{ success: true }`                                                                                         | `live/live.service.ts`          |
| `GET /live/sessions`                | Auth      | —                                                        | 20 dernières sessions de l'utilisateur                                                                      | `live/live.service.ts`          |
| `GET /live/share/:token`            | Public    | `token` (UUID)                                           | `SharedSession` (`ACTIVE` ou `ENDED`)                                                                       | `live/live.service.ts`          |
| `GET /live/lines/:id/vehicles`      | Public    | `?since=` (ignoré, état complet renvoyé)                 | `{ lineId, vehicles[] }`                                                                                    | `live/live.controller.ts`       |
| `GET /reports`                      | Public    | `?lineId=&stopId=&directionId=`                          | `Report[]` actifs non expirés                                                                               | `reports/reports.service.ts`    |
| `POST /reports`                     | Auth      | `CreateReportSchema`                                     | `Report` avec `myVote: null`                                                                                | `reports/reports.service.ts`    |
| `POST /reports/vote`                | Auth      | `{ reportId, value: CONFIRM\|DENY }`                     | `Report` mis à jour                                                                                         | `reports/reports.service.ts`    |
| `GET /api/docs`                     | Public    | `?format=json` (optionnel)                               | Page HTML de documentation du backend (hors préfixe versionné)                                              | `docs/docs.controller.ts`       |
| `GET /api/v1/docs`                  | Public    | `?format=json` (optionnel)                               | Même documentation ; JSON = spécification générée                                                           | `docs/docs.controller.ts`       |

**Total : 28 routes métier** (13 publiques, 11 authentifiées, 4 `ADMIN`) + **2 routes de documentation** (`/api/docs`, `/api/v1/docs`).

### 9.3 Contrats de données clés [EXISTANT]

- **Sérialisation utilisateur** (`UsersService.serialize`) : `{ id, email, displayName, role, locale, suspended, createdAt }` — `passwordHash` et `trustScore` ne sont **pas** exposés.
- **Vote / signalement** (`ReportsService.toView`) : `{ id, type, status, lineId, directionId, stopId, delayMinutes, reporterDistanceMeters, confirmCount, denyCount, confirmWeight (arrondi 0,1), denyWeight (arrondi 0,1), myVote, createdAt, expiresAt }`.
- **Véhicule live** (`LiveService.getVehicles`) : `{ id, lineId, directionId, latitude, longitude, progressMinutes, sharers, updatedAt }` — aucune donnée personnelle.
- **DTO frontend** : `apps/web-frontend/src/lib/types.ts` (alignement manuel, non généré depuis OpenAPI ; il n'y a pas de Swagger dans `apps/web-backend`).

### 9.4 Écarts de validation entre API et schémas partagés [EXISTANT]

`apps/web-backend/src/reports/reports.schemas.ts` définit un `CreateReportSchema` **plus permissif** que `packages/shared/src/reports.ts` (`delayMinutes` sans bornes 1..180, `reporterLocation` au lieu de `position`, pas de `superRefine` sur les champs requis par type). Le frontend n'envoie pas non plus `directionId` ni `scheduledMinutes`. **[PROPOSÉ]** Unifier la validation sur `@buslive/shared` pour garantir les mêmes invariants que l'app mobile.

---

## 10. Structure de la base de données

### 10.1 Principes [EXISTANT]

`apps/web-backend/prisma/schema.prisma` : **17 modèles**, **12 énumérations**, `provider = "postgresql"`, générateur `prisma-client` (Prisma 7) vers `../src/generated/prisma` en `moduleFormat = "cjs"`, `importFileExtension = "js"`. La connexion (`DATABASE_URL`) est chargée dans `apps/web-backend/prisma.config.ts` via `dotenv/config` et passée au driver adapter `PrismaPg`. **Aucune extension PostGIS** : `LineDirection.shape` est du GeoJSON `Json` (`{ coordinates: [[lng, lat], ...] }`).

### 10.2 Énumérations [EXISTANT]

| Énumération            | Valeurs                                                                                                   |
| ---------------------- | --------------------------------------------------------------------------------------------------------- |
| `Role`                 | `USER`, `MODERATOR`, `ADMIN`                                                                              |
| `Locale`               | `fr`, `ar`                                                                                                |
| `ModerationStatus`     | `PENDING`, `ACTIVE`, `REJECTED`, `ARCHIVED`                                                               |
| `LineType`             | `URBAN`, `SUBURBAN`, `INTERCITY`                                                                          |
| `Direction`            | `OUTBOUND`, `INBOUND`                                                                                     |
| `LiveSessionStatus`    | `ACTIVE`, `ENDED`                                                                                         |
| `LiveSessionEndReason` | `USER`, `TERMINUS`, `INACTIVE`, `MAX_DURATION`, `REPLACED`                                                |
| `ReportType`           | `NOT_CAME`, `PASSED`, `FULL`, `DELAYED`, `BREAKDOWN`, `STOP_MOVED`                                        |
| `ReportStatus`         | `ACTIVE`, `CONFIRMED`, `REJECTED`, `EXPIRED`                                                              |
| `VoteValue`            | `CONFIRM`, `DENY`                                                                                         |
| `VoteSource`           | `USER`, `LIVE`                                                                                            |
| `TrustEventReason`     | `REPORT_CONFIRMED`, `REPORT_REJECTED`, `VOTE_CORRECT`, `VOTE_WRONG`, `SHARING_COMPLETED`, `STOP_APPROVED` |

### 10.3 Modèles et relations [EXISTANT]

| Modèle (table)                          | Champs clés                                                                                                                                                                                                                                                                                         | Relations                                                                                                                      |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `User` (`users`)                        | `id` UUID, `email` unique, `passwordHash`, `displayName`, `role`, `locale`, `trustScore` (0), `notifyReportOutcome`, `suspendedAt`, `createdAt`, `updatedAt`                                                                                                                                        | 1→N `RefreshToken`, `LiveSession`, `Report`, `ReportVote`, `TrustEvent`, `FavoriteLine`, `FavoriteStop`                        |
| `RefreshToken` (`refresh_tokens`)       | `tokenHash` unique (SHA-256), `expiresAt`, `lastUsedAt`, `userId`                                                                                                                                                                                                                                   | N→1 `User` (Cascade)                                                                                                           |
| `Governorate` (`governorates`)          | `code` unique (ex. `TN-53`), `nameFr`, `nameAr`, `isActive` (défaut `false`)                                                                                                                                                                                                                        | 1→N `Locality`, `Line`, `Stop`                                                                                                 |
| `Locality` (`localities`)               | `code` unique, `governorateId`, `nameFr`, `nameAr`                                                                                                                                                                                                                                                  | N→1 `Governorate` (Restrict), 1→N `Stop`                                                                                       |
| `Operator` (`operators`)                | `code` unique, `name`                                                                                                                                                                                                                                                                               | 1→N `Line`                                                                                                                     |
| `Line` (`lines`)                        | `code`, `governorateId`, `operatorId?`, `nameFr`, `nameAr`, `type`, `color`, `status`                                                                                                                                                                                                               | `@@unique([governorateId, code])` ; N→1 `Governorate`/`Operator`, 1→N `LineDirection`, `LiveSession`, `Report`, `FavoriteLine` |
| `LineDirection` (`line_directions`)     | `lineId`, `direction`, `headsignFr`, `headsignAr`, `shape` (GeoJSON `Json?`)                                                                                                                                                                                                                        | `@@unique([lineId, direction])` ; 1→N `LineStop`, `Departure`, `LiveSession`, `Report`                                         |
| `Stop` (`stops`)                        | `code` unique, `governorateId`, `localityId?`, `nameFr`, `nameAr`, `latitude`, `longitude`, `status`                                                                                                                                                                                                | 1→N `LineStop`, `Report`, `FavoriteStop`                                                                                       |
| `LineStop` (`line_stops`)               | `@@id([directionId, sequence])`, `stopId`, `minutesFromStart`                                                                                                                                                                                                                                       | N→1 `LineDirection`/`Stop`                                                                                                     |
| `ServiceCalendar` (`service_calendars`) | `code` unique, `nameFr/Ar`, `monday`…`sunday` (booléens), `startDate?`, `endDate?`, `priority`                                                                                                                                                                                                      | 1→N `Departure`                                                                                                                |
| `Departure` (`departures`)              | `directionId`, `calendarId`, `departureMinutes`                                                                                                                                                                                                                                                     | `@@unique([directionId, calendarId, departureMinutes])`                                                                        |
| `LiveSession` (`live_sessions`)         | `userId`, `lineId`, `directionId`, `status`, `endReason?`, `startedAt`, `endedAt?`, `lastLatitude/Longitude?`, `lastPositionAt?`, `lastDistanceAlongMeters?`, `lastProgressMinutes?`, `acceptedPositions`, `rejectedPositions`, `shareToken` unique, `shareLabel?`, `locale`, `outOfWindowRefusals` | Index `[userId, status]`, `[lineId, status]`, `[lastPositionAt]`                                                               |
| `Report` (`reports`)                    | `userId?`, `type`, `status`, `lineId`, `directionId?`, `stopId?`, `serviceDate?`, `scheduledMinutes?`, `delayMinutes?`, `reporterDistanceMeters?`, `confirmWeight`, `denyWeight`, `confirmCount`, `denyCount`, `hidden`, `expiresAt`, `createdAt`                                                   | Index `[lineId, status]`, `[stopId, status]`, `[status, expiresAt]`                                                            |
| `ReportVote` (`report_votes`)           | `reportId`, `userId?`, `source`, `value`, `weight`, `createdAt`                                                                                                                                                                                                                                     | `@@unique([reportId, userId])`                                                                                                 |
| `TrustEvent` (`trust_events`)           | `userId`, `delta`, `reason`, `reportId?`, `createdAt`                                                                                                                                                                                                                                               | Index `[userId, createdAt]`                                                                                                    |
| `FavoriteLine` (`favorite_lines`)       | `@@id([userId, lineId])`, `createdAt`                                                                                                                                                                                                                                                               | **Modèle présent mais aucune route API web ne l'expose**                                                                       |
| `FavoriteStop` (`favorite_stops`)       | `@@id([userId, stopId])`, `createdAt`                                                                                                                                                                                                                                                               | **Modèle présent mais aucune route API web ne l'expose**                                                                       |

### 10.4 Jeu de démonstration [EXISTANT]

`apps/web-backend/prisma/seed.ts` insère (de façon idempotente par `upsert`/`createMany` skipDuplicates) : 1 gouvernorat (`TN-53` Mahdia), 4 localités, 1 opérateur, **14 arrêts**, **4 lignes** (`1`, `2`, `10`, `11`) avec 2 sens chacune, **3 calendriers** (`SEMAINE`, `SAMEDI`, `DIMANCHE`), les départs associés et 2 comptes de démonstration. Coordonnées et horaires sont approximatifs et fictifs.

---

## 11. Points d'extension pour le futur panneau d'administration

> Cadrage volontairement court : le panneau d'administration **n'existe pas** dans la pile web actuelle et sera conçu par le repreneur. Cette section liste uniquement ce que le backend offre déjà et les endpoints à créer dans le même patron (détail d'API : `GET /api/docs`).

### 11.1 Déjà disponible côté backend [EXISTANT]

- RBAC complet : rôles `USER < MODERATOR < ADMIN`, gardes globales, décorateurs `@Public` / `@MinRole` / `@CurrentUser` (voir §4).
- 4 routes ADMIN existantes : liste des utilisateurs, changement de rôle, suspension/réactivation (`GET /users`, `PATCH /users/:id/role`, `POST /users/:id/suspend|unsuspend`).
- Documentation d'API intégrée : `GET /api/docs` (alias `/api/v1/docs`, `?format=json` pour la spécification JSON).

### 11.2 À construire [PROPOSÉ]

1. **Endpoints `/api/v1/admin/*`** dans un nouveau module `src/admin/` du backend : `dashboard` (statistiques), `reports` + décision de modération, `live-sessions` (supervision et clôture forcée), `users` (liste filtrable/paginée), `network` (gouvernorats, lignes, sens, arrêts, calendriers, départs en écriture), `moderation-log` (audit). Aucun de ces endpoints n'existe aujourd'hui.
2. **Modèle d'audit** `ModerationAction` (acteur, action, cible, détails, horodatage) : absent du schéma Prisma actuel ; à ajouter puis synchroniser (`prisma db push`).
3. **Protections** : empêcher l'auto-rétrogradation et la perte du dernier `ADMIN` ; révoquer les refresh tokens à la suspension (voir §12).
4. **Interface** : page(s) dédiée(s) dans `apps/web-frontend` (ex. `/admin`) gardée(s) par rôle `MODERATOR`/`ADMIN`, ou application séparée — choix du repreneur ; réutiliser les jetons de design du frontend web (§7) et le client `src/lib/api.ts` (avec sa limite `localStorage`, §12).

---

## 12. Exigences de sécurité

### 12.1 Mesures en place [EXISTANT]

| Domaine                | Implémentation                                                                                                                        | Référence                                            |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Mots de passe          | Argon2id via `@node-rs/argon2` ; jamais stockés en clair ni exposés par `UsersService.serialize`                                      | `auth/password.service.ts`, `users/users.service.ts` |
| Jeton d'accès          | JWT signé `JWT_ACCESS_SECRET` (≥ 32 car.), 900 s par défaut, vérifié en base à chaque requête (compte suspendu rejeté)                | `auth.service.ts`, `guards/jwt-auth.guard.ts`        |
| Jeton de refresh       | Opaque 384 bits (`randomBytes(48).toString('hex')`), **hash SHA-256 seul en base**, rotation + suppression à chaque refresh, TTL 30 j | `auth.service.ts`                                    |
| En-têtes HTTP          | `helmet()` sur l'application Express                                                                                                  | `app-server.ts`                                      |
| CORS                   | `CORS_ORIGINS` (ou `FRONTEND_URL` en repli), `credentials: true`                                                                      | `app-server.ts`, `env.schema.ts`                     |
| Validation             | Schémas Zod sur tous les corps de requête ; `BadRequestException` en cas d'échec                                                      | `zod-validation.pipe.ts`, `*.schemas.ts`             |
| Anti-abus live         | Seuils `LIVE_RULES` (précision, vitesse, distance au tracé, intervalle, 3 refus → clôture) ; anonymat des passagers sur la carte      | `live.service.ts`, `packages/shared/src/live.ts`     |
| Anti-abus signalements | Interdiction d'auto-vote, un vote par utilisateur, poids lié à la confiance, TTL 90 min                                               | `reports.service.ts`                                 |
| RBAC                   | `JwtAuthGuard` global + `RolesGuard` + `@MinRole('ADMIN')` sur 4 routes                                                               | `auth.module.ts`, `users.controller.ts`              |

### 12.2 Risques et lacunes constatés [EXISTANT → PROPOSÉ]

| #   | Constat vérifié                                                                                                                                | Risque                                                                               | Recommandation                                                                                                                                                             |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S1  | `apps/web-frontend/src/lib/api.ts` stocke **accessToken et refreshToken dans `localStorage`** (`buslive.accessToken`, `buslive.refreshToken`). | Un script XSS peut exfiltrer les deux jetons ; le refresh n'est pas lié à un cookie. | Migrer vers un cookie `HttpOnly`, `SameSite=Lax/Strict`, `Secure` en production + jeton d'accès en mémoire (jeton d'accès court en mémoire, refresh en cookie uniquement). |
| S2  | Aucune protection CSRF spécifique sur les routes Bearer (atténuée par l'absence de cookie).                                                    | Deviendrait critique si S1 est corrigé sans contrôle d'origine.                      | Vérifier `Origin`/`Referer` sur toute future route de session par cookie.                                                                                                  |
| S3  | La suspension ne révoque pas les `RefreshToken` existants ; le JWT actif reste valable jusqu'à 15 min.                                         | Un compte suspendu conserve un accès temporaire.                                     | Supprimer les `RefreshToken` du compte lors de la suspension et réduire / révoquer l'accès (liste de révocation ou TTL court).                                             |
| S4  | `UsersController` ne protège pas contre l'auto-rétrogradation ni la suppression du dernier `ADMIN`.                                            | Verrouillage accidentel de l'administration.                                         | Refuser de retirer le rôle `ADMIN` au dernier administrateur et à soi-même.                                                                                                |
| S5  | Aucune limitation de débit (`rate limiting`) sur `/auth/login`, `/auth/refresh`, `/reports`, `/live/sessions`.                                 | Force brute, spam de signalements ou de sessions.                                    | Ajouter un rate limiting par IP/utilisateur au niveau API et/ou Vercel WAF.                                                                                                |
| S6  | Aucun journal d'audit dans `apps/web-backend`.                                                                                                 | Impossibilité de tracer qui a changé un rôle ou suspendu un compte.                  | Ajouter `ModerationAction` + écriture systématique (voir §11).                                                                                                             |
| S7  | `FRONTEND_URL` lu au démarrage de la fonction serverless ; `Deployment Protection` Vercel peut bloquer le proxy.                               | Liens de partage erronés ou 401 intermitents.                                        | Documenter la procédure de redéploiement et vérifier la protection au moment du déploiement.                                                                               |
| S8  | `CreateReportSchema` du backend diverge de `@buslive/shared` (§9.4).                                                                           | Validation hétérogène selon le client.                                               | Réutiliser le schéma partagé et son `superRefine`.                                                                                                                         |

---

## 13. Fonctionnalités existantes versus manquantes

### 13.1 Synthèse par domaine

| Domaine            | Existant dans le web (`apps/web-backend` + `apps/web-frontend`)                              | Manquant / hors périmètre web                                                                                                |
| ------------------ | -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Réseau             | Lecture gouvernorats, lignes, arrêts, sens, tracés, calendriers, départs projetés            | **Écriture** (aucune route CRUD) ; import GTFS ; gestion des localités/opérateurs                                            |
| Temps réel         | Partage GPS, lots validés, agrégation en bus anonymes, lien public, polling REST             | WebSocket / Socket.io (volontairement écarté en serverless), notifications de fin de trajet                                  |
| Signalements       | 6 types, création, liste filtrable, votes pondérés, confiance, résolution automatique 90 min | Modération humaine (`CONFIRM`/`REJECT`/`HIDE`), masquage, contestation, journal                                              |
| Comptes            | Login/refresh/logout, profil, mot de passe, 4 routes ADMIN                                   | Inscription publique, confirmation email, réinitialisation mot de passe, favoris/alertes (modèles présents mais non exposés) |
| Administration     | 4 routes utilisateurs `ADMIN` + documentation `GET /api/docs`                                | Futur panneau d'administration complet (tableau de bord, modération, réseau, audit, supervision live) — à construire (§11)   |
| Hors périmètre web | —                                                                                            | Favoris, alertes, notifications push FCM, covoiturage, louage, propositions d'arrêts, passages temps réel, paiements         |

### 13.2 Dette technique et incohérences vérifiées [EXISTANT]

1. Commentaires obsolètes dans `src/main.ts` et `src/serverless.ts` sur le point d'entrée Vercel (§8.2).
2. `src/live/live.controller.ts` accepte `?since=` mais l'ignore (`void since`) : le client ne peut pas faire de requête incrémentale.
3. `apps/web-frontend/src/app/share/page.tsx` affiche « d'une précision **supérieure** à `LIVE_RULES.maxAccuracyMeters` m » alors que le backend **rejette** les précisions **supérieures** à 100 m (inversion du sens).
4. `LiveSession.outOfWindowRefusals` existe dans le schéma mais `LiveService` compte les refus dans une variable locale sans persistér ce champ.
5. `LiveSessionEndReason.TERMINUS`, `MAX_DURATION`, `REPLACED` sont définis mais seuls `USER` et `INACTIVE` sont effectivement écrits ; `expireInactiveSessions` ne distingue pas inactivité et durée maximale.
6. `TrustEventReason.VOTE_WRONG`, `SHARING_COMPLETED`, `STOP_APPROVED` ne sont pas émis par le backend web.
7. `FavoriteLine` et `FavoriteStop` sont présents dans le schéma Prisma sans route ni usage.
8. `apps/web-backend/.env.example` ne liste pas `FRONTEND_URL` pourtant utilisé par `envSchema` (défaut `''`, repli sur `PUBLIC_URL`).
9. Le champ `status` de `Line` et `Stop` (`ModerationStatus`) n'est pas filtré par `NetworkService.listLines` / `listStops` : toutes les lignes/arrêts de la base sont renvoyés quel que soit leur statut.

---

## 14. Recommandations de développement

Les recommandations ci-dessous sont **[PROPOSÉ]** et classées par priorité ; elles ne modifient pas le comportement actuel et doivent être validées avant implementation.

### Priorité 1 — Sécuriser et fiabiliser l'existant

- **P1.1** Migrer les jetons du frontend web vers un cookie `HttpOnly`/`SameSite`/`Secure` + contrôle d'origine (S1, S2) .
- **P1.2** Révoquer les `RefreshToken` et imposer une limite de validité courte lors d'une suspension ; protéger le dernier `ADMIN` (S3, S4).
- **P1.3** Ajouter un `rate limiting` sur l'authentification, la création de sessions live et les signalements (S5).
- **P1.4** Unifier `CreateReportSchema` sur `@buslive/shared` et corriger le texte d'aide de précision GPS dans `/share` (S8, dette 3).
- **P1.5** Mettre à jour les commentaires d'entrée Vercel et ajouter `FRONTEND_URL` à `.env.example`.

### Priorité 2 — Construire le futur panneau d'administration

- **P2.1** Concevoir le panneau d'administration du repreneur : nouvelles routes `/api/v1/admin/*` dans `apps/web-backend` (module `src/admin/`, `@MinRole('MODERATOR'|'ADMIN')`, schémas zod) + pages dédiées dans `apps/web-frontend`, en suivant la référence `GET /api/docs`.
- **P2.2** Implémenter les routes `/api/v1/admin/*` : `dashboard`, `moderation-log`, `reports` + décision, `live-sessions` + clôture, `users` filtrés/paginés, `network` (gouvernorats, arrêts, lignes, directions, calendriers, départs) en écriture.
- **P2.3** Ajouter les modèles `ModerationAction` (journal inaltérable) et, si nécessaire, les champs de modération manquants sur `Report`.
- **P2.4** Filtrer `NetworkService.listLines` / `listStops` sur `status: ACTIVE` (et `Governorate.isActive: true`) pour éviter de publier des données en attente ou archivées.

### Priorité 3 — Qualité, observabilité et évolutivité

- **P3.1** Générer les types TypeScript du frontend depuis les DTOs/schémas Zod partagés plutôt que de les maintenir manuellement dans `src/lib/types.ts`.
- **P3.2** Ajouter des tests d'intégration pour `apps/web-backend` (actuellement la CI `web` vérifie typecheck et build, pas de tests unitaires/e2e sur ce package).
- **P3.3** Persister `outOfWindowRefusals` et distinguer les `endReason` `TERMINUS` / `MAX_DURATION` / `INACTIVE` ; émettre les `TrustEvent` prévus pour le partage.
- **P3.4** Envisager un polling conditionnel (`?since=`) ou une compression des réponses `/vehicles` si le nombre de lignes et de passagers augmente (le `?since=` est déjà accepté mais ignoré).
- **P3.5** Découpler le seed de démonstration du Build Command Vercel en production réelle, afin que les données de réseau saisies ne soient pas écrasées à chaque déploiement.

### 14.1 Références de fichiers utiles pour démarrer

| Besoin                            | Fichiers à lire en premier                                                                            |
| --------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Contrat API et gardes             | `apps/web-backend/src/app-server.ts`, `src/auth/auth.module.ts`, `src/*/*.controller.ts`              |
| Règles métier pures               | `packages/shared/src/live.ts`, `reports.ts`, `trust.ts`, `user.ts`, `geo.ts`, `route.ts`              |
| Modèle de données                 | `apps/web-backend/prisma/schema.prisma`, `prisma/seed.ts`, `prisma.config.ts`                         |
| Écrans et design                  | `apps/web-frontend/src/app/globals.css`, `src/components/AppShell.tsx`, `src/app/page.tsx`            |
| Documentation de l'API (intégrée) | `apps/web-backend/src/docs/docs.controller.ts`, `docs-content.ts`, `docs.module.ts` ; `GET /api/docs` |
| Déploiement et CI                 | `apps/web-backend/vercel.json`, `apps/web-frontend/README.md`, `.github/workflows/ci.yml`             |

---

_Fin du cahier des charges. Référence d’API pour la reprise : `GET /api/docs` (documentation intégrée au backend, `apps/web-backend/src/docs/`)._
