import { SELF } from "cloudflare:test";
import { expect, it } from "vite-plus/test";

it("rejects unsigned Discord requests in the Workers runtime", async () => {
	const response = await SELF.fetch("https://example.com/interactions", {
		method: "POST",
		body: '{"type":1}',
	});
	expect(response.status).toBe(401);
});
