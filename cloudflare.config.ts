import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "cap-007",
		compatibilityDate: "2026-11-27",
		entrypoint,
		observability: { enabled: true, logs: { invocationLogs: false }, traces: { enabled: false } },
		env: {
			DB: bindings.d1({ name: "community-library", id: "19a07fbc-86af-4572-adc1-b6a67bad40ca" }),
			DISCORD_PUBLIC_KEY: bindings.secret(),
			DISCORD_APPLICATION_ID: bindings.secret(),
			DISCORD_GUILD_ID: bindings.secret(),
			GITHUB_APP_ID: bindings.secret(),
			GITHUB_PRIVATE_KEY: bindings.secret(),
			GITHUB_INSTALLATION_ID: bindings.secret(),
		},
	},
});
