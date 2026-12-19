import { destination, webUrl } from "../github/repositories.ts";
import type { Repository } from "../github/repositories.ts";

interface Submission {
	destination_name: string;
	fork_status: "processing" | "ready" | "failed";
	fork_url: string | null;
}

export async function admitSubmission(db: D1Database, interaction: string, user: string) {
	const now = Date.now();
	const [, admission, seen] = await db.batch([
		db.prepare("DELETE FROM submission_attempts WHERE submitted_at < ?").bind(now - 660_000),
		db
			.prepare(`
			INSERT OR IGNORE INTO submission_attempts SELECT ?, ?, ?
			WHERE (SELECT COUNT(*) FROM submission_attempts WHERE user_id = ? AND submitted_at > ?) < 3
			RETURNING interaction_id
		`)
			.bind(interaction, user, now, user, now - 60_000),
		db
			.prepare("SELECT interaction_id FROM submission_attempts WHERE interaction_id = ?")
			.bind(interaction),
	]);
	if (admission.results.length) return "allowed";
	return seen.results.length ? "replay" : "limited";
}

export function getSubmission(db: D1DatabaseSession, id: number) {
	return db
		.prepare("SELECT destination_name, fork_status, fork_url FROM repositories WHERE source_id = ?")
		.bind(id)
		.first<Submission>();
}

export async function reserveFork(db: D1DatabaseSession, source: Repository, user: string) {
	const owner = source.owner.login;
	const result = await db
		.prepare(`
		INSERT OR IGNORE INTO repositories (
			source_id, original_url, original_owner, original_name, destination_org,
			destination_name, discord_submitter_id, submitted_at, fork_status
		)
		SELECT ?, ?, ?, ?, ?, ?, ?, ?, 'processing'
		WHERE NOT EXISTS (
			SELECT 1 FROM repositories
			WHERE destination_org = ? AND destination_name = ? AND fork_status <> 'failed'
		)
		ON CONFLICT (source_id) DO UPDATE SET
			original_url = excluded.original_url, original_owner = excluded.original_owner,
			original_name = excluded.original_name, destination_name = excluded.destination_name,
			discord_submitter_id = excluded.discord_submitter_id,
			submitted_at = excluded.submitted_at, fork_status = 'processing'
		WHERE repositories.fork_status = 'failed'
		RETURNING source_id
	`)
		.bind(
			source.id,
			webUrl({ owner, name: source.name }),
			owner,
			source.name,
			destination,
			source.name,
			user,
			Date.now(),
			destination,
			source.name,
		)
		.first();
	return result !== null;
}

export async function finishFork(db: D1DatabaseSession, id: number, url: string | null) {
	await db
		.prepare(`
		UPDATE repositories SET fork_status = ?, fork_url = ?
		WHERE source_id = ? AND fork_status = 'processing'
	`)
		.bind(url ? "ready" : "failed", url, id)
		.run();
}
