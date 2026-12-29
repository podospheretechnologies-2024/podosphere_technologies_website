-- AlterTable
ALTER TABLE `social_ai_consents` ADD COLUMN `kind` ENUM('PHOTO', 'VOICE') NOT NULL DEFAULT 'PHOTO',
    ADD COLUMN `spokenCode` VARCHAR(4) NULL,
    MODIFY `recordingKey` VARCHAR(255) NULL;
