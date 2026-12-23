export interface Config {
  readonly baseUrl: string;
  readonly token: string;
}

const TOKEN_RE = /^td_[A-Za-z0-9_-]{43}$/;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const rawUrl = env.TESTDESK_URL?.trim() ?? "";
  if (rawUrl.length === 0) {
    fail("Set TESTDESK_URL to your testdesk base URL using https (or http on localhost or 127.0.0.1).");
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    fail("Set TESTDESK_URL to a valid https URL (or http on localhost or 127.0.0.1).");
  }

  if (parsed.username !== "" || parsed.password !== "" || parsed.search !== "" || parsed.hash !== "") {
    fail("Set TESTDESK_URL to a base https URL without credentials, query, or fragment.");
  }

  const allowedProtocol =
    parsed.protocol === "https:" || (parsed.protocol === "http:" && LOCAL_HOSTS.has(parsed.hostname));
  if (!allowedProtocol) {
    fail("TESTDESK_URL must use https except for localhost or 127.0.0.1.");
  }

  const rawToken = env.TESTDESK_TOKEN ?? "";
  if (rawToken.length === 0) {
    fail("Set TESTDESK_TOKEN to a testdesk API token starting with td_.");
  }
  if (!TOKEN_RE.test(rawToken)) {
    fail("Set TESTDESK_TOKEN to a valid testdesk API token (td_ followed by 43 base64url characters).");
  }

  const baseUrl = `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`;
  return { baseUrl, token: rawToken };
}
