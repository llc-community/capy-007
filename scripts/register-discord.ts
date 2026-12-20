import { addCommand, linkCommand, discordApi } from "../src/discord/commands.ts";

const { DISCORD_APPLICATION_ID, DISCORD_GUILD_ID, DISCORD_BOT_TOKEN } = process.env;

async function register() {
	if (
		!DISCORD_APPLICATION_ID ||
		!/^\d{17,20}$/.test(DISCORD_APPLICATION_ID) ||
		!DISCORD_GUILD_ID ||
		!/^\d{17,20}$/.test(DISCORD_GUILD_ID) ||
		!DISCORD_BOT_TOKEN
	) {
		throw new Error("Preencha DISCORD_APPLICATION_ID, DISCORD_GUILD_ID e DISCORD_BOT_TOKEN.");
	}
	const endpoint = `${discordApi}/applications/${DISCORD_APPLICATION_ID}/guilds/${DISCORD_GUILD_ID}/commands`;
	const response = await fetch(endpoint, {
		method: "PUT",
		headers: {
			Authorization: `Bot ${DISCORD_BOT_TOKEN}`,
			"Content-Type": "application/json",
		},
		body: JSON.stringify([addCommand, linkCommand]),
		redirect: "error",
		signal: AbortSignal.timeout(10_000),
	});
	if (!response.ok) {
		const detail = await response.text();
		throw new Error(`O Discord recusou o registro (HTTP ${response.status}): ${detail.slice(0, 1200)}`);
	}
	await response.body?.cancel();
	console.log("/add e /link registrados no servidor configurado.");
}

try {
	await register();
} catch (error) {
	console.error(
		error instanceof Error && !(error instanceof TypeError)
			? error.message
			: "Falha na comunicação com o Discord.",
	);
	process.exitCode = 1;
}
