# @buslive/mobile

Application mobile BusLive : React Native 0.88 + Expo SDK 58 (expo-router),
i18next (français / arabe avec RTL), TanStack Query.

## Lancer l'app sur un téléphone Android (Expo Go)

### Une seule fois

1. **Installer « Expo Go »** depuis le Play Store. Il doit prendre en charge le
   **SDK 58** : en cas de message « incompatible », mettre Expo Go à jour.
2. **Créer `apps/mobile/.env.local`** à partir de `.env.example`, avec l'adresse
   IP de ton PC sur le Wi-Fi. Pour la trouver : commande `ipconfig`, ligne
   « Adresse IPv4 » de la carte **Wi-Fi** (pas VMware ni WSL).
3. **Autoriser les connexions du téléphone vers le PC** : dans PowerShell **en
   administrateur** :

   ```powershell
   New-NetFirewallRule -DisplayName "BusLive API (3000)" -Direction Inbound -Protocol TCP -LocalPort 3000 -Action Allow -Profile Private
   New-NetFirewallRule -DisplayName "BusLive Expo (8081)" -Direction Inbound -Protocol TCP -LocalPort 8081 -Action Allow -Profile Private
   ```

   Ces règles ne s'appliquent qu'aux réseaux **privés**. Si Windows classe ton
   Wi-Fi comme « Public » et que c'est un réseau de confiance (ta box à la
   maison), passe-le en « Privé » : Paramètres → Réseau et Internet → Wi-Fi →
   propriétés du réseau → « Réseau privé ».

   ⚠️ Sur un Wi-Fi public, d'entreprise ou d'université, les appareils sont
   souvent isolés les uns des autres : le téléphone ne verra pas le PC. Dans ce
   cas, active le **point d'accès mobile** du téléphone, connectes-y le PC et
   mets à jour l'IP dans `.env.local`.

### À chaque fois

```bash
pnpm db:up        # base de données
pnpm dev:api      # API (dans un premier terminal)
pnpm dev:mobile   # Expo (dans un second terminal) → scanner le QR code avec Expo Go
```

Raccourcis dans le terminal Expo : `r` recharge l'app, `j` ouvre le débogueur.

## Build de développement (EAS) : nécessaire pour le partage en arrière-plan

Dans Expo Go, Android ne permet **pas** la localisation en arrière-plan : le
partage « Je suis dans le bus » ne marche qu'app ouverte (l'app le détecte et
le signale). Pour l'arrière-plan, il faut **ta propre version de l'app** (un
APK), construite par EAS Build dans le cloud. Elle remplace Expo Go pour
BusLive ; le code JavaScript reste servi par ton PC (`pnpm dev:mobile`), comme avec Expo Go.

### Une seule fois

1. Créer un compte gratuit sur <https://expo.dev/signup>.
2. Installer l'outil EAS : `npm install -g eas-cli`.
3. **Commiter tes changements** (EAS envoie le contenu suivi par git).
4. Dans `apps/mobile` :

   ```bash
   eas login
   eas init                                         # relie le projet à ton compte (ajoute un identifiant dans app.json)
   eas env:create --name GOOGLE_MAPS_API_KEY --environment development --visibility sensitive
   eas build --profile development --platform android
   ```

   **Clé Google Maps** : seul Expo Go a sa propre clé. Dans un build natif sans
   clé, Google Maps fait planter l'app à l'ouverture de la carte. Sans
   `GOOGLE_MAPS_API_KEY`, le build de développement est accepté avec un
   avertissement, et l'app affiche un message à la place de la carte. Avec un
   build de développement, la configuration lue par l'app vient du PC : ajoute
   aussi la ligne `GOOGLE_MAPS_API_KEY=…` dans `apps/mobile/.env.local`, sinon
   le message reste affiché. La même clé sert aux trois profils (voir « Publier
   sur Google Play » pour la créer et la restreindre).

   Accepter la création de la clé de signature Android (gardée par Expo).
   L'offre gratuite peut faire attendre le build plusieurs dizaines de minutes.

