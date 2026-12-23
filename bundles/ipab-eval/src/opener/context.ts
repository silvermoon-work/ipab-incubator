export interface InspectedBundle {
  cid: string;
  schemaCid: string;
  entry: string;
  title?: string;
}

export interface AppContext {
  inspectBundle(cid: string): Promise<InspectedBundle>;
  readFile(cid: string, path: string): Promise<ReadableStream<Uint8Array>>;
}
