// Hosted-service stand-in for @infinitum/ai: only the symbols the vendored engine needs.
// Products import the real AI router from Infinitum Nexus; this service deliberately runs no
// second provider stack — its models are wired through src/predict/anthropic.mjs, which
// implements the small slice of the router contract the report agent uses (chat with tools),
// speaking the Anthropic Messages wire format that every configured provider path here
// already emits (direct Claude, the OpenAI-compatible translator, Google free tier, mock).

/** An AI-layer error carrying the last HTTP status seen, matched by the agent loop. */
export class AiError extends Error {
  readonly status?: number;
  readonly attempts: { status?: number }[];
  constructor(message: string, status?: number) {
    super(message);
    this.name = "AiError";
    this.status = status;
    this.attempts = [];
  }
}

export type Tier = "smart" | "fast";

export interface ToolCall {
  id: string;
  name: string;
  arguments?: Record<string, unknown>;
}

/** One turn of the neutral conversation the agent loop maintains. */
export interface ChatMessage {
  role: "user" | "assistant" | "tool";
  content: string;
  /** For role "tool": which assistant tool call this answers. */
  toolCallId?: string;
  /** For role "assistant": tool calls the model made this turn. */
  toolCalls?: ToolCall[];
}

/** What the report agent's router must answer per call. */
export interface RouterReply {
  text: string;
  toolCalls: ToolCall[];
  usage: { inputTokens: number; outputTokens: number };
}

export interface AiRouter {
  chat(req: {
    system?: string;
    messages: ChatMessage[];
    tools?: { name: string; description: string; parameters: Record<string, unknown> }[];
    maxTokens?: number;
    tier?: Tier;
  }): Promise<RouterReply>;
}

/** Never configured here on purpose: hosts pass their router explicitly. */
export function sharedRouter(): AiRouter {
  throw new AiError("No model router is configured in the hosted service; pass one explicitly");
}
