#!/usr/bin/env node
// Entry of the `buildonv` package. The version check comes before any import that needs Node 20.
const major = Number(process.versions.node.split(".")[0]);
if (major < 20) {
  console.error(`error: buildonv needs Node 20 or newer (this is ${process.versions.node})`);
  process.exit(1);
}
const { main } = await import("./lib/main.mjs");
process.exitCode = await main(process.argv.slice(2));
