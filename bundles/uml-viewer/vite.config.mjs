import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const viewRoot = fileURLToPath(new URL("./src/view", import.meta.url));

export default defineConfig({
  root: viewRoot,
  base: "./",
  resolve: {
    dedupe: ["react", "react-dom"],
  },
  build: {
    target: "es2022",
    emptyOutDir: true,
  },
});
