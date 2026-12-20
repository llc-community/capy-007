import type { Environment } from "../environment.ts";
import { importPKCS8, SignJWT } from "jose";
import { destination, githubError, GitHubError, githubRequest } from "./repositories.ts";

type GitHubSecrets = Pick<
  Environment,
  "GITHUB_APP_ID" | "GITHUB_PRIVATE_KEY" | "GITHUB_INSTALLATION_ID"
>;

let cached: { app: string; installation: string; token: string; expires: number } | undefined;

export async function installationToken(
  env: GitHubSecrets,
  signal: AbortSignal,
  refresh = false,
): Promise<string> {
  const app = env.GITHUB_APP_ID;
  const installation = env.GITHUB_INSTALLATION_ID;
  if (
    !refresh &&
    cached?.app === app &&
    cached.installation === installation &&
    cached.expires > Date.now() + 60_000
  ) {
    return cached.token;
  }
  if (!/^\d+$/.test(app) || !/^\d+$/.test(installation)) throw new GitHubError("permission");

  const key = await importPKCS8(env.GITHUB_PRIVATE_KEY.replace(/\\n/g, "\n").trim(), "RS256");
  const now = Math.floor(Date.now() / 1000);
  const jwt = await new SignJWT({})
    .setProtectedHeader({ alg: "RS256" })
    .setIssuer(app)
    .setIssuedAt(now - 60)
    .setExpirationTime(now + 540)
    .sign(key);

  const path = `/app/installations/${installation}`;
  const response = await githubRequest(path, jwt, signal);
  if (response.status === 404) throw new GitHubError("permission", 404);
  if (!response.ok) throw await githubError(response);
  const details = await response.json<{
    account?: { login: string };
    target_type: string;
    repository_selection: string;
    permissions?: { administration?: string; contents?: string };
  }>();
  if (
    details.account?.login.toLowerCase() !== destination ||
    details.target_type !== "Organization" ||
    details.repository_selection !== "all" ||
    details.permissions?.administration !== "write" ||
    !["read", "write"].includes(details.permissions.contents ?? "")
  ) {
    throw new GitHubError("permission");
  }

  const issued = await githubRequest(`${path}/access_tokens`, jwt, signal, {
    permissions: { administration: "write", contents: "write" },
  });
  if (!issued.ok) throw await githubError(issued);
  const { token, expires_at } = await issued.json<{ token: string; expires_at: string }>();
  const expires = Date.parse(expires_at);
  if (!token || !Number.isFinite(expires) || expires <= Date.now())
    throw new GitHubError("upstream");
  cached = { app, installation, token, expires };
  return token;
}
