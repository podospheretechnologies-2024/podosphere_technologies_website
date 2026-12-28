-- Pictures, videos and files of an inbox message. Older rows keep them as "[Image] https://..." in the text.
ALTER TABLE `social_inbox_messages` ADD COLUMN `media` JSON NULL;
