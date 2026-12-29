-- Email annonçant la suppression d'un compte non confirmé (point 12, suite).
-- Écrite à la main à partir de « prisma migrate diff » (schéma avant → après).
-- Aucune donnée à reprendre : NULL = aucune annonce partie. Les comptes déjà
-- relancés recevront l'annonce avant toute suppression, quand elle sera activée.

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "deletion_notice_sent_at" TIMESTAMPTZ(3);
