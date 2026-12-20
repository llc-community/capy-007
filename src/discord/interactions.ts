import {
  admitSubmission,
  finishFork,
  getSubmission,
  reserveFork,
} from "../database/repositories.ts";
import type { Environment } from "../environment.ts";
import { installationToken } from "../github/authentication.ts";
import { createFork, findRenamedFork, inspectFork, pollFork } from "../github/forks.ts";
import {
  destination,
  getRepository,
  GitHubError,
  githubRequest,
  parseRepositoryUrl,
  repoPath,
  validateRepository,
  webUrl,
} from "../github/repositories.ts";
import type { RepositoryPath } from "../github/repositories.ts";
import { addCommand, linkCommand, discordApi } from "./commands.ts";
import { verifyInteraction } from "./verification.ts";

const messages = {
  invalid: "Informe uma URL de repositório no formato https://github.com/autor/repositorio.",
  not_found: "O GitHub não encontrou esse repositório ou não permite que o bot o veja.",
  private: "A biblioteca aceita somente repositórios públicos.",
  archived: "Esse repositório está arquivado.",
  collision: "Já existe um repositório com esse nome na organização.",
  permission:
    "O GitHub negou a operação. Peça à equipe para verificar a instalação e as permissões do App.",
  rate: "O GitHub atingiu o limite de requisições. Tente novamente mais tarde.",
  limited: "Você pode fazer até 3 envios por minuto. Aguarde e tente novamente.",
  upstream: "Não foi possível criar ou verificar o fork no GitHub. Tente novamente mais tarde.",
  processing:
    "O fork ainda está sendo processado. Use /add com a mesma URL mais tarde para verificar.",
  unavailable: "A biblioteca está temporariamente indisponível. Tente novamente mais tarde.",
};

interface Interaction {
  type?: number;
  id?: string;
  application_id?: string;
  guild_id?: string;
  token?: string;
  member?: { user?: { id?: string } };
  data?: {
    name?: string;
    type?: number;
    options?: { name: string; type: number; value: unknown }[];
  };
}

function reply(content: string) {
  return Response.json({ type: 4, data: { content, flags: 64, allowed_mentions: { parse: [] } } });
}

function catalogued(url: string) {
  return `Repositório já catalogado: <${url}>`;
}

async function appendLink(env: Environment, input: string): Promise<string> {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return "Informe um link válido começando com https:// ou http://.";
  }
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password)
    return "Informe um link válido começando com https:// ou http://.";
  const signal = AbortSignal.timeout(12_000);
  const repository = { owner: destination, name: "links" };
  const path = `${repoPath(repository)}/contents/links.md`;
  let token = await installationToken(env, signal);
  let current = await githubRequest(path, token, signal);
  if (current.status === 401 || current.status === 403) {
    await current.body?.cancel();
    token = await installationToken(env, signal, true);
    current = await githubRequest(path, token, signal);
  }
  let text = "# Links da comunidade\n";
  let sha: string | undefined;
  if (current.ok) {
    const file = (await current.json()) as { content?: string; encoding?: string; sha?: string };
    if (file.encoding !== "base64" || !file.content || !file.sha)
      return "Não consegui ler links.md no GitHub.";
    text = atob(file.content.replace(/\n/g, ""));
    sha = file.sha;
  } else if (current.status !== 404) {
    const detail = await current.text();
    console.error({
      event: "link_file_read_failed",
      status: current.status,
      detail: detail.slice(0, 500),
    });
    return current.status === 403
      ? "O GitHub App não tem permissão para ler links.md. Confirme Contents: Read and write e aprove as permissões da instalação."
      : "Não consegui acessar o repositório de links no GitHub. Confirme que llc-community/links existe e está incluído na instalação do GitHub App.";
  }
  if (text.split(/\r?\n/).some((line) => line.includes(url.href)))
    return `Esse link já está na lista. Veja o repositório em <${webUrl(repository)}>.`;
  const content = `${text.trimEnd()}\n- ${url.href}\n`;
  const payload = {
    message: `Adiciona link ${url.hostname}`,
    content: btoa(unescape(encodeURIComponent(content))),
    ...(sha ? { sha } : {}),
    branch: "main",
  };
  let saved = await githubRequest(path, token, signal, payload, "PUT");
  if (saved.status === 401 || saved.status === 403) {
    await saved.body?.cancel();
    token = await installationToken(env, signal, true);
    saved = await githubRequest(path, token, signal, payload, "PUT");
  }
  if (!saved.ok)
    return "Não consegui salvar o link. Verifique a permissão Contents: Read and write do GitHub App.";
  return `Link adicionado à lista. Veja o repositório em <${webUrl(repository)}>.`;
}

