# @chalk-ai/client

[![npm version](https://img.shields.io/npm/v/@chalk-ai/client?label=%40chalk-ai%2Fclient&logo=npm)](https://www.npmjs.com/package/@chalk-ai/client)
![CI](https://img.shields.io/github/actions/workflow/status/chalk-ai/chalk-ts/check.yml?branch=main)

TypeScript client for Chalk.

## Installation

```sh
$ yarn add @chalk-ai/client
```

## Call the Chalk API server with ConnectRPC

`@chalk-ai/client/connect` provides a [ConnectRPC](https://connectrpc.com) transport and
generated clients for the services on the Chalk API server, such as teams, environments,
deployments, and sandboxes. Use them to build tools and integrations on the same RPCs that
the Chalk dashboard and CLI call.

### Install

```sh
npm install @chalk-ai/client @connectrpc/connect
```

The examples use ES module imports and top-level `await`, so they need Node.js 18 or later
and an ES module project (`"type": "module"` in `package.json`). Use TypeScript 5.7 or newer
with a module resolution mode that supports package exports.

### Authenticate

The API server accepts a short-lived access token in the `Authorization` header of each
request. You get the token by exchanging the client ID and client secret of a service token.

1. In the Chalk dashboard, go to **Settings > Access tokens** and select **New token**.
2. Name the token and select its permissions. The examples below need `deploy.read` for
   `GetEnv` and `sandbox.read` for `ListSandboxes`. `GetDisplayAgent` needs only a valid token.
3. Copy the **Client ID** and **Secret Key**. The dashboard shows them once.

Set these environment variables where your code runs. They are the same variables that
`ChalkClient` and `ChalkGRPCClient` read.

| Variable                    | Value                                                                       |
| --------------------------- | --------------------------------------------------------------------------- |
| `_CHALK_CLIENT_ID`          | The token's Client ID.                                                      |
| `_CHALK_CLIENT_SECRET`      | The token's Secret Key.                                                     |
| `_CHALK_API_SERVER`         | Your API server URL. Defaults to `https://api.chalk.ai`.                    |
| `_CHALK_ACTIVE_ENVIRONMENT` | The name or ID of the environment to use. Defaults to the token's environment. |

Keep the client secret on a server or in a trusted job. Do not include it in code that runs
in a browser.

`createChalkTransport` has no credential option, so add authentication with an interceptor.
The interceptor in this file exchanges the credentials for an access token with a `POST` to
`/v1/oauth/token`, reuses the token until 60 seconds before it expires, and sets the
`Authorization: Bearer` and `X-Chalk-Env-Id` headers on every RPC. Passing the API server's
URL as `baseUrl` sends each RPC to `<api server>/<package>.<Service>/<Method>`.

```ts
// chalk.ts
import { createChalkTransport } from "@chalk-ai/client/connect";
import type { Interceptor } from "@connectrpc/connect";

const apiServer = process.env._CHALK_API_SERVER ?? "https://api.chalk.ai";
const clientId = process.env._CHALK_CLIENT_ID;
const clientSecret = process.env._CHALK_CLIENT_SECRET;
const environment = process.env._CHALK_ACTIVE_ENVIRONMENT;

if (!clientId || !clientSecret) {
  throw new Error("Set _CHALK_CLIENT_ID and _CHALK_CLIENT_SECRET.");
}

interface Token {
  accessToken: string;
  expiresAt: number;
  primaryEnvironment: string | null;
}

let cached: Token | undefined;

// Exchanges the client ID and secret for a short-lived access token and reuses
// the token until 60 seconds before it expires.
async function getToken(): Promise<Token> {
  if (cached && Date.now() < cached.expiresAt - 60_000) {
    return cached;
  }
  const response = await fetch(`${apiServer}/v1/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: "client_credentials",
    }),
  });
  if (!response.ok) {
    throw new Error(`Token exchange failed with status ${response.status}`);
  }
  const body = await response.json();
  cached = {
    accessToken: body.access_token,
    expiresAt: Date.now() + body.expires_in * 1000,
    primaryEnvironment: body.primary_environment ?? null,
  };
  return cached;
}

// Adds the bearer token and the environment to every RPC.
const authenticate: Interceptor = (next) => async (request) => {
  const token = await getToken();
  request.header.set("Authorization", `Bearer ${token.accessToken}`);
  const env = environment ?? token.primaryEnvironment;
  if (env) {
    request.header.set("X-Chalk-Env-Id", env);
  }
  return next(request);
};

