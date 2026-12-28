-- AlterTable
ALTER TABLE `social_external_posts` ADD COLUMN `extra_metrics` JSON NULL;

-- AlterTable
ALTER TABLE `social_leads` ADD COLUMN `catch_up_at` DATETIME(3) NULL,
    ADD COLUMN `crm_pushing_at` DATETIME(3) NULL,
    ADD COLUMN `form_id` VARCHAR(64) NULL;

-- CreateTable
CREATE TABLE `social_audience_snapshots` (
    `id` VARCHAR(191) NOT NULL,
    `integrationId` VARCHAR(191) NOT NULL,
    `month` DATE NOT NULL,
    `kind` VARCHAR(16) NOT NULL,
    `breakdown` VARCHAR(16) NOT NULL,
    `rows` JSON NOT NULL,
    `fetched_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `social_audience_snapshots_integrationId_month_kind_breakdown_key`(`integrationId`, `month`, `kind`, `breakdown`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `social_meta_events` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `customer_id` VARCHAR(191) NULL,
    `object` VARCHAR(16) NOT NULL,
    `field` VARCHAR(48) NOT NULL,
    `account_id` VARCHAR(64) NOT NULL,
    `thread_id` VARCHAR(36) NULL,
    `dedupe_key` VARCHAR(64) NOT NULL,
    `payload` JSON NOT NULL,
    `event_at` DATETIME(3) NOT NULL,
    `handled_at` DATETIME(3) NULL,
    `handled_as` VARCHAR(24) NULL,
    `error` VARCHAR(500) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `social_meta_events_dedupe_key_key`(`dedupe_key`),
    INDEX `social_meta_events_organizationId_object_field_createdAt_idx`(`organizationId`, `object`, `field`, `createdAt`),
    INDEX `social_meta_events_thread_id_idx`(`thread_id`),
    INDEX `social_meta_events_handled_at_createdAt_idx`(`handled_at`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `social_lead_forms` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `integrationId` VARCHAR(191) NOT NULL,
    `form_id` VARCHAR(64) NOT NULL,
    `name` VARCHAR(255) NOT NULL,
    `status` VARCHAR(24) NULL,
    `leads_count` INTEGER NULL,
    `catch_up_cursor` DATETIME(3) NULL,
    `catch_up_after` TEXT NULL,
    `catch_up_until` DATETIME(3) NULL,
    `last_catch_up_at` DATETIME(3) NULL,
    `last_error` VARCHAR(500) NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `social_lead_forms_organizationId_idx`(`organizationId`),
    UNIQUE INDEX `social_lead_forms_integrationId_form_id_key`(`integrationId`, `form_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `social_leads_organizationId_form_id_idx` ON `social_leads`(`organizationId`, `form_id`);

