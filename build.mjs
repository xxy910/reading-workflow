import { build } from "esbuild";
import { cp, mkdir } from "node:fs/promises";
import { spawnSync } from "node:child_process";

if (process.argv[2] === "test") {
  await build({
    entryPoints: ["tests/core.test.ts"],
    outfile: "dist/core.test.cjs",
    bundle: true,
    platform: "node",
  });
  const result = spawnSync(process.execPath, ["--test", "dist/core.test.cjs", "tests/workflow.test.mjs"], { stdio: "inherit" });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} else {
  await build({
    entryPoints: ["src/main.ts"],
    outfile: "main.js",
    bundle: true,
    external: ["obsidian"],
    platform: "browser",
    format: "cjs",
    target: "es2018",
    minify: true,
    sourcemap: false,
  });
  await mkdir("dist", { recursive: true });
  await cp("main.js", "dist/main.js");
  await Promise.all(["manifest.json", "styles.css"].map((file) => cp(file, `dist/${file}`)));
}
