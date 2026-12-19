const encoder = new TextEncoder();

function fromHex(value: string): Uint8Array<ArrayBuffer> {
	return Uint8Array.from(value.match(/../g) ?? [], (byte) => Number.parseInt(byte, 16));
}

export async function verifyInteraction(
	request: Request,
	publicKey: string,
): Promise<ArrayBuffer | null> {
	const signature = request.headers.get("X-Signature-Ed25519") ?? "";
	const timestamp = request.headers.get("X-Signature-Timestamp") ?? "";
	if (
		!/^[a-f\d]{128}$/i.test(signature) ||
		!/^[a-f\d]{64}$/i.test(publicKey) ||
		!/^\d{10}$/.test(timestamp) ||
		Math.abs(Date.now() - Number(timestamp) * 1000) > 300_000
	) {
		return null;
	}

	const reader = request.body?.getReader();
	if (!reader) return null;
	const timestampBytes = encoder.encode(timestamp);
	const message = new Uint8Array(timestampBytes.length + 32 * 1024);
	message.set(timestampBytes);
	let size = timestampBytes.length;
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			if (size + value.byteLength > message.byteLength) {
				await reader.cancel();
				return null;
			}
			message.set(value, size);
			size += value.byteLength;
		}
		const key = await crypto.subtle.importKey("raw", fromHex(publicKey), "Ed25519", false, [
			"verify",
		]);
		const valid = await crypto.subtle.verify(
			"Ed25519",
			key,
			fromHex(signature),
			message.subarray(0, size),
		);
		return valid ? message.buffer.slice(timestampBytes.length, size) : null;
	} catch {
		return null;
	} finally {
		reader.releaseLock();
	}
}
