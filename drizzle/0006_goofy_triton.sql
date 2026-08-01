CREATE TABLE `bulk_jobs` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`productId` int NOT NULL,
	`kind` enum('research','enrich','extract','sequence') NOT NULL,
	`leadIds` text NOT NULL,
	`cursor` int NOT NULL DEFAULT 0,
	`totalCount` int NOT NULL DEFAULT 0,
	`doneCount` int NOT NULL DEFAULT 0,
	`failedCount` int NOT NULL DEFAULT 0,
	`skippedCount` int NOT NULL DEFAULT 0,
	`status` enum('queued','running','paused','done','failed') NOT NULL DEFAULT 'queued',
	`lastError` varchar(500),
	`lastBatchAt` timestamp,
	`finishedAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `bulk_jobs_id` PRIMARY KEY(`id`)
);
