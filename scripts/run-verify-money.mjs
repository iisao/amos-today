import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const esbuild = require("esbuild");
const outfile = join(mkdtempSync(join(tmpdir(), "money-verify-")), "verify.mjs");

await esbuild.build({
  entryPoints: ["scripts/verify-money-auth.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  outfile,
  logLevel: "silent",
});

const result = spawnSync(process.execPath, [outfile], { stdio: "inherit" });
process.exit(result.status ?? 1);
