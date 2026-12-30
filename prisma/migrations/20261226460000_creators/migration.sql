-- AlterTable
ALTER TABLE `social_post_sales` ADD COLUMN `creatorCodeId` VARCHAR(191) NULL,
    ADD COLUMN `creatorCollabId` VARCHAR(191) NULL,
    ADD COLUMN `creatorMatch` VARCHAR(16) NULL;

-- CreateTable
CREATE TABLE `social_creators` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `instagram` VARCHAR(64) NULL,
    `youtube` VARCHAR(120) NULL,
    `otherHandle` VARCHAR(120) NULL,
    `phone` VARCHAR(32) NULL,
    `email` VARCHAR(191) NULL,
    `city` VARCHAR(80) NULL,
    `notes` TEXT NULL,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `social_creators_organizationId_name_idx`(`organizationId`, `name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `social_creator_collabs` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `customerId` VARCHAR(191) NOT NULL,
    `creatorId` VARCHAR(191) NOT NULL,
    `title` VARCHAR(160) NOT NULL,
    `stage` VARCHAR(20) NOT NULL DEFAULT 'to_contact',
    `stageChangedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `dealType` VARCHAR(16) NOT NULL,
    `feeAmount` DECIMAL(12, 2) NULL,
    `commissionPercent` DECIMAL(5, 2) NULL,
    `productValue` DECIMAL(12, 2) NULL,
    `agreedNote` TEXT NULL,
    `shortLinkId` VARCHAR(191) NULL,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `social_creator_collabs_organizationId_customerId_stage_idx`(`organizationId`, `customerId`, `stage`),
    INDEX `social_creator_collabs_creatorId_idx`(`creatorId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `social_creator_deliverables` (
    `id` VARCHAR(191) NOT NULL,
    `collabId` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `customerId` VARCHAR(191) NOT NULL,
    `kind` VARCHAR(16) NOT NULL,
    `dueDate` DATE NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'due',
    `statusChangedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `postUrl` VARCHAR(2048) NULL,
    `postedAt` DATE NULL,
    `disclosure` VARCHAR(16) NOT NULL DEFAULT 'not_checked',
    `mediaId` VARCHAR(191) NULL,
    `reuseAllowed` BOOLEAN NOT NULL DEFAULT false,
    `reuseScope` VARCHAR(255) NULL,
    `reuseProof` VARCHAR(255) NULL,
    `reuseUntil` DATE NULL,
    `reuseById` VARCHAR(191) NULL,
    `reuseAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `social_creator_deliverables_collabId_idx`(`collabId`),
    INDEX `social_creator_deliverables_organizationId_customerId_idx`(`organizationId`, `customerId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `social_creator_codes` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `customerId` VARCHAR(191) NOT NULL,
    `collabId` VARCHAR(191) NOT NULL,
    `code` VARCHAR(64) NOT NULL,
    `startsAt` DATETIME(3) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `social_creator_codes_collabId_idx`(`collabId`),
    UNIQUE INDEX `social_creator_codes_customerId_code_key`(`customerId`, `code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `social_post_sales_customerId_creatorCollabId_idx` ON `social_post_sales`(`customerId`, `creatorCollabId`);

-- AddForeignKey
ALTER TABLE `social_creator_collabs` ADD CONSTRAINT `social_creator_collabs_creatorId_fkey` FOREIGN KEY (`creatorId`) REFERENCES `social_creators`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_creator_deliverables` ADD CONSTRAINT `social_creator_deliverables_collabId_fkey` FOREIGN KEY (`collabId`) REFERENCES `social_creator_collabs`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_creator_codes` ADD CONSTRAINT `social_creator_codes_collabId_fkey` FOREIGN KEY (`collabId`) REFERENCES `social_creator_collabs`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

