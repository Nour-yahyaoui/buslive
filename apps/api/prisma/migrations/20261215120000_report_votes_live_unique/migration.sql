-- Une seule preuve automatique (vote LIVE) par signalement.
--
-- La contrainte unique (report_id, user_id) ne l'empêche pas : les votes LIVE
-- ont user_id NULL, et PostgreSQL considère deux NULL comme différents.
-- Index partiel écrit À LA MAIN : le schéma Prisma ne le décrit pas (les index
-- partiels n'y sont qu'en avant-première, option « partialIndexes »).
-- En complément du verrou pris par ReportsService.applyEvidenceTo (FOR UPDATE
-- sur le signalement) : en dernier recours, un doublon est refusé (P2002).

-- CreateIndex
CREATE UNIQUE INDEX "report_votes_report_id_live_key" ON "report_votes"("report_id") WHERE "source" = 'LIVE';
