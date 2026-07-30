ALTER TABLE `products` MODIFY COLUMN `icpIndustry` text;--> statement-breakpoint
ALTER TABLE `products` MODIFY COLUMN `icpCompanySize` text;--> statement-breakpoint
ALTER TABLE `products` MODIFY COLUMN `icpGeography` text;--> statement-breakpoint
ALTER TABLE `email_templates` ADD `productId` int;