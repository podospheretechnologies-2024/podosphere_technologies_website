-- CreateTable
CREATE TABLE `social_post_suggestions` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `customerId` VARCHAR(191) NOT NULL,
    `group` VARCHAR(191) NOT NULL,
    `suggestion` JSON NULL,
    `textKey` VARCHAR(16) NULL,
    `source` VARCHAR(8) NULL,
    `madeAt` DATETIME(3) NULL,
    `askedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `social_post_suggestions_organizationId_idx`(`organizationId`),
    UNIQUE INDEX `social_post_suggestions_customerId_group_key`(`customerId`, `group`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `social_post_suggestions` ADD CONSTRAINT `social_post_suggestions_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_post_suggestions` ADD CONSTRAINT `social_post_suggestions_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `social_customers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
