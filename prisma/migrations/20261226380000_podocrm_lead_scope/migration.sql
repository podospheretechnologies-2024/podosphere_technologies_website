-- AlterTable
ALTER TABLE `social_podocrm_whatsapp_sync` ADD COLUMN `lead_scope` VARCHAR(191) NULL,
    ADD COLUMN `lead_scope_set_at` DATETIME(3) NULL;
