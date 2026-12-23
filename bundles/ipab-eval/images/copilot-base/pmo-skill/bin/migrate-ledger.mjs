#!/usr/bin/env node
import {
  existsSync,
  mkdirSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  CURRENT_SEGMENT_FILENAME,
  DEFAULT_SEGMENT_SIZE,
  LEGACY_EVENTS_FILENAME,
  applyEventsToRawState,
  createEmptyRawState,
  getEventsDir,
  getSnapshotsDir,
  loadLedgerState,
  padSeq,
  parseArgs,
  parseJsonlFile,
  reduceEvents,
  resolveLedgerDir,
  resolveSegmentSize,
  writeSnapshot,
} from "../lib/core.mjs";

function printHelp() {
  console.log(`PMO Ledger Migration Utility (legacy events.jsonl -> segmented events/ + snapshots/)

Usage:
  node bin/migrate-ledger.mjs --ledger <path> [options]

Options:
  --ledger <path>        Path to legacy PMO ledger directory (or --project <slug>)
  --project <slug>       Project slug under PMO_HOME/projects/<slug>
  --segment-size <n>     Events per sealed segment (default: ${DEFAULT_SEGMENT_SIZE})
  --keep-backup          Rename legacy events.jsonl to events.jsonl.bak instead of deleting it
  --dry-run              Preview segment/snapshot plan without modifying files
  --json                 Output machine-readable JSON
  --help                 Show this help
`);
}

function stableStateDigest(state) {
  return JSON.stringify({
    project: state.project,
    roleModels: state.roleModels,
    wiki: state.wiki,
    runner: state.runner,
    directives: state.directives,
    nextWorkItemId: state.nextWorkItemId,
    eventCount: state.eventCount,
    latestSeq: state.latestSeq,
    workItems: [...state.workItems.entries()].sort(([a], [b]) =>
      a.localeCompare(b),
    ),
  });
}

async function main() {
  const { flags } = parseArgs(process.argv.slice(2));
  if (flags.help) {
    printHelp();
    return;
  }

  const ledgerDir = resolveLedgerDir(
    typeof flags.ledger === "string" ? flags.ledger : undefined,
    typeof flags.project === "string" ? flags.project : undefined,
  );
  const legacyPath = join(ledgerDir, LEGACY_EVENTS_FILENAME);
  const eventsDir = getEventsDir(ledgerDir);
  const snapshotsDir = getSnapshotsDir(ledgerDir);

  if (existsSync(eventsDir)) {
    throw new Error(
      `Ledger already uses segmented events/ layout: ${eventsDir}`,
    );
  }
  if (!existsSync(legacyPath)) {
    throw new Error(`Legacy events file not found: ${legacyPath}`);
  }

  const explicitSegSize =
    flags["segment-size"] !== undefined
      ? Number.parseInt(String(flags["segment-size"]), 10)
      : undefined;
  if (
    flags["segment-size"] !== undefined &&
    (!Number.isInteger(explicitSegSize) || explicitSegSize <= 0)
  ) {
    throw new Error("--segment-size must be a positive integer.");
  }
  const segmentSize = resolveSegmentSize(explicitSegSize);
  const dryRun = flags["dry-run"] === true;
  const keepBackup = flags["keep-backup"] === true;

  const events = parseJsonlFile(legacyPath);
  let prevSeq = 0;
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (!Number.isInteger(ev.seq) || ev.seq <= prevSeq) {
      throw new Error(
        `Non-monotonic event seq at index ${i} in ${legacyPath}: got ${ev.seq}, expected > ${prevSeq}`,
      );
    }
    prevSeq = ev.seq;
  }

  const sealedChunks = [];
  let offset = 0;
  while (events.length - offset >= segmentSize) {
    sealedChunks.push(events.slice(offset, offset + segmentSize));
    offset += segmentSize;
  }
  const tailEvents = events.slice(offset);

  const plan = {
    ledgerDir,
    legacyPath,
    dryRun,
    segmentSize,
    totalEvents: events.length,
    sealedSegments: sealedChunks.map((chunk) => ({
      file: `${padSeq(chunk[0].seq)}-${padSeq(chunk[chunk.length - 1].seq)}.jsonl`,
      startSeq: chunk[0].seq,
      endSeq: chunk[chunk.length - 1].seq,
      count: chunk.length,
      snapshot: `${padSeq(chunk[chunk.length - 1].seq)}.json`,
    })),
    currentSegmentEvents: tailEvents.length,
    legacyAction: keepBackup ? "backup(events.jsonl.bak)" : "delete",
  };

  if (dryRun) {
    if (flags.json) {
      console.log(JSON.stringify(plan, null, 2));
    } else {
      console.log(
        `DRY RUN: ${plan.totalEvents} events -> ${plan.sealedSegments.length} sealed segment(s) + ${plan.currentSegmentEvents} active event(s) (segmentSize=${segmentSize})`,
      );
    }
    return;
  }

  const expectedState = reduceEvents(events);

  mkdirSync(eventsDir, { recursive: true });
  mkdirSync(snapshotsDir, { recursive: true });

  const rawState = createEmptyRawState();
  for (const chunk of sealedChunks) {
    const startSeq = chunk[0].seq;
    const endSeq = chunk[chunk.length - 1].seq;
    const segPath = join(
      eventsDir,
      `${padSeq(startSeq)}-${padSeq(endSeq)}.jsonl`,
    );
    const body = `${chunk.map((e) => JSON.stringify(e)).join("\n")}\n`;
    writeFileSync(segPath, body, "utf8");

    applyEventsToRawState(rawState, chunk);
    writeSnapshot(ledgerDir, rawState);
  }

  const currentPath = join(eventsDir, CURRENT_SEGMENT_FILENAME);
  const currentBody =
    tailEvents.length > 0
      ? `${tailEvents.map((e) => JSON.stringify(e)).join("\n")}\n`
      : "";
  writeFileSync(currentPath, currentBody, "utf8");

  // Verify migrated ledger reproduces identical reduced state before removing legacy file
  const migratedState = loadLedgerState(ledgerDir);
  if (stableStateDigest(migratedState) !== stableStateDigest(expectedState)) {
    throw new Error(
      `Migration verification failed: reduced state mismatch for ${ledgerDir}. Legacy ${legacyPath} was preserved.`,
    );
  }

  if (keepBackup) {
    renameSync(legacyPath, `${legacyPath}.bak`);
  } else {
    unlinkSync(legacyPath);
  }

  const result = { ...plan, verified: true };
  if (flags.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(
      [
        `Migrated PMO ledger: ${ledgerDir}`,
        `  Events:    ${result.totalEvents} (${result.sealedSegments.length} sealed segment(s), ${result.currentSegmentEvents} in current.jsonl)`,
        `  Snapshots: ${result.sealedSegments.length} written in snapshots/`,
        `  Legacy:    ${keepBackup ? "moved to events.jsonl.bak" : "removed events.jsonl"}`,
        `  Verified:  state parity OK (latestSeq=${migratedState.latestSeq})`,
      ].join("\n"),
    );
  }
}

main().catch((err) => {
  console.error(`Error: ${err.message}`);
  process.exit(1);
});
