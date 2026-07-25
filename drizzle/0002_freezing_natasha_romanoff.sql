CREATE TABLE `email_templates` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`templateKey` enum('initial_email','followup_day3','followup_day7') NOT NULL,
	`name` varchar(255) NOT NULL,
	`subject` varchar(500),
	`body` text NOT NULL,
	`isCustomized` int NOT NULL DEFAULT 0,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `email_templates_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `replies` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`leadId` int NOT NULL,
	`channel` enum('email','linkedin','sms','phone','other') NOT NULL DEFAULT 'email',
	`body` text NOT NULL,
	`sentiment` enum('positive','neutral','negative','objection'),
	`aiSuggestion` text,
	`suggestionStatus` enum('pending','generating','ready','failed') NOT NULL DEFAULT 'pending',
	`status` enum('open','handled') NOT NULL DEFAULT 'open',
	`receivedAt` timestamp NOT NULL DEFAULT (now()),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `replies_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `leads` MODIFY COLUMN `source` enum('web_search','csv_import','manual','places') NOT NULL DEFAULT 'manual';