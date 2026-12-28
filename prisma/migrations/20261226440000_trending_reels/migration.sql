-- AlterTable
ALTER TABLE `social_competitors` ADD COLUMN `lastReadError` VARCHAR(300) NULL;

-- CreateTable
CREATE TABLE `social_youtube_lists` (
    `id` VARCHAR(191) NOT NULL,
    `listKey` VARCHAR(100) NOT NULL,
    `videos` JSON NOT NULL,
    `readAt` DATETIME(3) NULL,
    `triedAt` DATETIME(3) NOT NULL,
    `note` VARCHAR(300) NULL,

    UNIQUE INDEX `social_youtube_lists_listKey_key`(`listKey`),
    INDEX `social_youtube_lists_triedAt_idx`(`triedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `social_youtube_topics` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `customerId` VARCHAR(191) NOT NULL,
    `topic` VARCHAR(60) NOT NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `social_youtube_topics_customerId_key`(`customerId`),
    INDEX `social_youtube_topics_organizationId_idx`(`organizationId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `social_youtube_usage` (
    `day` VARCHAR(10) NOT NULL,
    `who` VARCHAR(191) NOT NULL,
    `searches` INTEGER NOT NULL DEFAULT 0,

    PRIMARY KEY (`day`, `who`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `social_youtube_topics` ADD CONSTRAINT `social_youtube_topics_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `social_customers`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
