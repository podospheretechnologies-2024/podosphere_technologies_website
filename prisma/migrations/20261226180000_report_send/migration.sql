-- AlterTable
ALTER TABLE `social_client_reports` ADD COLUMN `sentAt` DATETIME(3) NULL,
    ADD COLUMN `sentById` VARCHAR(191) NULL,
    ADD COLUMN `sentTo` JSON NULL;

-- Reports made before sending became a manual step stay visible in the client portal.
-- `sentTo` stays null: nobody is recorded as having been emailed.
-- Reports without a client were never visible to one, so they are left alone.
UPDATE `social_client_reports`
SET `sentAt` = `createdAt`
WHERE `sentAt` IS NULL AND `customerId` IS NOT NULL AND `createdAt` < '2027-01-01 00:00:00.000';