5. À la fin, ouvrir le lien (ou scanner le QR code) sur le téléphone pour
   installer l'APK. Android demandera d'autoriser l'installation d'applications
   depuis le navigateur.

### Ensuite

```bash
pnpm dev:mobile    # puis ouvrir l'app « BusLive » (dev) sur le téléphone et choisir le serveur
```

Un nouveau build n'est nécessaire que si l'on ajoute un module **natif**
(`npx expo install …` d'un paquet avec du code Android) ou si l'on change
`app.json` (permissions, plugins). Pour du code JavaScript, le rechargement suffit.

## Partage « Je suis dans le bus »

- **Arrière-plan** (build EAS + permission « Toujours ») : `src/live/backgroundTask.ts`
  envoie les positions par lots, même app fermée, avec la notification
  permanente exigée par Android.
- **App ouverte** (Expo Go, ou permission « Toujours » refusée) : `ShareProvider`
  suit la position et garde l'écran allumé.
- Les positions partent en **REST** (`POST /live/sessions/:id/positions`), plus
  fiable en arrière-plan qu'un socket. Les bus en direct arrivent par
  **Socket.io** (`src/live/socket.ts`, hook `useLineVehicles`).
- Le texte affiché avant la demande de position en arrière-plan
  (`share.disclosure`) est une **obligation de Google Play** : ne pas le retirer.
- **« Partager mon trajet »** (`TripShareCard`, pendant un partage) : l'API crée un
  lien `/t/<jeton>`, que l'app envoie par la feuille de partage du téléphone. En
  développement, le lien pointe vers l'adresse du PC (`EXPO_PUBLIC_API_URL` sans
  `/api/v1`) : il ne s'ouvre que sur le même Wi-Fi. Pour l'essayer, ouvrir le
  lien dans le navigateur du téléphone ou du PC.

## Alternatives (louage, covoiturage)

- Écran `alternatives` : ouvert depuis l'onglet Alertes, ou depuis le détail
  d'une ligne, avec comme destination la localité du terminus.
- Les **louages** et les localités sont gardés hors ligne. Les données de
  démonstration sont inventées (`apps/api/prisma/seed/data/louage-demo.ts`).
- **Covoiturage** : pour un compte connecté qui a un téléphone (Profil →
  Téléphone). Le numéro de l'autre n'apparaît qu'après acceptation, avec un
  bouton « Appeler ».

## Proposer un arrêt

- **Appui long sur la carte** → `app/stops/propose.tsx`. Il faut être **sur
  place** (à moins de 150 m du point choisi) : la position GPS sert seulement à
  ce contrôle, et seule sa précision est envoyée.
- L'arrêt reste invisible jusqu'à la décision d'un modérateur (tableau de bord).
  S'il est approuvé, le proposant gagne des points et reçoit une notification.
- Profil → « Mes arrêts proposés » affiche leur statut. La logique est dans
  `src/proposals/proposalForm.ts`.

## Notifications push (Firebase Cloud Messaging)

