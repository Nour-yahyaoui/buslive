#!/bin/bash
# Restaure une sauvegarde CHIFFRÉE dans la base de production. À lancer SUR LE
# SERVEUR, depuis le dossier deploy/, avec la clé privée copiée sur le serveur le
# temps de l'opération (voir docs/DEPLOIEMENT.md, section 5) :
#   ./restore.sh backups/buslive-20261019-030000.dump.age ~/buslive-sauvegardes.key
#
# ⚠ Remplace TOUTES les données actuelles par celles de la sauvegarde.
# L'API est arrêtée pendant l'opération, puis redémarrée si tout s'est bien passé.
set -euo pipefail

file="${1:-}"
key="${2:-}"
if [ -z "$file" ] || [ ! -f "$file" ] || [ -z "$key" ] || [ ! -f "$key" ]; then
  echo "Usage : ./restore.sh backups/<fichier>.dump.age <fichier de la clé privée>" >&2
  exit 1
fi

compose="docker compose -f docker-compose.prod.yml --env-file .env.production"
printf 'Restaurer %s ? Toutes les données actuelles seront remplacées. Taper OUI : ' "$file"
read -r answer
[ "$answer" = "OUI" ] || { echo "Annulé."; exit 1; }

$compose stop api
# Déchiffrement et restauration dans le conteneur de sauvegarde (age, pg_restore) :
# la sauvegarde n'est jamais écrite en clair sur le disque.
if $compose run --rm -T --no-deps \
  -v "$(realpath "$key"):/run/buslive-backup.key:ro" backup restore < "$file"; then
  $compose start api
  echo "Restauration terminée. Effacer maintenant la clé du serveur : shred -u $key"
else
  echo "ÉCHEC de la restauration : l'API reste arrêtée (voir les messages ci-dessus)." >&2
  echo "Pense à effacer la clé du serveur : shred -u $key" >&2
  exit 1
fi
