import type { Transport } from "@connectrpc/connect";
import { createConnectTransport } from "@connectrpc/connect-web";

import { resolveUrl } from "./url.js";

type ConnectTransportOptions = Parameters<typeof createConnectTransport>[0];

/** Where scaling-group-web-server mounts the Chalk RPC proxy. */
export const DEFAULT_RPC_BASE_PATH = "/api/chalk";

/**
 * Every option of ConnectRPC's browser transport is accepted (interceptors,
 * `fetch`, `defaultTimeoutMs`, ...). There is deliberately no credential
 * option: the server authenticates each request with the scaling group's
 * Chalk identity, so the browser never holds a token.
 */
export interface ChalkTransportOptions extends Omit<ConnectTransportOptions, "baseUrl"> {
  /**
   * RPC base URL. Defaults to "/api/chalk" on the page's own origin, or use
   * `rpcBasePath` from {@link getChalkDeploymentContext}.
   */
  baseUrl?: string;
  /** Origin that a relative `baseUrl` is resolved against outside a browser. */
  origin?: string;
}

/**
 * Creates a Connect transport that sends RPCs to the website's own origin,
 * where scaling-group-web-server forwards them to Chalk.
 *
 * Use it with `createClient` from `@connectrpc/connect` and a service from
 * `@chalk-ai/client/connect/chalk/...`. Abort signals, timeouts, and headers are the
 * ordinary per-call options of the Connect client.
 */
export function createChalkTransport(options: ChalkTransportOptions = {}): Transport {
  const { baseUrl = DEFAULT_RPC_BASE_PATH, origin, ...connectOptions } = options;
  return createConnectTransport({
    useBinaryFormat: true,
    ...connectOptions,
    baseUrl: resolveUrl(baseUrl, origin, "createChalkTransport").replace(/\/+$/, ""),
  });
}
