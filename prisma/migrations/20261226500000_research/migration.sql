-- AlterTable: four more kinds of work for the AI team.
ALTER TABLE `social_ai_team_jobs` MODIFY `kind` ENUM('RESEARCH', 'MAKE', 'REVIEW', 'MESSAGE', 'REPORT', 'REEL', 'REEL_VERSION', 'CALENDAR') NOT NULL;

-- CreateTable
CREATE TABLE `social_research_sources` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `customerId` VARCHAR(191) NOT NULL,
    `kind` ENUM('NOTE', 'LINK', 'FILE') NOT NULL,
    `title` VARCHAR(191) NOT NULL,
    `url` VARCHAR(2048) NULL,
    `text` MEDIUMTEXT NOT NULL,
    `note` VARCHAR(300) NULL,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `social_research_sources_customerId_createdAt_idx`(`customerId`, `createdAt`),
    INDEX `social_research_sources_organizationId_idx`(`organizationId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `social_reel_studies` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `customerId` VARCHAR(191) NOT NULL,
    `origin` ENUM('UPLOAD', 'OWN', 'COMPETITOR') NOT NULL,
    `title` VARCHAR(191) NOT NULL,
    `handle` VARCHAR(64) NULL,
    `link` VARCHAR(2048) NULL,
    `caption` TEXT NULL,
    `numbers` JSON NULL,
    `fileKey` VARCHAR(191) NULL,
    `fileSize` INTEGER NOT NULL DEFAULT 0,
    `seconds` DOUBLE NULL,
    `fileUntil` DATETIME(3) NULL,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `social_reel_studies_customerId_createdAt_idx`(`customerId`, `createdAt`),
    INDEX `social_reel_studies_organizationId_idx`(`organizationId`),
    INDEX `social_reel_studies_fileUntil_idx`(`fileUntil`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `social_research_sources` ADD CONSTRAINT `social_research_sources_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_research_sources` ADD CONSTRAINT `social_research_sources_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `social_customers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_reel_studies` ADD CONSTRAINT `social_reel_studies_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_reel_studies` ADD CONSTRAINT `social_reel_studies_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `social_customers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