export const transport = createChalkTransport({
  baseUrl: apiServer,
  interceptors: [authenticate],
});
```

The token response includes `access_token`, `expires_in` in seconds, and
`primary_environment`, the ID of the token's environment. The interceptor sends
`primary_environment` when `_CHALK_ACTIVE_ENVIRONMENT` is unset.

### Call a service

Create a client with `createClient` from `@connectrpc/connect`, passing a service definition
and your transport. Each RPC is a method on the client, named in camel case (`GetEnv` is
`getEnv`). A method takes the request message as a plain object and returns the response
message.

Check who you are. `TeamService.GetDisplayAgent` returns the identity that the token
authenticates as, so it works as a first test of your credentials. The `agent` field is a
oneof, so check `agent.agent.case` before you read `agent.agent.value`.

```ts
// whoami.ts
import { createClient } from "@connectrpc/connect";
import { TeamService } from "@chalk-ai/client/connect/chalk/server/v1/team";
import { transport } from "./chalk";

const team = createClient(TeamService, transport);

const { agent } = await team.getDisplayAgent({});
if (agent?.agent.case === "serviceTokenAgent") {
  console.log(`Authenticated as ${agent.agent.value.name}`);
  console.log(`Environment: ${agent.agent.value.environmentName}`);
}
```

Get the current environment. `TeamService.GetEnv` returns the environment that the request
selects, including its ID, name, and active deployment.

```ts
// environment.ts
import { createClient } from "@connectrpc/connect";
import { TeamService } from "@chalk-ai/client/connect/chalk/server/v1/team";
import { transport } from "./chalk";

const team = createClient(TeamService, transport);

const { environment } = await team.getEnv({});
console.log(environment?.id, environment?.name, environment?.activeDeploymentId);
```

List sandboxes. `SandboxService.ListSandboxes` returns one page at a time. Pass each
response's `nextCursor` as the `cursor` of the next request until the response has no cursor.

```ts
// sandboxes.ts
import { createClient } from "@connectrpc/connect";
import { SandboxService } from "@chalk-ai/client/connect/chalk/sandbox/v2/service";
import { transport } from "./chalk";

const sandboxes = createClient(SandboxService, transport);

let cursor = "";
do {
  const page = await sandboxes.listSandboxes({ limit: 50, cursor });
  for (const sandbox of page.sandboxes) {
    console.log(sandbox.id, sandbox.name);
  }
  cursor = page.nextCursor ?? "";
} while (cursor);
```

### Handle errors and set timeouts

A failed RPC throws a `ConnectError`. Its `code` names the failure: `Code.Unauthenticated`
for a missing or expired token, `Code.PermissionDenied` for a token that lacks a permission,
and `Code.NotFound` for a missing resource. The second argument of every method takes call
options such as `timeoutMs` and `signal`.

```ts
// errors.ts
import { createClient, ConnectError, Code } from "@connectrpc/connect";
import { TeamService } from "@chalk-ai/client/connect/chalk/server/v1/team";
import { transport } from "./chalk";

const team = createClient(TeamService, transport);

try {
  await team.getEnv({}, { timeoutMs: 5_000 });
} catch (error) {
  const err = ConnectError.from(error);
  if (err.code === Code.PermissionDenied) {
    console.error("The token lacks permission:", err.rawMessage);
  } else {
    throw err;
  }
}
```

### Find other services

Service modules under `@chalk-ai/client/connect/chalk/` mirror the protobuf package paths.
The import path is `@chalk-ai/client/connect/chalk/` followed by the package path without
the `chalk.` prefix and the name of the file that defines the service. For example,
`chalk.server.v1.TeamService` is in `@chalk-ai/client/connect/chalk/server/v1/team`, and
`chalk.sandbox.v2.SandboxService` is in `@chalk-ai/client/connect/chalk/sandbox/v2/service`.
Each module exports the service definition and the message types that its RPCs use, and your
editor's autocomplete lists the RPCs on a client and the fields of each request.

Each RPC checks one permission, which the service token must include.

## Generate Types

Starting in your Chalk project directory, run:

```sh
$ chalk codegen typescript --out=generated_types.ts
```

## Usage

### Modern JavaScript ES6

```ts
import { ChalkGRPCClient } from "@chalk-ai/client"
// import { ChalkClient } from "@chalk-ai/client";

// Import your generated types (recommended)
import { FeaturesType } from "local/generated_types";

// Alternatively, define features you want to pull using the client
// as an interface with the feature type and feature name.
interface FeaturesType {
  "user.id": string;
  "user.fraud_score": number;
}

const client = new ChalkGRPCClient<FeaturesType>();

