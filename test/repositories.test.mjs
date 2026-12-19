import assert from "node:assert/strict";
import { test } from "node:test";
import {
	getRepository,
	parseRepositoryUrl,
	validateRepository,
} from "../src/github/repositories.ts";
import { createFork, inspectFork, findRenamedFork } from "../src/github/forks.ts";

const source = {
	id: 1,
	owner: { login: "author" },
	name: "library",
	private: false,
	visibility: "public",
	archived: false,
	fork: false,
};
const target = {
	...source,
	id: 2,
	owner: { login: "llc-community" },
	fork: true,
	parent: { id: 1 },
	default_branch: "main",
};
const signal = AbortSignal.timeout(5000);

test("aceita URLs de repositórios e normaliza a URL de clone", () => {
	assert.deepEqual(parseRepositoryUrl(" https://GitHub.com/Some-User/my_lib.git/ "), {
		owner: "Some-User",
		name: "my_lib",
	});
	for (const url of [
		"http://github.com/owner/repo",
		"https://github.com.evil.com/owner/repo",
		"https://user@github.com/owner/repo",
		"https://github.com:443/owner/repo",
		"https://github.com/owner/repo/issues",
		"https://github.com/owner/repo?x",
		"https://github.com/owner/repo#",
		"https://github.com/owner/..",
		"https://github.com/org/%2e%2e",
		"https://github.com/org//repo",
		"https://github.com/owner\\repo",
		"https://github.com/owner/.git",
	])
		assert.equal(parseRepositoryUrl(url), null, url);
});

test("distingue repositório inexistente, privado, interno e arquivado", () => {
	assert.equal(validateRepository(null), "not_found");
	assert.equal(validateRepository({ ...source, private: true }), "private");
	assert.equal(validateRepository({ ...source, visibility: "internal" }), "private");
	assert.equal(validateRepository({ ...source, archived: true }), "archived");
	assert.equal(validateRepository(source), "valid");
});

test("ignora redirecionamento externo e segue apenas ID da API GitHub", async (t) => {
	const fetch = t.mock.method(
		globalThis,
		"fetch",
		async () =>
			new Response(null, {
				status: 301,
				headers: { location: "https://example.com/repositories/1" },
			}),
	);
	await assert.rejects(getRepository({ owner: "author", name: "library" }, "test", signal, true), {
		status: 301,
	});
	assert.equal(fetch.mock.callCount(), 1);
	fetch.mock.mockImplementationOnce(
		async () =>
			new Response(null, {
				status: 301,
				headers: { location: "https://api.github.com/repositories/1" },
			}),
	);
	fetch.mock.mockImplementationOnce(async () => Response.json(source), 2);
	assert.deepEqual(
		await getRepository({ owner: "author", name: "library" }, "test", signal, true),
		source,
	);
	assert.equal(fetch.mock.calls[2].arguments[0], "https://api.github.com/repositories/1");
});

test("diferencia limitação de API de falta de permissão", async (t) => {
	const fetch = t.mock.method(globalThis, "fetch", async () =>
		Response.json({ message: "secondary rate limit" }, { status: 403 }),
	);
	const path = { owner: "author", name: "library" };
	await assert.rejects(getRepository(path, "test", signal), { kind: "rate" });
	fetch.mock.mockImplementationOnce(async () => new Response(null, { status: 403 }));
	await assert.rejects(getRepository(path, "test", signal), { kind: "permission" });
});

test("cria o fork com o destino correto e só confirma o fork com branch disponível", async (t) => {
	const fetch = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 202 }));
	await createFork({ owner: "author", name: "library" }, "test", signal);
	const [url, init] = fetch.mock.calls[0].arguments;
	assert.equal(url, "https://api.github.com/repos/author/library/forks");
	assert.equal(init.method, "POST");
	assert.deepEqual(JSON.parse(init.body), { organization: "llc-community" });
	fetch.mock.mockImplementation(async (url) =>
		url.endsWith("/branches/main") ? new Response(null, { status: 404 }) : Response.json(target),
	);
	assert.deepEqual(await inspectFork("library", source, "test", signal), {
		status: "initializing",
	});
	fetch.mock.mockImplementation(async (url) =>
		url.endsWith("/branches/main") ? Response.json({}) : Response.json(target),
	);
	assert.deepEqual(await inspectFork("library", source, "test", signal), {
		status: "ready",
		url: "https://github.com/llc-community/library",
	});
	fetch.mock.mockImplementation(async () => Response.json({ ...target, parent: { id: 3 } }));
	assert.deepEqual(await inspectFork("library", source, "test", signal), { status: "collision" });
});

test("encontra um fork renomeado da origem na organização", async (t) => {
	const renamed = { ...target, name: "new-name" };
	t.mock.method(globalThis, "fetch", async (url) => {
		if (url.includes("/forks?")) return Response.json([renamed]);
		if (url.endsWith("/branches/main")) return Response.json({});
		assert.ok(url.endsWith("/llc-community/new-name"));
		return Response.json(renamed);
	});
	assert.deepEqual(await findRenamedFork(source, "test", signal), {
		status: "ready",
		url: "https://github.com/llc-community/new-name",
	});
});