**Expo Go ne reçoit pas les notifications push** sur Android (Expo les a
retirées d'Expo Go au SDK 53). Les favoris, les alertes et l'historique des
notifications (onglet Alertes) y fonctionnent quand même. Pour **recevoir** les
push, il faut le build de développement EAS (voir plus haut), construit avec le
fichier Firebase de l'app.

### Une seule fois

1. Sur <https://console.firebase.google.com>, créer un projet « BusLive »
   (Google Analytics n'est pas nécessaire).
2. Ajouter une app **Android** avec le nom de package `tn.buslive.app`, puis
   télécharger `google-services.json` et le placer dans `apps/mobile/`. Ce
   fichier est ignoré par git.
3. Le transmettre à EAS sous forme de variable d'environnement de type fichier
   (EAS n'envoie pas les fichiers ignorés par git) :

   ```bash
   eas env:create --name GOOGLE_SERVICES_JSON --type file --value ./google-services.json --environment development --visibility secret
   ```

4. **Refaire le build de développement** : `expo-notifications` est un module
   natif, et `app.config.ts` ajoute le fichier Firebase au build.

   ```bash
   eas build --profile development --platform android
   ```

5. Côté API, configurer l'envoi réel (voir `apps/api/.env.example`) :
   télécharger la clé du compte de service (Console Firebase → Paramètres du
   projet → Comptes de service → Générer une nouvelle clé privée), la placer dans
   `apps/api/secrets/firebase-service-account.json` (ignoré par git), puis dans
   `apps/api/.env` :

   ```
   PUSH_PROVIDER=fcm
   GOOGLE_APPLICATION_CREDENTIALS=./secrets/firebase-service-account.json
   ```

### Vérifier

Profil → Notifications → « M'envoyer une notification d'essai ». Sans Firebase
(`PUSH_PROVIDER=log`), la notification s'affiche dans la console de l'API et
dans l'onglet Alertes.

### Comment c'est construit

- `src/notifications/push.ts` : seul fichier qui parle à `expo-notifications`. Le
  module est **chargé à la demande**, et seulement si tous ses modules natifs
  sont présents (`NOTIFICATION_NATIVE_MODULES`, vérifiés par
  `requireOptionalNativeModule`) : jamais dans Expo Go. Charger un module dont
  le code natif manque affiche « Cannot find native module … », même si
  l'erreur est interceptée. Expo Go est détecté par `isRunningInExpoGo()`
  d'`expo` (`src/live/environment.ts`), pas par `Constants.executionEnvironment`.
  Après une mise à jour d'expo-notifications, `push.test.ts` signale un nouveau
  module natif à ajouter à la liste.
- `PushProvider` : canaux Android (« Bus qui approche », « Perturbations »,
  « Mon compte »), enregistrement du téléphone à chaque démarrage (connecté et
  autorisé), ouverture du bon écran quand on touche une notification, et langue
  du compte alignée sur celle de l'app.
- **La permission est demandée à la création de la première alerte**, ou depuis
  le Profil, jamais au lancement.
- À la déconnexion, le téléphone est retiré du compte (`unregisterThisDevice`),
  et les favoris, alertes et notifications sont effacés du cache.
- iPhone : pas encore pris en charge (le jeton d'un iPhone est un jeton Apple,
  et l'API n'envoie que par FCM).

## Organisation

```
app/                      écrans (expo-router : un fichier = un écran)
  _layout.tsx             racine : police, langue, thème, session, navigation
  (tabs)/                 barre d'onglets : Carte · Lignes · Signaler · Alertes · Profil
    index.tsx             carte : arrêts proches, prochains passages
  lines/[id].tsx          détail d'une ligne : tracé, bus en direct, arrêts, horaires du jour
  alerts/edit.tsx         créer ou modifier une alerte « mon trajet » (fenêtre modale)
  alternatives.tsx        louages proches et covoiturage (paramètre toCode : destination proposée)
  rides/[id].tsx          détail d'un trajet de covoiturage : demander, accepter, annuler, signaler
  rides/new.tsx           proposer un trajet (fenêtre modale)
  share.tsx               « Je suis dans le bus » (fenêtre modale), avec « Partager mon trajet »
  auth/login.tsx          connexion (fenêtre modale)
  auth/register.tsx       inscription (fenêtre modale)
src/
  alerts/                 formulaire d'alerte (logique pure), résumés des jours et heures
  api/                    appels à l'API (validés avec les schémas zod partagés), cache hors ligne
  auth/                   session, stockage sécurisé des jetons, messages d'erreur
  components/             composants d'interface réutilisables
  favorites/              favoris (mise à jour immédiate de l'étoile, annulée en cas d'échec)
  hooks/                  heure de Tunis, position, état du réseau
  i18n/                   traductions fr/ar, sens d'écriture (RTL)
  live/                   partage de position (arrière-plan / app ouverte), Socket.io, bus en direct
  notifications/          notifications push (expo-notifications chargé à la demande), PushProvider
  reports/                formulaire de signalement (logique pure), votes, mises à jour en direct
  rides/                  formulaire de covoiturage (logique pure), messages d'erreur
  trips/                  adresse des liens « Partager mon trajet »
  storage/                préférences (langue, thème)
  theme/                  couleurs, police, contrastes, style de carte sombre
  time/                   formatage des distances et des heures (« dans 5 min »)
```

## À savoir

- **Couleurs** : toujours via `useTheme().colors` (ou la prop `color` d'`AppText`),
  jamais en dur, sinon le mode sombre ne s'applique pas. Un test vérifie le
  contraste (WCAG AA) de chaque couleur de texte.
- **Textes** : jamais en dur dans un écran. Ajouter la clé dans
  `src/i18n/locales/fr.json` **et** `ar.json` : un test échoue si une clé manque
  dans l'une des deux langues. Les clés sont typées (`t('tabs.map')`).
- **Arabe et RTL** : l'interface s'inverse automatiquement (`I18nManager`).
  Changer de sens d'écriture demande un redémarrage de l'app, géré dans
  `src/i18n/direction.ts`. Le sens suit toujours la langue de l'app, jamais
  celle du téléphone : `allowRTL` et `forceRTL` sont fixés tous les deux à
  chaque démarrage (Android passe en RTL si `allowRTL` est vrai et que le
  téléphone est en arabe ; dans Expo Go, ces réglages sont partagés par tous les
  projets). Les `<TextInput>` ne s'alignent pas seuls : utiliser `TextField`.
- **Connexion** : le refresh token est dans `expo-secure-store` (coffre-fort du
  téléphone), l'access token seulement en mémoire. `apiRequest(path, { auth: true })`
  renouvelle l'accès automatiquement, avec **une seule requête `/auth/refresh` à
  la fois** (sinon l'API révoquerait la session).
- **Variables `EXPO_PUBLIC_*`** : intégrées dans l'app, donc lisibles par tous.
  Jamais de secret dedans.
- **Heures** : toujours avec `tunisClock()` / `useServiceClock()` (heure de Tunis),
  jamais avec l'heure du téléphone. Un passage est une heure absolue
  (`serviceDate` + `passingMinutes`) : `formatPassage` en fait « dans 5 min ».
- **Hors ligne** : le cache (lignes, arrêts proches, passages) est sauvegardé
  24 h sur le téléphone. Pour sauvegarder un nouveau type de données, ajouter sa
  clé dans `PERSISTED_KEYS` (`src/api/queryClient.ts`). Les seules données
  personnelles sauvegardées sont les favoris et les alertes : elles sont
  effacées à la déconnexion (`clearPersonalQueries`). Toute nouvelle donnée
  personnelle doit aussi être ajoutée à `PERSONAL_KEYS`.
- **Carte** : Google Maps fonctionne dans Expo Go sans clé. Tout build natif
  (développement, preview, production) a besoin d'une clé « Maps SDK for
  Android », sinon la carte ferait planter l'app : elle est alors remplacée par
  un message (`mapsAvailable`, `src/config/maps.ts`, d'après
  `extra.googleMapsConfigured` écrit par `app.config.ts`).
- **Compte** : Profil → « Confidentialité » donne accès à la politique de
  confidentialité et à la suppression du compte (mot de passe demandé).
- **Builds EAS et `@buslive/shared`** : le dossier `packages/shared/dist`
  n'est pas dans Git, donc absent du serveur EAS. Le script
  `eas-build-post-install` (lancé par EAS après l'installation des
  dépendances, avant l'étape « Bundle JavaScript ») le compile. Si l'app
  dépend un jour d'un autre package du monorepo à compiler, l'ajouter à ce
  script. La CI rejoue ces étapes (job `eas-bundle`).
- **Builds release et R8** : les builds preview et production passent par R8,
  qui retire le code Java/Kotlin inutilisé (réglage du modèle Android
  d'Expo). Depuis AGP 9, une règle `-keep class X` ne garde plus le
  constructeur sans argument de `X` : une classe créée par réflexion le perd
  et l'app plante au démarrage, avant le JavaScript. Les règles ajoutées sont
  dans `app.json` (plugin `expo-build-properties`,
  `android.extraProguardRules`), vérifiées par
  `src/config/proguardRules.test.ts`. Les deux règles actuelles visent
  WorkManager 2.9.1 et Room 2.5.0, apportés par `react-native-maps` ; elles
  deviendront inutiles avec WorkManager ≥ 2.12, qui les fournit lui-même. Les
  builds de développement n'utilisent pas R8 : après l'ajout d'un module
  natif, tester un build preview sur un téléphone.

## Publier sur Google Play

### Une seule fois

1. **Clé Google Maps** : Google Cloud Console → API « Maps SDK for Android » →
   identifiants → clé restreinte aux **applications Android** (nom du paquet de
   `app.json` + empreinte SHA-1 du certificat de signature, visible avec
   `eas credentials` et dans la Play Console). La déclarer dans EAS :
   `eas env:create --name GOOGLE_MAPS_API_KEY --environment production --visibility sensitive`.
2. **Firebase** : déclarer le fichier `google-services.json` dans EAS (variable
   de type fichier `GOOGLE_SERVICES_JSON`, environnement `production`).
3. **Adresse de l'API** : `EXPO_PUBLIC_API_URL=https://<domaine>/api/v1` dans
   l'environnement `production` d'EAS.

   Ces trois variables sont **obligatoires** pour le profil `production` :
   s'il en manque une (ou si l'adresse n'est pas en `https://…/api/v1`), le
   build EAS s'arrête au début, avec la liste de ce qui manque
   (`assertReleaseConfig` dans `app.config.ts`). Sans cela, l'app publiée
   planterait à l'ouverture de la carte, ne recevrait aucune notification, ou
   planterait au premier appel à l'API. Le profil `preview` exige seulement la
   clé Google Maps ; `development` avertit sans elle (voir « Build de
   développement »).

4. **Play Console** : créer l'application, remplir le formulaire « Sécurité des
   données » et la déclaration de localisation en arrière-plan (brouillons dans
   `docs/SECURITE.md`), indiquer l'URL de la politique
   (`https://<domaine>/legal/privacy`) et celle de suppression du compte
   (`https://<domaine>/legal/account-deletion`).

### À chaque version

```bash
cd apps/mobile
eas build --profile production --platform android   # fichier .aab, numéro de version auto-incrémenté
eas submit --profile production --platform android  # piste « test interne » de la Play Console
```

Le profil `production` (`eas.json`) produit un Android App Bundle et garde le
numéro de version sur les serveurs d'EAS. Les permissions inutiles
(`SYSTEM_ALERT_WINDOW`, accès au stockage) sont retirées dans `app.json`
(`blockedPermissions`). Les icônes (`assets/`) : bus jaune sur fond bleu nuit,
icône adaptative et monochrome Android, écran de démarrage clair et sombre.

## Scripts

| Script                   | Effet                                                        |
| ------------------------ | ------------------------------------------------------------ |
| `start`                  | Lance Expo (QR code pour Expo Go)                            |
| `typecheck`              | Vérifie les types                                            |
| `test`                   | Tests Jest (traductions, contrastes, client API, composants) |
| `eas-build-post-install` | Lancé par EAS Build : compile `@buslive/shared`              |
