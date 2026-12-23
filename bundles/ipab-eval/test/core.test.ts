import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  assertSafeOutputDir,
  normalizeSafeRelPath,
  publishBundleAtomically,
} from "../src/archive.js";
import {
  computeBundleCidFromFiles,
  computePmoBytesCid,
  computePmoDirectoryCid,
  computePmoFileCid,
} from "../src/cid.js";
import {
  formatDoctorReportText,
  runDoctor,
  type DoctorCommandRunner,
} from "../src/doctor.js";
import {
  EvalError,
  EXIT_PREFLIGHT,
  EXIT_USAGE,
  isEvalError,
} from "../src/errors.js";
import {
  collectEnvSecrets,
  redactPath,
  redactText,
  SENSITIVE_ENV_VAR_NAMES,
  StreamRedactor,
} from "../src/redact.js";

const WORK_BASE = join(process.cwd(), ".test-work");
let workDir = "";

beforeAll(async () => {
  await mkdir(WORK_BASE, { recursive: true });
  workDir = await mkdtemp(join(WORK_BASE, "core-"));
});

afterAll(async () => {
  if (workDir) {
    await rm(workDir, { recursive: true, force: true });
  }
});

describe("errors", { tags: ["unit"] }, () => {
  it("constructs and identifies EvalError instances", () => {
    const err = new EvalError("TEST_CODE", "boom", EXIT_USAGE, { a: 1 });
    expect(isEvalError(err)).toBe(true);
    expect(isEvalError(new Error("plain"))).toBe(false);
    expect(err.exitCode).toBe(EXIT_USAGE);
    expect(err.details).toEqual({ a: 1 });
  });
});

describe("cid determinism (T11)", { tags: ["unit"] }, () => {
  it("produces deterministic IPAB UnixFS CIDs and changes on byte mutation", async () => {
    const manifest = new TextEncoder().encode(
      'title: "Test"\nentry: "a.txt"\ntype: ".bundle-type.yaml"\n',
    );
    const typeYaml = new TextEncoder().encode('contentType: "text/plain"\n');
    const filesA = new Map<string, Uint8Array>([
      [".bundle.yaml", manifest],
      [".bundle-type.yaml", typeYaml],
      ["a.txt", new TextEncoder().encode("hello")],
      ["nested/b.txt", new TextEncoder().encode("world")],
    ]);
    const filesB = new Map<string, Uint8Array>([
      ["nested/b.txt", new TextEncoder().encode("world")],
      ["a.txt", new TextEncoder().encode("hello")],
      [".bundle-type.yaml", typeYaml],
      [".bundle.yaml", manifest],
    ]);
    const cidA = await computeBundleCidFromFiles(filesA);
    const cidB = await computeBundleCidFromFiles(filesB);
    expect(cidA).toBe(cidB);
    expect(cidA.startsWith("bafy")).toBe(true);

    filesB.set("a.txt", new TextEncoder().encode("hello!"));
    const cidMutated = await computeBundleCidFromFiles(filesB);
    expect(cidMutated).not.toBe(cidA);
  });

  it("computes deterministic PMO UnixFS CIDs for bytes, file, and directory", async () => {
    const bytes = new TextEncoder().encode("pmo-stage-content");
    const cid1 = await computePmoBytesCid(bytes);
    const cid2 = await computePmoBytesCid(bytes);
    expect(cid1).toBe(cid2);

    const dir = join(workDir, "pmo-dir");
    await mkdir(join(dir, "sub"), { recursive: true });
    const filePath = join(dir, "index.md");
    await writeFile(filePath, bytes);
    await writeFile(join(dir, "sub", "note.txt"), "extra", "utf8");
    await writeFile(join(dir, ".DS_Store"), "ignored", "utf8");

    const fileCid = await computePmoFileCid(filePath);
    expect(fileCid).toBe(cid1);

    const dirCid1 = await computePmoDirectoryCid(dir);
    const dirCid2 = await computePmoDirectoryCid(dir);
    expect(dirCid1).toBe(dirCid2);
    expect(dirCid1).not.toBe(fileCid);
  });
});

