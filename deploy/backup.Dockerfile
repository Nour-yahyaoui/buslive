# Image du service de sauvegarde : outils PostgreSQL 17 (pg_dump, pg_restore, psql,
# même version que la base) et age (chiffrement des sauvegardes).
# À construire depuis la RACINE du dépôt (fait par docker compose) :
#   docker build -f deploy/backup.Dockerfile -t buslive-backup .
FROM postgis/postgis:17-3.5

RUN apt-get update && apt-get install -y --no-install-recommends age \
    && rm -rf /var/lib/apt/lists/*

COPY deploy/backup.sh /usr/local/bin/buslive-backup
RUN chmod 755 /usr/local/bin/buslive-backup

# Remplace le démarrage de PostgreSQL de l'image de base : ce conteneur ne fait que
# sauvegarder (loop, par défaut), une sauvegarde immédiate (once) ou restaurer (restore).
ENTRYPOINT ["/usr/local/bin/buslive-backup"]
CMD ["loop"]
