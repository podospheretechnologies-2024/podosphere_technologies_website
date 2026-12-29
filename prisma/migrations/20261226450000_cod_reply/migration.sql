-- The customer's YES or NO to the COD question, and the switch that lets a NO cancel the order.
-- Off for every store: until a person turns it on, a NO only alerts the team.
ALTER TABLE `social_whatsapp_order_flows` ADD COLUMN `cancelOnNo` BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE `social_whatsapp_order_messages` ADD COLUMN `customerReply` VARCHAR(8) NULL,
    ADD COLUMN `repliedAt` DATETIME(3) NULL,
    ADD COLUMN `replyWamid` VARCHAR(128) NULL,
    ADD COLUMN `replyHandledAt` DATETIME(3) NULL;

CREATE INDEX `social_whatsapp_order_messages_replyHandledAt_repliedAt_idx` ON `social_whatsapp_order_messages`(`replyHandledAt`, `repliedAt`);
