-- Ads pages read the database: the rest of the campaigns, more numbers per day, Google Ads per day,
-- and saved answers for what can't be added up. Only adds; nothing is changed or removed.

-- AlterTable
ALTER TABLE `ad_entities` ADD COLUMN `details` JSON NULL,
    ADD COLUMN `read_at` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `ad_insights_daily` ADD COLUMN `conversations` INTEGER NULL,
    ADD COLUMN `landing_page_views` INTEGER NULL,
    ADD COLUMN `link_clicks` INTEGER NULL,
    ADD COLUMN `outbound_clicks` INTEGER NULL,
    ADD COLUMN `thru_plays` INTEGER NULL,
    ADD COLUMN `video_100` INTEGER NULL,
    ADD COLUMN `video_25` INTEGER NULL,
    ADD COLUMN `video_50` INTEGER NULL,
    ADD COLUMN `video_75` INTEGER NULL;

-- CreateTable
CREATE TABLE `social_google_ads_entities` (
    `id` VARCHAR(191) NOT NULL,
    `account_id` VARCHAR(191) NOT NULL,
    `level` VARCHAR(16) NOT NULL,
    `external_id` VARCHAR(64) NOT NULL,
    `parent_id` VARCHAR(64) NULL,
    `campaign_id` VARCHAR(32) NULL,
    `name` VARCHAR(512) NOT NULL,
    `status` VARCHAR(24) NOT NULL,
    `channel_type` VARCHAR(48) NULL,
    `budget_micros` BIGINT NULL,
    `shared_budget` BOOLEAN NULL,
    `details` JSON NULL,
    `read_at` DATETIME(3) NOT NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `social_google_ads_entities_account_id_level_external_id_key`(`account_id`, `level`, `external_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `social_google_ads_daily` (
    `id` VARCHAR(191) NOT NULL,
    `account_id` VARCHAR(191) NOT NULL,
    `level` VARCHAR(16) NOT NULL,
    `entity_id` VARCHAR(64) NOT NULL,
    `date` DATE NOT NULL,
    `cost_micros` BIGINT NOT NULL,
    `impressions` BIGINT NOT NULL,
    `clicks` INTEGER NOT NULL,
    `conversions` DECIMAL(18, 6) NOT NULL,
    `conversions_value` DECIMAL(18, 6) NOT NULL,
    `fetched_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `social_google_ads_daily_account_id_level_date_idx`(`account_id`, `level`, `date`),
    UNIQUE INDEX `social_google_ads_daily_account_id_level_entity_id_date_key`(`account_id`, `level`, `entity_id`, `date`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `social_saved_answers` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `provider` VARCHAR(16) NOT NULL,
    `account_id` VARCHAR(36) NOT NULL,
    `kind` VARCHAR(32) NOT NULL,
    `key` VARCHAR(160) NOT NULL DEFAULT '',
    `payload` JSON NULL,
    `read_at` DATETIME(3) NULL,
    `attempt_at` DATETIME(3) NULL,
    `locked_until` DATETIME(3) NULL,
    `blocked_until` DATETIME(3) NULL,
    `last_error` VARCHAR(500) NULL,
    `opened_at` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `social_saved_answers_opened_at_idx`(`opened_at`),
    UNIQUE INDEX `social_saved_answers_provider_account_id_kind_key_key`(`provider`, `account_id`, `kind`, `key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `social_google_ads_entities` ADD CONSTRAINT `social_google_ads_entities_account_id_fkey` FOREIGN KEY (`account_id`) REFERENCES `social_google_ads_accounts`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `social_google_ads_daily` ADD CONSTRAINT `social_google_ads_daily_account_id_fkey` FOREIGN KEY (`account_id`) REFERENCES `social_google_ads_accounts`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

