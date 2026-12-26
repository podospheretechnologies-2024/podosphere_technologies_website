-- Chats inside the agency team, and private team notes beside a client chat. New tables only.

-- CreateTable
CREATE TABLE `social_team_chats` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `kind` ENUM('DIRECT', 'GROUP', 'CLIENT') NOT NULL,
    `name` VARCHAR(80) NULL,
    `ref_key` VARCHAR(100) NULL,
    `customerId` VARCHAR(191) NULL,
    `createdById` VARCHAR(191) NULL,
    `lastMessageAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `deletedAt` DATETIME(3) NULL,

    INDEX `social_team_chats_customerId_idx`(`customerId`),
    UNIQUE INDEX `social_team_chats_organizationId_kind_ref_key_key`(`organizationId`, `kind`, `ref_key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `social_team_chat_members` (
    `id` VARCHAR(191) NOT NULL,
    `chatId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `is_admin` BOOLEAN NOT NULL DEFAULT false,
    `joinedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `leftAt` DATETIME(3) NULL,
    `lastReadAt` DATETIME(3) NULL,

    INDEX `social_team_chat_members_userId_leftAt_idx`(`userId`, `leftAt`),
    UNIQUE INDEX `social_team_chat_members_chatId_userId_key`(`chatId`, `userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `social_team_messages` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `chatId` VARCHAR(191) NOT NULL,
    `senderUserId` VARCHAR(191) NOT NULL,
    `senderName` VARCHAR(191) NOT NULL,
    `body` TEXT NOT NULL,
    `media` JSON NOT NULL,
    `mentions` JSON NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `deletedAt` DATETIME(3) NULL,

    INDEX `social_team_messages_chatId_createdAt_idx`(`chatId`, `createdAt`),
    INDEX `social_team_messages_organizationId_idx`(`organizationId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `social_team_chats` ADD CONSTRAINT `social_team_chats_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_team_chats` ADD CONSTRAINT `social_team_chats_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `social_customers`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_team_chat_members` ADD CONSTRAINT `social_team_chat_members_chatId_fkey` FOREIGN KEY (`chatId`) REFERENCES `social_team_chats`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_team_messages` ADD CONSTRAINT `social_team_messages_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_team_messages` ADD CONSTRAINT `social_team_messages_chatId_fkey` FOREIGN KEY (`chatId`) REFERENCES `social_team_chats`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

