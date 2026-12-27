-- AlterTable
ALTER TABLE `ga4_traffic_snapshots` ADD COLUMN `cities` JSON NULL,
    ADD COLUMN `events` JSON NULL,
    ADD COLUMN `pages` JSON NULL,
    ADD COLUMN `streams` JSON NULL;
