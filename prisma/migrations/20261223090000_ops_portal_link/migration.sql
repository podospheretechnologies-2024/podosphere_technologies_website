-- AlterTable: link a Podo Social client to an Operations Portal client (podo_management users.id).
ALTER TABLE `social_customers` ADD COLUMN `portal_client_id` VARCHAR(64) NULL;

-- CreateIndex
CREATE UNIQUE INDEX `social_customers_organizationId_portal_client_id_key` ON `social_customers`(`organizationId`, `portal_client_id`);
