import { build } from "esbuild";
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";

const localId = "reading-workflow-multi";
const localName = "Reading Workflow (Multi-region)";

async function bundle(outfile) {
  await build({
    entryPoints: ["src/main.ts"],
    outfile,
    bundle: true,
    external: ["obsidian"],
    platform: "browser",
    format: "cjs",
    target: "es2018",
    minify: true,
    sourcemap: false,
  });
}

async function buildOfficial() {
  await bundle("main.js");
  await mkdir("dist", { recursive: true });
  await cp("main.js", "dist/main.js");
  await Promise.all(["manifest.json", "styles.css"].map((file) => cp(file, `dist/${file}`)));
}

async function buildLocal() {
  const output = `dist/local/${localId}`;
  await mkdir(output, { recursive: true });
  await Promise.all([
    bundle(`${output}/main.js`),
    cp("styles.css", `${output}/styles.css`),
  ]);
  const manifest = JSON.parse(await readFile("manifest.json", "utf8"));
  await writeFile(`${output}/manifest.json`, `${JSON.stringify({
    ...manifest,
    id: localId,
    name: localName,
    description: "Multi-region reading workflow for Obsidian. Requires the original Reading Workflow plugin to be disabled before it can write notes.",
  }, null, 2)}\n`);
}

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
} else if (process.argv[2] === "local") {
  await buildLocal();
} else {
  await buildOfficial();
}
