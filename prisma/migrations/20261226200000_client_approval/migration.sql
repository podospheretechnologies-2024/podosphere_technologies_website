-- AlterTable
ALTER TABLE `social_customers` ADD COLUMN `client_approval_since` DATETIME(3) NULL;

-- Clients that approve their posts today keep doing so; every other client stays off (null).
-- UTC, because that is how the app stores dates; NOW() follows the time zone of the server.
-- Posts are not touched: what is scheduled now was made before this moment and keeps its plan.
-- Only rows without a date are set, so running this statement again never moves one.
UPDATE `social_customers` AS `c`
SET `c`.`client_approval_since` = UTC_TIMESTAMP(3)
WHERE `c`.`deletedAt` IS NULL
  AND `c`.`client_approval_since` IS NULL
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
    -- Does not depend on the client, so the audit log (no index on the action) is read once
    -- instead of once per client.
    OR `c`.`id` IN (
      SELECT `d`.`customerId` FROM (
        SELECT DISTINCT `p`.`customerId`
        FROM `audit_logs` AS `a`
        INNER JOIN `social_posts` AS `p`
          ON `p`.`group` = `a`.`targetId` AND `p`.`organizationId` = `a`.`organizationId`
        WHERE `a`.`action` IN ('approval.client_approve', 'approval.client_reject')
          AND `p`.`customerId` IS NOT NULL
      ) AS `d`
    )
  );
