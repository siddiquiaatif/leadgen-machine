CREATE TABLE `grounding_usage` (
	`id` int AUTO_INCREMENT NOT NULL,
	`rung` varchar(32) NOT NULL,
	`ok` int NOT NULL,
	`tokens` int NOT NULL DEFAULT 0,
	`credits` int NOT NULL DEFAULT 0,
	`ms` int NOT NULL DEFAULT 0,
	`provider` varchar(64),
	`model` varchar(128),
	`queryPreview` varchar(255),
	`error` varchar(500),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `grounding_usage_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `research_cache` (
	`id` int AUTO_INCREMENT NOT NULL,
	`cacheKey` varchar(255) NOT NULL,
	`identity` varchar(500),
	`payload` text NOT NULL,
	`sourceRung` varchar(32),
	`sourceTokens` int NOT NULL DEFAULT 0,
	`hitCount` int NOT NULL DEFAULT 0,
	`expiresAt` timestamp NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `research_cache_id` PRIMARY KEY(`id`),
	CONSTRAINT `research_cache_cacheKey_unique` UNIQUE(`cacheKey`)
);
