// A fake OpenCode host: enough of the 2.7 plugin Context to run the office without OpenCode.
// Used by scripts/mock.ts (demo mode) and by the server tests.

import type { AgentDraft, AgentEditorLite, Decision, FormAnswer, ModelRefLite, SessionInfoLite, WorksteadCtx } from "../src/context.ts";

export interface MockMessage {
  role: "user" | "assistant";
  text: string;
  tools?: string[];
}

export interface MockHooks {
  prompt?: (sessionID: string, text: string, inboxID: string) => void;
  /** answers experimental.generate.text; without it generation fails, as it does with no provider set up */
  generate?: (prompt: string) => string | Promise<string>;
  permission?: (sessionID: string, requestID: string, decision: Decision) => void;
  formReply?: (sessionID: string, formID: string, answer: FormAnswer) => void;
  formCancel?: (sessionID: string, formID: string) => void;
}

export interface MockCalls {
  agentReloads: number;
  prompts: { sessionID: string; text: string; delivery?: string }[];
  created: { agent?: string; title?: string; model?: ModelRefLite }[];
  switched: { sessionID: string; model: ModelRefLite }[];
  generated: { prompt: string; model?: ModelRefLite }[];
  interrupts: string[];
  compacts: string[];
  permissions: { sessionID: string; requestID: string; decision: Decision }[];
  formReplies: { sessionID: string; formID: string; answer: FormAnswer }[];
  formCancels: { sessionID: string; formID: string }[];
}

export interface MockHost {
  ctx: WorksteadCtx;
  hooks: MockHooks;
  calls: MockCalls;
  emit(event: { type: string; data: Record<string, unknown>; location?: { directory: string } }): void;
  seed(info: { id: string; agent?: string; title?: string; cost?: number; tokens?: unknown; model?: unknown }, messages?: MockMessage[]): void;
  append(sessionID: string, message: MockMessage): void;
  agentOf(sessionID: string): string | undefined;
  /** Queue a permission/form that the host reports through permission.list / session.form.list (pending before load). */
  addPendingPermission(sessionID: string, request: { id: string; action: string; resources?: string[]; message?: string }): void;
  addPendingForm(sessionID: string, form: { id: string; title: string; fields?: unknown[] }): void;
  stop(): void;
}

class EventQueue implements AsyncIterable<unknown> {
  private items: unknown[] = [];
  private waiters: ((r: IteratorResult<unknown>) => void)[] = [];
  private done = false;

  push(value: unknown): void {
    if (this.done) return;
    const waiter = this.waiters.shift();
    if (waiter) waiter({ value, done: false });
    else this.items.push(value);
  }

  end(): void {
    this.done = true;
    for (const waiter of this.waiters.splice(0)) waiter({ value: undefined, done: true });
  }

  [Symbol.asyncIterator](): AsyncIterator<unknown> {
    return {
      next: () => {
        if (this.items.length) return Promise.resolve({ value: this.items.shift(), done: false });
        if (this.done) return Promise.resolve({ value: undefined, done: true });
        return new Promise((resolve) => this.waiters.push(resolve));
      },
      return: () => {
        this.end();
        return Promise.resolve({ value: undefined, done: true });
      },
    };
  }
}

