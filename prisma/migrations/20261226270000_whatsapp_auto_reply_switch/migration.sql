-- AlterTable
ALTER TABLE `social_customers` ADD COLUMN `whatsapp_auto_reply_enabled` BOOLEAN NOT NULL DEFAULT false;

-- Clients that have a keyword rule of their own switched on today keep answering; every other
-- client stays off until an admin switches it on. Rules are not touched.
UPDATE `social_customers` AS `c`
SET `c`.`whatsapp_auto_reply_enabled` = true
WHERE `c`.`deletedAt` IS NULL
  AND EXISTS (
    SELECT 1 FROM `social_whatsapp_auto_replies` AS `r`
    WHERE `r`.`organizationId` = `c`.`organizationId` AND `r`.`customerId` = `c`.`id`
      AND `r`.`active` = true AND `r`.`deletedAt` IS NULL
  );
