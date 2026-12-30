// Demo mode: runs the real plugin entry against a fake OpenCode host so the office UI
// can be developed and shown without an OpenCode process.  npm run dev

import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import plugin from "../src/plugin.ts";
import { Roster } from "../src/roster.ts";
import { DEMO_TEAM } from "./demo-team.ts";
import { createMockHost } from "./mock-ctx.ts";

const port = Number(process.env.WORKSTEAD_PORT ?? 4780);
const dataFile = join(tmpdir(), `workstead-mock-${port}.json`);
// The demo shows a team at work. WORKSTEAD_FRESH=1 shows what a new install looks like.
if (!existsSync(dataFile) && !process.env.WORKSTEAD_FRESH) new Roster({ file: dataFile, staff: DEMO_TEAM }).save();
const host = createMockHost({ directory: process.cwd(), options: { port, host: "127.0.0.1", dataFile } });

const timers = new Set<ReturnType<typeof setTimeout>>();
function later(ms: number, fn: () => void): void {
  const t = setTimeout(() => {
    timers.delete(t);
    fn();
  }, ms);
  timers.add(t);
}

function chunks(text: string, n: number): string[] {
  const size = Math.max(1, Math.ceil(text.length / n));
  const out: string[] = [];
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
  return out;
}

const REPLIES: Record<string, { tool: string; text: string }> = {
  designer: {
    tool: "edit",
    text: "On it. I'll keep it to **one clear change**:\n\n- tighten the desk cards in `web/style.css`\n- keep the oak-and-green palette\n- check contrast on the status chips\n\nI'll report what changed when I'm done.",
  },
  docs: {
    tool: "write",
    text: "Drafted. I'll describe only what the code actually does, add the opencode.json snippet, and list what is still unverified.",
  },
  ops: {
    tool: "bash",
    text: "Done. Build and tests run clean locally, and the only step I did not touch is your global OpenCode config.",
  },
  qa: {
    tool: "bash",
    text: "Checked the edge cases: empty messages are rejected, unknown seats are rejected, and non-JSON posts are refused. Added a regression test for each.",
  },
  researcher: {
    tool: "websearch",
    text: "Short answer: the v2.7 plugin context can prompt a session, create one per agent, reply to permissions and forms, and interrupt a run. Sources are in the notes.",
  },
  default: { tool: "read", text: "Looked through the workspace and wrote up what I found." },
};

let seq = 0;

function streamReply(sessionID: string, text: string, tools: string[], then?: () => void): void {
  const messageID = `m_live_${++seq}`;
  host.emit({ type: "session.text.started", data: { sessionID, assistantMessageID: messageID, ordinal: 0 } });
  let at = 0;
  for (const chunk of chunks(text, 7)) {
    at += 85;
    later(at, () => host.emit({ type: "session.text.delta", data: { sessionID, assistantMessageID: messageID, ordinal: 0, delta: chunk } }));
  }
  later(at + 80, () => {
    host.append(sessionID, { role: "assistant", text, tools });
    host.emit({ type: "session.text.ended", data: { sessionID, assistantMessageID: messageID, ordinal: 0, text } });
    host.emit({ type: "session.execution.succeeded", data: { sessionID } });
    then?.();
  });
}

// Kai (ops) asks for approval before "running a command".
const pendingOps = new Set<string>();
function startOps(sessionID: string): void {
  host.emit({ type: "session.execution.started", data: { sessionID } });
  const callID = `t_live_${++seq}`;
  later(280, () => host.emit({ type: "session.tool.input.started", data: { sessionID, assistantMessageID: "m_live", id: callID, name: "bash" } }));
  later(620, () =>
    host.emit({
      type: "permission.asked",
      data: { id: `perm_${++seq}`, sessionID, action: "bash", resources: ["npm install"], message: "Run npm install in Workstead to add the dev dependencies?" },
    }),
  );
  pendingOps.add(sessionID);
}
host.hooks.permission = (sessionID, _requestID, decision) => {
  if (!pendingOps.delete(sessionID)) return;
  if (decision === "reject") streamReply(sessionID, "Understood — I won't run that command. Tell me how you'd like to proceed instead.", []);
  else streamReply(sessionID, REPLIES.ops.text, ["bash"]);
};

// Mira (researcher) asks a follow-up question once per session.
const formAsked = new Set<string>();
let formSeq = 0;
function askResearchForm(sessionID: string): void {
  formAsked.add(sessionID);
  host.emit({
    type: "form.created",
    data: {
      form: {
        id: `form_${++formSeq}`,
        sessionID,
        title: "How deep should the research go?",
        fields: [
          { key: "scope", type: "string", title: "Scope", description: "What should I focus on?", placeholder: "e.g. official docs only", required: true },
          { key: "depth", type: "string", title: "Depth", options: [{ value: "brief", label: "Brief" }, { value: "deep", label: "Deep dive" }], default: "brief" },
        ],
      },
    },
  });
}
host.hooks.formReply = (sessionID, _formID, answer) => {
  host.emit({ type: "session.execution.started", data: { sessionID } });
  const depth = answer.depth === "deep" ? "deep dive" : "brief";
  const scope = typeof answer.scope === "string" && answer.scope.trim() ? answer.scope.trim() : "the main question";
  streamReply(sessionID, `Got it — a ${depth} focused on ${scope}. Starting there.`, []);
};

