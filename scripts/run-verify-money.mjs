import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const esbuild = require("esbuild");
const dir = mkdtempSync(join(tmpdir(), "money-verify-"));
let status = 0;
for (const name of ["verify-money-auth", "verify-money-ingest"]) {
  const outfile = join(dir, `${name}.mjs`);
  await esbuild.build({
    entryPoints: [`scripts/${name}.ts`],
    bundle: true,
    platform: "node",
    format: "esm",
    outfile,
    logLevel: "silent",
  });
  const result = spawnSync(process.execPath, [outfile], { stdio: "inherit" });
  if ((result.status ?? 1) !== 0) status = result.status ?? 1;
}
process.exit(status);
