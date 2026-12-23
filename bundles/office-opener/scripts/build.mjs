import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildEsmEntry,
  packAppBundleCar,
} from "../../../scripts/lib/build-app-car.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const stageDir = join(root, "dist", "prepared-app");
rmSync(stageDir, { recursive: true, force: true });
mkdirSync(stageDir, { recursive: true });
await buildEsmEntry({
  entryPoint: join(root, "src", "main.ts"),
  outfile: join(stageDir, "app.mjs"),
  cwd: root,
});
await packAppBundleCar({
  stageDir,
  outCar: join(root, "dist", "app.car"),
  title: "office-opener",
  description:
    "Open Office document Bundles with the operating system default application.",
});