async function submit(
  env: Environment,
  path: RepositoryPath | null,
  user: string,
  interaction: string,
): Promise<string | null> {
  const signal = AbortSignal.timeout(19_000);
  const admitted = await admitSubmission(env.DB, interaction, user);
  if (admitted === "replay") return null;
  if (admitted === "limited") return messages.limited;
  if (!path) return messages.invalid;

  const db = env.DB.withSession("first-primary");
  const token = await installationToken(env, signal);
  const source = await getRepository(path, token, signal, true);
  const validation = validateRepository(source);
  if (!source || validation !== "valid")
    return messages[validation === "valid" ? "not_found" : validation];
  const owner = source.owner.login;
  if (owner.toLowerCase() === destination) return catalogued(webUrl({ owner, name: source.name }));

  const name = source.name;
  const prior = await getSubmission(db, source.id);
  if (prior?.fork_url) return catalogued(prior.fork_url);
  if (prior?.fork_status === "processing") {
    const named = await inspectFork(prior.destination_name, source, token, signal);
    const state = named.status === "missing" ? await findRenamedFork(source, token, signal) : named;
    if (state.status !== "ready")
      return state.status === "collision" ? messages.collision : messages.processing;
    await finishFork(db, source.id, state.url);
    return catalogued(state.url);
  }

  if (!(await reserveFork(db, source, user))) {
    const existing = await getSubmission(db, source.id);
    if (existing?.fork_url) return catalogued(existing.fork_url);
    return existing?.fork_status === "processing" ? messages.processing : messages.collision;
  }

  let existing: Awaited<ReturnType<typeof inspectFork>>;
  try {
    existing = await inspectFork(name, source, token, signal);
  } catch (error) {
    // No write to GitHub has been attempted.
    await finishFork(db, source.id, null);
    throw error;
  }
  if (existing.status === "ready") {
    await finishFork(db, source.id, existing.url);
    return catalogued(existing.url);
  }
  if (existing.status === "collision") {
    await finishFork(db, source.id, null);
    return messages.collision;
  }

  if (existing.status === "missing") {
    try {
      await createFork({ owner, name }, token, signal);
    } catch (error) {
      // A timeout or 5xx leaves the POST outcome unknown. Keep the reservation.
      if (!(error instanceof GitHubError) || !error.status || error.status >= 500) {
        return messages.processing;
      }
      // GitHub can reject a fork if a concurrent external operation already created it.
      if (error.status === 422) {
        const named = await inspectFork(name, source, token, signal);
        const found =
          named.status === "missing" ? await findRenamedFork(source, token, signal) : named;
        if (found.status === "ready") {
          await finishFork(db, source.id, found.url);
          return catalogued(found.url);
        }
        if (found.status === "initializing") return messages.processing;
        if (found.status === "collision") {
          await finishFork(db, source.id, null);
          return messages.collision;
        }
      }
      if ([400, 401, 403, 404, 405, 422, 429].includes(error.status)) {
        await finishFork(db, source.id, null);
        if (error.status === 404) throw new GitHubError("permission", 404);
        throw error;
      }
      return messages.processing;
    }
  }

  try {
    const result = await pollFork(name, source, token, signal);
    if (result.status === "ready") {
      await finishFork(db, source.id, result.url);
      return existing.status === "initializing"
        ? catalogued(result.url)
        : `Fork confirmado: <${result.url}>`;
    }
    return result.status === "collision" ? messages.collision : messages.processing;
  } catch (error) {
    if (error instanceof GitHubError && error.kind !== "upstream") throw error;
    return messages.processing;
  }
}

async function complete(
  env: Environment,
  token: string,
  interaction: string,
  user: string,
  input: string,
) {
  let content: string | null;
  try {
    content = await submit(env, parseRepositoryUrl(input), user, interaction);
  } catch (error) {
    const kind = error instanceof GitHubError ? error.kind : "unavailable";
    console.error({ event: "submission_failed", kind });
    content = messages[kind];
  }
  if (content === null) return;
  try {
    const response = await fetch(
      `${discordApi}/webhooks/${env.DISCORD_APPLICATION_ID}/${token}/messages/@original`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
        redirect: "manual",
        signal: AbortSignal.timeout(3500),
      },
    );
    if (!response.ok) console.error({ event: "discord_edit_failed", status: response.status });
    await response.body?.cancel();
  } catch {
    console.error({ event: "discord_edit_failed" });
  }
}

export async function handleInteraction(request: Request, env: Environment, ctx: ExecutionContext) {
  const raw = await verifyInteraction(request, env.DISCORD_PUBLIC_KEY);
  if (!raw) return new Response(null, { status: 401 });
  let interaction: Interaction;
  try {
    interaction = JSON.parse(
      new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(raw),
    ) as Interaction;
  } catch {
    return new Response(null, { status: 400 });
  }
  if (!interaction || typeof interaction !== "object") return new Response(null, { status: 400 });
  if (interaction.type === 1) return Response.json({ type: 1 });
  if (interaction.application_id !== env.DISCORD_APPLICATION_ID)
    return new Response(null, { status: 403 });
  if (interaction.guild_id !== env.DISCORD_GUILD_ID)
    return reply("Use /add ou /link no servidor da comunidade.");
  const { data, id, token } = interaction;
  const user = interaction.member?.user?.id;
  const option = data?.options?.[0];
  const url = option?.value;
  if (
    interaction.type !== 2 ||
    data?.type !== 1 ||
    (data.name !== addCommand.name && data.name !== linkCommand.name) ||
    typeof id !== "string" ||
    !/^\d{17,20}$/.test(id) ||
    typeof user !== "string" ||
    !/^\d{17,20}$/.test(user) ||
    typeof token !== "string" ||
    !/^[\w.-]{1,512}$/.test(token) ||
    data.options?.length !== 1 ||
    option?.name !== "url" ||
    option.type !== 3 ||
    typeof url !== "string"
  )
    return new Response(null, { status: 400 });

  if (data.name === linkCommand.name) {
    ctx.waitUntil(
      (async () => {
        let content: string;
        try {
          content = await appendLink(env, url);
        } catch {
          content = messages.unavailable;
        }
        await fetch(
          `${discordApi}/webhooks/${env.DISCORD_APPLICATION_ID}/${token}/messages/@original`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
            signal: AbortSignal.timeout(3500),
          },
        );
      })(),
    );
  } else ctx.waitUntil(complete(env, token, id, user, url));
  return Response.json({ type: 5, data: { flags: 64 } });
}
