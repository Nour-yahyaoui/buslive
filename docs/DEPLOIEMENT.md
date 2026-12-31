# Déploiement de BusLive (VPS + Docker Compose)

Une seule machine (VPS), une seule instance de l'API. Tout est décrit dans
[`deploy/`](../deploy) :

| Fichier                          | Rôle                                                                                     |
| -------------------------------- | ---------------------------------------------------------------------------------------- |
| `docker-compose.prod.yml`        | Services : base, migrations, API, Caddy, sauvegardes                                     |
| `api.Dockerfile`                 | Image de l'API (Node 22.19, utilisateur non-root `node`)                                 |
| `caddy.Dockerfile`, `Caddyfile`  | Serveur web : HTTPS automatique, proxy vers l'API, admin sous `/admin`                   |
| `.env.production.example`        | Modèle de configuration, valeurs factices (à copier en `.env.production` sur le serveur) |
| `backup.Dockerfile`, `backup.sh` | Sauvegarde quotidienne **chiffrée** (age), gardée 14 jours                               |
| `restore.sh`                     | Restauration d'une sauvegarde (avec la clé privée, apportée le temps de la restauration) |
| `test-backup.sh`                 | Test complet des sauvegardes avec une clé jetable (lancé par la CI)                      |

```
Internet ──443──▶ Caddy ──┬─ /api/*, /socket.io/*, /t/*, /legal/* ──▶ api:3000 ──▶ db:5432
                          └─ /admin/*  (fichiers statiques)
```

