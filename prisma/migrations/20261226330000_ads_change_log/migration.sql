-- What was changed in Meta ad accounts from Podo Social. New table only.

-- CreateTable
CREATE TABLE `ad_change_logs` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `adAccountId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `action` VARCHAR(24) NOT NULL,
    `level` VARCHAR(16) NOT NULL,
    `entityId` VARCHAR(191) NOT NULL,
    `entityName` VARCHAR(512) NOT NULL,
    `before` JSON NOT NULL,
    `after` JSON NOT NULL,
    `createdIds` JSON NULL,
    `result` VARCHAR(12) NOT NULL,
    `error` VARCHAR(500) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ad_change_logs_adAccountId_createdAt_idx`(`adAccountId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
