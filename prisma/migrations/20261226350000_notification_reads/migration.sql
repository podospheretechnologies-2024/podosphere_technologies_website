-- Who has read which alert. New table only. An alert whose `readAt` is set was read under the old
-- rule, for the whole workspace, and stays read for everyone.

-- CreateTable
CREATE TABLE `social_notification_reads` (
    `notificationId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `readAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `social_notification_reads_userId_idx`(`userId`),
    PRIMARY KEY (`notificationId`, `userId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `social_notification_reads` ADD CONSTRAINT `social_notification_reads_notificationId_fkey` FOREIGN KEY (`notificationId`) REFERENCES `social_notifications`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
