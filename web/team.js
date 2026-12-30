// Ask several specialists the same question and read their answers in the panel beside the office, one open at a time.

import { plain, render as formatted } from "./markdown.js";

const $ = (id) => document.getElementById(id);
const CLOSED_KEY = "workstead:team-closed";

const STATUS = {
  sent: "Waiting to start", working: "Working on it…", waiting: "Needs you first. Open their desk to answer.",
  done: "", failed: "Hit an error", stopped: "Stopped before answering",
};

/** All answers as one text, for pasting somewhere else. */
export function asText(round) {
  const parts = round.members.map((m) => `## ${m.name} (${m.role})\n\n${m.answer || STATUS[m.status] || "No written answer"}`);
  return [`# ${round.question}`, ...parts].join("\n\n");
}

export function createTeam({ openDesk, statusLabel, statusOf, onChange, onAsked }) {
  const els = {
    open: $("team-open"), title: $("team-title"), question: $("team-question"), answers: $("team-answers"), copy: $("team-copy"), close: $("team-close"),
    dialog: $("team-dialog"), form: $("team-form"), text: $("team-text"), targets: $("team-targets"), busy: $("team-busy"),
    note: $("team-note"), send: $("team-send"), keep: $("team-continue"), cancel: $("team-cancel"),
  };
  let state = null;
  let round = null;
  let loadedRev = 0;
  let loading = false;
  let sending = false;
  let closed = "";
  try { closed = localStorage.getItem(CLOSED_KEY) || ""; } catch { /* storage may be off */ }

  const chosen = () => [...els.targets.querySelectorAll("input:checked")].map((x) => x.value);

  /** Closed, a person is a name and the first lines of the answer. Opening one closes the others. */
  function buildCard(m) {
    const card = document.createElement("details");
    card.className = "team-card";
    card.name = "team-answer";
    card.dataset.seat = m.seat;
    const summary = document.createElement("summary");
    const name = document.createElement("strong");
    name.textContent = m.name;
    const role = document.createElement("span");
    role.className = "team-role";
    role.textContent = m.role;
    const line = document.createElement("span");
    line.className = "team-line";
    summary.append(name, role, line);
    const body = document.createElement("div");
    body.className = "team-answer";
    const open = document.createElement("button");
    open.type = "button";
    open.className = "btn small";
    open.textContent = `Talk to ${m.name}`;
    open.addEventListener("click", () => openDesk(m.seat, round.members.find((x) => x.seat === m.seat)?.sessionID));
    card.append(summary, body, open);
    return card;
  }

  /** There are answers to show: asked in the project on screen, and not closed. */
  const visible = () => !!round && round.id !== closed && (!round.directory || round.directory === state?.directory);

  function render() {
    if (!visible()) return;
    const pending = round.members.filter((m) => ["sent", "working", "waiting"].includes(m.status)).length;
    els.title.textContent = pending ? `${round.members.length - pending} of ${round.members.length} answered` : "The team's answers";
    els.question.textContent = round.question;
    els.copy.disabled = !round.members.some((m) => m.answer);
    if (els.answers.dataset.round !== round.id) {
      els.answers.dataset.round = round.id;
      els.answers.replaceChildren(...round.members.map(buildCard));
      els.answers.scrollTop = 0;
    }
    for (const m of round.members) {
      const card = els.answers.querySelector(`[data-seat="${CSS.escape(m.seat)}"]`);
      const text = m.answer || (m.status === "done" ? "Finished without a written answer" : STATUS[m.status]);
      card.dataset.status = m.status;
      if (card.shown === text) continue; // keep the selection
      card.shown = text;
      card.querySelector(".team-line").textContent = m.answer ? plain(m.answer).slice(0, 200) : text;
      card.querySelector(".team-answer").replaceChildren(m.answer ? formatted(m.answer) : text);
    }
  }

  async function load() {
    if (loading || !state || state.teamRev === loadedRev) return;
    loading = true;
    const rev = state.teamRev;
    let ok = false;
    try {
      const res = await fetch("/api/team");
      if (!res.ok) throw new Error(String(res.status));
      round = (await res.json()).round;
      loadedRev = rev;
      ok = true;
      render();
      onChange();
    } catch {
      // the next state update tries again
    } finally {
      loading = false;
    }
    if (ok) load(); // more may have happened meanwhile
  }

  /** Rebuild the choices when the team changed, keeping what was picked. New people start picked. */
  function syncTargets() {
    const key = JSON.stringify(state.staff.map((m) => [m.id, m.name, m.role]));
    if (els.targets.dataset.key === key) return;
    els.targets.dataset.key = key;
    const off = new Set([...els.targets.querySelectorAll("input:not(:checked)")].map((x) => x.value));
    els.targets.replaceChildren(...state.staff.map((m) => {
      const label = document.createElement("label");
      const input = document.createElement("input");
      input.type = "checkbox";
      input.value = m.id;
      input.checked = !off.has(m.id);
      const name = document.createElement("span");
      name.textContent = `${m.name}, ${m.role}`;
      const now = document.createElement("small");
      now.dataset.seat = m.id;
      label.append(input, name, now);
      return label;
    }));
  }

  function updateDialog() {
    syncTargets();
    const picked = chosen();
    for (const small of els.targets.querySelectorAll("small")) {
      const seat = state.staff.find((m) => m.id === small.dataset.seat);
      if (seat) small.textContent = statusLabel(seat);
    }
    const busy = state.staff.filter((m) => picked.includes(m.id) && ["busy", "waiting"].includes(statusOf(m)) && els.keep.checked);
    els.busy.hidden = !busy.length;
    els.busy.textContent = `${busy.map((m) => m.name).join(", ")} will answer after the current work.`;
    els.send.textContent = picked.length === 1 ? "Ask 1 specialist" : `Ask ${picked.length} specialists`;
    els.send.disabled = sending || !picked.length || !els.text.value.trim();
  }

  function openDialog() {
    els.note.textContent = "";
    updateDialog();
    els.dialog.showModal();
    els.text.focus();
  }

  async function send() {
    const seats = chosen();
    const text = els.text.value.trim();
    if (sending || !seats.length || !text) return;
    sending = true;
    updateDialog();
    els.note.textContent = "";
    try {
      const res = await fetch("/api/team", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ seats, text, continue: els.keep.checked, confirm: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
      els.text.value = "";
      els.dialog.close();
      onAsked();
    } catch (err) {
      els.note.textContent = err instanceof Error ? err.message : String(err);
    } finally {
      sending = false;
      updateDialog();
    }
  }

  els.open.addEventListener("click", openDialog);
  els.cancel.addEventListener("click", () => els.dialog.close());
  els.form.addEventListener("input", updateDialog);
  els.form.addEventListener("submit", (e) => {
    e.preventDefault(); // stay open until the server has accepted it
    send();
  });
  els.close.addEventListener("click", () => {
    closed = round?.id ?? "";
    try { localStorage.setItem(CLOSED_KEY, closed); } catch { /* only this visit, then */ }
    onChange();
    els.open.focus();
  });
  els.copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(asText(round));
      els.copy.textContent = "Copied";
    } catch {
      els.copy.textContent = "Copy failed";
    }
    setTimeout(() => { els.copy.textContent = "Copy all"; }, 1500);
  });

  return {
    visible,
    update(next) {
      state = next;
      els.open.disabled = false;
      if (els.dialog.open) updateDialog();
      render();
      load();
    },
  };
}
