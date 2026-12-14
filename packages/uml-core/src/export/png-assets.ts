import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

export async function loadResvgWasmBytes(): Promise<Uint8Array> {
  return readFile(require.resolve("@resvg/resvg-wasm/index_bg.wasm"));
}

export async function loadResvgFontBuffers(): Promise<Uint8Array[]> {
  const fontPaths = [
    require.resolve("dejavu-fonts-ttf/ttf/DejaVuSans.ttf"),
    require.resolve("dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf"),
    require.resolve("dejavu-fonts-ttf/ttf/DejaVuSansMono.ttf"),
  ];
  return Promise.all(fontPaths.map((fontPath) => readFile(fontPath)));
}
