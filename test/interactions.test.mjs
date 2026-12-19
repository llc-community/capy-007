import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import worker from "../src/index.ts";

const key = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
const publicKey = Buffer.from(await crypto.subtle.exportKey("raw", key.publicKey)).toString("hex");
const appId = "111111111111111111";
const guildId = "222222222222222222";
const env = {
	DISCORD_PUBLIC_KEY: publicKey,
	DISCORD_APPLICATION_ID: appId,
	DISCORD_GUILD_ID: guildId,
};

async function signed(body, { age = 0, altered = body } = {}) {
	const timestamp = String(Math.floor(Date.now() / 1000) - age);
	const signature = await crypto.subtle.sign(
		"Ed25519",
		key.privateKey,
		Buffer.from(timestamp + body),
	);
	return new Request("https://worker.example/interactions", {
		method: "POST",
		headers: {
			"X-Signature-Ed25519": Buffer.from(signature).toString("hex"),
			"X-Signature-Timestamp": timestamp,
		},
		body: altered,
	});
}

function database(t) {
	const sqlite = new DatabaseSync(":memory:");
	t.after(() => sqlite.close());
	sqlite.exec(readFileSync(new URL("../migrations/0001_library.sql", import.meta.url), "utf8"));
	const db = {
		prepare(sql) {
			const statement = sqlite.prepare(sql);
			return {
				bind: (...args) => ({
					all: () => ({ results: statement.all(...args) }),
					first: () => statement.get(...args) ?? null,
					run: () => statement.run(...args),
				}),
			};
		},
		async batch(statements) {
			sqlite.exec("BEGIN");
			try {
				const results = statements.map((statement) => statement.all());
				sqlite.exec("COMMIT");
				return results;
			} catch (error) {
				sqlite.exec("ROLLBACK");
				throw error;
			}
		},
		withSession() {
			return db;
		},
	};
	return { db, sqlite };
}

test("responde PONG apenas com assinatura válida e recente sobre o corpo bruto", async () => {
	const body = '{ "type": 1 }';
	assert.deepEqual(await (await worker.fetch(await signed(body), env, {})).json(), { type: 1 });
	for (const bad of [
		await signed(body, { altered: '{"type":1}' }),
		await signed(body, { age: 301 }),
		new Request("https://worker.example/interactions", { method: "POST", body }),
	])
		assert.equal((await worker.fetch(bad, env, {})).status, 401);
});

test("rejeita outro servidor antes de tocar o banco de dados", async () => {
	const body = JSON.stringify({ type: 2, application_id: appId, guild_id: "333333333333333333" });
	const response = await worker.fetch(await signed(body), env, {});
	assert.match((await response.json()).data.content, /servidor da comunidade/);
});

test("confirma um único fork para envios concorrentes e limita os envios por usuário", async (t) => {
	const { db, sqlite } = database(t);
	const rsa = await crypto.subtle.generateKey(
		{
			name: "RSASSA-PKCS1-v1_5",
			modulusLength: 2048,
			publicExponent: new Uint8Array([1, 0, 1]),
			hash: "SHA-256",
		},
		true,
		["sign", "verify"],
	);
	const pem = Buffer.from(await crypto.subtle.exportKey("pkcs8", rsa.privateKey)).toString(
		"base64",
	);
	const configuration = {
		...env,
		DB: db,
		GITHUB_APP_ID: "123",
		GITHUB_INSTALLATION_ID: "456",
		GITHUB_PRIVATE_KEY: `-----BEGIN PRIVATE KEY-----\n${pem}\n-----END PRIVATE KEY-----`,
	};
	const source = {
		id: 1,
		name: "library",
		owner: { login: "author" },
		visibility: "public",
		private: false,
		archived: false,
	};
	const edits = [];
	let posts = 0;
	let branchRequests = 0;
	t.mock.method(globalThis, "fetch", async (url, options) => {
		if (url.endsWith("/app/installations/456"))
			return Response.json({
				account: { login: "llc-community" },
				target_type: "Organization",
				repository_selection: "all",
				permissions: { administration: "write", contents: "read" },
			});
		if (url.endsWith("/access_tokens"))
			return Response.json({
				token: "mock-token",
				expires_at: new Date(Date.now() + 3600000).toISOString(),
			});
		if (url.endsWith("/repos/author/library")) return Response.json(source);
		if (url.endsWith("/repos/llc-community/library")) {
			return posts === 0
				? new Response(null, { status: 404 })
				: Response.json({
						...source,
						id: 2,
						owner: { login: "llc-community" },
						fork: true,
						parent: { id: 1 },
						default_branch: "main",
					});
		}
		if (url.endsWith("/repos/author/library/forks")) {
			posts++;
			return new Response(null, { status: 202 });
		}
		if (url.endsWith("/branches/main")) {
			branchRequests++;
			return branchRequests === 1 ? new Response(null, { status: 404 }) : Response.json({});
		}
		if (url.endsWith("/messages/@original")) {
			edits.push(JSON.parse(options.body).content);
			return Response.json({});
		}
		assert.fail(`Unexpected request to ${url}`);
	});

	async function invoke(number) {
		const request = await signed(
			JSON.stringify({
				type: 2,
				application_id: appId,
				guild_id: guildId,
				id: `50000000000000000${number}`,
				token: `test-token-${number}`,
				member: { user: { id: "444444444444444444" } },
				data: {
					name: "add",
					type: 1,
					options: [{ name: "url", type: 3, value: "https://github.com/author/library" }],
				},
			}),
		);
		let work;
		const response = await worker.fetch(request, configuration, {
			waitUntil(promise) {
				work = promise;
			},
		});
		assert.deepEqual(await response.json(), { type: 5, data: { flags: 64 } });
		await work;
	}

	await Promise.all([invoke(1), invoke(2)]);
	assert.equal(posts, 1);
	assert.ok(branchRequests >= 2);
	assert.ok(edits.some((message) => message.includes("Fork confirmado")));
	assert.equal(sqlite.prepare("SELECT fork_status FROM repositories").get().fork_status, "ready");
	await invoke(1);
	assert.equal(edits.length, 2);
	await invoke(3);
	assert.match(edits[2], /já catalogado/);
	await invoke(4);
	assert.match(edits[3], /3 envios por minuto/);
	assert.equal(posts, 1);
});
