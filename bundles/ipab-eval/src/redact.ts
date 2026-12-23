const REDACTED = "[REDACTED]";

const SECRET_PATTERNS: readonly RegExp[] = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{12,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{16,}\b/g,
  /\bsk-[A-Za-z0-9_-]{16,}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/-]{12,}=*/gi,
  /\bBasic\s+[A-Za-z0-9+/]{12,}={0,2}/gi,
  /([a-z][a-z0-9+.-]*:\/\/[^/\s:@]+):([^/\s@]+)@/gi,
];

export const SENSITIVE_ENV_VAR_NAMES = [
  "IPAB_EVAL_GH_TOKEN",
  "GH_TOKEN",
  "GITHUB_TOKEN",
  "COPILOT_GITHUB_TOKEN",
] as const;

const SENSITIVE_ENV_VAR_SET: ReadonlySet<string> = new Set(
  SENSITIVE_ENV_VAR_NAMES,
);

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function collectEnvSecrets(
  env: Readonly<Record<string, string | undefined>> = process.env,
): string[] {
  const candidates = new Set<string>();
  const sensitiveKeyRe =
    /(?:TOKEN|SECRET|PASSWORD|PASSWD|API_KEY|AUTH|CREDENTIAL|PRIVATE_KEY)/i;
  for (const [key, value] of Object.entries(env)) {
    if (!value || value.length < 8) continue;
    if (SENSITIVE_ENV_VAR_SET.has(key) || sensitiveKeyRe.test(key)) {
      candidates.add(value);
      const trimmed = value.trim();
      if (trimmed.length >= 8 && trimmed !== value) {
        candidates.add(trimmed);
      }
      const b64 = Buffer.from(trimmed || value, "utf8").toString("base64");
      if (b64.length >= 12) candidates.add(b64);
      const uri = encodeURIComponent(trimmed || value);
      if (uri !== value && uri.length >= 8) candidates.add(uri);
    }
  }
  return [...candidates].sort((a, b) => b.length - a.length);
}

export interface RedactResult {
  text: string;
  count: number;
}

export function redactText(
  input: string,
  explicitSecrets: readonly string[] = [],
): RedactResult {
  let text = input;
  let count = 0;

  const sortedSecrets = [...new Set(explicitSecrets)]
    .filter((s) => s.length >= 6)
    .sort((a, b) => b.length - a.length);

  for (const secret of sortedSecrets) {
    const re = new RegExp(escapeRegex(secret), "g");
    text = text.replace(re, () => {
      count += 1;
      return REDACTED;
    });
  }

  for (const pattern of SECRET_PATTERNS) {
    pattern.lastIndex = 0;
    if (pattern.source.includes(":\\/\\/")) {
      text = text.replace(pattern, (_match, prefix: string) => {
        count += 1;
        return `${prefix}:${REDACTED}@`;
      });
    } else if (pattern.source.startsWith("\\bBearer")) {
      text = text.replace(pattern, () => {
        count += 1;
        return `Bearer ${REDACTED}`;
      });
    } else if (pattern.source.startsWith("\\bBasic")) {
      text = text.replace(pattern, () => {
        count += 1;
        return `Basic ${REDACTED}`;
      });
    } else {
      text = text.replace(pattern, () => {
        count += 1;
        return REDACTED;
      });
    }
  }

  return { text, count };
}

export class StreamRedactor {
  private readonly secrets: readonly string[];
  private readonly tailLength: number;
  private buffer = "";
  private totalCount = 0;

  constructor(explicitSecrets: readonly string[] = []) {
    this.secrets = [...new Set(explicitSecrets)].filter((s) => s.length >= 6);
    const maxSecretLen = this.secrets.reduce(
      (max, s) => Math.max(max, s.length),
      0,
    );
    this.tailLength = Math.max(96, maxSecretLen + 16);
  }

  push(chunk: string): string {
    this.buffer += chunk;
    if (this.buffer.length <= this.tailLength) {
      return "";
    }
    const splitAt = this.buffer.length - this.tailLength;
    const head = this.buffer.slice(0, splitAt);
    const { text, count } = redactText(this.buffer, this.secrets);
    if (count > 0) {
      this.totalCount += count;
      const safeOut =
        text.length > this.tailLength
          ? text.slice(0, text.length - this.tailLength)
          : "";
      this.buffer =
        text.length > this.tailLength
          ? text.slice(text.length - this.tailLength)
          : text;
      return safeOut;
    }
    this.buffer = this.buffer.slice(splitAt);
    return head;
  }

  flush(): string {
    if (!this.buffer) return "";
    const { text, count } = redactText(this.buffer, this.secrets);
    this.totalCount += count;
    this.buffer = "";
    return text;
  }

  get redactionCount(): number {
    return this.totalCount;
  }
}

function looksBinary(bytes: Uint8Array): boolean {
  const sample = Math.min(bytes.length, 4096);
  for (let i = 0; i < sample; i += 1) {
    if (bytes[i] === 0) return true;
  }
  return false;
}

export interface RedactBytesResult {
  bytes: Uint8Array;
  count: number;
  rejectedBinarySecret: boolean;
}

export function redactBytes(
  input: Uint8Array,
  explicitSecrets: readonly string[] = [],
): RedactBytesResult {
  if (looksBinary(input)) {
    const latin1 = Buffer.from(input).toString("latin1");
    const check = redactText(latin1, explicitSecrets);
    if (check.count > 0) {
      return { bytes: input, count: check.count, rejectedBinarySecret: true };
    }
    return { bytes: input, count: 0, rejectedBinarySecret: false };
  }
  const hasBom =
    input.length >= 3 &&
    input[0] === 0xef &&
    input[1] === 0xbb &&
    input[2] === 0xbf;
  const decoded = Buffer.from(hasBom ? input.subarray(3) : input).toString(
    "utf8",
  );
  const { text, count } = redactText(decoded, explicitSecrets);
  if (count === 0) {
    return { bytes: input, count: 0, rejectedBinarySecret: false };
  }
  const encoded = Buffer.from(text, "utf8");
  if (!hasBom) {
    return {
      bytes: new Uint8Array(encoded),
      count,
      rejectedBinarySecret: false,
    };
  }
  const out = new Uint8Array(3 + encoded.length);
  out[0] = 0xef;
  out[1] = 0xbb;
  out[2] = 0xbf;
  out.set(encoded, 3);
  return { bytes: out, count, rejectedBinarySecret: false };
}

export function redactPath(
  relPath: string,
  explicitSecrets: readonly string[] = [],
): { path: string; count: number } {
  const res = redactText(relPath, explicitSecrets);
  return { path: res.text, count: res.count };
}

export function findSecretsInFiles(
  files: ReadonlyMap<string, Uint8Array>,
  explicitSecrets: readonly string[] = [],
): string[] {
  const contaminated: string[] = [];
  for (const [relPath, bytes] of files) {
    const pathCheck = redactText(relPath, explicitSecrets);
    if (pathCheck.count > 0) {
      contaminated.push(relPath);
      continue;
    }
    const text = Buffer.from(bytes).toString("latin1");
    const { count } = redactText(text, explicitSecrets);
    if (count > 0) {
      contaminated.push(relPath);
    }
  }
  return contaminated;
}
