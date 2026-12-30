// The slice of OpenCode 2.7's plugin Context that Workstead uses.
// Structural on purpose: the real ctx is checked against it in plugin.ts,
// and tests/mock can run without an OpenCode process.

/** steer: reaches the agent during its current run. queue: waits until that run is over. */
export type Delivery = "steer" | "queue";

export type Decision = "once" | "always" | "reject";

export interface SessionInfoLite {
  id: string;
  parentID?: string;
  agent?: string;
  title?: string;
  location?: { directory?: string };
  time?: { created?: number; updated?: number };
  /** running totals of the conversation, in USD and tokens */
  cost?: number;
  tokens?: unknown;
  model?: unknown;
}

export type FormAnswer = Record<string, string | number | boolean | string[]>;

/** Which model to use. `id` is the id OpenCode lists it under. */
export interface ModelRefLite {
  id: string;
  providerID: string;
}

/** One stateless answer from a model: no session, tools or history. */
export interface GenerateLite {
  text(input: { prompt: string; model?: ModelRefLite }, options?: { signal?: AbortSignal }): Promise<{ text: string }>;
}

/** The parts of an OpenCode agent the office sets for its employees. */
export interface AgentDraft {
  name: string;
  description?: string;
  mode: "subagent" | "primary" | "all";
  instructions?: string | { selected: string; unselected: string };
  model?: ModelRefLite;
}

export interface AgentEditorLite {
  get(id: string): AgentDraft | undefined;
  update(id: string, update: (agent: AgentDraft) => void): void;
}

export interface AgentDomainLite {
  list(): Promise<unknown>;
  /** Adds a callback that OpenCode replays whenever it rebuilds its agent list. */
  transform(callback: (editor: AgentEditorLite) => void): Promise<{ dispose(): Promise<void> }>;
  reload(): Promise<void>;
}

export interface WorksteadCtx {
  location: { directory: string };
  options?: Readonly<Record<string, unknown>>;
  /** missing in hosts that cannot add agents; hiring is then limited to agents that exist */
  agent?: AgentDomainLite;
  /** missing in hosts without a model list; everyone then uses OpenCode's default, and context sizes are shown without a limit */
  model?: {
    list(input?: { location?: { directory?: string }; types?: readonly string[] }): Promise<unknown>;
    default(): Promise<unknown>;
  };
  experimental?: { generate?: GenerateLite };
  /** older name of experimental.generate */
  generate?: GenerateLite;
  event: { subscribe(): AsyncIterable<unknown> };
  session: {
    list(input?: { directory?: string; limit?: number; cursor?: string }): Promise<unknown>;
    create(input: { agent?: string; title?: string; model?: ModelRefLite; location?: { directory: string } }): Promise<SessionInfoLite>;
    prompt(input: { sessionID: string; text: string; delivery?: Delivery }): Promise<unknown>;
    context(input: { sessionID: string }): Promise<unknown>;
    switchModel?(input: { sessionID: string; model: ModelRefLite }): Promise<unknown>;
    interrupt(input: { sessionID: string }): Promise<unknown>;
    /** Replaces the conversation's history with a summary. Missing in older hosts. */
    compact?(input: { sessionID: string }): Promise<unknown>;
    form: {
      list(input: { sessionID: string }): Promise<unknown>;
      reply(input: { sessionID: string; formID: string; answer: FormAnswer }): Promise<unknown>;
      cancel(input: { sessionID: string; formID: string; message?: string }): Promise<unknown>;
    };
  };
  permission: {
    list(input: { sessionID: string }): Promise<unknown>;
    reply(input: { sessionID: string; requestID: string; decision: Decision; message?: string }): Promise<unknown>;
  };
}
