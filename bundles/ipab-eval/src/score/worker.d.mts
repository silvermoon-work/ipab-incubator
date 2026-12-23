export declare function computeDirCid(dirPath: string): Promise<string>;

export declare function executeWorkerPayload(payload: {
  entryFull: string;
  runDir?: string;
  runCid?: string;
  run?: unknown;
  transcript?: unknown[];
  snapshotDir?: string;
  graderDir?: string;
  graderCid?: string;
  grader?: unknown;
}): Promise<unknown>;
