-- AlterTable
ALTER TABLE `social_shopify_stores` ADD COLUMN `insights` JSON NULL,
    ADD COLUMN `insightsAt` DATETIME(3) NULL,
    ADD COLUMN `refreshTokenEncrypted` TEXT NULL,
    ADD COLUMN `refreshTokenExpiresAt` DATETIME(3) NULL;
