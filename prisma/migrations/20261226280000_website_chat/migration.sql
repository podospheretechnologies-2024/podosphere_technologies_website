-- Website chat: a client's website and its visitors' conversations. New tables only.

-- CreateTable
CREATE TABLE `social_website_channels` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `customerId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(80) NOT NULL,
    `site_url` VARCHAR(255) NOT NULL,
    `key_hash` VARCHAR(64) NOT NULL,
    `key_prefix` VARCHAR(16) NOT NULL,
    `active` BOOLEAN NOT NULL DEFAULT true,
    `created_by_id` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `deletedAt` DATETIME(3) NULL,

    UNIQUE INDEX `social_website_channels_key_hash_key`(`key_hash`),
    INDEX `social_website_channels_organizationId_customerId_idx`(`organizationId`, `customerId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `social_website_visitors` (
    `id` VARCHAR(191) NOT NULL,
    `channelId` VARCHAR(191) NOT NULL,
    `threadId` VARCHAR(191) NOT NULL,
    `token_hash` VARCHAR(64) NOT NULL,
    `name` VARCHAR(80) NULL,
    `phone` VARCHAR(20) NULL,
    `page_path` VARCHAR(190) NULL,
    `language` VARCHAR(8) NULL,
    `consent_version` VARCHAR(16) NOT NULL,
    `consent_at` DATETIME(3) NOT NULL,
    `last_seen_at` DATETIME(3) NOT NULL,
    `ended_at` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `social_website_visitors_threadId_key`(`threadId`),
    UNIQUE INDEX `social_website_visitors_token_hash_key`(`token_hash`),
    INDEX `social_website_visitors_channelId_createdAt_idx`(`channelId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `social_website_channels` ADD CONSTRAINT `social_website_channels_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_website_channels` ADD CONSTRAINT `social_website_channels_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `social_customers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_website_visitors` ADD CONSTRAINT `social_website_visitors_channelId_fkey` FOREIGN KEY (`channelId`) REFERENCES `social_website_channels`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_website_visitors` ADD CONSTRAINT `social_website_visitors_threadId_fkey` FOREIGN KEY (`threadId`) REFERENCES `social_inbox_threads`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
