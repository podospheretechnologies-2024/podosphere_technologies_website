-- CreateTable
CREATE TABLE `social_campaign_themes` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `customerId` VARCHAR(191) NOT NULL,
    `month` VARCHAR(7) NOT NULL,
    `goal` ENUM('LEADS', 'LAUNCH', 'SALES', 'AWARENESS', 'ENGAGEMENT', 'AUTHORITY') NOT NULL,
    `focus` VARCHAR(300) NOT NULL,
    `launchDate` VARCHAR(10) NULL,
    `options` JSON NOT NULL,
    `title` VARCHAR(40) NULL,
    `message` VARCHAR(200) NULL,
    `hook` VARCHAR(160) NULL,
    `cta` VARCHAR(80) NULL,
    `angles` JSON NULL,
    `status` ENUM('DRAFT', 'ACTIVE', 'ENDED') NOT NULL DEFAULT 'DRAFT',
    `activeKey` VARCHAR(191) NULL,
    `tagId` VARCHAR(191) NULL,
    `draftStatus` ENUM('NONE', 'RUNNING', 'DONE', 'STOPPED') NOT NULL DEFAULT 'NONE',
    `draftWeeks` JSON NULL,
    `draftWeeksDone` INTEGER NOT NULL DEFAULT 0,
    `draftRunId` VARCHAR(36) NULL,
    `draftNote` VARCHAR(300) NULL,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `social_campaign_themes_activeKey_key`(`activeKey`),
    INDEX `social_campaign_themes_customerId_month_status_idx`(`customerId`, `month`, `status`),
    INDEX `social_campaign_themes_organizationId_idx`(`organizationId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `social_campaign_themes` ADD CONSTRAINT `social_campaign_themes_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_campaign_themes` ADD CONSTRAINT `social_campaign_themes_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `social_customers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

