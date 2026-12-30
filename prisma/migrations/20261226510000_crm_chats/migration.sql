-- Chats of the number that is linked with PodoCRM. Existing chats keep their row and their key.
ALTER TABLE `whatsapp_conversations` ADD COLUMN `crm_number_id` VARCHAR(64) NOT NULL DEFAULT '';

-- The new key first, so the table always has one.
CREATE UNIQUE INDEX `whatsapp_conversations_organizationId_waId_crm_number_id_key` ON `whatsapp_conversations`(`organizationId`, `waId`, `crm_number_id`);
DROP INDEX `whatsapp_conversations_organizationId_waId_key` ON `whatsapp_conversations`;

ALTER TABLE `social_podocrm_whatsapp_sync` ADD COLUMN `chat_customer_id` VARCHAR(191) NULL,
    ADD COLUMN `chat_number_phone` VARCHAR(32) NULL,
    ADD COLUMN `chat_number_name` VARCHAR(255) NULL;
