-- AlterTable: the AI team is off for every client until an admin switches it on.
ALTER TABLE `social_customers` ADD COLUMN `ai_team_enabled` BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE `social_ai_team_jobs` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `customerId` VARCHAR(191) NOT NULL,
    `kind` ENUM('RESEARCH', 'MAKE', 'REVIEW', 'MESSAGE') NOT NULL,
    `subject` VARCHAR(191) NOT NULL,
    `status` ENUM('QUEUED', 'RUNNING', 'NEEDS_ANSWER', 'READY', 'ACCEPTED', 'FAILED') NOT NULL DEFAULT 'QUEUED',
    `activeKey` VARCHAR(255) NULL,
    `request` JSON NOT NULL,
    `material` JSON NULL,
    `output` JSON NULL,
    `note` VARCHAR(500) NULL,
    `textKey` VARCHAR(16) NULL,
    `source` VARCHAR(8) NULL,
    `createdById` VARCHAR(191) NULL,
    `decidedById` VARCHAR(191) NULL,
    `decidedAt` DATETIME(3) NULL,
    `startedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `social_ai_team_jobs_activeKey_key`(`activeKey`),
    INDEX `social_ai_team_jobs_organizationId_idx`(`organizationId`),
    INDEX `social_ai_team_jobs_customerId_kind_status_idx`(`customerId`, `kind`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `social_competitor_sites` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `customerId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `url` VARCHAR(500) NOT NULL,
    `host` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `social_competitor_sites_organizationId_idx`(`organizationId`),
    UNIQUE INDEX `social_competitor_sites_customerId_host_key`(`customerId`, `host`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `social_ai_team_jobs` ADD CONSTRAINT `social_ai_team_jobs_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_ai_team_jobs` ADD CONSTRAINT `social_ai_team_jobs_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `social_customers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_competitor_sites` ADD CONSTRAINT `social_competitor_sites_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_competitor_sites` ADD CONSTRAINT `social_competitor_sites_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `social_customers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