Pour un **essai gratuit** sans serveur (Render + Neon), voir la
[section 8](#8-essai-gratuit--render--neon).

La base n'expose **aucun port** : seuls les autres conteneurs la joignent.
L'admin est sur le même domaine que l'API : son cookie de session
(`SameSite=Strict`) fonctionne sans configuration CORS particulière.

## 1. Préparer le serveur (une seule fois)

Un VPS Ubuntu 24.04 LTS, **2 vCPU et 2 Go de RAM** suffisent au lancement
(voir le test de charge dans [SECURITE.md](SECURITE.md#test-de-charge)).

```bash
# Connexion en root la première fois, puis création d'un utilisateur
adduser buslive && usermod -aG sudo buslive
# Clé SSH : depuis ton PC, « ssh-copy-id buslive@IP »
# Puis dans /etc/ssh/sshd_config : PasswordAuthentication no, PermitRootLogin no
sudo systemctl restart ssh

# Mises à jour de sécurité automatiques
sudo apt update && sudo apt upgrade -y
sudo apt install -y unattended-upgrades && sudo dpkg-reconfigure -plow unattended-upgrades

# Pare-feu : SSH, HTTP (redirection + certificat), HTTPS (TCP et UDP pour HTTP/3)
sudo ufw allow OpenSSH && sudo ufw allow 80/tcp && sudo ufw allow 443
sudo ufw enable

# Docker (dépôt officiel)
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker buslive   # se reconnecter ensuite
```

> ⚠ Docker publie ses ports **en contournant ufw**. Seuls 80 et 443 (Caddy) sont
> publiés dans `docker-compose.prod.yml` : ne jamais ajouter `ports:` à la base.

**DNS** : créer un enregistrement `A` (et `AAAA` en IPv6) du domaine vers l'IP du
VPS **avant** le premier démarrage : Caddy en a besoin pour obtenir le certificat.

### Emails (Brevo)

L'API envoie par [Brevo](https://www.brevo.com) l'email de confirmation de
l'adresse (lien valable 7 jours), le rappel à 3 jours et, si la suppression des
comptes non confirmés est activée, l'email qui l'annonce. Sans Brevo
(`EMAIL_PROVIDER=log`), **aucun email ne part** : personne ne peut confirmer son
adresse, aucun compte n'est relancé ni supprimé, et l'API l'écrit au démarrage.

1. **Domaine expéditeur** : dans Brevo, « Expéditeurs, domaines et IP dédiées »
   → « Domaines » → ajouter le domaine, puis créer chez l'hébergeur DNS les
   enregistrements que Brevo affiche, **copiés tels quels** :
   - le code de vérification du domaine (TXT) ;
   - **DKIM** (signature des emails) ;
   - **SPF** (TXT `v=spf1 …`) : un seul enregistrement SPF par domaine ; s'il en
     existe déjà un, y ajouter l'`include:` de Brevo au lieu d'en créer un
     second ;
   - **DMARC** conseillé (TXT sur `_dmarc`, par exemple `v=DMARC1; p=none`).

   Attendre que Brevo indique le domaine comme authentifié : sinon les emails
   arrivent en spam, ou pas du tout.

2. **Clé d'API** : Brevo → « SMTP et API » → « Clés API » → nouvelle clé (nom :
   `buslive-production`). Elle n'est affichée qu'une fois : la coller directement
   dans `.env.production`. C'est un secret (section 6).
3. **`.env.production`** (section 2) :

   ```
   EMAIL_PROVIDER=brevo
   BREVO_API_KEY=<clé copiée dans Brevo>
   EMAIL_FROM=no-reply@<domaine>      # adresse du domaine authentifié
   EMAIL_FROM_NAME=BusLive
   PUBLIC_URL=https://<domaine>       # adresse des liens des emails : https obligatoire
   DELETE_UNVERIFIED_ACCOUNTS=false
   ```

   L'API refuse de démarrer si `BREVO_API_KEY` ou `EMAIL_FROM` manque avec
   Brevo, ou si `PUBLIC_URL` n'est pas en `https://` en production.

4. **Vérifier** après le premier déploiement : créer un compte dans l'app avec
   une vraie adresse, recevoir l'email (regarder aussi les spams), ouvrir le
   lien, puis « J'ai confirmé mon adresse » dans le Profil.

**`DELETE_UNVERIFIED_ACCOUNTS`** (désactivée par défaut) : à `false`, un compte
jamais confirmé reçoit seulement le rappel à 3 jours et n'est jamais supprimé.
À `true`, il est supprimé au plus tôt 30 jours après sa création, et toujours
au moins 27 jours après un email qui annonce la date (les comptes déjà relancés
reçoivent d'abord cet email) ; ses signalements sont gardés sans auteur. La
politique de confidentialité (`/legal/privacy`) et le Profil dans l'app
l'annoncent alors. Les modérateurs et administrateurs ne sont jamais supprimés
ainsi. Repasser à `false` retire les annonces : si elle est réactivée plus tard,
chacun est prévenu à nouveau. Pour changer : modifier `.env.production`, puis
`docker compose -f docker-compose.prod.yml --env-file .env.production up -d api`.
Avec `EMAIL_PROVIDER=log`, rien n'est jamais supprimé, même à `true`.

## 2. Premier déploiement

**Avant** : créer la paire de clés des sauvegardes sur ton PC (section 5.1) et
garder sa clé publique (`age1…`) sous la main.

```bash
git clone <url-du-dépôt> buslive && cd buslive/deploy
cp .env.production.example .env.production
nano .env.production              # domaine, mots de passe, secrets (openssl rand -hex 32),
                                  # clé PUBLIQUE des sauvegardes (BACKUP_AGE_RECIPIENT)
chmod 600 .env.production

# Clé Firebase (notifications push), copiée depuis ton PC :
mkdir -p secrets && chmod 700 secrets
#   scp firebase-service-account.json buslive@IP:~/buslive/deploy/secrets/
# Le conteneur lit ce fichier avec l'utilisateur « node » (uid 1000) :
chmod 640 secrets/firebase-service-account.json && sudo chown 1000 secrets/firebase-service-account.json

mkdir -p backups
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
```

Ordre de démarrage, géré par Compose : `db` (sain) → `migrate` (applique les
migrations Prisma puis s'arrête) → `api` (saine sur `/api/v1/health/ready`) → `caddy`.

Données initiales (les 24 gouvernorats, **sans** les données de démonstration,
car `NODE_ENV=production`) :

```bash
docker compose -f docker-compose.prod.yml --env-file .env.production \
  run --rm -w /app/apps/api migrate node_modules/.bin/tsx prisma/seed/index.ts
```

(Dans l'image, `prisma db seed` ne trouve pas `tsx` : on appelle le script directement.)

Puis :

1. donner le rôle ADMIN à ton compte (après l'avoir créé dans l'app) :
   ```bash
   docker compose -f docker-compose.prod.yml --env-file .env.production \
     run --rm -w /app/apps/api migrate node_modules/.bin/tsx prisma/scripts/set-role.ts <email> ADMIN
   ```
2. importer les vraies lignes (GTFS, voir [gtfs/README.md](gtfs/README.md)) : copier
   le dossier sur le serveur (ici `deploy/gtfs/`), faire un essai à blanc, puis
   relancer avec `--apply` :
   ```bash
   docker compose -f docker-compose.prod.yml --env-file .env.production \
     run --rm -w /app/apps/api -v "$PWD/gtfs:/gtfs:ro" migrate \
     node_modules/.bin/tsx prisma/scripts/gtfs-import.ts /gtfs \
     --governorate TN-53 --prefix MAH --line-type URBAN
   ```
3. activer le gouvernorat dans l'admin (`https://<domaine>/admin/`).

Vérifications :

```bash
curl https://<domaine>/api/v1/health/ready      # {"status":"ok",…}
curl -I https://<domaine>/admin/                # 200
docker compose -f docker-compose.prod.yml ps    # api « healthy », migrate « exited (0) »
docker compose -f docker-compose.prod.yml logs backup   # « sauvegarde chiffrée : … »
```

Puis, le jour même : vérifier que les deux copies de la clé privée ouvrent la
première sauvegarde (section 5.5).

## 3. Mettre à jour

```bash
cd ~/buslive && git pull
cd deploy && docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
```

Les nouvelles migrations sont appliquées automatiquement avant le redémarrage
de l'API. Pendant quelques secondes, l'API est indisponible (une seule
instance) : l'app mobile garde les horaires en cache et réessaie.

**Avant une mise à jour qui contient une migration**, faire une sauvegarde à la
main (section 5.3).

### Revenir en arrière

```bash
git log --oneline -5                 # repérer la version précédente
git checkout <commit>                # ou git revert <commit>
cd deploy && docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
```

⚠ Prisma ne défait **pas** une migration déjà appliquée. Si la version fautive
contenait une migration incompatible avec l'ancien code : restaurer la
sauvegarde faite avant la mise à jour (section 5.4).

### Image de la base

La base utilise `postgis/postgis:17-3.7` (PostgreSQL 17, PostGIS 3.7, Debian 13),
la même image qu'en développement et dans la CI. `up -d --build` ne télécharge
pas de nouvelle version de cette image : pour recevoir ses correctifs
(PostgreSQL 17.x, PostGIS 3.7.x), une fois par mois :

```bash
docker compose -f docker-compose.prod.yml --env-file .env.production pull db
docker compose -f docker-compose.prod.yml --env-file .env.production up -d db
```

(La base redémarre : l'API est indisponible quelques secondes.)

⚠ **Changer d'étiquette** (une future `17-3.8`, ou `18-…`) peut changer de
Debian, donc la version de glibc qui trie les textes : les index de texte d'une
base existante peuvent alors être corrompus. Dans ce cas, ne pas réutiliser le
volume de la base : sauvegarde (5.3), nouvelle base vide (nouveau volume) avec la
nouvelle image, puis restauration (5.4), en essayant d'abord sur une machine de
test (5.5). `pg_dump` et `pg_restore` reconstruisent les index : ils ne sont pas
concernés. Toujours la même étiquette dans `docker-compose.yml`,
`.github/workflows/ci.yml` et `deploy/docker-compose.prod.yml`, et la même
Debian pour `deploy/backup.Dockerfile`.

## 4. Journaux

```bash
docker compose -f docker-compose.prod.yml logs -f api            # API (JSON, une ligne par événement)
docker compose -f docker-compose.prod.yml logs --since 1h api | grep '"level":"error"'
docker compose -f docker-compose.prod.yml logs -f caddy          # accès HTTP et certificats
docker compose -f docker-compose.prod.yml logs backup            # résultat des sauvegardes
```

Les journaux de l'API ne contiennent ni adresse IP, ni corps de requête, ni
position ; les liens de suivi (`/t/<jeton>`) sont masqués. Chaque requête porte
un `requestId` (renvoyé dans l'en-tête `X-Request-Id`) pour retrouver une erreur
signalée. Docker garde au plus 5 × 10 Mo par service.

## 5. Sauvegardes et restauration

Le service `backup` fait chaque jour un `pg_dump` **chiffré** dans
`deploy/backups/` (`buslive-AAAAMMJJ-HHMMSS.dump.age`) et supprime les fichiers
de plus de 14 jours. Le premier passage a lieu au démarrage. La sortie de
`pg_dump` passe directement dans `age` : aucune copie en clair n'est écrite sur
le disque, et une sauvegarde interrompue est effacée (jamais de fichier tronqué).

Le chiffrement ([age](https://age-encryption.org)) utilise une **paire de clés** :

- la clé **publique** (`age1…`) est sur le serveur, dans `BACKUP_AGE_RECIPIENT` :
  elle sert seulement à chiffrer. Elle n'est pas secrète ;
- la clé **privée** déchiffre. Elle n'est **jamais** sur le serveur (sauf le
  temps d'une restauration) : quelqu'un qui vole le serveur, ou une copie des
  sauvegardes, ne peut pas les lire.

### 5.1 Créer la paire de clés (une seule fois, sur ton PC)

Installer age : `winget install --id FiloSottile.age` (Windows),
`sudo apt install age` (Ubuntu) ou `brew install age` (macOS). Puis :

```bash
age-keygen -o buslive-sauvegardes.key
```

La commande affiche la clé publique (`Public key: age1…`) ; elle est aussi écrite
en commentaire dans le fichier (pour la réafficher :
`age-keygen -y buslive-sauvegardes.key`). La copier dans `.env.production` :

```
BACKUP_AGE_RECIPIENT=age1…
```

Sans clé publique valide, le service `backup` ne sauvegarde **rien** : il
redémarre en boucle avec le message « BACKUP_AGE_RECIPIENT absente ou invalide »
(`docker compose -f docker-compose.prod.yml logs backup`).

### 5.2 Garder la clé privée : deux copies, hors du serveur

> ⚠ **Sans la clé privée, les sauvegardes sont perdues pour toujours.** Personne
> ne peut les déchiffrer : ni toi, ni l'hébergeur, même avec un accès complet au
> serveur. Perdre la clé, c'est perdre toutes les sauvegardes faites avec elle.

Le fichier `buslive-sauvegardes.key` doit exister en **deux copies**, à **deux
endroits différents**, tous deux **hors du serveur**. Par exemple :

1. dans un gestionnaire de mots de passe (Bitwarden, 1Password, KeePassXC…) :
   le contenu du fichier dans une note sécurisée ;
2. sur une clé USB rangée ailleurs que le PC (ou imprimée sur papier, dans un
   lieu sûr : le fichier ne fait que trois lignes).

Jamais sur le serveur (sauf pendant une restauration, section 5.4), jamais dans
git, jamais par email ni dans une messagerie. Une fois les deux copies faites,
effacer le fichier de travail du PC s'il n'est pas lui-même l'une des copies.

### 5.3 Copier les sauvegardes hors du serveur

Sinon une panne du disque emporte tout. Par exemple chaque nuit, depuis une autre
machine (les fichiers sont chiffrés : ils peuvent être stockés n'importe où) :

```bash
rsync -a buslive@IP:~/buslive/deploy/backups/ ~/sauvegardes-buslive/
```

Sauvegarde à la main (avant une mise à jour qui contient une migration) :

```bash
docker compose -f docker-compose.prod.yml --env-file .env.production run --rm backup once
```

Le fichier arrive dans `backups/`, chiffré comme les autres, et il est lui aussi
supprimé après 14 jours : le copier ailleurs pour le garder plus longtemps.

### 5.4 Restaurer

La restauration arrête l'API, **remplace toutes les données** de la base par
celles de la sauvegarde, puis redémarre l'API. Elle demande de taper `OUI`.

```bash
# 1. Depuis ton PC : la clé privée, dans ton dossier personnel du serveur (pas dans le dépôt)
scp buslive-sauvegardes.key buslive@IP:~/
#    (une sauvegarde gardée seulement sur le PC : la copier aussi, dans deploy/backups/)

# 2. Sur le serveur
cd ~/buslive/deploy
chmod 600 ~/buslive-sauvegardes.key
./restore.sh backups/buslive-20261019-030000.dump.age ~/buslive-sauvegardes.key

# 3. Tout de suite après, que la restauration ait réussi ou non
shred -u ~/buslive-sauvegardes.key
```

En cas d'échec, l'API reste arrêtée (pour ne pas servir une base à moitié
restaurée) : lire le message, corriger, relancer `restore.sh`, ou redémarrer
l'API telle quelle avec
`docker compose -f docker-compose.prod.yml --env-file .env.production start api`.

**Serveur perdu** : préparer un nouveau serveur (section 1), faire le premier
déploiement (section 2, sans le seed), copier la sauvegarde dans
`deploy/backups/`, puis restaurer comme ci-dessus.

### 5.5 Vérifier que les sauvegardes s'ouvrent

Une sauvegarde jamais ouverte n'est pas une sauvegarde.

- **Le jour du premier déploiement**, puis à chaque nouvelle copie de la clé :
  sur ton PC, après avoir récupéré une sauvegarde (5.3), vérifier que **chaque**
  copie de la clé privée la déchiffre (aucun message d'erreur = c'est bon) :

  ```bash
  age --decrypt --identity buslive-sauvegardes.key buslive-20261019-030000.dump.age > /dev/null
  ```

  (Dans l'invite de commandes Windows, `> NUL` au lieu de `> /dev/null`.)

- **Une fois par trimestre**, restaurer vraiment la dernière sauvegarde sur une
  machine de test avec Docker (jamais sur le serveur de production) :

  ```bash
  docker run -d --name buslive-essai -e POSTGRES_PASSWORD=essai postgis/postgis:17-3.7
  sleep 20                                     # le temps que la base s'initialise
  docker exec buslive-essai createdb -U postgres essai
  age --decrypt --identity buslive-sauvegardes.key buslive-20261019-030000.dump.age \
    | docker exec -i buslive-essai pg_restore --no-owner -U postgres -d essai
  docker exec buslive-essai psql -U postgres -d essai -c 'SELECT count(*) FROM governorates'   # 24
  docker rm -f buslive-essai
  ```

- **À chaque push**, la CI teste tout le mécanisme avec une clé jetable
  (`deploy/test-backup.sh`) : sauvegarde chiffrée, refus d'une autre clé,
  restauration dans une base vide, mêmes données table par table, même schéma
  que `schema.prisma`. Elle ne remplace pas les deux vérifications ci-dessus :
  elle ne connaît ni ta clé ni tes copies.

### 5.6 Changer de clé

Si une copie de la clé privée est perdue, ou peut avoir été vue par quelqu'un :

1. créer une nouvelle paire (5.1) et ses deux copies (5.2) ;
2. mettre la nouvelle clé publique dans `.env.production`, puis
   `docker compose -f docker-compose.prod.yml --env-file .env.production up -d backup` ;
3. faire tout de suite une sauvegarde à la main (5.3) et la vérifier (5.5) ;
4. garder l'**ancienne** clé privée tant qu'il existe des sauvegardes chiffrées
   avec elle (14 jours sur le serveur, plus longtemps dans les copies hors du
   serveur). Si elle a pu être vue, ces anciennes sauvegardes sont lisibles par
   cette personne : les supprimer dès que les nouvelles sont vérifiées.

## 6. Secrets

| Secret                           | Où                                            | Rotation                                                                                   |
| -------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `JWT_ACCESS_SECRET`              | `.env.production`                             | Changer puis redémarrer : les access tokens (15 min) sont invalidés,                       |
|                                  |                                               | les sessions continuent grâce aux refresh tokens                                           |
| `POSTGRES_PASSWORD`              | `.env.production` (×2)                        | `ALTER USER` dans la base, puis modifier les deux lignes et redémarrer                     |
| Clé Firebase                     | `secrets/`                                    | Nouvelle clé dans la console Firebase, supprimer l'ancienne                                |
| `BREVO_API_KEY` (emails)         | `.env.production`                             | Nouvelle clé dans Brevo, la remplacer, `up -d api`, puis supprimer l'ancienne dans Brevo   |
| Clé Google Maps (Android)        | EAS (variables de build)                      | Restreinte au nom du paquet et à l'empreinte SHA-1 de l'app                                |
| Clé privée des sauvegardes (age) | Deux copies **hors** du serveur (section 5.2) | Nouvelle paire (section 5.6) ; garder l'ancienne clé tant que des sauvegardes en dépendent |

Aucun de ces fichiers n'est dans git (`.gitignore`) ni dans les images Docker
(`.dockerignore`). La clé **publique** des sauvegardes (`BACKUP_AGE_RECIPIENT`)
n'est pas un secret.

## 7. Plusieurs instances (plus tard)

L'API garde en mémoire les bus en direct, la limitation des requêtes et le
cache des alertes : elle doit rester **une seule instance**. Pour en lancer
plusieurs, il faudra d'abord passer ces trois éléments sur Redis (adaptateur
Redis de Socket.io, compteurs partagés) ; voir [SECURITE.md](SECURITE.md).

## 8. Essai gratuit : Render + Neon

Pour essayer l'API en ligne sans serveur : l'API en Docker sur l'offre gratuite
de [Render](https://render.com) (Francfort), la base sur l'offre gratuite de
[Neon](https://neon.tech) (PostgreSQL 17 + PostGIS). La configuration de Render
est dans [`render.yaml`](../render.yaml) (Blueprint, **aucun secret**).

```
Téléphone ──HTTPS──▶ Render (Francfort, 0,1 CPU, 512 Mo) ──TLS──▶ Neon (eu-central-1)
```

**Limites de l'essai** (à connaître avant de le montrer) :

- **Mise en veille** après 15 min sans trafic. Le réveil prend 1 à 2 minutes
  (Render, puis le démarrage de l'API : environ 1 min avec 0,1 CPU). L'app
  abandonne une requête après 15 s : avant un essai, ouvrir
  `https://<service>.onrender.com/api/v1/health` dans un navigateur et attendre
  la réponse.
- **0,1 CPU** : quelques personnes à la fois (mesuré en local avec les mêmes
  limites : environ 2 requêtes/s, 189 Mo de mémoire au plus sur 512).
- 750 heures gratuites par mois et par espace de travail Render.
- **Pas de commande de pré-déploiement** sur l'offre gratuite : les migrations
  s'appliquent depuis ton PC (8.2), et le déploiement est **manuel**
  (`autoDeployTrigger: 'off'`), pour ne jamais déployer une version avant sa
  migration.
- `EMAIL_PROVIDER=log`, `PUSH_PROVIDER=log` : aucun email (les comptes restent
  non confirmés, sans conséquence pour l'essai), aucune notification push.
- Neon propose **PostGIS 3.5** (3.7 en développement, en CI et sur le VPS).
  Les fonctions utilisées (`ST_DWithin`, `ST_MakePoint`, `ST_Distance`…)
  existent dans les deux versions.
- Bus en direct, limitation des requêtes et cache des alertes sont en mémoire :
  remis à zéro à chaque mise en veille ou redémarrage.

### 8.1 Base Neon

1. Projet Neon : PostgreSQL 17, région **AWS Europe Central 1 (Frankfurt)**,
   comme Render.
2. Dans Neon, **Connect** : copier l'adresse de connexion **directe** (option
   « Connection pooling » désactivée : pas de `-pooler` dans le nom d'hôte ;
   les migrations de Prisma en ont besoin) dans `apps/api/.env.neon` :
   ```
   DATABASE_URL=postgresql://…@ep-….eu-central-1.aws.neon.tech/neondb?sslmode=…
   ```
   Ce fichier est ignoré par git (`.env.*`). Ne pas le copier ailleurs.

Remarque : avec `sslmode=require`, `pg` affiche un avertissement au démarrage
(« treated as aliases for 'verify-full' »). Le chiffrement est déjà vérifié
(TLS 1.3, certificat contrôlé) ; `sslmode=verify-full` donne le même
comportement sans l'avertissement.

### 8.2 Migrations et données, depuis ton PC

Node lit le fichier lui-même (`--env-file`) : l'adresse ne passe ni par le shell
(une adresse Neon contient `&`, qu'un `source` couperait) ni par l'écran.
`pnpm exec` est nécessaire pour que le seed trouve `tsx`.

```bash
cd apps/api
# Base visée et migrations en attente (lecture seule)
pnpm exec node --env-file=.env.neon node_modules/prisma/build/index.js migrate status
# Applique les migrations
pnpm exec node --env-file=.env.neon node_modules/prisma/build/index.js migrate deploy
# Gouvernorats + réseau de DÉMONSTRATION de Mahdia (données inventées)
pnpm exec node --env-file=.env.neon node_modules/prisma/build/index.js db seed
```

- Le seed ne crée **aucun compte** (seulement le réseau : gouvernorats,
  opérateurs, lignes, arrêts, horaires, louages). Il est idempotent. Pour
  n'insérer que les gouvernorats, lancer la dernière commande avec
  `NODE_ENV=production` devant.
- Premier administrateur (après s'être inscrit dans l'app) :
  `pnpm exec node --env-file=.env.neon node_modules/tsx/dist/cli.mjs prisma/scripts/set-role.ts <email> ADMIN`.
- **À chaque nouvelle migration** : `migrate deploy` ci-dessus, PUIS
  « Manual Deploy » dans Render.

### 8.3 Service Render

1. Render → **New** → **Blueprint** → dépôt GitHub `inesgha/buslive` (donner à
   Render l'accès à ce seul dépôt) → branche qui contient `render.yaml`.
2. Render lit `render.yaml` et demande la seule valeur secrète,
   `DATABASE_URL` : coller l'adresse directe de Neon (la même que dans
   `.env.neon`). `JWT_ACCESS_SECRET` est générée par Render.
3. **Deploy Blueprint**. La construction de l'image prend plusieurs minutes ;
   dans les journaux, `API démarrée` puis les vérifications de santé
   (`/api/v1/health`) passent.
4. Si l'adresse attribuée n'est pas `https://buslive-api.onrender.com`
   (nom déjà pris), corriger `PUBLIC_URL` dans **Environment**.
5. Vérifier : `/api/v1/health/ready` (base + PostGIS), `/api/v1/lines`.

Render déploie la branche choisie à la création du Blueprint. Si c'était une
branche de travail, la remplacer par `main` dans les réglages du service une
fois la branche fusionnée (le déploiement reste manuel).

### 8.4 TRUST_PROXY sur Render

Render (et Cloudflare devant lui) ajoute des proxys entre le client et l'API.
`TRUST_PROXY` doit valoir leur nombre exact : trop petit, tous les utilisateurs
partagent la même limite de requêtes ; trop grand, un client peut inventer son
adresse (en-tête `X-Forwarded-For`) et contourner la limite.

Test sans rien journaliser : 10 connexions refusées d'affilée sur
`/auth/login` (5 par minute et par IP), chacune avec un `X-Forwarded-For`
inventé et différent (adresses réservées à la documentation, RFC 5737) :

```bash
for i in 1 2 3 4 5 6 7 8 9 10; do
  curl -s -o /dev/null -w '%{http_code} ' -X POST \
    https://buslive-api.onrender.com/api/v1/auth/login \
    -H 'content-type: application/json' -H "x-forwarded-for: 203.0.113.$i" \
    -d '{"email":"essai@example.invalid","password":"mauvais-mot-de-passe"}'
done; echo
```

- **Au moins un 429** : l'en-tête inventé est ignoré, la valeur n'est pas trop
  grande.
- **Aucun 429** : la valeur est trop grande, la baisser.

Faire le test quand personne d'autre ne se connecte depuis la même adresse
(un téléphone sur le même partage de connexion compte dans la même limite).

Pour vérifier qu'elle n'est pas trop petite : l'augmenter de 1 et refaire le
test. Si le 429 disparaît, l'ancienne valeur était la bonne : la remettre.
`render.yaml` part de `1`, la valeur la plus prudente (jamais contournable).

### 8.5 Secrets de l'essai

| Secret              | Où                                           | Rotation                                                                           |
| ------------------- | -------------------------------------------- | ---------------------------------------------------------------------------------- |
| `DATABASE_URL`      | Render (Environment) et `apps/api/.env.neon` | Neon : réinitialiser le mot de passe du rôle, puis mettre à jour les deux endroits |
| `JWT_ACCESS_SECRET` | Render (généré)                              | Nouvelle valeur générée dans Render, puis redéployer (les sessions continuent)     |

### 8.6 Build « preview » de l'app (APK d'essai)

L'app d'un build EAS ne lit pas `apps/mobile/.env.local` (ignoré par git, donc
pas envoyé à EAS) : l'adresse de l'API et la clé Google Maps se déclarent dans
l'environnement `preview` d'EAS. Sans clé, le build preview est refusé
(`app.config.ts`).

```bash
cd apps/mobile
# Variables déjà déclarées pour preview
eas env:list preview
# Adresse de l'API (publique : elle est lisible dans l'app)
eas env:create preview --name EXPO_PUBLIC_API_URL --value https://buslive-api.onrender.com/api/v1 --visibility plaintext
# Clé Google Maps : sans --value, EAS la demande (elle ne reste pas dans l'historique du terminal)
eas env:create preview --name GOOGLE_MAPS_API_KEY --visibility sensitive
# APK à installer sur le téléphone
eas build --profile preview --platform android
```

- Variable déjà présente : ajouter `--force` pour la remplacer.
- La clé Google Maps doit autoriser le paquet `tn.buslive.app` avec
  l'empreinte SHA-1 du certificat de signature d'EAS
  (`eas credentials -p android`).
- Sans `GOOGLE_SERVICES_JSON`, les notifications push restent inactives
  (l'app fonctionne ; l'API est de toute façon en `PUSH_PROVIDER=log`).
- Avant de tester : réveiller l'API (`/api/v1/health` dans un navigateur).
- `packages/shared/dist` n'est pas envoyé à EAS (ignoré par git) : le script
  `eas-build-post-install` de `apps/mobile/package.json` le compile après
  l'installation, avant l'étape « Bundle JavaScript ». Sans lui, cette étape
  échoue avec `Unable to resolve "@buslive/shared"`. Le job `eas-bundle` de la
  CI rejoue ces étapes.
- Les builds preview et production passent par R8 (réduction du code
  Java/Kotlin). Un APK qui plante au démarrage, avant le JavaScript, avec
  `Unable to get provider androidx.startup.InitializationProvider` ou
  `Failed to create an instance of class …` : R8 a retiré le constructeur
  d'une classe créée par réflexion. Les règles qui les gardent sont dans
  `apps/mobile/app.json` (plugin `expo-build-properties`), voir le README de
  l'app. Pour lire la trace, téléphone branché en USB :
  `adb logcat -b crash`.
- Vérifier ces règles sans build, dans une **copie** du dépôt (`prebuild`
  modifie aussi `package.json`) : depuis `apps/mobile`, lancer
  `npx expo prebuild --platform android --clean --no-install`, puis lire
  `android/app/proguard-rules.pro`.

Fin de l'essai : supprimer le service Render et le projet Neon, puis
`apps/api/.env.neon`.
