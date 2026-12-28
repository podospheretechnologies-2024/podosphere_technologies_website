-- AlterTable
ALTER TABLE `social_growth_settings` ADD COLUMN `googleReviewUrl` VARCHAR(512) NULL;

-- CreateTable
CREATE TABLE `social_review_cards` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `customerId` VARCHAR(191) NOT NULL,
    `text` TEXT NOT NULL,
    `firstName` VARCHAR(40) NOT NULL,
    `source` VARCHAR(16) NOT NULL,
    `rating` TINYINT NULL,
    `consentBy` VARCHAR(191) NOT NULL,
    `consentAt` DATETIME(3) NOT NULL,
    `consentNote` VARCHAR(255) NULL,
    `inboxMessageId` VARCHAR(191) NULL,
    `isPrivate` BOOLEAN NOT NULL,
    `postGroups` JSON NOT NULL,
    `mediaIds` JSON NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `social_review_cards_organizationId_customerId_createdAt_idx`(`organizationId`, `customerId`, `createdAt`),
    INDEX `social_review_cards_inboxMessageId_idx`(`inboxMessageId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `social_review_cards` ADD CONSTRAINT `social_review_cards_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_review_cards` ADD CONSTRAINT `social_review_cards_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `social_customers`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_review_cards` ADD CONSTRAINT `social_review_cards_inboxMessageId_fkey` FOREIGN KEY (`inboxMessageId`) REFERENCES `social_inbox_messages`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

