CREATE TABLE `activities` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`leadId` int,
	`type` varchar(100) NOT NULL,
	`detail` text,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `activities_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `app_settings` (
	`id` int AUTO_INCREMENT NOT NULL,
	`settingKey` varchar(100) NOT NULL,
	`settingValue` text,
	`schedule_cron_task_uid` varchar(65),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `app_settings_id` PRIMARY KEY(`id`),
	CONSTRAINT `app_settings_settingKey_unique` UNIQUE(`settingKey`)
);
--> statement-breakpoint
CREATE TABLE `leads` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`productId` int NOT NULL,
	`companyName` varchar(255) NOT NULL,
	`contactName` varchar(255),
	`jobTitle` varchar(255),
	`email` varchar(320),
	`phone` varchar(50),
	`linkedinUrl` varchar(500),
	`website` varchar(500),
	`industry` varchar(255),
	`companySize` varchar(100),
	`location` varchar(255),
	`source` enum('web_search','csv_import','manual') NOT NULL DEFAULT 'manual',
	`sourceDetail` varchar(500),
	`stage` enum('new','researched','outreach_sent','follow_up','meeting_booked','closed') NOT NULL DEFAULT 'new',
	`researchStatus` enum('pending','researching','done','failed') NOT NULL DEFAULT 'pending',
	`companyBackground` text,
	`painPoints` text,
	`icpRelevance` text,
	`scoreLabel` enum('hot','warm','cold'),
	`scoreValue` int,
	`scoreReasoning` text,
	`meetingStatus` enum('none','requested','confirmed','completed') NOT NULL DEFAULT 'none',
	`meetingMessage` text,
	`meetingDate` timestamp,
	`hotAlertSent` int NOT NULL DEFAULT 0,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `leads_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `outreach_messages` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`leadId` int NOT NULL,
	`channel` enum('email','linkedin','sms') NOT NULL,
	`subject` varchar(500),
	`body` text NOT NULL,
	`status` enum('draft','sent','replied') NOT NULL DEFAULT 'draft',
	`sentAt` timestamp,
	`repliedAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `outreach_messages_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `products` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`name` varchar(255) NOT NULL,
	`description` text,
	`valueProposition` text,
	`icpIndustry` varchar(255),
	`icpCompanySize` varchar(100),
	`icpJobTitles` text,
	`icpGeography` varchar(255),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `products_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `sequence_steps` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`leadId` int NOT NULL,
	`stepNumber` int NOT NULL,
	`dayLabel` varchar(20) NOT NULL,
	`dayOffset` int NOT NULL,
	`channel` enum('email','linkedin','sms') NOT NULL DEFAULT 'email',
	`subject` varchar(500),
	`body` text,
	`status` enum('pending','sent','replied','skipped') NOT NULL DEFAULT 'pending',
	`scheduledFor` timestamp,
	`sentAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `sequence_steps_id` PRIMARY KEY(`id`)
);
