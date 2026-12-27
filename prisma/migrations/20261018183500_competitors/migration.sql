-- The two competitor tables were first made without a migration, so the next one failed on an
-- empty database. IF NOT EXISTS: a database that already has them is left as it is.

CREATE TABLE IF NOT EXISTS `social_competitors` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `customer_id` VARCHAR(191) NULL,
    `name` VARCHAR(191) NOT NULL,
    `platform` VARCHAR(191) NOT NULL,
    `externalId` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `social_competitors_organizationId_idx`(`organizationId`),
    INDEX `social_competitors_customer_id_idx`(`customer_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `competitor_snapshots` (
    `id` VARCHAR(191) NOT NULL,
    `competitorId` VARCHAR(191) NOT NULL,
    `date` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `followers` INTEGER NOT NULL,
    `postsCount` INTEGER NULL,
    `engagementRate` DOUBLE NULL,

    INDEX `competitor_snapshots_competitorId_idx`(`competitorId`),
    PRIMARY KEY (`id`),
    CONSTRAINT `competitor_snapshots_competitorId_fkey` FOREIGN KEY (`competitorId`) REFERENCES `social_competitors`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