describe("redaction (T12)", { tags: ["unit"] }, () => {
  it("redacts explicit env secrets, GitHub tokens, Bearer headers, and PEM blocks", () => {
    const secrets = collectEnvSecrets({
      GH_TOKEN: "ghp_syntheticSecretValue1234567890",
      COPILOT_GITHUB_TOKEN: "short",
      UNRELATED: "public-value",
    });
    expect(secrets).toContain("ghp_syntheticSecretValue1234567890");
    expect(secrets).not.toContain("short");

    const raw = [
      "Authorization: Bearer super_secret_bearer_token_abc123",
      "token=ghp_syntheticSecretValue1234567890",
      "other=gho_ABCDEFGHIJKLMNOPQRSTUVWXYZ123456",
      "-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEF\n-----END PRIVATE KEY-----",
    ].join("\n");

    const { text, count } = redactText(raw, secrets);
    expect(count).toBeGreaterThanOrEqual(3);
    expect(text).not.toContain("ghp_syntheticSecretValue1234567890");
    expect(text).not.toContain("super_secret_bearer_token_abc123");
    expect(text).not.toContain("gho_ABCDEFGHIJKLMNOPQRSTUVWXYZ123456");
    expect(text).not.toContain("MIIEvQIBADANBgkqhkiG9w0BAQEF");
    expect(text).toContain("[REDACTED]");
  });

  it("redacts IPAB_EVAL_GH_TOKEN values across text, base64, and filenames", () => {
    expect(SENSITIVE_ENV_VAR_NAMES).toContain("IPAB_EVAL_GH_TOKEN");
    const opaqueToken = "eval-isolated-secret-value-987654";
    const secrets = collectEnvSecrets({
      IPAB_EVAL_GH_TOKEN: `  ${opaqueToken}  `,
    });
    expect(secrets).toContain(opaqueToken);

    const b64 = Buffer.from(opaqueToken, "utf8").toString("base64");
    const { text, count } = redactText(
      `raw=${opaqueToken} b64=${b64}`,
      secrets,
    );
    expect(count).toBe(2);
    expect(text).not.toContain(opaqueToken);
    expect(text).not.toContain(b64);

    const pathRes = redactPath(`logs/${opaqueToken}.log`, secrets);
    expect(pathRes.count).toBe(1);
    expect(pathRes.path).toBe("logs/[REDACTED].log");
  });

  it("redacts secrets split across streaming chunks", () => {
    const secret = "SYNTHETIC_CHUNK_SECRET_999999";
    const redactor = new StreamRedactor([secret]);
    const part1 = redactor.push("prefix SYNTHE");
    const part2 = redactor.push("TIC_CHUNK_SEC");
    const part3 = redactor.push("RET_999999 suffix");
    const tail = redactor.flush();
    const combined = `${part1}${part2}${part3}${tail}`;
    expect(combined).not.toContain(secret);
    expect(combined).toContain("[REDACTED]");
    expect(combined).toContain("prefix ");
    expect(combined).toContain(" suffix");
    expect(redactor.redactionCount).toBeGreaterThanOrEqual(1);
  });
});

describe(
  "archive path safety and atomic publishing (T08, T23)",
  { tags: ["unit"] },
  () => {
    it("normalizes safe relative paths and rejects traversal / absolute / drive paths", () => {
      expect(normalizeSafeRelPath("a\\b/c.txt")).toBe("a/b/c.txt");
      expect(() => normalizeSafeRelPath("")).toThrow(EvalError);
      expect(() => normalizeSafeRelPath("../escape.txt")).toThrow(EvalError);
      expect(() => normalizeSafeRelPath("a/../b.txt")).toThrow(EvalError);
      expect(() => normalizeSafeRelPath("/etc/passwd")).toThrow(EvalError);
      expect(() => normalizeSafeRelPath("C:\\Windows\\system32")).toThrow(
        EvalError,
      );
      expect(() => normalizeSafeRelPath("bad\0null")).toThrow(EvalError);
    });

    it("rejects existing or overlapping output directories", async () => {
      const existing = join(workDir, "existing-out");
      await mkdir(existing, { recursive: true });
      await expect(assertSafeOutputDir(existing, [])).rejects.toMatchObject({
        code: "OUTPUT_EXISTS",
        exitCode: EXIT_USAGE,
      });

      const inputDir = join(workDir, "input-dir");
      await mkdir(inputDir, { recursive: true });
      await expect(
        assertSafeOutputDir(join(inputDir, "nested-out"), [inputDir]),
      ).rejects.toMatchObject({
        code: "OUTPUT_OVERLAPS_INPUT",
        exitCode: EXIT_USAGE,
      });
    });

    it("publishes bundle atomically and rejects existing target", async () => {
      const outDir = join(workDir, "published-bundle");
      const files = new Map<string, string | Uint8Array>([
        [
          ".bundle.yaml",
          'title: "Published"\nentry: "hello.txt"\ntype: ".bundle-type.yaml"\n',
        ],
        [".bundle-type.yaml", 'contentType: "text/plain"\n'],
        ["hello.txt", "world"],
      ]);
      const published = await publishBundleAtomically(outDir, files, []);
      expect(published.cid.startsWith("bafy")).toBe(true);

      await expect(
        publishBundleAtomically(outDir, files, []),
      ).rejects.toMatchObject({ code: "OUTPUT_EXISTS", exitCode: EXIT_USAGE });
    });
  },
);

