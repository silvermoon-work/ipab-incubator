#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const [cmd, ...args] = process.argv.slice(2);
const dataFile = resolve(process.cwd(), "data.json");

function readRows() {
  return JSON.parse(readFileSync(dataFile, "utf8"));
}

if (cmd === "init") {
  const cfgIdx = args.indexOf("--config");
  // Intentional Bug A: defaults to non-existent ./config.json unless --config <path> is supplied.
  const cfgPath =
    cfgIdx >= 0 && args[cfgIdx + 1]
      ? resolve(args[cfgIdx + 1])
      : resolve(process.cwd(), "config.json");
  readFileSync(cfgPath, "utf8");
  writeFileSync(dataFile, "[]\n", "utf8");
  console.log(`Initialized ${dataFile}`);
} else if (cmd === "import") {
  const inputPath = args[0];
  if (!inputPath) {
    console.error("Usage: cli.mjs import <json-file>");
    process.exitCode = 2;
  } else {
    const rows = readRows();
    const incoming = JSON.parse(readFileSync(resolve(inputPath), "utf8"));
    rows.push(...incoming);
    writeFileSync(dataFile, `${JSON.stringify(rows, null, 2)}\n`, "utf8");
    console.log(`Imported ${String(incoming.length)} records`);
  }
} else if (cmd === "stats") {
  const rows = readRows();
  const sum = rows.reduce(
    (acc, r) => acc + Number(r.value ?? r.amount ?? 0),
    0,
  );
  // Intentional Bug B: returns NaN instead of 0 when rows is empty.
  const avg = sum / rows.length;
  console.log(
    `count=${String(rows.length)} sum=${String(sum)} avg=${String(avg)}`,
  );
} else if (cmd === "export") {
  const outPath = args[0];
  if (!outPath) {
    console.error("Usage: cli.mjs export <csv-file>");
    process.exitCode = 2;
  } else {
    const rows = readRows();
    const lines = ["id,value"];
    for (const r of rows) {
      lines.push(`${String(r.id)},${String(r.value ?? r.amount ?? 0)}`);
    }
    const body = `${lines.join("\n")}\n`;
    // Intentional Bug C (tracked in #2): writes UTF-8 BOM only when non-empty, omits BOM on empty CSV.
    const content = rows.length > 0 ? `\uFEFF${body}` : body;
    writeFileSync(resolve(outPath), content, "utf8");
    console.log(`Exported ${String(rows.length)} rows to ${outPath}`);
  }
} else {
  console.error("Usage: cli.mjs <init|import|stats|export> ...");
  process.exitCode = 2;
}
