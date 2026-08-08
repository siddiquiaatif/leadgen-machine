ALTER TABLE `app_settings` DROP INDEX `app_settings_settingKey_unique`;--> statement-breakpoint
ALTER TABLE `app_settings` ADD `userId` int;--> statement-breakpoint
ALTER TABLE `llm_usage` ADD `userId` int;--> statement-breakpoint
ALTER TABLE `app_settings` ADD CONSTRAINT `uk_setting_user` UNIQUE(`settingKey`,`userId`);--> statement-breakpoint
CREATE INDEX `idx_user_day` ON `llm_usage` (`userId`,`day`);