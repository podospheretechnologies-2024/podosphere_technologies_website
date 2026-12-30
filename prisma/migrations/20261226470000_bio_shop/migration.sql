-- AlterTable
ALTER TABLE `social_bio_pages` ADD COLUMN `layout` JSON NULL,
    ADD COLUMN `look` JSON NULL,
    ADD COLUMN `noindex` BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE `social_bio_items` (
    `id` VARCHAR(191) NOT NULL,
    `bioPageId` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `customerId` VARCHAR(191) NULL,
    `kind` ENUM('PRODUCT', 'POST') NOT NULL,
    `position` INTEGER NOT NULL DEFAULT 0,
    `clicks` INTEGER NOT NULL DEFAULT 0,
    `productId` VARCHAR(64) NULL,
    `variantId` VARCHAR(64) NULL,
    `postGroup` VARCHAR(191) NULL,
    `targetUrl` VARCHAR(2048) NOT NULL,
    `title` VARCHAR(255) NOT NULL,
    `imageUrl` VARCHAR(2048) NULL,
    `postImageUrl` VARCHAR(2048) NULL,
    `coverUrl` VARCHAR(2048) NULL,
    `price` DECIMAL(14, 2) NULL,
    `priceFrom` BOOLEAN NOT NULL DEFAULT false,
    `compareAtPrice` DECIMAL(14, 2) NULL,
    `currency` VARCHAR(3) NULL,
    `available` BOOLEAN NOT NULL DEFAULT true,
    `active` BOOLEAN NOT NULL DEFAULT true,
    `priceCheckedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `social_bio_items_bioPageId_position_idx`(`bioPageId`, `position`),
    INDEX `social_bio_items_organizationId_customerId_idx`(`organizationId`, `customerId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `social_bio_items` ADD CONSTRAINT `social_bio_items_bioPageId_fkey` FOREIGN KEY (`bioPageId`) REFERENCES `social_bio_pages`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_bio_items` ADD CONSTRAINT `social_bio_items_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_bio_items` ADD CONSTRAINT `social_bio_items_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `social_customers`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

