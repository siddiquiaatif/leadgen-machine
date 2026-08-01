CREATE TABLE `email_deliverability` (
	`id` int AUTO_INCREMENT NOT NULL,
	`email` varchar(320) NOT NULL,
	`domain` varchar(255) NOT NULL,
	`assessedGrade` varchar(32),
	`assessedSummary` text,
	`assessedSignals` text,
	`provider` varchar(32),
	`hasSpf` int,
	`hasDmarc` int,
	`isRoleAddress` int,
	`isFreeProvider` int,
	`isDisposable` int,
	`nullMx` int,
	`suggestedDomain` varchar(255),
	`assessedAt` timestamp,
	`sendGrade` varchar(32),
	`sendEvidence` text,
	`bounceType` varchar(32),
	`bounceSubType` varchar(64),
	`providerMessageId` varchar(128),
	`sendEvidenceAt` timestamp,
	`sentCount` int NOT NULL DEFAULT 0,
	`deliveredCount` int NOT NULL DEFAULT 0,
	`hardBounceCount` int NOT NULL DEFAULT 0,
	`softBounceCount` int NOT NULL DEFAULT 0,
	`complaintCount` int NOT NULL DEFAULT 0,
	`suppressed` int NOT NULL DEFAULT 0,
	`suppressedReason` varchar(255),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `email_deliverability_id` PRIMARY KEY(`id`),
	CONSTRAINT `email_deliverability_email_unique` UNIQUE(`email`)
);
--> statement-breakpoint
ALTER TABLE `company_entities` ADD `suppressed` int DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `company_entities` ADD `suppressionReason` varchar(300);--> statement-breakpoint
ALTER TABLE `company_entities` ADD `formerNames` text;