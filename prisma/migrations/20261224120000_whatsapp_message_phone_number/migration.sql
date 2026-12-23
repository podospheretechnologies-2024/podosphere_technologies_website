-- Which business number each WhatsApp message used. Existing rows stay null.

-- AlterTable
ALTER TABLE `whatsapp_messages` ADD COLUMN `phoneNumberId` VARCHAR(64) NULL;

-- CreateIndex
CREATE INDEX `whatsapp_messages_conversationId_phoneNumberId_timestamp_idx` ON `whatsapp_messages`(`conversationId`, `phoneNumberId`, `timestamp`);

