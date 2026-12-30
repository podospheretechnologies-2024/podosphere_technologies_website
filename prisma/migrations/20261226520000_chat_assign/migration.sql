-- Who handles a WhatsApp chat, and one chat per client: a person who writes to two clients' numbers
-- has a chat with each. Every existing chat keeps its row and its messages.
ALTER TABLE `whatsapp_conversations` ADD COLUMN `client_key` VARCHAR(191) NOT NULL DEFAULT '',
    ADD COLUMN `assignee_id` VARCHAR(191) NULL,
    ADD COLUMN `assigned_at` DATETIME(3) NULL;
UPDATE `whatsapp_conversations` SET `client_key` = `customerId` WHERE `customerId` IS NOT NULL;

-- The new key first, so the table always has one.
CREATE UNIQUE INDEX `whatsapp_conversations_organizationId_waId_crm_number_id_cli_key` ON `whatsapp_conversations`(`organizationId`, `waId`, `crm_number_id`, `client_key`);
DROP INDEX `whatsapp_conversations_organizationId_waId_crm_number_id_key` ON `whatsapp_conversations`;
CREATE INDEX `whatsapp_conversations_organizationId_assignee_id_idx` ON `whatsapp_conversations`(`organizationId`, `assignee_id`);
ALTER TABLE `whatsapp_conversations` ADD CONSTRAINT `whatsapp_conversations_assignee_id_fkey` FOREIGN KEY (`assignee_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `social_inbox_threads` ADD COLUMN `assigned_at` DATETIME(3) NULL,
    ADD COLUMN `taken_by_member` BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE `social_leads` ADD COLUMN `assigned_at` DATETIME(3) NULL;

-- Alerts for one person, or for owners and admins only. Old alerts stay for everyone.
ALTER TABLE `social_notifications` ADD COLUMN `recipient_user_id` VARCHAR(191) NULL,
    ADD COLUMN `admin_only` BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX `social_notifications_organizationId_recipient_user_id_idx` ON `social_notifications`(`organizationId`, `recipient_user_id`);

CREATE TABLE `social_chat_assign_settings` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `customerId` VARCHAR(191) NOT NULL,
    `auto_assign` BOOLEAN NOT NULL DEFAULT false,
    `own_only` BOOLEAN NOT NULL DEFAULT false,
    `members_see_unassigned` BOOLEAN NOT NULL DEFAULT false,
    `assign_crm_chats` BOOLEAN NOT NULL DEFAULT false,
    `fallback_member_ids` JSON NOT NULL,
    `fallback_cursor` INTEGER NOT NULL DEFAULT 0,
    `enabled_at` DATETIME(3) NULL,
    `enabled_by_id` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `social_chat_assign_settings_customerId_key`(`customerId`),
    INDEX `social_chat_assign_settings_organizationId_idx`(`organizationId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `social_chat_assign_rules` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `customerId` VARCHAR(191) NOT NULL,
    `position` INTEGER NOT NULL,
    `name` VARCHAR(80) NOT NULL,
    `active` BOOLEAN NOT NULL DEFAULT true,
    `channels` JSON NOT NULL,
    `countries` JSON NOT NULL,
    `product_words` JSON NOT NULL,
    `member_ids` JSON NOT NULL,
    `cursor` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `social_chat_assign_rules_organizationId_idx`(`organizationId`),
    INDEX `social_chat_assign_rules_customerId_active_position_idx`(`customerId`, `active`, `position`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `social_chat_assign_settings` ADD CONSTRAINT `social_chat_assign_settings_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `social_chat_assign_settings` ADD CONSTRAINT `social_chat_assign_settings_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `social_customers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `social_chat_assign_rules` ADD CONSTRAINT `social_chat_assign_rules_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `social_chat_assign_rules` ADD CONSTRAINT `social_chat_assign_rules_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `social_customers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