const result = await client.query({
  inputs: {
    "user.id": "1",
  },
  outputs: ["user.fraud_score"],
});

// The property `.data` has auto-complete based on the
// list provided in `output` above. So if you try to pull
// a feature that wasn't requested, you will see an error
// in type checking.
console.log(result.data["user.fraud_score"].value);
```

### CommonJS

```ts
var ChalkGRPCClient = require("@chalk-ai/client").ChalkGRPCClient;
// var ChalkClient = require("@chalk-ai/client").ChalkClient; 

interface FeaturesType {
  "user.id": string;
  "user.fraud_score": number;
}

var client = new ChalkGRPCClient<FeaturesType>();

client
  .query({
    inputs: {
      "user.id": "1",
    },
    outputs: ["user.fraud_score"],
  })
  .then((result) => {
    console.log(result.data["user.fraud_score"].value);
  });
```

## Constructor options (gRPC)

See [the HTTP Options](#constructor-options-legacy) if you are using the HTTP Client, but we encourage
reading the [migration guide](#migrating-to-the-grpc-client).

```ts
import { ChalkGRPCClient } from "@chalk-ai/client"

const options: ChalkGRPCClientOpts = {/* ... */ };
const chalkClient = new ChalkGRPCClient(options);

export interface ChalkGRPCClientOpts {
  /**
   * Your Chalk Client ID. This value will be read from the _CHALK_CLIENT_ID environment variable if not set explicitly.
   *
   * If not specified and unset by your environment, an error will be thrown on client creation
   */
  clientId?: string;

  /**
   * Your Chalk Client Secret. This value will be read from the _CHALK_CLIENT_SECRET environment variable if not set explicitly.
   *
   * If not specified and unset by your environment, an error will be thrown on client creation
   */
  clientSecret?: string;

  /**
   * The URL of your chalk API server. Defaults to https://api.chalk.ai
   */
  apiServer?: string;

  /**
   * The environment that your client will run against. This value will be read from the _CHALK_ACTIVE_ENVIRONMENT environment variable if not set explicitly.
   *
   * If not specified and unset by your environment, an error will be thrown on client creation
   */
  activeEnvironment?: string;

  /**
   * A custom fetch client that will replace the fetch polyfill used by default. Used by both the HTTP and gRPC
   * clients - the HTTP client for all calls, and the gRPC client for fetching credentials from the API server.
   *
   * If not provided, the client will use the default fetch polyfill (native fetch with node-fetch as a fallback).
   */
  fetch?: CustomFetchClient;

  /**
   * A custom fetch headers object that will replace the fetch Headers polyfill used by default. This is primarily for use
   * with a custom fetch client, and is not the preferred way to add additional headers to requests.
   *
   * If not provided, the client will use the default fetch Headers polyfill (native fetch with node-fetch as a fallback).
   */
  fetchHeaders?: typeof Headers;

  /**
   * The format to use for date-type data.
   *
   * Defaults to "ISO_8601" (in UTC), also supports "EPOCH_MILLIS" as number of milliseconds since epoch
   */
  timestampFormat?: TimestampFormat.ISO_8601 | TimestampFormat.EPOCH_MILLIS;

  /**
   * By default, the client will try to directly connect to the query client using the metadata provided during
   * credentials exchange, which returns a mapping between environment and query server. If this option is
   * truthy, the client will skip this step.
   *
   * The queryServer option will take precedence over this option (i.e. this option is essentially useless).
   * *
   * Defaults to false.
   */
  skipQueryServerFromCredentialExchange?: boolean;

