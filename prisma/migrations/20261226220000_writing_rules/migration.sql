-- CreateTable
CREATE TABLE `social_writing_rules` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `customerId` VARCHAR(191) NOT NULL,
    `rule` VARCHAR(191) NOT NULL,
    `reason` VARCHAR(255) NOT NULL,
    `sourceGroups` JSON NOT NULL,
    `status` ENUM('SUGGESTED', 'APPROVED', 'DISMISSED') NOT NULL DEFAULT 'SUGGESTED',
    `decidedById` VARCHAR(191) NULL,
    `decidedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `social_writing_rules_customerId_status_idx`(`customerId`, `status`),
    INDEX `social_writing_rules_organizationId_idx`(`organizationId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `social_writing_rules` ADD CONSTRAINT `social_writing_rules_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_writing_rules` ADD CONSTRAINT `social_writing_rules_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `social_customers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

