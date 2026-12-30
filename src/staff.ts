// Who works in a new office: only the lead developer, whose agent the office creates itself, so it works on every
// computer. The user hires the rest. Teams saved in the roster file (src/roster.ts) are not affected by this list.
export interface StaffMember {
  id: string;
  name: string;
  role: string;
  blurb: string;
  /** what the office tells their agent; without it they use an agent OpenCode already has */
  instructions?: string;
}

export const LEAD_ID = "lead-developer";

export const STAFF: readonly StaffMember[] = [
  {
    id: LEAD_ID, name: "Nora", role: "Lead developer", blurb: "architecture · hard changes · code review",
    instructions: "You are the most experienced developer on this project. You own its architecture and take on the changes that touch many parts at once. Read the code before you decide, name the trade-offs in plain words, and recommend one way forward. Write the code yourself when you are asked for a change, keep it as small as the problem allows, and run the project's checks before you report back. When you review work, start with what could break. If part of a job suits a colleague better, say who should get it and what to send them; the user passes work on.",
  },
];