  /**
   * Passed to the internal grpc client upon initialization. Under the hood, Chalk uses the @grpc/grpc-js library
   * and this allows users finer control of their gRPC usage.
   *
   * See https://grpc.github.io/grpc/node/grpc.Client.html for more information on what is supported here.
   */
  grpcClientOptions?: Partial<ClientOptions>;
}
```

## Migrating to the gRPC Client

While Chalk supports both an HTTP Client and a gRPC Client for interfacing with Chalk, we heavily encourage users to use 
the gRPC Client for better performance, as this targets a more performant gRPC Query Server. After setting up a gRPC 
Query Server in your Chalk Environment, changing to the gRPC Client can be done in a few steps:

- Use the import `ChalkGRPCClient` instead of `ChalkClient`
- Check to see if any of the following initialization options need to be changed:
  - The option `useQueryServerFromCredentialExchange` has been changed to `skipQueryServerFromCredentialExchange` 
    and *negated* to better reflect the default behavior for the gRPC Query Server.
  - Check your Chalk Environment for any custom routing rules. If you are not sure, reach out to Chalk support for help here.
    - If your previous SDK client explicitly sets the `engine-type: engine` header on requests, this will need to be changed 
      to `engine-grpc` (or omitted, the gRPC client will automatically set this header but respects all overrides).
    - It is most likely not necessary to change a provided `QueryServer` as most routing is done via SDK-set headers, but 
      depending on your setup this may need to be directly specified if using a non-standard port - the gRPC query server listens
      on port `443` by default.
  - It is **not** necessary to remove the `fetch` or `fetchHeaders` as these are still used during some HTTP routines
    such as fetching credentials.

After these initialization changes are made, no changes to actual calls should be necessary - the gRPC Client uses the
same function signatures.

At this moment, only `query()`, `queryBulk()`, and `multiQuery()` are supported - if your usage requires one of the other 
functions (`whoami()`, `triggerResolverRun()`, `uploadSingle()`, `getRunStatus()`), the legacy `ChalkClient` should be used
(but ideally only for these four calls - we still strongly recommend partially migrating the query calls to the gRPC Client).



### Supported environment variables

| Variable                                | Kind         | Description                                                                                                                                      |
| --------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `process.env._CHALK_CLIENT_ID`          | **Required** | Your Chalk client ID. You must specify this environment variable or pass an explicit `clientId` value when constructing your ChalkClient         |
| `process.env._CHALK_CLIENT_SECRET`      | **Required** | Your Chalk client secret. You must specify this environment variable or pass an explicit `clientSecret` value when constructing your ChalkClient |
| `process.env._CHALK_ACTIVE_ENVIRONMENT` | Optional     | The environment that your client should connect to. If not specified, the client will query your project's default environment                   |
| `process.env._CHALK_API_SERVER`         | Optional     | The API server that the client will communicate with. This defaults to https://api.chalk.ai which should be sufficient for most consumers        |

You can find relevant variables to use with your Chalk Client by
running `chalk config` with the Chalk command line tool.

```sh
$ chalk config

Path:          ~~~
Name:          Organization Token
Client Id:     <client-id>
Client Secret: <client-secret>
Environment:   <active-environment>
API Server:    https://api.chalk.ai
Valid Until:   2023-11-10T06:11:17.516000
```

## Constructor options (Legacy)

```ts
import { ChalkCLient } from "@chalk-ai/client"

const options: ChalkClientOpts = {/* ... */};
const chalkClient = new ChalkClient(opts);

export interface ChalkClientOpts {
  /**
   * Your Chalk Client ID. This value will be read from the _CHALK_CLIENT_ID environment variable if not set explicitly.
   *
   * If not specified and unset by your environment, an error will be thrown on client creation
   */
  clientId?: string;

  /**
   * Your Chalk Client Secret. This value will be read from the _CHALK_CLIENT_SECRET environment variable if not set explicitly.
   *
   * If not specified and unset by your environment, an error will be thrown on client creation
   */
  clientSecret?: string;

  /**
   * The URL of your chalk API server. Defaults to https://api.chalk.ai
   */
  apiServer?: string;

  /**
   * The environment that your client will run against. This value will be read from the _CHALK_ACTIVE_ENVIRONMENT environment variable if not set explicitly.
   *
   * If not specified and unset by your environment, an error will be thrown on client creation
   */
  activeEnvironment?: string;

  /**
   * A custom fetch client that will replace the fetch polyfill used by default.
   *
   * If not provided, the client will use the default fetch polyfill (native fetch with node-fetch as a fallback).
   */
  fetch?: CustomFetchClient;

  /**
   * A custom fetch headers object that will replace the fetch Headers polyfill used by default.
   *
   * If not provided, the client will use the default fetch Headers polyfill (native fetch with node-fetch as a fallback).
   */
  fetchHeaders?: typeof Headers;

  /**
   * The format to use for date-type data.
   *
   * Defaults to "ISO_8601" (in UTC), also supports "EPOCH_MILLIS" as number of milliseconds since epoch
   */
  timestampFormat?: TimestampFormat.ISO_8601 | TimestampFormat.EPOCH_MILLIS;

  /**
   * If true, will try to directly connect to the query client using the metadata provided during
   * credentials exchange, which returns a mapping between environment and query server.
   *
   * The queryServer option will take precedence over this option (i.e. this option is essentially useless).
   *
   * Defaults to false, the legacy behavior of this client. This will change at the next major release.
   */
  useQueryServerFromCredentialExchange?: boolean;
}
```


