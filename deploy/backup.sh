#!/bin/bash
# Sauvegardes CHIFFRÉES de la base (image deploy/backup.Dockerfile, service « backup ») :
#   loop     une sauvegarde par jour (service), celles de plus de BACKUP_KEEP_DAYS
#            jours sont supprimées ;
#   once     une sauvegarde tout de suite (avant une mise à jour) ;
#   restore  lit une sauvegarde chiffrée sur l'entrée standard et la restaure dans
#            PGDATABASE (clé PRIVÉE : fichier BACKUP_KEY_FILE, monté le temps de la
#            restauration, voir restore.sh).
# Connexion à la base : PGHOST, PGUSER, PGPASSWORD, PGDATABASE.
#
# Le dump (format « custom » de pg_dump, compressé) est chiffré AU VOL par age pour
# la clé PUBLIQUE BACKUP_AGE_RECIPIENT : il n'est jamais écrit en clair sur le
# disque. Seule la clé privée, gardée hors du serveur, permet de le relire.
set -euo pipefail

KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"
BACKUP_DIR="${BACKUP_DIR:-/backups}"
KEY_FILE="${BACKUP_KEY_FILE:-/run/buslive-backup.key}"

require_recipient() {
  case "${BACKUP_AGE_RECIPIENT:-}" in
    age1*) ;;
    *)
      echo "BACKUP_AGE_RECIPIENT absente ou invalide (clé publique « age1… », voir docs/DEPLOIEMENT.md) : aucune sauvegarde." >&2
      exit 1
      ;;
  esac
}

backup_once() {
  local file
  file="$BACKUP_DIR/buslive-$(date -u +%Y%m%d-%H%M%S).dump.age"
  # pipefail : si pg_dump échoue, toute la commande échoue (pas de fichier tronqué).
  if pg_dump --format=custom | age --encrypt --recipient "$BACKUP_AGE_RECIPIENT" --output "$file.tmp"; then
    # Renommage seulement si la sauvegarde est complète.
    mv "$file.tmp" "$file"
    echo "sauvegarde chiffrée : $file ($(du -h "$file" | cut -f1))"
  else
    rm -f "$file.tmp"
    echo "ÉCHEC de la sauvegarde" >&2
    return 1
  fi
}

case "${1:-loop}" in
  loop)
    require_recipient
    while true; do
      # Un échec est journalisé, puis on réessaie le lendemain.
      backup_once || true
      find "$BACKUP_DIR" -name 'buslive-*.dump.age' -mtime "+$KEEP_DAYS" -delete
      sleep 86400
    done
    ;;
  once)
    require_recipient
    backup_once
    ;;
  restore)
    if [ ! -r "$KEY_FILE" ]; then
      echo "Clé privée introuvable : $KEY_FILE" >&2
      exit 1
    fi
    # Déchiffrement au vol puis restauration (--clean --if-exists : chaque objet de la
    # sauvegarde remplace l'objet existant). Une mauvaise clé arrête tout avant pg_restore.
    age --decrypt --identity "$KEY_FILE" |
      pg_restore --clean --if-exists --no-owner --dbname "$PGDATABASE"
    echo "Restauration terminée."
    ;;
  *)
    echo "Usage : $0 loop | once | restore" >&2
    exit 1
    ;;
esac
