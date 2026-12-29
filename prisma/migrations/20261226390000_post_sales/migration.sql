-- AlterTable
ALTER TABLE `social_shopify_stores` ADD COLUMN `postLinkTracking` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `postSalesBackfillFrom` DATETIME(3) NULL,
    ADD COLUMN `postSalesError` VARCHAR(512) NULL,
    ADD COLUMN `postSalesState` VARCHAR(16) NULL,
    ADD COLUMN `postSalesSyncedAt` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `social_short_links` ADD COLUMN `integrationId` VARCHAR(191) NULL,
    ADD COLUMN `kind` VARCHAR(8) NULL,
    ADD COLUMN `postGroup` VARCHAR(191) NULL,
    ADD COLUMN `trackKey` VARCHAR(12) NULL;

-- CreateTable
CREATE TABLE `social_sales_codes` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `customerId` VARCHAR(191) NOT NULL,
    `code` VARCHAR(64) NOT NULL,
    `postGroup` VARCHAR(191) NOT NULL,
    `ownerRef` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `deletedAt` DATETIME(3) NULL,

    INDEX `social_sales_codes_organizationId_customerId_idx`(`organizationId`, `customerId`),
    UNIQUE INDEX `social_sales_codes_customerId_code_postGroup_key`(`customerId`, `code`, `postGroup`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `social_post_sales` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `customerId` VARCHAR(191) NOT NULL,
    `storeId` VARCHAR(191) NOT NULL,
    `orderKey` CHAR(64) NOT NULL,
    `orderedAt` DATETIME(3) NOT NULL,
    `day` DATE NOT NULL,
    `total` DECIMAL(14, 2) NOT NULL,
    `currency` VARCHAR(3) NOT NULL,
    `cancelled` BOOLEAN NOT NULL DEFAULT false,
    `match` VARCHAR(16) NOT NULL,
    `postGroup` VARCHAR(191) NULL,
    `integrationId` VARCHAR(191) NULL,
    `shortLinkId` VARCHAR(191) NULL,
    `salesCodeId` VARCHAR(191) NULL,
    `channel` VARCHAR(24) NULL,
    `journeyKnown` BOOLEAN NOT NULL DEFAULT false,
    `firstOrder` BOOLEAN NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `social_post_sales_organizationId_customerId_day_idx`(`organizationId`, `customerId`, `day`),
    INDEX `social_post_sales_customerId_postGroup_idx`(`customerId`, `postGroup`),
    UNIQUE INDEX `social_post_sales_storeId_orderKey_key`(`storeId`, `orderKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE UNIQUE INDEX `social_short_links_trackKey_key` ON `social_short_links`(`trackKey`);

-- CreateIndex
CREATE INDEX `social_short_links_postGroup_integrationId_idx` ON `social_short_links`(`postGroup`, `integrationId`);

-- AddForeignKey
ALTER TABLE `social_post_sales` ADD CONSTRAINT `social_post_sales_storeId_fkey` FOREIGN KEY (`storeId`) REFERENCES `social_shopify_stores`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

