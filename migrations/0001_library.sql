CREATE TABLE repositories (
    source_id INTEGER PRIMARY KEY,
    original_url TEXT NOT NULL,
    original_owner TEXT NOT NULL,
    original_name TEXT NOT NULL,
    destination_org TEXT NOT NULL COLLATE NOCASE,
    destination_name TEXT NOT NULL COLLATE NOCASE,
    fork_url TEXT,
    discord_submitter_id TEXT NOT NULL,
    submitted_at INTEGER NOT NULL,
    fork_status TEXT NOT NULL CHECK (fork_status IN ('processing', 'ready', 'failed')),
    CHECK ((fork_status = 'ready') = (fork_url IS NOT NULL))
);

CREATE UNIQUE INDEX repositories_destination
    ON repositories (destination_org, destination_name)
    WHERE fork_status <> 'failed';

CREATE TABLE submission_attempts (
    interaction_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    submitted_at INTEGER NOT NULL
);

CREATE INDEX attempts_user_time ON submission_attempts (user_id, submitted_at);
CREATE INDEX attempts_time ON submission_attempts (submitted_at);
