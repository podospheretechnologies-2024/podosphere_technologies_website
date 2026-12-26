-- AlterTable
ALTER TABLE `social_inbox_messages` ADD COLUMN `post_external_id` VARCHAR(191) NULL;

-- AlterTable
ALTER TABLE `social_inbox_auto_rules` ADD COLUMN `post_external_id` VARCHAR(191) NULL;
