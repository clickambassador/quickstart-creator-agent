export interface MockCall {
  id: string;
  method: string;
  path: string;
  query: Record<string, string>;
  headers: Record<string, string | undefined>;
  // biome-ignore lint/suspicious/noExplicitAny: the request body as sent
  body: any;
  status: number;
}
export declare const SAMPLE_ID: string;
export declare function sample(schema: unknown): unknown;
export declare function startMock(options?: {
  port?: number;
  // biome-ignore lint/suspicious/noExplicitAny: a sampled response body
  overrides?: Record<string, (body: any) => any>;
}): Promise<{ url: string; calls: MockCall[]; close(): Promise<void> }>;
