CREATE TABLE `llm_usage` (
`id` int AUTO_INCREMENT NOT NULL,
`provider` varchar(32) NOT NULL,
`model` varchar(128),
`label` varchar(96),
`ok` int NOT NULL,
`outcome` varchar(32),
`detail` varchar(500),
`ms` int NOT NULL DEFAULT 0,
`day` varchar(10) NOT NULL,
`createdAt` timestamp NOT NULL DEFAULT (now()),
CONSTRAINT `llm_usage_id` PRIMARY KEY(`id`)
);
