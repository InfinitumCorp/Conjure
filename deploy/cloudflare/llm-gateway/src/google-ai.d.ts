export declare const GOOGLE_BASE: string;
export declare const STATIC_FALLBACK: string[];
export declare class GoogleUnavailable extends Error { tried: string[]; constructor(message: string, tried?: string[]); }
export declare const googleKey: (env?: Record<string, unknown>) => string;
export declare function rankModels(models: unknown[]): { smart: string[]; fast: string[] };
export declare class GoogleRouter {
  constructor(o?: { env?: Record<string, unknown>; fetchImpl?: typeof fetch; now?: () => number; timeoutMs?: number });
  readonly available: boolean;
  chat(body: Record<string, unknown>, o?: { tier?: "smart" | "fast"; signal?: AbortSignal }): Promise<any>;
}
export declare function sharedGoogle(env?: Record<string, unknown>): GoogleRouter | null;
export declare const resetSharedGoogle: () => void;
