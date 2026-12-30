-- WhatsApp calls in the inbox. Everything is off for every number until an admin switches it on.

ALTER TABLE `social_whatsapp_connections` ADD COLUMN `calls_enabled` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `calls_keep_days` INTEGER NOT NULL DEFAULT 90,
    ADD COLUMN `calls_language` VARCHAR(5) NOT NULL DEFAULT 'hi',
    ADD COLUMN `calls_outbound` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `calls_record` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `calls_record_purpose` VARCHAR(250) NOT NULL DEFAULT '',
    ADD COLUMN `calls_summarize` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `calls_transcribe` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `calls_webhook_at` DATETIME(3) NULL;

ALTER TABLE `whatsapp_conversations` ADD COLUMN `last_call_at` DATETIME(3) NULL,
    ADD COLUMN `unread_calls` INTEGER NOT NULL DEFAULT 0;

CREATE TABLE `whatsapp_calls` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `customerId` VARCHAR(191) NULL,
    `conversation_id` VARCHAR(191) NOT NULL,
    `phone_number_id` VARCHAR(64) NOT NULL,
    `meta_call_id` VARCHAR(191) NULL,
    `direction` VARCHAR(8) NOT NULL,
    `status` VARCHAR(12) NOT NULL,
    `remote_sdp` TEXT NULL,
    `started_at` DATETIME(3) NOT NULL,
    `claimed_at` DATETIME(3) NULL,
    `accept_sent_at` DATETIME(3) NULL,
    `answered_at` DATETIME(3) NULL,
    `ended_at` DATETIME(3) NULL,
    `duration_sec` INTEGER NULL,
    `heartbeat_at` DATETIME(3) NULL,
    `answered_by_id` VARCHAR(191) NULL,
    `started_by_id` VARCHAR(191) NULL,
    `recording_asked` BOOLEAN NOT NULL DEFAULT false,
    `transcript_asked` BOOLEAN NOT NULL DEFAULT false,
    `recording_state` VARCHAR(12) NULL,
    `recording_media_id` VARCHAR(191) NULL,
    `recording_key` VARCHAR(191) NULL,
    `recording_mime` VARCHAR(100) NULL,
    `recording_bytes` INTEGER NULL,
    `transcript_state` VARCHAR(12) NULL,
    `transcript_media_id` VARCHAR(191) NULL,
    `transcript` LONGTEXT NULL,
    `transcript_lang` VARCHAR(16) NULL,
    `summary_state` VARCHAR(12) NULL,
    `summary` JSON NULL,
    `keep_days` INTEGER NOT NULL DEFAULT 90,
    `fetch_tries` INTEGER NOT NULL DEFAULT 0,
    `next_fetch_at` DATETIME(3) NULL,
    `error` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    UNIQUE INDEX `whatsapp_calls_meta_call_id_key`(`meta_call_id`),
    INDEX `whatsapp_calls_conversation_id_started_at_idx`(`conversation_id`, `started_at`),
    INDEX `whatsapp_calls_status_started_at_idx`(`status`, `started_at`),
    INDEX `whatsapp_calls_next_fetch_at_idx`(`next_fetch_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `whatsapp_call_rings` (
    `id` VARCHAR(191) NOT NULL,
    `call_id` VARCHAR(191) NOT NULL,
    `user_id` VARCHAR(191) NOT NULL,
    `ring_at` DATETIME(3) NOT NULL,
    `state` VARCHAR(12) NOT NULL DEFAULT 'ringing',
    INDEX `whatsapp_call_rings_user_id_state_idx`(`user_id`, `state`),
    UNIQUE INDEX `whatsapp_call_rings_call_id_user_id_key`(`call_id`, `user_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE `whatsapp_calls` ADD CONSTRAINT `whatsapp_calls_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `whatsapp_calls` ADD CONSTRAINT `whatsapp_calls_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `social_customers`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `whatsapp_calls` ADD CONSTRAINT `whatsapp_calls_conversation_id_fkey` FOREIGN KEY (`conversation_id`) REFERENCES `whatsapp_conversations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `whatsapp_calls` ADD CONSTRAINT `whatsapp_calls_answered_by_id_fkey` FOREIGN KEY (`answered_by_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `whatsapp_calls` ADD CONSTRAINT `whatsapp_calls_started_by_id_fkey` FOREIGN KEY (`started_by_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `whatsapp_call_rings` ADD CONSTRAINT `whatsapp_call_rings_call_id_fkey` FOREIGN KEY (`call_id`) REFERENCES `whatsapp_calls`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `whatsapp_call_rings` ADD CONSTRAINT `whatsapp_call_rings_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
