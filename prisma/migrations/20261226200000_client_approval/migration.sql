-- AlterTable
ALTER TABLE `social_customers` ADD COLUMN `client_approval_since` DATETIME(3) NULL;

-- Clients that approve their posts today keep doing so; every other client stays off (null).
-- UTC, because that is how the app stores dates; NOW() follows the time zone of the server.
UPDATE `social_customers` AS `c`
SET `c`.`client_approval_since` = UTC_TIMESTAMP(3)
WHERE `c`.`deletedAt` IS NULL
  AND (
    `c`.`auto_send_to_client` = true
    -- Waiting for the client now.
    OR EXISTS (
      SELECT 1 FROM `social_posts` AS `p`
      WHERE `p`.`organizationId` = `c`.`organizationId` AND `p`.`customerId` = `c`.`id`
        AND `p`.`deletedAt` IS NULL AND `p`.`approvalStep` = 'CLIENT'
    )
    -- The client decided on a post before. Until now only a client could set APPROVED or write
    -- `clientNotes`; the audit log misses decisions made without an agency login in the browser.
    OR EXISTS (
      SELECT 1 FROM `social_posts` AS `p`
      WHERE `p`.`organizationId` = `c`.`organizationId` AND `p`.`customerId` = `c`.`id`
        AND (
          `p`.`approvalStep` = 'APPROVED'
          OR JSON_CONTAINS_PATH(`p`.`settings`, 'one', '$.clientNotes')
        )
    )
    OR EXISTS (
      SELECT 1 FROM `audit_logs` AS `a`
      INNER JOIN `social_posts` AS `p` ON `p`.`group` = `a`.`targetId`
      WHERE `a`.`action` IN ('approval.client_approve', 'approval.client_reject')
        AND `a`.`organizationId` = `c`.`organizationId`
        AND `p`.`organizationId` = `c`.`organizationId` AND `p`.`customerId` = `c`.`id`
    )
  );
