-- AlterTable
ALTER TABLE `social_growth_reports` ADD COLUMN `sentAt` DATETIME(3) NULL,
    ADD COLUMN `sentById` VARCHAR(191) NULL;

-- Every report that exists when this runs was already visible in the client portal, so it stays visible.
-- `sentById` stays null: nobody is recorded as having sent them.
UPDATE `social_growth_reports`
SET `sentAt` = `createdAt`
WHERE `sentAt` IS NULL;
