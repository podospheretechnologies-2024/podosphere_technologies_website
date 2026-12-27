-- CreateTable
CREATE TABLE `social_client_documents` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `customerId` VARCHAR(191) NOT NULL,
    `title` VARCHAR(150) NOT NULL,
    `kind` ENUM('CONTENT_PLAN', 'BROCHURE', 'CAROUSEL_DRAFT', 'OTHER') NOT NULL DEFAULT 'OTHER',
    `status` ENUM('DRAFT', 'WITH_CLIENT', 'APPROVED', 'CHANGE_ASKED') NOT NULL DEFAULT 'DRAFT',
    `sentVersionId` VARCHAR(191) NULL,
    `createdByUserId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `deletedAt` DATETIME(3) NULL,

    INDEX `social_client_documents_organizationId_idx`(`organizationId`),
    INDEX `social_client_documents_customerId_deletedAt_updatedAt_idx`(`customerId`, `deletedAt`, `updatedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `social_client_document_versions` (
    `id` VARCHAR(191) NOT NULL,
    `documentId` VARCHAR(191) NOT NULL,
    `number` INTEGER NOT NULL,
    `fileKey` VARCHAR(255) NOT NULL,
    `fileName` VARCHAR(255) NOT NULL,
    `size` INTEGER NOT NULL,
    `uploadedByUserId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `sentAt` DATETIME(3) NULL,
    `sentByUserId` VARCHAR(191) NULL,
    `decision` ENUM('APPROVED', 'CHANGE_ASKED') NULL,
    `decidedAt` DATETIME(3) NULL,
    `note` TEXT NULL,
    `decidedByApproverId` VARCHAR(191) NULL,
    `decidedByName` VARCHAR(191) NULL,

    UNIQUE INDEX `social_client_document_versions_documentId_number_key`(`documentId`, `number`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `social_client_documents` ADD CONSTRAINT `social_client_documents_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_client_documents` ADD CONSTRAINT `social_client_documents_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `social_customers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_client_document_versions` ADD CONSTRAINT `social_client_document_versions_documentId_fkey` FOREIGN KEY (`documentId`) REFERENCES `social_client_documents`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

