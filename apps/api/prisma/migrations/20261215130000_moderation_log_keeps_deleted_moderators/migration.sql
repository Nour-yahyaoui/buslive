-- Un ancien modérateur peut supprimer son compte : ses actions restent au
-- journal, avec moderator_id NULL et son nom dans details.moderatorName.

-- DropForeignKey
ALTER TABLE "moderation_actions" DROP CONSTRAINT "moderation_actions_moderator_id_fkey";

-- AlterTable
ALTER TABLE "moderation_actions" ALTER COLUMN "moderator_id" DROP NOT NULL;

-- AddForeignKey
ALTER TABLE "moderation_actions" ADD CONSTRAINT "moderation_actions_moderator_id_fkey" FOREIGN KEY ("moderator_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Écrit à la main : le journal reste en AJOUT SEUL. Seule modification permise :
-- moderator_id passe d'une valeur à NULL (ON DELETE SET NULL, à la suppression
-- du compte), tout le reste de la ligne identique. Toute autre modification, et
-- toute suppression, est refusée.
CREATE OR REPLACE FUNCTION moderation_actions_append_only() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND OLD.moderator_id IS NOT NULL
     AND NEW.moderator_id IS NULL
     AND (to_jsonb(NEW) - 'moderator_id') = (to_jsonb(OLD) - 'moderator_id') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Le journal de modération ne peut être ni modifié ni effacé.';
END;
$$ LANGUAGE plpgsql;

-- Écrit à la main : les lignes déjà au journal reçoivent le nom de leur
-- modérateur (trigger désactivé le temps de cette reprise, puis réactivé).
ALTER TABLE "moderation_actions" DISABLE TRIGGER "moderation_actions_append_only";

UPDATE "moderation_actions" AS m
SET "details" = m."details" || jsonb_build_object('moderatorName', u."display_name")
FROM "users" AS u
WHERE u."id" = m."moderator_id"
  AND NOT (m."details" ? 'moderatorName');

ALTER TABLE "moderation_actions" ENABLE TRIGGER "moderation_actions_append_only";
