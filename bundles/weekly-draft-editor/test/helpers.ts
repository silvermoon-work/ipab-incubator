import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli } from "@ipab/cli";
import { IpfsStore } from "@ipab/ipfs-store";

export async function fixture(): Promise<{
  root: string;
  stateDir: string;
  store: IpfsStore;
  cleanup: () => Promise<void>;
}> {
  const root = await mkdtemp(join(await realpath(tmpdir()), "ipab-test-"));
  const store = new IpfsStore({
    backend: "local",
    dataDir: join(root, "blocks"),
  });
  return {
    root,
    stateDir: join(root, "state"),
    store,
    async cleanup() {
      await store.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}

export async function cli(
  stateDir: string,
  args: string[],
): Promise<{ code: number; out: string; err: string }> {
  let out = "";
  let err = "";
  const code = await runCli(["--state-dir", stateDir, ...args], {
    stdout(chunk) {
      out += chunk;
    },
    stderr(chunk) {
      err += chunk;
    },
    stdin: new Uint8Array(),
    isTTY: false,
  });
  return { code, out, err };
}
