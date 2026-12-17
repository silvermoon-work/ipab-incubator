import { parseData } from "@ipab/bundle/data";
import { MAX_BLUEPRINT_BYTES } from "./model.js";

const SAFE_KEY_RE = /^[A-Za-z_][A-Za-z0-9_-]*$/;
const SAFE_PLAIN_RE = /^[A-Za-z0-9_./+][A-Za-z0-9_./+\- ]*$/;
const YAML_RESERVED_RE =
  /^(?:true|false|null|yes|no|on|off|~|y|n|[+-]?(?:0|[1-9][0-9_]*)(?:\.[0-9_]*)?(?:[eE][+-]?[0-9]+)?|0x[0-9a-fA-F_]+|0o[0-7_]+|[+-]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN))$/i;

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if ((code < 0x20 && code !== 0x09 && code !== 0x0a) || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function formatKey(key: string): string {
  if (SAFE_KEY_RE.test(key) && !YAML_RESERVED_RE.test(key)) {
    return key;
  }
  return JSON.stringify(key);
}

function formatSingleLineString(value: string): string {
  if (
    value.length > 0 &&
    value.trim() === value &&
    !YAML_RESERVED_RE.test(value) &&
    SAFE_PLAIN_RE.test(value) &&
    !value.includes(": ") &&
    !value.includes(" #") &&
    !value.endsWith(":")
  ) {
    return value;
  }
  return JSON.stringify(value);
}

function formatMultilineString(value: string, indent: number): string {
  if (value.includes("\r") || hasControlChar(value)) {
    return JSON.stringify(value);
  }
  const hasTrailingNewline = value.endsWith("\n");
  const hasMultipleTrailing = value.endsWith("\n\n");
  const chomp = hasMultipleTrailing ? "+" : hasTrailingNewline ? "" : "-";
  const body = hasTrailingNewline ? value.slice(0, -1) : value;
  const lines = body.split("\n");
  const firstLineHasLeadingSpace = (lines[0] ?? "").startsWith(" ");
  const header = `|${firstLineHasLeadingSpace ? "2" : ""}${chomp}`;
  const pad = " ".repeat(indent);
  const rendered = lines.map((line) =>
    line.length > 0 ? `${pad}${line}` : "",
  );
  return `${header}\n${rendered.join("\n")}`;
}

function formatScalar(value: unknown, blockIndent: number): string {
  if (value === null) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : "null";
  }
  if (typeof value === "string") {
    return value.includes("\n")
      ? formatMultilineString(value, blockIndent)
      : formatSingleLineString(value);
  }
  return JSON.stringify(value);
}

function objectEntries(value: Readonly<Record<string, unknown>>) {
  return Object.entries(value).filter(
    ([, entryValue]) => entryValue !== undefined,
  );
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function formatValue(value: unknown, indent: number): string {
  const pad = " ".repeat(indent);
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    const lines: string[] = [];
    for (const item of value) {
      if (isPlainObject(item)) {
        const entries = objectEntries(item);
        if (entries.length === 0) {
          lines.push(`${pad}- {}`);
          continue;
        }
        const [firstKey, firstVal] = entries[0]!;
        lines.push(`${pad}- ${formatEntry(firstKey, firstVal, indent + 2)}`);
        for (let i = 1; i < entries.length; i++) {
          const [key, entryVal] = entries[i]!;
          lines.push(
            `${" ".repeat(indent + 2)}${formatEntry(key, entryVal, indent + 2)}`,
          );
        }
      } else {
        lines.push(`${pad}- ${formatScalar(item, indent + 2)}`);
      }
    }
    return lines.join("\n");
  }
  if (isPlainObject(value)) {
    const entries = objectEntries(value);
    if (entries.length === 0) return "{}";
    return entries
      .map(([key, entryVal]) => `${pad}${formatEntry(key, entryVal, indent)}`)
      .join("\n");
  }
  return `${pad}${formatScalar(value, indent)}`;
}

function formatEntry(key: string, value: unknown, indent: number): string {
  const encodedKey = formatKey(key);
  if (Array.isArray(value)) {
    if (value.length === 0) return `${encodedKey}: []`;
    return `${encodedKey}:\n${formatValue(value, indent + 2)}`;
  }
  if (isPlainObject(value)) {
    if (objectEntries(value).length === 0) return `${encodedKey}: {}`;
    return `${encodedKey}:\n${formatValue(value, indent + 2)}`;
  }
  return `${encodedKey}: ${formatScalar(value, indent + 2)}`;
}

export function stringifyYaml(value: unknown): string {
  return `${formatValue(value, 0)}\n`;
}

export function encodeYaml(value: unknown): Uint8Array {
  const bytes = new TextEncoder().encode(stringifyYaml(value));
  if (bytes.byteLength > MAX_BLUEPRINT_BYTES) {
    throw new Error(
      `YAML payload exceeds ${String(MAX_BLUEPRINT_BYTES)} bytes budget.`,
    );
  }
  return bytes;
}

export function parseYaml(bytes: Uint8Array): unknown {
  if (bytes.byteLength > MAX_BLUEPRINT_BYTES) {
    throw new Error(
      `YAML payload exceeds ${String(MAX_BLUEPRINT_BYTES)} bytes budget.`,
    );
  }
  return parseData(bytes, "application/yaml");
}
