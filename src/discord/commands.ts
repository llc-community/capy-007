export const discordApi = "https://discord.com/api/v10";

export const addCommand = {
	type: 1,
	name: "add",
	description: "Adiciona um repositório público do GitHub à biblioteca da comunidade.",
	options: [
		{
			type: 3,
			name: "url",
			description: "URL de um repositório público do GitHub",
			required: true,
			max_length: 256,
		},
	],
} as const;

export const linkCommand = {
	type: 1,
	name: "link",
	description: "Adiciona um link à lista da comunidade.",
	options: [{ type: 3, name: "url", description: "Link para adicionar", required: true, max_length: 2048 }],
} as const;
