-- Daily and weekly client reports: one new table and two switches that start off.

-- AlterTable
ALTER TABLE `social_growth_settings`
    ADD COLUMN `dailyReportAuto` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `weeklyReportAuto` BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE `social_period_reports` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `customerId` VARCHAR(191) NOT NULL,
    `kind` VARCHAR(8) NOT NULL,
    `periodStart` DATE NOT NULL,
    `periodEnd` DATE NOT NULL,
    `headline` VARCHAR(500) NOT NULL,
    `facts` JSON NOT NULL,
    `lines` JSON NOT NULL,
    `teamNotes` JSON NOT NULL,
    `status` VARCHAR(12) NOT NULL DEFAULT 'draft',
    `approvedById` VARCHAR(191) NULL,
    `approvedAt` DATETIME(3) NULL,
    `madeAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `spr_org_customer_kind_end_idx`(`organizationId`, `customerId`, `kind`, `periodEnd`),
    UNIQUE INDEX `social_period_reports_customerId_kind_periodStart_key`(`customerId`, `kind`, `periodStart`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
