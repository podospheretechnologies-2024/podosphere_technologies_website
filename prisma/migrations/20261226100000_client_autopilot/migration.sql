-- AlterTable
ALTER TABLE `social_customers`
    ADD COLUMN `weekly_plan_enabled` BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN `auto_send_to_client` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `auto_plan_images` BOOLEAN NOT NULL DEFAULT false;
