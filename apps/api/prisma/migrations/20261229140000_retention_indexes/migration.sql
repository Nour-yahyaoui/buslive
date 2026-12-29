-- Index manquants (point 20 de la relecture).
-- Écrite à la main à partir de « prisma migrate diff » (schéma avant → après).
--
-- - reports(created_at) : purge quotidienne (RetentionService, created_at < limite)
--   et liste de l'admin, triée par date. Avant, la purge parcourait tout l'index
--   (user_id, created_at) et la liste lisait toute la table puis la triait ;
-- - stop_passage_observations(observed_at) : purge quotidienne (observed_at < limite) ;
-- - report_votes(user_id) : votes d'un compte, dont leur mise à NULL quand il est
--   supprimé ; l'index unique (report_id, user_id) commence par report_id.
--
-- CREATE INDEX simple (pas CONCURRENTLY) : Prisma envoie le fichier d'un bloc, que
-- PostgreSQL exécute comme une seule transaction, où CONCURRENTLY est refusé. Les
-- tables sont encore petites : l'écriture n'y est bloquée que quelques instants.

-- CreateIndex
CREATE INDEX "reports_created_at_idx" ON "reports"("created_at");

-- CreateIndex
CREATE INDEX "report_votes_user_id_idx" ON "report_votes"("user_id");

-- CreateIndex
CREATE INDEX "stop_passage_observations_observed_at_idx" ON "stop_passage_observations"("observed_at");