// A helper subagent that runs alongside Mira (researcher): appears as "+1 helping", finishes on its own.
function spawnHelper(sessionID: string): void {
  const childID = `ses_mock_kid_${++seq}`;
  const title = "Scan the workspace";
  host.seed({ id: childID, agent: "explore", title });
  host.emit({ type: "session.created", data: { sessionID: childID, parentID: sessionID, agent: "explore", title } });
  host.emit({ type: "session.execution.started", data: { sessionID: childID } });
  later(240, () => host.emit({ type: "session.tool.input.started", data: { sessionID: childID, assistantMessageID: "m_kid", id: `t_kid_${seq}`, name: "grep" } }));
  later(700, () => host.emit({ type: "session.tool.success", data: { sessionID: childID, assistantMessageID: "m_kid", id: `t_kid_${seq}`, content: [] } }));
  later(900, () => {
    const text = "Found three files that mention the office layout.";
    host.append(childID, { role: "assistant", text, tools: ["grep"] });
    host.emit({ type: "session.text.ended", data: { sessionID: childID, assistantMessageID: "m_kid", ordinal: 0, text } });
    host.emit({ type: "session.usage.updated", data: { sessionID: childID, cost: 0.002, tokens: { input: 900, output: 60 } } });
    host.emit({ type: "session.execution.succeeded", data: { sessionID: childID } });
  });
}

host.hooks.prompt = (sessionID, _text, inboxID) => {
  host.emit({ type: "session.inbox.enqueued", data: { sessionID, inboxID } });
  later(120, () => host.emit({ type: "session.inbox.delivered", data: { sessionID, inboxID } }));
  const agent = host.agentOf(sessionID) ?? "default";
  if (agent === "ops" && !pendingOps.has(sessionID)) {
    startOps(sessionID);
    return;
  }
  const reply = REPLIES[agent] ?? REPLIES.default;
  later(140, () => host.emit({ type: "session.execution.started", data: { sessionID } }));
  const callID = `t_live_${++seq}`;
  later(420, () => host.emit({ type: "session.tool.input.started", data: { sessionID, assistantMessageID: "m_live", id: callID, name: reply.tool } }));
  later(860, () => {
    host.emit({ type: "session.tool.success", data: { sessionID, assistantMessageID: "m_live", id: callID, content: [] } });
    host.emit({ type: "session.usage.updated", data: { sessionID, cost: agent === "designer" ? 1.852 : 0.012, tokens: agent === "designer" ? { input: 216_200, output: 18_710 } : { input: 4200, output: 310 } } });
    host.emit({ type: "session.step.ended", data: { sessionID, tokens: { input: 4200, output: 310, cache: { read: agent === "designer" ? 168_000 : 21_000, write: 0 } } } });
    if (agent === "researcher") spawnHelper(sessionID);
    streamReply(sessionID, reply.text, [reply.tool], agent === "researcher" && !formAsked.has(sessionID) ? () => later(250, () => askResearchForm(sessionID)) : undefined);
  });
};

// Stands in for the model that writes a new employee's specialization.
host.hooks.generate = async (prompt) => {
  await new Promise((resolve) => setTimeout(resolve, 900));
  const role = /job title: "(.*)"/.exec(prompt)?.[1] ?? "Specialist";
  return JSON.stringify({
    blurb: `${role} plans · hands-on ${role.toLowerCase()} work · final checks`,
    instructions: `You own the ${role} work in this project. Read the files that matter before you start, and follow what the project already does. Work in small steps and check each one. Report what changed, what you checked and what is still open. Leave everything outside your job alone unless you are asked.`,
  });
};

// Two desks start with history; docs, ops and qa get a fresh session on first message.
host.seed({ id: "ses_mock_lena", agent: "designer", title: "Lena — Designer", cost: 1.84, tokens: { input: 212_000, output: 18_400 }, model: { id: "claude-sonnet-5-6", providerID: "anthropic" } }, [
  { role: "user", text: "Sketch the office layout for five specialists." },
  {
    role: "assistant",
    text: "One open room, five desks in two rows, chat panel sliding in from the right. Warm oak floor, charcoal walls, green plants — matches the Workstead logo.",
    tools: ["read"],
  },
]);
host.seed({ id: "ses_mock_mira", agent: "researcher", title: "Mira — Research" }, [
  { role: "user", text: "What can the OpenCode 2.7 plugin API do?" },
  {
    role: "assistant",
    text: "It exposes session.prompt, session.form.reply, session.create and permission.reply through @opencode/plugin — enough to chat with agents and answer their questions straight from the office.",
    tools: ["websearch"],
  },
]);

// A second project, so there is something to switch to. Its Sana waits for an approval.
const shop = createMockHost({ directory: join(process.cwd(), "..", "corner-shop"), options: host.ctx.options as Record<string, unknown> });
shop.seed({ id: "ses_shop_sana", agent: "qa", title: "Check the checkout page" }, [{ role: "user", text: "Check the checkout page." }]);
shop.seed({ id: "ses_shop_theo", agent: "docs", title: "Write the shop guide" });
shop.hooks.generate = host.hooks.generate;
shop.addPendingPermission("ses_shop_sana", { id: "perm_shop", action: "bash", resources: ["npm test"], message: "Run the checkout tests?" });

const cleanup = await plugin.setup(host.ctx as unknown as Parameters<typeof plugin.setup>[0]);
const closeShop = await plugin.setup(shop.ctx as unknown as Parameters<typeof plugin.setup>[0]);
console.log(`[workstead] mock mode on port ${port} — open the office URL above, Ctrl+C to stop`);

const shutdown = async () => {
  for (const t of timers) clearTimeout(t);
  host.stop();
  shop.stop();
  await closeShop?.();
  await cleanup?.();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
