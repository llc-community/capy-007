import {
	destination,
	getRepository,
	githubError,
	githubRequest,
	repoPath,
	webUrl,
} from "./repositories.ts";
import type { Repository, RepositoryPath } from "./repositories.ts";

export async function createFork(source: RepositoryPath, token: string, signal: AbortSignal) {
	const response = await githubRequest(`${repoPath(source)}/forks`, token, signal, {
		organization: destination,
	});
	if (response.status !== 202) throw await githubError(response);
	await response.body?.cancel();
}

export async function inspectFork(
	name: string,
	source: Repository,
	token: string,
	signal: AbortSignal,
) {
	const target = { owner: destination, name };
	const repo = await getRepository(target, token, signal);
	if (!repo) return { status: "missing" } as const;
	const sameNetwork = repo.source?.id === (source.source?.id ?? source.id);
	if (
		repo.owner.login.toLowerCase() !== destination ||
		repo.name.toLowerCase() !== name.toLowerCase() ||
		!repo.fork ||
		repo.private ||
		repo.visibility !== "public" ||
		(repo.parent?.id !== source.id && !sameNetwork)
	) {
		return { status: "collision" } as const;
	}
	if (!repo.default_branch) return { status: "initializing" } as const;
	const branch = await githubRequest(
		`${repoPath(target)}/branches/${encodeURIComponent(repo.default_branch)}`,
		token,
		signal,
	);
	if (branch.status === 404 || branch.status === 409) return { status: "initializing" } as const;
	if (!branch.ok) throw await githubError(branch);
	await branch.body?.cancel();
	return { status: "ready", url: webUrl({ owner: destination, name: repo.name }) } as const;
}

// Used only after GitHub rejects creation, when an existing fork may have been renamed.
export async function findRenamedFork(source: Repository, token: string, signal: AbortSignal) {
	const path = repoPath({ owner: source.owner.login, name: source.name });
	for (let page = 1; page <= 3; page++) {
		const response = await githubRequest(`${path}/forks?per_page=100&page=${page}`, token, signal);
		if (!response.ok) throw await githubError(response);
		const forks = await response.json<Repository[]>();
		const match = forks.find((repo) => repo.owner.login.toLowerCase() === destination);
		if (match) return inspectFork(match.name, source, token, signal);
		if (!response.headers.get("link")?.includes('rel="next"')) break;
	}
	return { status: "missing" } as const;
}

function wait(delay: number, signal: AbortSignal): Promise<void> {
	return new Promise((resolve) => {
		function finish() {
			clearTimeout(timer);
			signal.removeEventListener("abort", finish);
			resolve();
		}
		const timer = setTimeout(finish, delay);
		signal.addEventListener("abort", finish, { once: true });
		if (signal.aborted) finish();
	});
}

export async function pollFork(
	name: string,
	source: Repository,
	token: string,
	signal: AbortSignal,
) {
	for (const delay of [0, 750, 1500, 3000, 5000]) {
		if (delay) await wait(delay, signal);
		signal.throwIfAborted();
		const result = await inspectFork(name, source, token, signal);
		if (result.status === "ready" || result.status === "collision") return result;
	}
	return { status: "processing" } as const;
}
