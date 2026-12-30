// Writes what a new employee specializes in, from their job title. One short model call without a session;
// when that is not possible a plain text is used, so hiring never depends on it.

import type { ModelRefLite, WorksteadCtx } from "./context.ts";
import { LIMITS } from "./roster.ts";
import { asRecord, asString } from "./util.ts";

const TIMEOUT_MS = 30_000;

export interface JobRequest {
  role: string;
  /** an agent OpenCode already has, with its own description */
  agent?: { id: string; description?: string };
  model?: ModelRefLite;
}

export interface JobText {
  blurb: string;
  instructions: string;
  /** false when no model could write it and this is the plain text */
  written: boolean;
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** Cut at a word, so a long answer still reads well. */
function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  return text.slice(0, max + 1).replace(/[\s·,;]+\S*$/, "").slice(0, max);
}

function plain(role: string): JobText {
  return {
    blurb: cut(`${role} work · questions · reviews`, LIMITS.blurb),
    instructions: `You take care of the ${role} work in this project. Read the files that matter before you decide anything, and follow the way the project already does things. Keep changes small, check them before you report back, and say what you could not check.`,
    written: false,
  };
}

function promptFor({ role, agent }: JobRequest): string {
  return [
    "Write the profile of someone joining a small team of AI agents that works on a software project.",
    `Their job title: ${JSON.stringify(role)}`,
    ...(agent ? [`They already exist as the agent ${JSON.stringify(agent.id)}, described as: ${JSON.stringify((agent.description ?? "").slice(0, 600))}`] : []),
    "",
    'Reply with one JSON object and nothing else: {"blurb": "...", "instructions": "..."}',
    '- blurb: what they specialize in. Three to five short areas separated by " · ", at most 90 characters, no full sentence.',
    "- instructions: four to six plain sentences that speak to them as \"you\": what they own, how they go about it, what they check before reporting back, and what they leave alone unless asked. At most 900 characters, no headings or lists.",
    "Be specific to the job. Do not invent facts about the project. Write in the language of the job title.",
  ].join("\n");
}

/** The blurb and instructions out of a model's answer, also when it wrapped the JSON in other text. */
export function readJobText(answer: string): Omit<JobText, "written"> | undefined {
  try {
    const raw = asRecord(JSON.parse(answer.slice(answer.indexOf("{"), answer.lastIndexOf("}") + 1)));
    const blurb = cut(oneLine(asString(raw.blurb) ?? ""), LIMITS.blurb);
    const instructions = (asString(raw.instructions) ?? "").trim().slice(0, LIMITS.instructions);
    return blurb && instructions ? { blurb, instructions } : undefined;
  } catch {
    return undefined;
  }
}

export async function describeJob(ctx: WorksteadCtx | undefined, job: JobRequest, log: (message: string) => void): Promise<JobText> {
  const generate = ctx?.experimental?.generate ?? ctx?.generate;
  if (!ctx || !generate) return plain(job.role);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("no answer in time")), TIMEOUT_MS); });
    const write = async () => {
      const model = job.model ?? asRecord(await ctx.model?.default()).data;
      const { text } = await generate.text({ prompt: promptFor(job), ...(model ? { model: { id: model.id, providerID: model.providerID } } : {}) }, { signal });
      return readJobText(text);
    };
    const text = await Promise.race([write(), late]);
    if (text) return { ...text, written: true };
    log("the model's description of a new employee could not be read");
  } catch (err) {
    log(`could not describe a new employee: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    clearTimeout(timer);
  }
  return plain(job.role);
}
