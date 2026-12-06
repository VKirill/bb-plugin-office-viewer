import assert from "node:assert/strict";
import { relative, resolve, sep } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

test("lazy PowerPoint export emits chunk names accepted by the BB 0.51 installer", async () => {
  const outdir = resolve("dist", "pptx-bundle-test");
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL("./pptx-export.ts", import.meta.url))],
    outdir,
    bundle: true,
    splitting: true,
    format: "esm",
    platform: "browser",
    chunkNames: "chunks/[name]-[hash]",
    write: false,
  });
  const chunks = outputFiles.map(({ path }) => relative(outdir, path).split(sep).join("/"))
    .filter((name) => name.startsWith("chunks/"));
  assert.ok(chunks.length > 0, "PowerPoint export must still load lazily");
  for (const chunk of chunks) {
    assert.match(chunk, /^chunks\/[A-Za-z0-9_-]+\.js$/);
  }
});
