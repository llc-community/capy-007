import { handleInteraction } from "./discord/interactions.ts";
import type { Environment } from "./environment.ts";

export default {
	fetch(request, env, ctx) {
		if (new URL(request.url).pathname !== "/interactions") {
			return new Response(null, { status: 404 });
		}
		if (request.method !== "POST") {
			return new Response(null, { status: 405, headers: { Allow: "POST" } });
		}
		return handleInteraction(request, env, ctx);
	},
} satisfies ExportedHandler<Environment>;
