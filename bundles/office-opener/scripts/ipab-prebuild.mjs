import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildEsmEntry } from "../../../scripts/lib/build-app-car.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const output = process.env.IPAB_BUILD_DIR;
if (!output) throw new Error("Provide IPAB_BUILD_DIR.");
await buildEsmEntry({
  entryPoint: join(root, "src", "main.ts"),
  outfile: join(output, "app.mjs"),
  cwd: root,
});
