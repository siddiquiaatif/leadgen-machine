ALTER TABLE `leads` ADD `contactEnrichment` text;--> statement-breakpoint
ALTER TABLE `leads` ADD `enrichmentStatus` enum('none','enriching','done','failed') DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE `leads` ADD `verifiedExtract` text;--> statement-breakpoint
ALTER TABLE `leads` ADD `verifiedExtractStatus` enum('none','extracting','done','failed') DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE `leads` ADD `verifiedExtractAt` timestamp;