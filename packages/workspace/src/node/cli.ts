#!/usr/bin/env node
import { createNodeWorkspaceServer } from "./server.js";

const args = process.argv.slice(2);
let root: string | undefined,
  port = 4317;
const allowedOrigins: string[] = [],
  staticMounts: Record<string, string> = {};
for (let index = 0; index < args.length; index++) {
  const argument = args[index]!;
  if (argument === "--port") port = Number(args[++index]);
  else if (argument === "--root") root = args[++index];
  else if (argument === "--origin") {
    const value = args[++index];
    if (!value) throw new Error("--origin requires an HTTP origin");
    allowedOrigins.push(value);
  } else if (argument === "--mount") {
    const value = args[++index] ?? "",
      equals = value.indexOf("=");
    if (equals < 1) throw new Error("--mount requires /name=/absolute/directory");
    staticMounts[value.slice(0, equals)] = value.slice(equals + 1);
  } else if (!argument.startsWith("-") && !root) root = argument;
  else throw new Error("Unknown argument: " + argument);
}
if (!root) {
  console.error(
    "Usage: gamekits-workspace <directory> [--port 4317] [--mount /editor=/path/dist] [--origin https://editor.example]"
  );
  process.exitCode = 1;
} else {
  const service = await createNodeWorkspaceServer({ root, port, allowedOrigins, staticMounts });
  console.log("Workspace launcher: " + service.url);
  const close = () => {
    void service.close().catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    });
  };
  process.once("SIGINT", close);
  process.once("SIGTERM", close);
}
