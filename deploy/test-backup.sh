#!/bin/bash
# Test complet des sauvegardes, avec une clé JETABLE. Lancé par la CI (job e2e, après
# les migrations et le seed), ou à la main avec Docker, sur la base de développement
# (pnpm db:up, migrations et seed faits) :
#   docker build -f deploy/backup.Dockerfile -t buslive-backup .
#   PGHOST=localhost PGUSER=buslive PGPASSWORD=… PGDATABASE=buslive bash deploy/test-backup.sh
# Sous Windows (Git Bash + Docker Desktop), ajouter devant la 2e commande :
#   MSYS_NO_PATHCONV=1 TMPDIR="$LOCALAPPDATA/Temp"
# (sinon Git Bash réécrit les chemins des volumes « -v dossier:/work »).
#
# 1. clé jetable ; 2. sauvegarde chiffrée (commande « once » du service) ;
# 3. une autre clé ne peut pas la déchiffrer ; 4. restauration dans une base VIDE
# (commande « restore », celle de restore.sh) ; 5. mêmes données, table par table ;
# 6. nouvelle restauration PAR-DESSUS une base remplie et modifiée (le cas réel de
# restore.sh en production) : les données de la sauvegarde reviennent.
set -euo pipefail

IMAGE="${BACKUP_IMAGE:-buslive-backup}"
SOURCE_DB="${PGDATABASE:?PGDATABASE : base à sauvegarder (avec des données)}"
RESTORED_DB="${RESTORED_DB:-buslive_restored}"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir "$work/backups"

fail() {
  echo "ÉCHEC : $*" >&2
  exit 1
}

# Commande lancée dans l'image de sauvegarde (age, pg_dump, pg_restore, psql), sur
# le réseau de l'hôte (la base de test écoute sur localhost). 1er argument : la base.
in_image() {
  local database="$1" entrypoint="$2"
  shift 2
  docker run --rm -i --network host \
    -e PGHOST -e PGPORT -e PGUSER -e PGPASSWORD -e "PGDATABASE=$database" \
    -e BACKUP_AGE_RECIPIENT -e BACKUP_KEY_FILE \
    -v "$work:/work" -v "$work/backups:/backups" \
    --entrypoint "$entrypoint" "$IMAGE" "$@"
}

echo "1. Clé jetable (et une deuxième, qui ne doit rien ouvrir)"
in_image "$SOURCE_DB" age-keygen -o /work/key.txt 2>/dev/null
in_image "$SOURCE_DB" age-keygen -o /work/other-key.txt 2>/dev/null
BACKUP_AGE_RECIPIENT="$(in_image "$SOURCE_DB" age-keygen -y /work/key.txt)"
export BACKUP_AGE_RECIPIENT

echo "2. Sauvegarde chiffrée"
in_image "$SOURCE_DB" buslive-backup once
backups=("$work"/backups/buslive-*.dump.age)
[ "${#backups[@]}" -eq 1 ] && [ -f "${backups[0]}" ] || fail "une sauvegarde .dump.age attendue"
file="${backups[0]}"
[ "$(head -c 21 "$file")" = "age-encryption.org/v1" ] || fail "la sauvegarde n'est pas chiffrée"

echo "3. Une autre clé ne la déchiffre pas"
if in_image "$SOURCE_DB" age --decrypt --identity /work/other-key.txt <"$file" >/dev/null 2>&1; then
  fail "la sauvegarde s'ouvre avec une autre clé"
fi

echo "4. Restauration dans une base vide"
in_image postgres psql -q -v ON_ERROR_STOP=1 \
  -c "DROP DATABASE IF EXISTS $RESTORED_DB" -c "CREATE DATABASE $RESTORED_DB"
export BACKUP_KEY_FILE=/work/key.txt
in_image "$RESTORED_DB" buslive-backup restore <"$file"

echo "5. Mêmes données, table par table"
# Nombre de lignes de chaque table, puis les colonnes PostGIS remplies.
COUNTS="SELECT table_name || '|' || (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM public.%I', table_name), false, true, '')))[1]::text FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name"
POSTGIS="SELECT 'arrêts avec position|' || count(*) FROM stops WHERE location IS NOT NULL UNION ALL SELECT 'tracés|' || count(*) FROM line_directions WHERE shape IS NOT NULL ORDER BY 1"
snapshot() {
  in_image "$1" psql -At -v ON_ERROR_STOP=1 -c "$COUNTS" -c "$POSTGIS"
}
snapshot "$SOURCE_DB" >"$work/source.txt"
snapshot "$RESTORED_DB" >"$work/restored.txt"
diff -u "$work/source.txt" "$work/restored.txt" || fail "données différentes après restauration"
grep -qx 'governorates|24' "$work/restored.txt" || fail "les 24 gouvernorats manquent"
grep -Eqx 'arrêts avec position\|[1-9][0-9]*' "$work/restored.txt" ||
  fail "aucun arrêt avec sa position PostGIS"
cat "$work/restored.txt"

echo "6. Nouvelle restauration par-dessus la base restaurée, après une modification"
# Table sans clé étrangère : l'historique des migrations est effacé, la restauration
# (--clean) doit le remettre.
in_image "$RESTORED_DB" psql -q -v ON_ERROR_STOP=1 -c 'DELETE FROM _prisma_migrations'
in_image "$RESTORED_DB" buslive-backup restore <"$file"
snapshot "$RESTORED_DB" >"$work/restored-again.txt"
diff -u "$work/source.txt" "$work/restored-again.txt" ||
  fail "données différentes après une restauration sur une base remplie"
echo "Sauvegarde chiffrée, puis restauration (base vide et base remplie) : OK"
