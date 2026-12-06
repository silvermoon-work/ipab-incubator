export interface BundleInspection {
  targetCid: string;
  cid: string;
  title: string;
  description: string;
  entry: string;
  contentType: string;
  schemaCid: string;
  files: string[];
  swarm?: string;
}

export interface AppContext {
  inspectBundle(
    reference: string,
    options?: { signal?: AbortSignal; swarm?: string },
  ): Promise<BundleInspection>;
  readFile(
    cid: string,
    path: string,
    options?: { signal?: AbortSignal },
  ): Promise<ReadableStream<Uint8Array>>;
}
