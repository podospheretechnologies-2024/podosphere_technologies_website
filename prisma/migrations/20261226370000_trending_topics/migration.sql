-- CreateTable
CREATE TABLE `social_trend_items` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `customerId` VARCHAR(191) NULL,
    `origin` ENUM('COMPETITOR', 'OWN_POST', 'GOOGLE', 'FEED', 'MANUAL') NOT NULL,
    `refId` VARCHAR(191) NULL,
    `dedupeKey` VARCHAR(64) NOT NULL,
    `title` VARCHAR(300) NOT NULL,
    `link` VARCHAR(2048) NOT NULL,
    `sourceName` VARCHAR(191) NOT NULL,
    `excerpt` VARCHAR(400) NULL,
    `kind` ENUM('TOPIC', 'FORMAT', 'AUDIO') NOT NULL DEFAULT 'TOPIC',
    `region` ENUM('INDIA', 'GLOBAL', 'UNKNOWN') NOT NULL DEFAULT 'UNKNOWN',
    `itemDate` DATETIME(3) NOT NULL,
    `dateKnown` BOOLEAN NOT NULL DEFAULT true,
    `multiple` DOUBLE NULL,
    `detail` VARCHAR(191) NULL,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `social_trend_items_dedupeKey_key`(`dedupeKey`),
    INDEX `social_trend_items_organizationId_customerId_itemDate_idx`(`organizationId`, `customerId`, `itemDate`),
    INDEX `social_trend_items_origin_refId_idx`(`origin`, `refId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `social_trend_sources` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `customerId` VARCHAR(191) NULL,
    `origin` ENUM('COMPETITOR', 'OWN_POST', 'GOOGLE', 'FEED', 'MANUAL') NOT NULL,
    `sourceKey` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `url` VARCHAR(2048) NULL,
    `region` ENUM('INDIA', 'GLOBAL', 'UNKNOWN') NOT NULL DEFAULT 'UNKNOWN',
    `status` ENUM('OK', 'FAILED') NOT NULL DEFAULT 'OK',
    `lastReadAt` DATETIME(3) NULL,
    `lastOkAt` DATETIME(3) NULL,
    `note` VARCHAR(300) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `social_trend_sources_sourceKey_key`(`sourceKey`),
    INDEX `social_trend_sources_organizationId_origin_idx`(`organizationId`, `origin`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `social_trend_marks` (
    `id` VARCHAR(191) NOT NULL,
    `itemId` VARCHAR(191) NOT NULL,
    `customerId` VARCHAR(191) NOT NULL,
    `dismissedAt` DATETIME(3) NULL,
    `fits` BOOLEAN NULL,
    `fitReason` VARCHAR(200) NULL,

    INDEX `social_trend_marks_customerId_idx`(`customerId`),
    UNIQUE INDEX `social_trend_marks_itemId_customerId_key`(`itemId`, `customerId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `social_trend_idea_sets` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `customerId` VARCHAR(191) NOT NULL,
    `ideas` JSON NOT NULL,
    `leftOut` INTEGER NOT NULL DEFAULT 0,
    `generatedAt` DATETIME(3) NOT NULL,
    `version` VARCHAR(36) NOT NULL,

    UNIQUE INDEX `social_trend_idea_sets_customerId_key`(`customerId`),
    INDEX `social_trend_idea_sets_organizationId_idx`(`organizationId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `social_trend_items` ADD CONSTRAINT `social_trend_items_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_trend_items` ADD CONSTRAINT `social_trend_items_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `social_customers`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_trend_sources` ADD CONSTRAINT `social_trend_sources_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_trend_sources` ADD CONSTRAINT `social_trend_sources_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `social_customers`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_trend_marks` ADD CONSTRAINT `social_trend_marks_itemId_fkey` FOREIGN KEY (`itemId`) REFERENCES `social_trend_items`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_trend_marks` ADD CONSTRAINT `social_trend_marks_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `social_customers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_trend_idea_sets` ADD CONSTRAINT `social_trend_idea_sets_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_trend_idea_sets` ADD CONSTRAINT `social_trend_idea_sets_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `social_customers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

