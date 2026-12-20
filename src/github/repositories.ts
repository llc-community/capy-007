export const destination = "llc-community";
const githubApi = "https://api.github.com";
const repositoryUrl =
	/^https:\/\/github\.com\/([a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38})\/([a-z\d._-]{1,100})\/?$/i;

export interface RepositoryPath {
	owner: string;
	name: string;
}

export function parseRepositoryUrl(input: string): RepositoryPath | null {
	const match = repositoryUrl.exec(input.trim());
	if (!match) return null;
	const name = match[2].replace(/\.git$/i, "");
	if (!name || name === "." || name === "..") return null;
	return { owner: match[1], name };
}

export function webUrl({ owner, name }: RepositoryPath): string {
	return `https://github.com/${owner}/${name}`;
}

export function repoPath({ owner, name }: RepositoryPath): string {
	return `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
}

export class GitHubError extends Error {
	readonly kind: "permission" | "rate" | "upstream";
	readonly status?: number;

	constructor(kind: GitHubError["kind"], status?: number) {
		super(kind);
		this.kind = kind;
		this.status = status;
	}
}

export async function githubRequest(
	path: string,
	token: string,
	signal: AbortSignal,
	body?: object,
	method = body === undefined ? "GET" : "POST",
): Promise<Response> {
	return fetch(githubApi + path, {
		method,
		headers: {
			Accept: "application/vnd.github+json",
			Authorization: `Bearer ${token}`,
			"Content-Type": "application/json",
			"User-Agent": "community-library-bot",
			"X-GitHub-Api-Version": "2026-03-10",
		},
		body: body === undefined ? undefined : JSON.stringify(body),
		redirect: "manual",
		signal,
	});
}

export async function githubError(response: Response): Promise<GitHubError> {
	const { status, headers } = response;
	if (
		status === 429 ||
		(status === 403 && (headers.has("retry-after") || headers.get("x-ratelimit-remaining") === "0"))
	) {
		return new GitHubError("rate", status);
	}
	if (status === 403) {
		const body = await response.json<{ message?: string }>().catch(() => null);
		if (typeof body?.message === "string" && /rate limit|abuse detection/i.test(body.message)) {
			return new GitHubError("rate", status);
		}
	}
	return new GitHubError(status === 401 || status === 403 ? "permission" : "upstream", status);
}

export interface Repository {
	id: number;
	owner: { login: string };
	name: string;
	private: boolean;
	visibility: string;
	archived: boolean;
	fork: boolean;
	parent?: { id: number };
	source?: { id: number };
	default_branch: string;
}

export async function getRepository(
	path: RepositoryPath,
	token: string,
	signal: AbortSignal,
	followRename = false,
): Promise<Repository | null> {
	let response = await githubRequest(repoPath(path), token, signal);
	if (followRename && [301, 302, 307, 308].includes(response.status)) {
		const location = response.headers.get("location") ?? "";
		// GitHub can redirect moved repositories to their stable API ID.
		const target = /^(?:https:\/\/api\.github\.com)?(\/repositories\/\d+)$/.exec(location);
		if (target) response = await githubRequest(target[1], token, signal);
	}
	if (response.status === 404 || (response.status === 301 && !followRename)) return null;
	if (!response.ok) throw await githubError(response);
	return response.json<Repository>();
}

export function validateRepository(repository: Repository | null) {
	if (!repository) return "not_found";
	if (repository.private || repository.visibility !== "public") return "private";
	if (repository.archived) return "archived";
	return "valid";
}
