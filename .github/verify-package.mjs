import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { build } from "esbuild";

if (process.argv.includes("--ci-only") && process.env.GITHUB_ACTIONS !== "true") {
  process.exit(0);
}

const require = createRequire(import.meta.url);
const consumer = mkdtempSync(join(tmpdir(), "chalk-ts-consumer-"));
const run = (command, args) => execFileSync(command, args, { cwd: consumer, stdio: "inherit" });

try {
  const [packed] = JSON.parse(
    execFileSync("npm", ["pack", "--json", "--pack-destination", consumer], { encoding: "utf8" }),
  );
  writeFileSync(join(consumer, "package.json"), '{"private":true,"type":"module"}\n');
  run("npm", ["install", "--ignore-scripts", "--no-audit", "--no-fund", join(consumer, packed.filename)]);

  const entry = join(consumer, "connect.mts");
  writeFileSync(entry, `
import { createClient } from "@connectrpc/connect";
import { createChalkTransport, getChalkDeploymentContext } from "@chalk-ai/client/connect";
import { DirectVmService, VirtualMachineStatus } from "@chalk-ai/client/connect/chalk/directvm/v1/service";
import { ChartsService } from "@chalk-ai/client/connect/chalk/server/v1/chart";

export async function launchVirtualMachine(requestId: string) {
  const client = createClient(DirectVmService, createChalkTransport());
  const { virtualMachine } = await client.launchVirtualMachine({
    requestId,
    spec: { nodeId: "node", hostname: "vm", image: "image", sshPublicKeys: ["key"], gpuCount: 0 },
  });
  return virtualMachine?.status === VirtualMachineStatus.PROVISIONING;
}

export async function loadCharts() {
  const context = await getChalkDeploymentContext();
  const client = createClient(ChartsService, createChalkTransport({ baseUrl: context.rpcBasePath }));
  return client.getChartSnapshot({ clusterId: "cluster" });
}
`);
  for (const [module, resolution] of [["NodeNext", "NodeNext"], ["ESNext", "Bundler"]]) {
    run(process.execPath, [require.resolve("typescript/bin/tsc"), "--strict", "--noEmit",
      "--target", "ES2022", "--module", module, "--moduleResolution", resolution, entry]);
  }
  const { metafile } = await build({
    absWorkingDir: consumer,
    entryPoints: [entry],
    platform: "browser",
    bundle: true,
    metafile: true,
    write: false,
  });
  assert.ok(
    Object.keys(metafile.inputs).every((file) => !file.includes("node_modules/@grpc/grpc-js/")),
    "the browser bundle must exclude grpc-js",
  );

  run(process.execPath, ["--input-type=module", "-e", `
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createClient } from "@connectrpc/connect";
import { createChalkTransport, getChalkDeploymentContext } from "@chalk-ai/client/connect";
import { DirectVmService, VirtualMachineStatus } from "@chalk-ai/client/connect/chalk/directvm/v1/service";
import { ChartsService } from "@chalk-ai/client/connect/chalk/server/v1/chart";

const require = createRequire(import.meta.url);
assert.equal(typeof require("@chalk-ai/client").ChalkGRPCClient, "function");

const origin = "https://site.example";
const context = await getChalkDeploymentContext({
  origin,
  fetch: async (url) => {
    assert.equal(url, origin + "/api/chalk-context");
    return Response.json({ projectId: "project", environmentId: "env", teamId: "team", rpcBasePath: "/api/chalk" });
  },
});
const client = createClient(ChartsService, createChalkTransport({
  baseUrl: context.rpcBasePath,
  origin,
  useBinaryFormat: false,
  fetch: async (url, init) => {
    assert.equal(String(url), origin + "/api/chalk/chalk.server.v1.ChartsService/GetChartSnapshot");
    assert.equal(new Headers(init.headers).get("authorization"), null);
    const request = await new Response(init.body).json();
    assert.equal(request.clusterId, "cluster");
    return Response.json({ sqlQueryStrings: ["select 1"] });
  },
}));
assert.deepEqual((await client.getChartSnapshot({ clusterId: "cluster" })).sqlQueryStrings, ["select 1"]);

const virtualMachines = createClient(DirectVmService, createChalkTransport({
  origin,
  useBinaryFormat: false,
  fetch: async (url, init) => {
    assert.equal(String(url), origin + "/api/chalk/chalk.directvm.v1.DirectVmService/LaunchVirtualMachine");
    const request = await new Response(init.body).json();
    // The server rejects a launch without gpuCount, so an explicit 0 has to be sent.
    assert.deepEqual(request, { requestId: "request", spec: { nodeId: "node", gpuCount: 0 } });
    return Response.json({ virtualMachine: { id: "vm", status: "VIRTUAL_MACHINE_STATUS_PROVISIONING" } });
  },
}));
const { virtualMachine } = await virtualMachines.launchVirtualMachine({
  requestId: "request",
  spec: { nodeId: "node", gpuCount: 0 },
});
assert.equal(virtualMachine.status, VirtualMachineStatus.PROVISIONING);

const requests = [];
const pagedVirtualMachines = createClient(DirectVmService, createChalkTransport({
  origin,
  useBinaryFormat: false,
  fetch: async (url, init) => {
    const method = String(url).split("/").pop();
    const request = await new Response(init.body).json();
    requests.push([method, request]);
    if (method === "SetVirtualMachinePorts") return Response.json({ virtualMachine: request });
    return Response.json(request.pageToken === "page-2"
      ? { virtualMachines: [{ id: "vm-2" }] }
      : { virtualMachines: [{ id: "vm-1" }], nextPageToken: "page-2" });
  },
}));
const ids = [];
let pageToken;
do {
  const page = await pagedVirtualMachines.listVirtualMachines({ limit: 1, pageToken });
  ids.push(...page.virtualMachines.map((vm) => vm.id));
  pageToken = page.nextPageToken;
} while (pageToken);
assert.deepEqual(ids, ["vm-1", "vm-2"]);
const closed = await pagedVirtualMachines.setVirtualMachinePorts({ id: "vm-1", sshClosed: true });
assert.equal(closed.virtualMachine.sshClosed, true);
const opened = await pagedVirtualMachines.setVirtualMachinePorts({ id: "vm-1" });
assert.equal(opened.virtualMachine.sshClosed, false);
assert.deepEqual(requests, [
  ["ListVirtualMachines", { limit: 1 }],
  ["ListVirtualMachines", { limit: 1, pageToken: "page-2" }],
  ["SetVirtualMachinePorts", { id: "vm-1", sshClosed: true }],
  ["SetVirtualMachinePorts", { id: "vm-1" }],
]);
`]);
} finally {
  rmSync(consumer, { recursive: true, force: true });
}
