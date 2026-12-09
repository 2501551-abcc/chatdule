// Lambda に上げる形にまとめる（esbuild で関数ごとに1ファイルにする）。
// 出来上がり：dist/receiver/index.mjs、dist/processor/index.mjs
// AWS SDK は Lambda（Node.js 22）に最初から入っているので、まとめに含めない。
import { build } from "esbuild";
import { rm } from "node:fs/promises";

const FUNCTIONS = ["receiver", "processor"];

await rm("dist", { recursive: true, force: true });
for (const name of FUNCTIONS) {
  await build({
    entryPoints: [`src/functions/${name}/index.ts`],
    outfile: `dist/${name}/index.mjs`,
    bundle: true,
    platform: "node",
    target: "node22",
    format: "esm",
    external: ["@aws-sdk/*"],
    minify: false,
    sourcemap: false,
    logLevel: "info",
  });
}
