// The six people of the demo and the tests. All but the lead stand for agents the user already has in OpenCode.

import { STAFF, type StaffMember } from "../src/staff.ts";

export const DEMO_TEAM: readonly StaffMember[] = [
  { id: "designer", name: "Lena", role: "Designer", blurb: "UI/UX · design systems · frontend polish" },
  { id: "docs", name: "Theo", role: "Docs", blurb: "READMEs · guides · changelogs" },
  { id: "ops", name: "Kai", role: "Ops", blurb: "builds · CI · tooling · releases" },
  { id: "qa", name: "Sana", role: "QA", blurb: "repros · tests · edge cases" },
  { id: "researcher", name: "Mira", role: "Research", blurb: "web · codebase · sourced briefs" },
  ...STAFF,
];
