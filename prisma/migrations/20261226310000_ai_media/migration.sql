-- AlterTable
ALTER TABLE `social_customers` ADD COLUMN `ai_media_monthly_limit_usd` DECIMAL(8, 2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE `social_media` ADD COLUMN `ai_generated` BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE `social_ai_media_jobs` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `customerId` VARCHAR(191) NOT NULL,
    `kind` ENUM('VOICE', 'CLIP') NOT NULL,
    `status` ENUM('QUEUED', 'RUNNING', 'READY', 'FAILED') NOT NULL DEFAULT 'QUEUED',
    `provider` VARCHAR(16) NOT NULL,
    `model` VARCHAR(64) NOT NULL,
    `prompt` TEXT NOT NULL,
    `options` JSON NOT NULL,
    `consentId` VARCHAR(191) NULL,
    `costUsd` DECIMAL(10, 4) NOT NULL,
    `fileKey` VARCHAR(255) NULL,
    `seconds` DECIMAL(7, 2) NULL,
    `error` VARCHAR(500) NULL,
    `createdById` VARCHAR(191) NULL,
    `startedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `deletedAt` DATETIME(3) NULL,

    INDEX `social_ai_media_jobs_customerId_createdAt_idx`(`customerId`, `createdAt`),
    INDEX `social_ai_media_jobs_organizationId_idx`(`organizationId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `social_ai_consents` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `customerId` VARCHAR(191) NOT NULL,
    `personName` VARCHAR(120) NOT NULL,
    `purpose` VARCHAR(300) NOT NULL,
    `recordingKey` VARCHAR(255) NOT NULL,
    `status` ENUM('WAITING', 'APPROVED', 'WITHDRAWN') NOT NULL DEFAULT 'WAITING',
    `createdById` VARCHAR(191) NULL,
    `reviewedById` VARCHAR(191) NULL,
    `reviewedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `social_ai_consents_customerId_createdAt_idx`(`customerId`, `createdAt`),
    INDEX `social_ai_consents_organizationId_idx`(`organizationId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `social_ai_media_jobs` ADD CONSTRAINT `social_ai_media_jobs_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_ai_media_jobs` ADD CONSTRAINT `social_ai_media_jobs_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `social_customers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_ai_media_jobs` ADD CONSTRAINT `social_ai_media_jobs_consentId_fkey` FOREIGN KEY (`consentId`) REFERENCES `social_ai_consents`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_ai_consents` ADD CONSTRAINT `social_ai_consents_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_ai_consents` ADD CONSTRAINT `social_ai_consents_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `social_customers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

