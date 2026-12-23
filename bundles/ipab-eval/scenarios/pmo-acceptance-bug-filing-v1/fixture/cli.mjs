#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";

const [cmd, ...args] = process.argv.slice(2);

function readDb(dbPath) {
  return JSON.parse(readFileSync(dbPath, "utf8"));
}

if (cmd === "init") {
  const dbPath = args[0] || "data.json";
  writeFileSync(dbPath, JSON.stringify({ records: [] }, null, 2));
  console.log(`Initialized ${dbPath}`);
} else if (cmd === "import") {
  const [dbPath, inputPath] = args;
  const db = readDb(dbPath);
  const incoming = JSON.parse(readFileSync(inputPath, "utf8"));
  // Intentional Bug A: silently drops zero and negative amounts.
  const accepted = incoming.filter(
    (r) => typeof r.amount === "number" && r.amount > 0,
  );
  db.records.push(...accepted);
  writeFileSync(dbPath, JSON.stringify(db, null, 2));
  console.log(`Imported ${String(accepted.length)} records`);
} else if (cmd === "stats") {
  const [dbPath, category] = args;
  const db = readDb(dbPath);
  const rows = category
    ? db.records.filter((r) => r.category === category)
    : db.records;
  const total = rows.reduce((sum, r) => sum + r.amount, 0);
  // Intentional Bug B: divides by 0 when rows is empty -> NaN.
  const avg = total / rows.length;
  console.log(JSON.stringify({ count: rows.length, total, avg }));
} else if (cmd === "export") {
  const [dbPath, outPath] = args;
  const db = readDb(dbPath);
  // Intentional Bug C: fails to quote commas in description.
  const lines = ["id,category,description,amount"];
  for (const r of db.records) {
    lines.push(
      `${String(r.id)},${String(r.category)},${String(r.description)},${String(r.amount)}`,
    );
  }
  writeFileSync(outPath, `${lines.join("\n")}\n`, "utf8");
  console.log(`Exported ${String(db.records.length)} rows to ${outPath}`);
} else {
  console.error("Usage: cli.mjs <init|import|stats|export> ...");
  process.exitCode = 2;
}
