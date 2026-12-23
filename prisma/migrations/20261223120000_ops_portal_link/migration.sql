-- Operations portal integration: portal link, client mapping and mirrored Client Desk rows.

-- AlterTable
ALTER TABLE `ops_clients` ADD COLUMN `externalId` VARCHAR(64) NULL,
    ADD COLUMN `externalMirroredAt` DATETIME(3) NULL,
    ADD COLUMN `externalSource` VARCHAR(32) NULL,
    ADD COLUMN `externalSyncId` VARCHAR(64) NULL;

-- AlterTable
ALTER TABLE `ops_payments` ADD COLUMN `externalId` VARCHAR(64) NULL;

-- AlterTable
ALTER TABLE `social_customers` ADD COLUMN `opsPortalClientId` VARCHAR(64) NULL;

-- CreateTable
CREATE TABLE `social_ops_portal_links` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `portalBaseUrl` VARCHAR(512) NOT NULL,
    `webhookSecret` TEXT NOT NULL,
    `apiClientId` VARCHAR(191) NOT NULL,
    `allowOwnerSso` BOOLEAN NOT NULL DEFAULT false,
    `paymentRemindersFromPortal` BOOLEAN NOT NULL DEFAULT false,
    `status` VARCHAR(24) NOT NULL DEFAULT 'active',
    `lastEventAt` DATETIME(3) NULL,
    `lastError` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `social_ops_portal_links_organizationId_key`(`organizationId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE UNIQUE INDEX `ops_clients_organizationId_externalSource_externalId_key` ON `ops_clients`(`organizationId`, `externalSource`, `externalId`);

-- CreateIndex
CREATE UNIQUE INDEX `ops_payments_organizationId_externalId_key` ON `ops_payments`(`organizationId`, `externalId`);

-- CreateIndex
CREATE UNIQUE INDEX `social_customers_organizationId_opsPortalClientId_key` ON `social_customers`(`organizationId`, `opsPortalClientId`);

-- AddForeignKey
ALTER TABLE `social_ops_portal_links` ADD CONSTRAINT `social_ops_portal_links_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