export function createMockHost(defaults: { directory?: string; agents?: string[]; options?: Record<string, unknown> } = {}): MockHost {
  const hooks: MockHooks = {};
  const calls: MockCalls = { agentReloads: 0, prompts: [], created: [], switched: [], generated: [], interrupts: [], compacts: [], permissions: [], formReplies: [], formCancels: [] };
  const sessions = new Map<string, { info: SessionInfoLite; messages: MockMessage[] }>();
  const pendingPermissions = new Map<string, { id: string; action: string; resources?: string[]; message?: string }[]>();
  const pendingForms = new Map<string, { id: string; title: string; fields?: unknown[] }[]>();
  /** One queue per subscriber, as in OpenCode: ending one subscription must not end the others. */
  const queues = new Set<EventQueue>();
  let seq = 0;
  let seededAt = Date.now() - 60_000;

  const emit: MockHost["emit"] = (event) => {
    const full = { ...event, id: `evt_${++seq}`, created: Date.now() };
    for (const queue of queues) queue.push(full);
  };

  // Like OpenCode: the list is rebuilt from the built-in agents by replaying every transform.
  const transforms = new Set<(editor: AgentEditorLite) => void>();
  const agents = () => {
    const list = new Map<string, AgentDraft & { id: string }>();
    for (const id of defaults.agents ?? ["build", "designer", "docs", "ops", "plan", "qa", "researcher"]) list.set(id, { id, name: id, mode: "primary" });
    for (const transform of transforms) {
      transform({
        get: (id) => list.get(id),
        update(id, update) {
          const agent = list.get(id) ?? { id, name: id, mode: "primary" };
          update(agent);
          list.set(id, agent);
        },
      });
    }
    return [...list.values()];
  };

  const models = [
    { id: "claude-opus-5-6", providerID: "anthropic", name: "Claude Opus 5.6" },
    { id: "claude-sonnet-5-6", providerID: "anthropic", name: "Claude Sonnet 5.6" },
    { id: "claude-haiku-5-5", providerID: "anthropic", name: "Claude Haiku 5.5" },
    { id: "local-coder", providerID: "ollama", name: "Local Coder" },
    { id: "retired", providerID: "ollama", name: "Retired", status: "deprecated" },
  ].map((m) => ({ status: "active", enabled: true, limit: { context: 200_000, output: 32_000 }, ...m }));

  const ctx: WorksteadCtx = {
    model: {
      async list() { return { data: models }; },
      async default() { return { data: models[1] }; },
    },
    experimental: {
      generate: {
        async text(input) {
          calls.generated.push(input);
          if (!hooks.generate) throw new Error("No model is set up");
          return { text: await hooks.generate(input.prompt) };
        },
      },
    },
    agent: {
      async list() { return { data: agents() }; },
      async transform(callback) {
        transforms.add(callback);
        return { async dispose() { transforms.delete(callback); } };
      },
      async reload() { calls.agentReloads++; },
    },
    location: { directory: defaults.directory ?? process.cwd() },
    options: defaults.options ?? {},
    event: { subscribe: () => { const queue = new EventQueue(); queues.add(queue); return queue; } },
    session: {
      async list(input) {
        if (input?.directory && input.directory !== ctx.location.directory) return { data: [], cursor: {} };
        return { data: [...sessions.values()].map((s) => s.info), cursor: {} };
      },
      async create(input) {
        const id = `ses_mock_${++seq}`;
        const now = Date.now();
        const info: SessionInfoLite = { id, agent: input.agent, title: input.title, time: { created: now, updated: now } };
        sessions.set(id, { info, messages: [] });
        calls.created.push({ agent: input.agent, title: input.title, ...(input.model ? { model: input.model } : {}) });
        emit({ type: "session.created", data: { sessionID: id, agent: input.agent, title: input.title }, ...(input.location ? { location: input.location } : {}) });
        return info;
      },
      async prompt(input) {
        const s = sessions.get(input.sessionID);
        if (!s) throw new Error(`Unknown session ${input.sessionID}`);
        calls.prompts.push({ ...input });
        s.messages.push({ role: "user", text: input.text });
        if (s.info.time) s.info.time.updated = Date.now();
        const id = `msg_${++seq}`;
        hooks.prompt?.(input.sessionID, input.text, id);
        return { id, sessionID: input.sessionID, type: "user", delivery: "queue", time: { created: Date.now() }, payload: { text: input.text } };
      },
      async context(input) {
        const s = sessions.get(input.sessionID);
        if (!s) throw new Error(`Unknown session ${input.sessionID}`);
        return s.messages.map((m, i) =>
          m.role === "user"
            ? { type: "user", id: `m_${i}`, time: { created: 0 }, text: m.text }
            : {
                type: "assistant",
                id: `m_${i}`,
                time: { created: 0 },
                content: [
                  { type: "text", text: m.text },
                  ...(m.tools ?? []).map((name, j) => ({ type: "tool", id: `t_${i}_${j}`, name, state: { status: "completed" } })),
                ],
              },
        );
      },
      async switchModel(input) { calls.switched.push(input); },
      async interrupt(input) {
        calls.interrupts.push(input.sessionID);
        emit({ type: "session.execution.interrupted", data: { sessionID: input.sessionID, reason: "user" } });
        return { interrupted: true };
      },
      async compact(input) {
        calls.compacts.push(input.sessionID);
        emit({ type: "session.compaction.started", data: { sessionID: input.sessionID, reason: "manual" } });
        setTimeout(() => emit({ type: "session.compaction.ended", data: { sessionID: input.sessionID, reason: "manual", text: "Summary" } }), 600);
      },
      form: {
        async list(input) {
          return (pendingForms.get(input.sessionID) ?? []).map((f) => ({ ...f, sessionID: input.sessionID }));
        },
        async reply(input) {
          calls.formReplies.push(input);
          pendingForms.delete(input.sessionID);
          emit({ type: "form.replied", data: { id: input.formID, sessionID: input.sessionID, answer: input.answer } });
          hooks.formReply?.(input.sessionID, input.formID, input.answer);
        },
        async cancel(input) {
          calls.formCancels.push({ sessionID: input.sessionID, formID: input.formID });
          pendingForms.delete(input.sessionID);
          emit({ type: "form.cancelled", data: { id: input.formID, sessionID: input.sessionID } });
          hooks.formCancel?.(input.sessionID, input.formID);
        },
      },
    },
    permission: {
      async list(input) {
        return (pendingPermissions.get(input.sessionID) ?? []).map((p) => ({ ...p, sessionID: input.sessionID }));
      },
      async reply(input) {
        calls.permissions.push(input);
        pendingPermissions.delete(input.sessionID);
        emit({ type: "permission.replied", data: { sessionID: input.sessionID, requestID: input.requestID, reply: input.decision } });
        hooks.permission?.(input.sessionID, input.requestID, input.decision);
      },
    },
  };

  return {
    ctx,
    hooks,
    calls,
    emit,
    seed(info, messages = []) {
      seededAt += 1000;
      sessions.set(info.id, { info: { ...info, time: { created: seededAt, updated: seededAt } }, messages: [...messages] });
    },
    append(sessionID, message) {
      const s = sessions.get(sessionID);
      if (!s) throw new Error(`Unknown session ${sessionID}`);
      s.messages.push(message);
    },
    agentOf(sessionID) {
      return sessions.get(sessionID)?.info.agent;
    },
    addPendingPermission(sessionID, request) {
      pendingPermissions.set(sessionID, [...(pendingPermissions.get(sessionID) ?? []), request]);
    },
    addPendingForm(sessionID, form) {
      pendingForms.set(sessionID, [...(pendingForms.get(sessionID) ?? []), form]);
    },
    stop() {
      for (const queue of queues) queue.end();
    },
  };
}
