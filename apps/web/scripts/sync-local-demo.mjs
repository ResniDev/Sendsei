import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = resolve(webRoot, "../..");
const sourceRoot = join(repoRoot, "services/cv/out/long");
const sourceResult = join(sourceRoot, "result.json");
const publicRoot = join(webRoot, "public/demo");
const framesRoot = join(publicRoot, "frames");
const fixturePath = join(repoRoot, "packages/fixtures/sample/live-analysis.json");

const bundle = JSON.parse(await readFile(sourceResult, "utf8"));

await rm(framesRoot, { recursive: true, force: true });
await mkdir(framesRoot, { recursive: true });
await cp(join(sourceRoot, "failed_norm.mp4"), join(publicRoot, "long-analysis.mp4"));
for (const frame of bundle.evidence.evidence_frames) {
  await sharp(join(sourceRoot, "evidence/frames", `${frame.frame_id}.png`))
    .resize({ width: 960, withoutEnlargement: true })
    .webp({ quality: 82 })
    .toFile(join(framesRoot, `${frame.frame_id}.webp`));
}
await writeFile(fixturePath, `${JSON.stringify(bundle, null, 2)}\n`, "utf8");

console.log(`Synced ${bundle.evidence.evidence_frames.length} evidence frames and video.`);
console.log(`Fixture: ${fixturePath}`);
