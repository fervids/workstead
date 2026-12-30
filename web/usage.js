// Cost, tokens and how full each conversation is.

import { el, postJson } from "./api.js";

const $ = (id) => document.getElementById(id);
/** A conversation this full is worth summarizing or restarting. */
const LONG = 0.75;

export function count(n) {
  if (n < 1000) return String(n);
  if (n < 999_500) return `${(n / 1000).toFixed(n < 9950 ? 1 : 0)}k`;
  return `${(n / 1_000_000).toFixed(1)}M`;
}

export function money(usd) {
  if (!usd) return "$0";
  return usd < 0.01 ? "under $0.01" : `$${usd.toFixed(2)}`;
}

const share = (context) => (context?.limit ? Math.min(1, context.used / context.limit) : undefined);
export const isLong = (seat) => (share(seat.context) ?? 0) >= LONG;

export function describeContext(context) {
  if (!context) return "";
  const part = share(context);
  return part === undefined ? `${count(context.used)} tokens` : `${Math.round(part * 100)}% full, ${count(context.used)} of ${count(context.limit)}`;
}

export function createUsage() {
  const open = $("usage-open");
  const dialog = $("usage");
  const box = $("chat-usage");
  const text = $("chat-usage-text");
  const compact = $("chat-compact");
  let state = null;
  let shown = null;    // the seat in the chat panel
  let note = null;     // { sessionID, text } about the last press of the button
  let rowsKey = "";

  function row(name, usage, seat) {
    const tr = document.createElement("tr");
    const head = el("th", "", name);
    head.scope = "row";
    const current = el("td");
    const part = share(seat?.context);
    if (part !== undefined) {
      const meter = document.createElement("meter");
      Object.assign(meter, { min: 0, max: 1, high: LONG, optimum: 0, value: part });
      meter.setAttribute("aria-hidden", "true"); // the text beside it says the same
      current.append(meter);
    }
    if (seat) {
      current.dataset.long = String(isLong(seat));
      current.append(document.createTextNode(describeContext(seat.context) || (seat.sessionID ? "Known after the next reply" : "None yet")));
    }
    tr.append(head, el("td", "", String(usage.conversations)), el("td", "", count(usage.tokens)), el("td", "", money(usage.cost)), current);
    return tr;
  }

  function renderDialog() {
    const rows = state.staff.map((m) => [m.name, m.usage, m]);
    if (state.otherUsage.conversations) rows.push(["Agents without a desk", state.otherUsage]);
    const key = JSON.stringify(rows.map(([name, usage, seat]) => [name, usage, seat?.context, seat?.sessionID]));
    if (key === rowsKey) return;
    rowsKey = key;
    $("usage-rows").replaceChildren(...rows.map((r) => row(...r)));
    const total = { conversations: 0, tokens: 0, cost: 0 };
    for (const [, usage] of rows) for (const k of Object.keys(total)) total[k] += usage[k];
    $("usage-total").replaceChildren(row("Total", total));
  }

  function renderChat(seat) {
    shown = seat;
    const parts = seat?.usage && seat.sessionID ? [describeContext(seat.context), seat.cost !== undefined && money(seat.cost)].filter(Boolean) : [];
    box.hidden = !parts.length;
    if (box.hidden) return;
    const long = isLong(seat);
    const said = note?.sessionID === seat.sessionID ? note.text : "";
    box.dataset.long = String(long);
    text.textContent = seat.compacting ? "Summarizing this conversation…" : said || `${long ? "Getting long: " : ""}${parts.join(" · ")}`;
    compact.hidden = !long;
    compact.disabled = seat.compacting;
    compact.title = "OpenCode replaces the older messages with a summary, so the agent has room to keep going. It can lose small details.";
  }

  open.addEventListener("click", () => {
    renderDialog();
    dialog.showModal();
  });
  compact.addEventListener("click", async () => {
    const sessionID = shown?.sessionID;
    if (!sessionID) return;
    note = { sessionID, text: "Asked for a summary…" };
    renderChat(shown);
    compact.disabled = true;
    try {
      await postJson("/api/control", { action: "compact", sessionID });
      note = null;
    } catch (err) {
      note = { sessionID, text: err instanceof Error ? err.message : String(err) };
    }
    renderChat(shown);
  });

  return {
    renderChat,
    update(next) {
      state = next;
      const long = state.staff.filter(isLong);
      open.hidden = !state.otherUsage; // hidden in minimal privacy
      open.dataset.long = String(long.length > 0);
      const label = long.length ? `Usage: ${long.length} getting long` : "Usage";
      if (open.textContent !== label) open.textContent = label;
      open.title = long.length ? `${long.map((m) => m.name).join(", ")}: this conversation is nearly full` : "Cost and tokens per person";
      if (dialog.open) renderDialog();
    },
  };
}
