import { mkdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { encodeSchema } from "@ipab/bundle";
import { packAppBundleCar } from "../../../scripts/lib/build-app-car.mjs";
import { prebuild } from "./ipab-prebuild.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const canonicalTemplateSchemaCid =
  "bafyreieosvcalrhqa3brr3zmxuoryztfmqez2y5ugb37kgrsamvq6n6v5u";
const declared = JSON.parse(
  await readFile(new URL("../schemas/template.json", import.meta.url), "utf8"),
);
if (
  (await encodeSchema(declared)).cid.toString() !== canonicalTemplateSchemaCid
)
  throw new Error(
    "schemas/template.json does not match the canonical project-template.v1 type CID",
  );

const stageDir = join(root, "dist", "prepared-app");
await rm(stageDir, { recursive: true, force: true });
await mkdir(stageDir, { recursive: true });
await prebuild(stageDir);
await packAppBundleCar({
  stageDir,
  outCar: join(root, "dist", "app.car"),
  title: "IPAB Template Viewer",
  description:
    "Read-only IPAB Project Template Bundle viewer with live Liquid preview.",
});
