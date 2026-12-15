import { resolveUrl } from "./url.js";

/** Where scaling-group-web-server serves the deployment context. */
export const DEFAULT_CONTEXT_PATH = "/api/chalk-context";

/**
 * The deployment that serves this website. These are identifiers, not
 * credentials. Some RPC requests have project or environment ID fields; fill
 * them from here, since the server does not rewrite request bodies.
 */
export interface ChalkDeploymentContext {
  projectId: string;
  environmentId: string;
  teamId: string;
  /** Pass as `baseUrl` to `createChalkTransport`. */
  rpcBasePath: string;
}

export interface ChalkDeploymentContextOptions {
  /** Context URL. Defaults to "/api/chalk-context" on the page's own origin. */
  url?: string;
  /** Origin that a relative `url` is resolved against outside a browser. */
  origin?: string;
  fetch?: typeof globalThis.fetch;
  signal?: AbortSignal;
}

const FIELDS = ["projectId", "environmentId", "teamId", "rpcBasePath"] as const;

/** Fetches the deployment context from scaling-group-web-server. */
export async function getChalkDeploymentContext(
  options: ChalkDeploymentContextOptions = {},
): Promise<ChalkDeploymentContext> {
  const path = options.url ?? DEFAULT_CONTEXT_PATH;
  const url = resolveUrl(path, options.origin, "getChalkDeploymentContext");
  const response = await (options.fetch ?? globalThis.fetch)(url, {
    headers: { Accept: "application/json" },
    signal: options.signal,
  });
  const hint = "Serve this page from scaling-group-web-server, then load it again.";
  if (!response.ok) {
    throw new Error(
      `Couldn't load the Chalk deployment context from ${path} (HTTP ${response.status}). ${hint}`,
    );
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = undefined;
  }
  const record = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
  const context = {} as ChalkDeploymentContext;
  for (const field of FIELDS) {
    const value = record[field];
    if (typeof value !== "string" || value === "") {
      throw new Error(
        `The response from ${path} isn't a Chalk deployment context: "${field}" is missing. ${hint}`,
      );
    }
    context[field] = value;
  }
  return context;
}
