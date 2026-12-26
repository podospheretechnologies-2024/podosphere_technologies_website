-- AlterTable
ALTER TABLE `social_growth_settings` ADD COLUMN `contentSheetBrand` VARCHAR(191) NULL,
    ADD COLUMN `sheetAutoDrafts` BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE `social_sheet_drafts` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `customerId` VARCHAR(191) NOT NULL,
    `spreadsheetId` VARCHAR(191) NOT NULL,
    `rowKey` VARCHAR(64) NOT NULL,
    `group` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `social_sheet_drafts_organizationId_customerId_idx`(`organizationId`, `customerId`),
    UNIQUE INDEX `social_sheet_drafts_customerId_spreadsheetId_rowKey_key`(`customerId`, `spreadsheetId`, `rowKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
