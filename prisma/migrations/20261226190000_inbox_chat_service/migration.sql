-- AlterTable
ALTER TABLE `social_inbox_threads` ADD COLUMN `auto_paused_at` DATETIME(3) NULL,
    ADD COLUMN `status` VARCHAR(16) NOT NULL DEFAULT 'open',
    ADD COLUMN `unread` BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE `social_inbox_messages` ADD COLUMN `kind` VARCHAR(16) NULL,
    ADD COLUMN `sender_name` VARCHAR(120) NULL,
    ADD COLUMN `sent_by` VARCHAR(16) NULL;

-- CreateTable
CREATE TABLE `social_inbox_thread_labels` (
    `id` VARCHAR(191) NOT NULL,
    `threadId` VARCHAR(191) NOT NULL,
    `label` VARCHAR(40) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `social_inbox_thread_labels_label_idx`(`label`),
    UNIQUE INDEX `social_inbox_thread_labels_threadId_label_key`(`threadId`, `label`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `social_inbox_notes` (
    `id` VARCHAR(191) NOT NULL,
    `threadId` VARCHAR(191) NOT NULL,
    `authorId` VARCHAR(191) NULL,
    `authorName` VARCHAR(120) NULL,
    `body` TEXT NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `social_inbox_notes_threadId_createdAt_idx`(`threadId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `social_inbox_auto_settings` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `customerId` VARCHAR(191) NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT false,
    `enabled_at` DATETIME(3) NULL,
    `enabled_by_id` VARCHAR(191) NULL,
    `hours_start` VARCHAR(5) NOT NULL,
    `hours_end` VARCHAR(5) NOT NULL,
    `hours_timezone` VARCHAR(64) NOT NULL,
    `hours_days` JSON NOT NULL,
    `handover_keywords` JSON NOT NULL,
    `handover_message` TEXT NOT NULL,
    `signature` VARCHAR(300) NOT NULL,
    `assignee_id` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `social_inbox_auto_settings_customerId_key`(`customerId`),
    INDEX `social_inbox_auto_settings_organizationId_idx`(`organizationId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `social_inbox_auto_rules` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `customerId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `active` BOOLEAN NOT NULL DEFAULT true,
    `source` VARCHAR(16) NOT NULL,
    `platform` VARCHAR(16) NULL,
    `trigger_type` VARCHAR(16) NOT NULL,
    `keywords` JSON NOT NULL,
    `when_active` VARCHAR(16) NOT NULL DEFAULT 'always',
    `reply_with` VARCHAR(16) NOT NULL,
    `comment_text` TEXT NULL,
    `dm_text` TEXT NULL,
    `ai_notes` TEXT NULL,
    `hand_over` BOOLEAN NOT NULL DEFAULT false,
    `priority` INTEGER NOT NULL DEFAULT 100,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `deletedAt` DATETIME(3) NULL,

    INDEX `social_inbox_auto_rules_organizationId_customerId_active_idx`(`organizationId`, `customerId`, `active`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `social_inbox_auto_logs` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `customerId` VARCHAR(191) NOT NULL,
    `threadId` VARCHAR(191) NOT NULL,
    `ruleId` VARCHAR(191) NULL,
    `inbound_external_id` VARCHAR(191) NOT NULL,
    `action` VARCHAR(16) NOT NULL,
    `status` VARCHAR(16) NOT NULL,
    `body` TEXT NOT NULL,
    `error` VARCHAR(500) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `social_inbox_auto_logs_organizationId_customerId_createdAt_idx`(`organizationId`, `customerId`, `createdAt`),
    INDEX `social_inbox_auto_logs_threadId_idx`(`threadId`),
    UNIQUE INDEX `social_inbox_auto_logs_customerId_inbound_external_id_action_key`(`customerId`, `inbound_external_id`, `action`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `social_inbox_threads_organizationId_status_lastMessageAt_idx` ON `social_inbox_threads`(`organizationId`, `status`, `lastMessageAt`);

-- AddForeignKey
ALTER TABLE `social_inbox_thread_labels` ADD CONSTRAINT `social_inbox_thread_labels_threadId_fkey` FOREIGN KEY (`threadId`) REFERENCES `social_inbox_threads`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_inbox_notes` ADD CONSTRAINT `social_inbox_notes_threadId_fkey` FOREIGN KEY (`threadId`) REFERENCES `social_inbox_threads`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_inbox_auto_settings` ADD CONSTRAINT `social_inbox_auto_settings_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_inbox_auto_settings` ADD CONSTRAINT `social_inbox_auto_settings_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `social_customers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_inbox_auto_rules` ADD CONSTRAINT `social_inbox_auto_rules_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_inbox_auto_rules` ADD CONSTRAINT `social_inbox_auto_rules_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `social_customers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_inbox_auto_logs` ADD CONSTRAINT `social_inbox_auto_logs_threadId_fkey` FOREIGN KEY (`threadId`) REFERENCES `social_inbox_threads`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_inbox_auto_logs` ADD CONSTRAINT `social_inbox_auto_logs_ruleId_fkey` FOREIGN KEY (`ruleId`) REFERENCES `social_inbox_auto_rules`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

