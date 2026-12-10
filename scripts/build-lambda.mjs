// Lambda に上げる形にまとめる（esbuild で関数ごとに1ファイルにする）。
// 出来上がり：dist/{receiver,processor,calendar,api}/index.mjs（api には LIFF の画面 index.html も入れる）
// AWS SDK は Lambda（Node.js 22）に最初から入っているので、まとめに含めない。
import { build } from "esbuild";
import { copyFile, rm } from "node:fs/promises";

const FUNCTIONS = ["receiver", "processor", "calendar", "api"];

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
await copyFile("apps/liff/index.html", "dist/api/index.html");
