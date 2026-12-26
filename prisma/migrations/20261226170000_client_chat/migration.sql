-- Chat between the agency team and a client (portal tab "Chat"). New tables only.

-- CreateTable
CREATE TABLE `social_client_messages` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `customerId` VARCHAR(191) NOT NULL,
    `senderType` ENUM('AGENCY', 'CLIENT') NOT NULL,
    `senderUserId` VARCHAR(191) NULL,
    `approverId` VARCHAR(191) NULL,
    `senderName` VARCHAR(191) NOT NULL,
    `body` TEXT NOT NULL,
    `media` JSON NOT NULL,
    `postGroup` VARCHAR(191) NULL,
    `requestId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `social_client_messages_customerId_createdAt_idx`(`customerId`, `createdAt`),
    INDEX `social_client_messages_organizationId_idx`(`organizationId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `social_client_message_reads` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `customerId` VARCHAR(191) NOT NULL,
    `readerType` ENUM('AGENCY', 'CLIENT') NOT NULL,
    `readerId` VARCHAR(191) NOT NULL,
    `lastReadAt` DATETIME(3) NOT NULL,
    `lastEmailedAt` DATETIME(3) NULL,

    INDEX `social_client_message_reads_organizationId_idx`(`organizationId`),
    UNIQUE INDEX `social_client_message_reads_customerId_readerType_readerId_key`(`customerId`, `readerType`, `readerId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `social_client_messages` ADD CONSTRAINT `social_client_messages_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_client_messages` ADD CONSTRAINT `social_client_messages_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `social_customers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_client_message_reads` ADD CONSTRAINT `social_client_message_reads_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_client_message_reads` ADD CONSTRAINT `social_client_message_reads_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `social_customers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

