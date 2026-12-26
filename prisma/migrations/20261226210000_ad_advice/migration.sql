-- AlterTable
ALTER TABLE `ad_entities` ADD COLUMN `learningSince` DATETIME(3) NULL,
    ADD COLUMN `learningStatus` VARCHAR(191) NULL;

-- AlterTable
ALTER TABLE `social_growth_settings` ADD COLUMN `adAdviceEnabled` BOOLEAN NOT NULL DEFAULT false;
