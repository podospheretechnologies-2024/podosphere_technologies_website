-- Automatic "posts wait for your approval" reminders by email and in the Chat tab. Off for every client.

-- AlterTable
ALTER TABLE `social_customers` ADD COLUMN `approval_reminder_enabled` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `approval_reminder_last_at` DATETIME(3) NULL;

-- CreateTable
CREATE TABLE `social_approval_reminders` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `customerId` VARCHAR(191) NOT NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'pending',
    `waiting` INTEGER NOT NULL,
    `emails` INTEGER NOT NULL DEFAULT 0,
    `chat` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `social_approval_reminders_customerId_createdAt_idx`(`customerId`, `createdAt`),
    INDEX `social_approval_reminders_organizationId_idx`(`organizationId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `social_approval_reminders` ADD CONSTRAINT `social_approval_reminders_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_approval_reminders` ADD CONSTRAINT `social_approval_reminders_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `social_customers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