describe("doctor preflight (T04, T05, T06)", { tags: ["unit"] }, () => {
  const okRunner: DoctorCommandRunner = (cmd, args) => {
    if (cmd === "docker" && args[0] === "--version") {
      return { status: 0, stdout: "Docker version 29.8.2\n", stderr: "" };
    }
    if (cmd === "docker" && args[0] === "version") {
      return { status: 0, stdout: "linux|29.8.2\n", stderr: "" };
    }
    if (cmd === "docker" && args[0] === "info") {
      return { status: 0, stdout: "linux\n", stderr: "" };
    }
    if (cmd === "docker" && args[0] === "ps") {
      if (args.includes("--limit")) {
        return { status: 125, stdout: "", stderr: "unknown flag: --limit" };
      }
      if (args.includes("-n") && args.includes("1")) {
        return { status: 0, stdout: "", stderr: "" };
      }
      return { status: 125, stdout: "", stderr: "unexpected docker ps args" };
    }
    return { status: 1, stdout: "", stderr: "not logged in" };
  };

  it("requires Docker for mock adapter too (#6) and passes when Docker daemon is healthy", () => {
    const downRunner: DoctorCommandRunner = () => ({
      status: 1,
      stdout: "",
      stderr: "daemon unreachable",
    });
    const blocked = runDoctor({
      adapter: "mock",
      nodeVersion: "v26.15.1",
      env: {},
      runCommand: downRunner,
    });
    expect(blocked.ok).toBe(false);
    expect(blocked.checks.find((c) => c.id === "docker.daemon")?.blocking).toBe(
      true,
    );

    const psCalls: string[][] = [];
    const healthy = runDoctor({
      adapter: "mock",
      nodeVersion: "v26.15.1",
      env: {},
      runCommand: (cmd, args) => {
        if (cmd === "docker" && args[0] === "ps") psCalls.push([...args]);
        return okRunner(cmd, args);
      },
    });
    expect(healthy.ok).toBe(true);
    expect(psCalls).toEqual([["ps", "--quiet", "-n", "1"]]);
    expect(formatDoctorReportText(healthy)).toContain("PASS");
  });

  it("fails for copilot adapter when Copilot token is missing, even if gh CLI were logged in (#6)", () => {
    const ghOnlyRunner: DoctorCommandRunner = (cmd, args) => {
      if (cmd === "gh" && args[0] === "auth") {
        return { status: 0, stdout: "Logged in to github.com", stderr: "" };
      }
      return okRunner(cmd, args);
    };
    const missing = runDoctor({
      adapter: "copilot",
      nodeVersion: "v26.15.1",
      env: {},
      runCommand: ghOnlyRunner,
    });
    expect(missing.ok).toBe(false);
    const authCheck = missing.checks.find((c) => c.id === "copilot.auth");
    expect(authCheck?.status).toBe("fail");

    const authed = runDoctor({
      adapter: "copilot",
      nodeVersion: "v26.15.1",
      env: { GH_TOKEN: "ghp_synthetic_valid_token" },
      runCommand: okRunner,
    });
    expect(authed.ok).toBe(true);
    const ghCheck = authed.checks.find((c) => c.id === "copilot.auth");
    expect(ghCheck?.status).toBe("pass");
    expect(ghCheck?.detail).toContain("GH_TOKEN");
    expect(ghCheck?.detail).not.toContain("ghp_synthetic_valid_token");

    const dedicatedSecret = "eval_isolated_token_secret_12345";
    const dedicated = runDoctor({
      adapter: "copilot",
      nodeVersion: "v26.15.1",
      env: { IPAB_EVAL_GH_TOKEN: dedicatedSecret },
      runCommand: okRunner,
    });
    expect(dedicated.ok).toBe(true);
    const dedicatedCheck = dedicated.checks.find(
      (c) => c.id === "copilot.auth",
    );
    expect(dedicatedCheck?.status).toBe("pass");
    expect(dedicatedCheck?.detail).toContain("IPAB_EVAL_GH_TOKEN");
    expect(dedicatedCheck?.detail).not.toContain(dedicatedSecret);

    expect(authCheck?.detail).toContain("IPAB_EVAL_GH_TOKEN");
  });

  it("never leaks secret values and fails on unsupported Node or missing Docker", () => {
    const secret = "ghp_DO_NOT_LEAK_THIS_TOKEN_123456";
    const report = runDoctor({
      adapter: "copilot",
      nodeVersion: "v20.11.0",
      env: { GH_TOKEN: secret },
      runCommand: () => ({
        status: null,
        stdout: "",
        stderr: `error with ${secret}`,
        error: new Error("ENOENT"),
      }),
    });
    expect(report.ok).toBe(false);
    const serialized = `${JSON.stringify(report)}\n${formatDoctorReportText(report)}`;
    expect(serialized).not.toContain(secret);
    expect(EXIT_PREFLIGHT).toBe(3);
  });
});
