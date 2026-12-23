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
  redactText,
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

describe("errors", () => {
  it("constructs and identifies EvalError instances", () => {
    const err = new EvalError("TEST_CODE", "boom", EXIT_USAGE, { a: 1 });
    expect(isEvalError(err)).toBe(true);
    expect(isEvalError(new Error("plain"))).toBe(false);
    expect(err.exitCode).toBe(EXIT_USAGE);
    expect(err.details).toEqual({ a: 1 });
  });
});

describe("cid determinism (T11)", () => {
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

    const fileCid = await computePmoFileCid(filePath);
    expect(fileCid).toBe(cid1);

    const dirCid1 = await computePmoDirectoryCid(dir);
    const dirCid2 = await computePmoDirectoryCid(dir);
    expect(dirCid1).toBe(dirCid2);
    expect(dirCid1).not.toBe(fileCid);
  });
});

describe("redaction (T12)", () => {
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

describe("archive path safety and atomic publishing (T08, T23)", () => {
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
});

describe("doctor preflight (T04, T05, T06)", () => {
  const okRunner: DoctorCommandRunner = (cmd, args) => {
    if (cmd === "docker" && args[0] === "--version") {
      return { status: 0, stdout: "Docker version 29.8.2", stderr: "" };
    }
    if (cmd === "docker" && args[0] === "info") {
      return { status: 0, stdout: "29.8.2", stderr: "" };
    }
    return { status: 1, stdout: "", stderr: "not logged in" };
  };

  it("passes for mock adapter without credentials or Docker daemon", () => {
    const downRunner: DoctorCommandRunner = () => ({
      status: 1,
      stdout: "",
      stderr: "daemon unreachable",
    });
    const report = runDoctor({
      adapter: "mock",
      nodeVersion: "v26.13.1",
      env: {},
      runCommand: downRunner,
    });
    expect(report.ok).toBe(true);
    expect(formatDoctorReportText(report)).toContain("PASS");
  });

  it("fails for explicit copilot adapter when auth is missing, and warns when omitted", () => {
    const explicit = runDoctor({
      adapter: "copilot",
      explicitAdapter: true,
      nodeVersion: "v26.13.1",
      env: {},
      runCommand: okRunner,
    });
    expect(explicit.ok).toBe(false);

    const implicit = runDoctor({
      adapter: "copilot",
      explicitAdapter: false,
      nodeVersion: "v26.13.1",
      env: {},
      runCommand: okRunner,
    });
    expect(implicit.ok).toBe(true);
    const authCheck = implicit.checks.find((c) => c.id === "copilot.auth");
    expect(authCheck?.status).toBe("warn");
  });

  it("never leaks secret values and fails on unsupported Node or missing Docker", () => {
    const secret = "ghp_DO_NOT_LEAK_THIS_TOKEN_123456";
    const report = runDoctor({
      adapter: "copilot",
      explicitAdapter: true,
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
