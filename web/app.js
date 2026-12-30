// Workstead office UI. Plain ES module, no build step, no third-party code.
// All text that comes from OpenCode (agent names, messages, paths) is written with
// textContent / createTextNode — never innerHTML.

import { ACTIVITY_LABELS, DESKS, TILE, createSim } from "./sim.js";
import { ROOM_H, ROOM_W, createRoom, paintPortrait } from "./room.js";
import { createPeople } from "./people.js";
import { createProjects } from "./projects.js";
import { createFeed } from "./feed.js";
import { createTeam } from "./team.js";
import { plain, render as formatted } from "./markdown.js";
import { createUsage } from "./usage.js";
import { createConversations } from "./conversations.js";

const $ = (id) => document.getElementById(id);

const TOOL_LABELS = {
  read: "reading", edit: "editing", write: "writing", patch: "editing", bash: "running a command", shell: "running a command",
  grep: "searching", glob: "searching", list: "looking around", websearch: "searching the web",
  webfetch: "reading the web", task: "delegating", subagent: "delegating", todowrite: "planning", todoread: "planning",
};

const els = {
  summary: $("summary"), look: $("look"), lookLabel: $("look-label"), conn: $("conn"), desks: $("desks"), room: $("room"), announce: $("announce"), panel: $("panel"),
  panelEmpty: $("panel-empty"), panelChat: $("panel-chat"), team: $("team"), teamBack: $("team-back"),
  chatName: $("chat-name"), chatRole: $("chat-role"), stop: $("btn-stop"),
  helpers: $("chat-helpers"), ask: $("chat-ask"), log: $("chat-log"), composer: $("composer"),
  queue: $("queue"), queueTitle: $("queue-title"), queueList: $("queue-list"),
  auto: $("queue-auto"), autoText: $("queue-auto-text"), autoHide: $("queue-auto-hide"),
  handoffs: $("chat-handoffs"), helperBar: $("helper-bar"), helperBack: $("helper-back"), helperName: $("helper-name"),
  dialog: $("handoff"), dialogForm: $("handoff-form"), targets: $("handoff-targets"), handoffText: $("handoff-text"),
  when: $("handoff-when"), whenTitle: $("handoff-when-title"), handoffNote: $("handoff-note"), handoffSend: $("handoff-send"), handoffCancel: $("handoff-cancel"),
  hire: $("hire"), arrange: $("arrange"), arrangeNote: $("arrange-note"), edit: $("btn-edit"), closeChat: $("btn-close"), chatPortrait: $("chat-portrait"),
  input: $("chat-input"), send: $("btn-send"), note: $("chat-note"),
};

let state = null;
let selectedId = null;
let messages = [];        // ChatMessage[] for the open panel
let loadedSession = null;
let messagesDirty = false; // reload history once the agent finishes
let loadSeq = 0;
let sending = false;
let helperId = null;       // helper session being read in place of the desk's own
let renderedLog = null;    // what the history nodes were built from
let handoffFrom = null;    // { seat, sessionID } of the report in the dialog
const handoffSeen = new Map(); // handoff id -> last announced status
const PAGE_TITLE = document.title;
let openAskKey = "";       // queue row answered in place (agents without a desk on this floor)
let autoHidden = false;
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
let sim = null;
let drawRoom = null;
let skin = null;           // { skin, image } or null for the drawn look
let lastFrame = 0;
let poseKey = "";          // who is away and why; desk labels follow it
const openDesk = (seat, sessionID) => {
  select(seat);
  if (typeof sessionID === "string" && sessionID !== seatOf(seat)?.sessionID) conversations.show(sessionID);
  els.panel.scrollIntoView({ block: "nearest" });
};
const feed = createFeed(openDesk);
const team = createTeam({
  openDesk, statusLabel, statusOf,
  onChange: () => renderPanel(),
  onAsked() {
    closeChat(); // the answers take the chat's place
    els.panel.scrollIntoView({ block: "nearest" });
  },
});
const usage = createUsage();
const conversations = createConversations({
  onPick() {
    helperId = null;
    messages = [];
    setNote("");
    onState();
    els.input.focus({ preventScroll: true });
  },
  onChange: () => onState(),
});
let lastShown = {}; // conversation in the chat and whether it was working, to reload it when it stops
const announce = (text) => { els.announce.textContent = text; };
const projects = createProjects(announce);
const people = createPeople({ select: openDesk, statusOf, statusLabel, announce });
let arranging = false;     // "Move desks" is on
let picked = null;         // id of the employee being moved
let drag = null;           // pointer drag of an employee: { id, x, y, pointer, ghost }
let prevActivity = {};     // seat id -> last activity seen
let shownDirectory;        // project of the last state

// ---------- tiny helpers ----------

const seatOf = (id) => state?.staff.find((m) => m.id === id);

function statusOf(seat) {
  if (!seat) return "idle";
  if (seat.permission || seat.form) return "waiting";
  if (seat.activity === "error") return "error";
  if (seat.activity === "busy" || seat.activity === "retry") return "busy";
  return "idle";
}

function statusLabel(seat) {
  const status = statusOf(seat);
  if (status === "waiting") return seat.permission ? "needs approval" : "has a question";
  if (status === "busy") {
    if (seat.quiet) return "quiet for 5m+";
    if (seat.tool) return TOOL_LABELS[seat.tool] || seat.tool;
    return seat.activity === "retry" ? "retrying" : "working";
  }
  if (status === "error") return "hit an error";
  return seat.sessionID ? "idle" : "no session yet";
}

function setNote(text) {
  els.note.textContent = text || "";
}

function setConn(kind, label) {
  els.conn.dataset.state = kind;
  els.conn.textContent = label;
}

// ---------- office floor ----------

const pct = (part, whole) => `${(part / whole) * 100}%`;

function buildDesk(slot, index) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "desk";
  btn.dataset.desk = String(index);
  btn.style.left = pct((slot.col - 1) * TILE, ROOM_W);
  btn.style.top = pct(slot.row * TILE - 36, ROOM_H);
  btn.style.width = pct(5 * TILE, ROOM_W);
  btn.style.height = pct(68, ROOM_H);

  const bubbleSlot = document.createElement("div");
  bubbleSlot.className = "bubble-slot";
  const bubble = document.createElement("div");
  bubble.className = "bubble";
  bubble.hidden = true;
  bubbleSlot.append(bubble);

  const plate = document.createElement("div");
  plate.className = "desk-plate";
  const name = document.createElement("span");
  name.className = "desk-name";
  const line = document.createElement("div");
  line.className = "desk-state";
  const dot = document.createElement("span");
  dot.className = "dot";
  const label = document.createElement("span");
  label.className = "state-label";
  line.append(dot, label);
  plate.append(name, line);

  btn.append(bubbleSlot, plate);
  btn.addEventListener("click", () => clickDesk(index));
  btn.addEventListener("pointerdown", startDrag);
  return btn;
}

const atDesk = (index) => state.staff.find((m) => m.desk === index);

function clickDesk(index) {
  const seat = atDesk(index);
  if (picked) {
    const id = picked;
    picked = null;
    if (seat?.id !== id) moveTo(id, index);
    renderArrange();
  } else if (arranging && seat) {
    picked = seat.id;
    renderArrange();
  } else if (seat) select(seat.id);
  else if (!arranging) people.open(null, index);
}

// ---------- moving people ----------

async function moveTo(id, desk) {
  const who = seatOf(id);
  const other = atDesk(desk);
  if (!who) return;
  if (await people.change({ action: "move", id, desk })) announce(other ? `${who.name} and ${other.name} swapped desks` : `${who.name} moved to another desk`);
}

function renderArrange() {
  els.arrange.setAttribute("aria-pressed", String(arranging));
  els.arrange.textContent = arranging ? "Done" : "Move desks";
  els.desks.dataset.arranging = String(arranging || Boolean(drag?.ghost));
  els.arrangeNote.hidden = !arranging;
  const who = seatOf(picked);
  const text = who ? `Now pick a desk for ${who.name}. Picking someone else's desk swaps them.` : "Pick who should move, or drag them.";
  if (els.arrangeNote.textContent !== text) els.arrangeNote.textContent = text;
  renderDesks();
}

/** Someone can always be dragged with a mouse; touch would fight with scrolling, so it needs "Move desks". */
function startDrag(e) {
  const seat = atDesk(Number(e.currentTarget.dataset.desk));
  if (!seat || e.button !== 0 || (e.pointerType !== "mouse" && !arranging)) return;
  drag = { id: seat.id, x: e.clientX, y: e.clientY, pointer: e.pointerId, ghost: null };
}

const deskUnder = (e) => document.elementsFromPoint(e.clientX, e.clientY).find((x) => x.classList.contains("desk"));

function endDrag() {
  const dropped = drag?.ghost;
  dropped?.remove();
  drag = null;
  els.desks.querySelector("[data-over]")?.removeAttribute("data-over");
  if (dropped) renderArrange();
}

addEventListener("pointermove", (e) => {
  if (!drag || e.pointerId !== drag.pointer) return;
  if (!drag.ghost) {
    if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 8) return;
    const seat = seatOf(drag.id);
    if (!seat) return endDrag();
    drag.ghost = document.createElement("canvas");
    drag.ghost.className = "portrait drag-ghost";
    paintPortrait(drag.ghost, seat.id, seat.look);
    document.body.append(drag.ghost);
    picked = null;
    renderArrange();
  }
  drag.ghost.style.left = `${e.clientX}px`;
  drag.ghost.style.top = `${e.clientY}px`;
  const over = deskUnder(e);
  for (const btn of els.desks.querySelectorAll(".desk")) btn.toggleAttribute("data-over", btn === over);
});
addEventListener("pointerup", (e) => {
  if (!drag || e.pointerId !== drag.pointer) return;
  const { id, ghost } = drag;
  const over = ghost && deskUnder(e);
  endDrag();
  if (!ghost) return;
  // The click that follows a drop must not also open or pick a desk.
  const swallow = (click) => { click.stopPropagation(); click.preventDefault(); };
  addEventListener("click", swallow, { capture: true, once: true });
  setTimeout(() => removeEventListener("click", swallow, { capture: true }), 0);
  if (over && atDesk(Number(over.dataset.desk))?.id !== id) moveTo(id, Number(over.dataset.desk));
});
addEventListener("pointercancel", endDrag);
addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || document.querySelector("dialog[open]")) return;
  if (drag) endDrag();
  else if (picked) picked = null;
  else if (arranging) arranging = false;
  else return;
  renderArrange();
});

const seats = () => state.staff.map((m) => ({ id: m.id, desk: m.desk }));

function ensureFloor() {
  if (sim) return;
  $("loading")?.remove();
  sim = createSim(seats(), { still: reducedMotion.matches });
  drawRoom = createRoom(els.room);
  els.desks.append(...DESKS.map(buildDesk));
  // A click on someone out for a walk selects them, not the desk they happen to pass.
  els.desks.addEventListener("click", (e) => {
    if (!e.detail || arranging) return; // keyboard activation belongs to the focused desk
    const box = els.room.getBoundingClientRect();
    const x = ((e.clientX - box.left) / box.width) * ROOM_W;
    const y = ((e.clientY - box.top) / box.height) * ROOM_H;
    const hit = sim.actors.find((a) => a.mode !== "desk" && Math.abs(x - a.x) < 9 && y > a.y - 26 && y < a.y + 12);
    if (!hit) return;
    e.stopPropagation();
    select(hit.id);
  }, true);
  new ResizeObserver(paintRoom).observe(els.desks);
  reducedMotion.addEventListener("change", () => {
    sim.setStill(reducedMotion.matches);
    render();
    if (!reducedMotion.matches) requestAnimationFrame(frame);
  });
  if (!reducedMotion.matches) requestAnimationFrame(frame);
}

function paintRoom() {
  if (!sim || !state) return;
  const views = Object.fromEntries(state.staff.map((m) => [m.id, { name: m.name, status: statusOf(m), tool: m.tool, look: m.look }]));
  // With reduced motion the picture only changes when real state does, so freeze its animation clock.
  drawRoom({ actors: sim.actors, robot: sim.robot, seats: views, selected: selectedId, skin, handoffs: state.handoffs, t: reducedMotion.matches ? 1000 : performance.now(), date: new Date() });
}

/** Animation loop: about 30 fps while something moves, 8 fps otherwise. The browser pauses it in hidden tabs. */
function frame(ts) {
  if (reducedMotion.matches) return;
  requestAnimationFrame(frame);
  const active = sim.moving() || state.staff.some((m) => statusOf(m) === "busy");
  if (ts - lastFrame < (active ? 30 : 120)) return;
  sim.step(Math.min(250, ts - lastFrame));
  lastFrame = ts;
  const key = sim.actors.map((a) => `${a.mode}${a.activity || ""}`).join();
  if (key !== poseKey) {
    poseKey = key;
    renderDesks();
  }
  paintRoom();
}

function renderDesks() {
  for (const btn of els.desks.querySelectorAll(".desk")) {
    const index = Number(btn.dataset.desk);
    const seat = atDesk(index);
    const name = btn.querySelector(".desk-name");
    const label = btn.querySelector(".state-label");
    const bubble = btn.querySelector(".bubble");
    btn.dataset.seat = seat?.id ?? "";
    btn.dataset.picked = String(Boolean(seat) && seat.id === picked);
    if (!seat) {
      btn.dataset.state = "free";
      btn.removeAttribute("aria-pressed");
      name.textContent = arranging || drag?.ghost ? "Free desk" : "+ Hire";
      btn.setAttribute("aria-label", `Desk ${index + 1}, free${arranging ? "" : ": hire someone"}`);
      btn.title = "";
      btn.setAttribute("aria-disabled", String(arranging && !picked));
      label.textContent = "";
      bubble.hidden = true;
      continue;
    }
    const status = statusOf(seat);
    const actor = sim.actors.find((a) => a.id === seat.id);
    const resting = status === "idle" && actor?.activity;
    btn.removeAttribute("aria-disabled");
    btn.dataset.state = status;
    btn.setAttribute("aria-pressed", String(arranging ? seat.id === picked : seat.id === selectedId));
    const helpers = seat.helpers.length ? ` · +${seat.helpers.length}` : "";
    const real = statusLabel(seat) + (seat.helpers.length ? `, ${seat.helpers.length} helping` : "");
    name.textContent = seat.name;
    btn.setAttribute("aria-label", `${seat.name}, ${seat.role}: ${real}`);
    btn.title = `${seat.name} — ${seat.role}: ${seat.blurb}${seat.tool ? `\nTool: ${seat.tool}` : ""}`;
    label.textContent = resting ? (actor.mode === "walk" ? "taking a break" : ACTIVITY_LABELS[actor.activity]) : seat.sessionID ? statusLabel(seat) + helpers : "idle";
    const text = plain(seat.bubble);
    bubble.hidden = !text || arranging || (status === "idle" && actor?.mode !== "desk"); // nobody there to say it
    bubble.textContent = text.length > 150 ? text.slice(0, 147) + "…" : text;
  }
}

// ---------- looks ----------

const LOOK_KEY = "workstead:look";
let skins = [];

/** Switch to a skin once its picture has loaded; anything missing or broken means the drawn look. */
async function applyLook(id) {
  const chosen = skins.find((s) => s.id === id);
  let next = null;
  if (chosen) {
    const image = new Image();
    image.src = `/skins/${chosen.id}.png`;
    try {
      await image.decode();
      next = { skin: chosen, image };
    } catch {
      next = null;
    }
  }
  if (els.look.value !== id) return; // the user picked another one meanwhile
  skin = next;
  els.look.value = next ? id : "";
  els.desks.dataset.lifted = String(Boolean(next?.skin.seatLift));
  paintRoom();
}

async function loadLooks() {
  try {
    const res = await fetch("/api/skins");
    skins = (await res.json()).skins ?? [];
  } catch {
    skins = [];
  }
  els.lookLabel.hidden = !skins.length;
  if (!skins.length) return;
  for (const [id, name] of [["", "Drawn"], ...skins.map((s) => [s.id, s.author ? `${s.name} by ${s.author}` : s.name])]) {
    const opt = document.createElement("option");
    opt.value = id;
    opt.textContent = name;
    els.look.append(opt);
  }
  let saved = "";
  try { saved = localStorage.getItem(LOOK_KEY) || ""; } catch { /* storage may be off */ }
  if (!skins.some((s) => s.id === saved)) return;
  els.look.value = saved;
  applyLook(saved);
}

// ---------- chat ----------

async function loadMessages(sessionID) {
  const mine = ++loadSeq;
  try {
    const res = await fetch(`/api/messages?sessionID=${encodeURIComponent(sessionID)}`);
    const data = await res.json().catch(() => ({}));
    if (mine !== loadSeq) return;
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    loadedSession = sessionID;
    messages = Array.isArray(data.messages) ? data.messages : [];
  } catch {
    if (mine !== loadSeq) return;
    loadedSession = sessionID;
    messages = [];
  }
  renderChat();
}

/** The selected person as the chat shows them: the desk's own conversation, or the one the user picked. */
const chatSeat = () => conversations.view(seatOf(selectedId));

/** The session the panel is showing: a helper the user opened, or the desk's own. */
function shownSession(seat) {
  if (helperId && !seat.helpers.some((h) => h.id === helperId)) helperId = null;
  return helperId || seat.sessionID;
}

function openHelper(id) {
  helperId = id;
  const seat = chatSeat();
  messages = [];
  const sessionID = seat && shownSession(seat);
  if (sessionID) loadMessages(sessionID);
  renderChat();
}

/** The panel shows one thing: the open chat, else the team's answers, else the introduction. */
function renderPanel() {
  const answers = team.visible();
  els.panel.dataset.empty = String(!selectedId && !answers);
  els.panelChat.hidden = !selectedId;
  els.team.hidden = !!selectedId || !answers;
  els.panelEmpty.hidden = !!selectedId || answers;
  els.teamBack.hidden = !answers;
}

function closeChat() {
  selectedId = null;
  conversations.open(null);
  helperId = null;
  loadedSession = null;
  messages = [];
  loadSeq++; // a history still on its way is no longer wanted
  renderPanel();
  render();
}

function select(id) {
  selectedId = id;
  conversations.open(id);
  if (state) conversations.update(state); // an idle office sends no events to load the list on
  helperId = null;
  renderPanel();
  messages = [];
  loadedSession = null;
  messagesDirty = false;
  setNote("");
  els.input.value = "";
  els.input.style.height = "";
  const seat = seatOf(id);
  if (seat?.sessionID) loadMessages(seat.sessionID);
  render();
  els.input.focus({ preventScroll: true });
}

async function send() {
  const seat = seatOf(selectedId);
  const text = els.input.value.trim();
  if (!seat || !text || sending) return;
  sending = true;
  els.send.disabled = true;
  setNote("");
  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ seat: seat.id, text, ...conversations.target() }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    els.input.value = "";
    els.input.style.height = "";
    if (data.sessionID && selectedId === seat.id) {
      conversations.sent(data.sessionID);
      await loadMessages(data.sessionID);
    }
  } catch (err) {
    setNote(err instanceof Error ? err.message : String(err));
  } finally {
    sending = false;
    renderChat();
  }
}

async function control(payload, button, note = setNote) {
  if (button) button.disabled = true;
  note("");
  try {
    const res = await fetch("/api/control", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  } catch (err) {
    note(err instanceof Error ? err.message : String(err));
    if (button) button.disabled = false;
  }
}

// ---------- ask card (approvals + agent questions) ----------

function buildPermission(item, note) {
  const p = item.permission;
  const frag = document.createDocumentFragment();
  const h = document.createElement("h3");
  h.textContent = `Approval needed — ${p.action}`;
  frag.append(h);
  if (p.resources.length) {
    const code = document.createElement("code");
    code.textContent = p.resources.join(" ");
    frag.append(code);
  }
  if (p.message) {
    const msg = document.createElement("p");
    msg.textContent = p.message;
    frag.append(msg);
  }
  const actions = document.createElement("div");
  actions.className = "ask-actions";
  const choices = [
    ["once", "Allow once", "primary"],
    ["always", "Always allow", ""],
    ["reject", "Reject", "danger"],
  ];
  for (const [decision, label, cls] of choices) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `btn small ${cls}`.trim();
    b.textContent = label;
    b.addEventListener("click", () => control({ action: "permission", sessionID: item.sessionID, requestID: p.requestID, decision }, b, note));
    actions.append(b);
  }
  frag.append(actions);
  return frag;
}

function buildForm(item, note) {
  const f = item.form;
  const frag = document.createDocumentFragment();
  const h = document.createElement("h3");
  h.textContent = "Question for you";
  frag.append(h);
  const title = document.createElement("p");
  title.textContent = f.title;
  frag.append(title);

  const controls = [];
  for (const field of f.fields) {
    if (field.type === "external" || field.hidden) continue;
    const wrap = document.createElement("label");
    wrap.className = "ask-field";
    const label = document.createElement("span");
    label.textContent = (field.title || field.key) + (field.required ? " *" : "");
    wrap.append(label);
    if (field.description) {
      const d = document.createElement("small");
      d.textContent = field.description;
      wrap.append(d);
    }

    if (field.type === "boolean") {
      const input = document.createElement("input");
      input.type = "checkbox";
      input.checked = field.default === true;
      wrap.append(input);
      frag.append(wrap);
      controls.push({ field, getValue: () => input.checked });
      continue;
    }
    if (field.type === "multiselect") {
      const group = document.createElement("div");
      group.className = "ask-options";
      const boxes = (field.options || []).map((o) => {
        const l = document.createElement("label");
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.value = o.value;
        cb.checked = Array.isArray(field.default) && field.default.includes(o.value);
        l.append(cb, document.createTextNode(o.label));
        group.append(l);
        return cb;
      });
      wrap.append(group);
      frag.append(wrap);
      controls.push({ field, getValue: () => boxes.filter((b) => b.checked).map((b) => b.value) });
      continue;
    }

    let input;
    let getValue;
    if (field.options?.length) {
      input = document.createElement("select");
      for (const o of field.options) {
        const opt = document.createElement("option");
        opt.value = o.value;
        opt.textContent = o.label;
        input.append(opt);
      }
      if (typeof field.default === "string") input.value = field.default;
      getValue = () => input.value;
    } else if (field.type === "number" || field.type === "integer") {
      input = document.createElement("input");
      input.type = "number";
      if (field.type === "integer") input.step = "1";
      if (field.minimum != null) input.min = String(field.minimum);
      if (field.maximum != null) input.max = String(field.maximum);
      if (typeof field.default === "number") input.value = String(field.default);
      getValue = () => (input.value.trim() === "" || Number.isNaN(Number(input.value)) ? undefined : Number(input.value));
    } else {
      input = document.createElement("input");
      input.type = field.format === "email" || field.format === "date" || field.format === "uri" ? (field.format === "uri" ? "text" : field.format) : "text";
      if (field.placeholder) input.placeholder = field.placeholder;
      if (typeof field.default === "string") input.value = field.default;
      getValue = () => (input.value.trim() === "" ? undefined : input.value);
    }
    wrap.append(input);
    frag.append(wrap);
    controls.push({ field, getValue });
  }

  const actions = document.createElement("div");
  actions.className = "ask-actions";
  const submit = document.createElement("button");
  submit.type = "button";
  submit.className = "btn small primary";
  submit.textContent = "Send answer";
  submit.addEventListener("click", () => {
    const answer = {};
    for (const { field, getValue } of controls) {
      const value = getValue();
      if (value === undefined || (Array.isArray(value) && value.length === 0)) {
        if (field.required) {
          note(`${field.title || field.key} is required`);
          return;
        }
        continue;
      }
      answer[field.key] = value;
    }
    control({ action: "form", sessionID: item.sessionID, formID: f.id, answer }, submit, note);
  });
  const skip = document.createElement("button");
  skip.type = "button";
  skip.className = "btn small ghost";
  skip.textContent = "Skip";
  skip.addEventListener("click", () => control({ action: "form-cancel", sessionID: item.sessionID, formID: f.id }, skip, note));
  actions.append(submit, skip);
  frag.append(actions);
  return frag;
}

const askKey = (item) => `${item.kind}:${item.sessionID}:${item.id || ""}`;

function buildAskCard(item) {
  const card = document.createElement("div");
  card.className = "ask";
  card.dataset.key = askKey(item);
  card.tabIndex = -1;
  const status = document.createElement("p");
  status.className = "ask-note";
  status.setAttribute("role", "status");
  const note = (text) => { status.textContent = text || ""; };
  card.append(item.permission ? buildPermission(item, note) : buildForm(item, note), status);
  if (item.origin) {
    const from = document.createElement("small");
    from.className = "ask-origin";
    from.textContent = `From ${item.origin}`;
    card.querySelector("h3").after(from);
  }
  return card;
}

/** Match a container's children to items by key, reusing nodes so typed answers and focus survive updates. */
function syncByKey(box, items, build, update) {
  const old = new Map([...box.children].map((el) => [el.dataset.key, el]));
  const keep = new Set(items.map(askKey));
  for (const [key, el] of old) if (!keep.has(key)) el.remove();
  items.forEach((item, i) => {
    const el = old.get(askKey(item)) || build(item);
    if (box.children[i] !== el) box.insertBefore(el, box.children[i] || null);
    update?.(el, item);
  });
}

function renderAsk(seat) {
  const items = state.attention.filter((x) => x.seat === seat.id && x.kind !== "quiet");
  syncByKey(els.ask, items, buildAskCard);
  els.ask.hidden = !items.length;
}

// ---------- needs-you queue ----------

function waitLabel(item) {
  const min = Math.floor((Date.now() - item.since) / 60_000);
  if (item.kind === "quiet") return ""; // its label already says how long
  if (min < 1) return "just now";
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
}

function jump(item) {
  if (!item.seat) {
    openAskKey = openAskKey === askKey(item) ? "" : askKey(item);
    renderQueue();
    els.queueList.querySelector(".ask")?.focus();
    return;
  }
  if (selectedId !== item.seat) select(item.seat); // keep a half-typed message when already there
  const card = [...els.ask.children].find((el) => el.dataset.key === askKey(item));
  // Focus the card, not a button: a stray Enter must never approve anything.
  if (card) card.focus();
  els.panel.scrollIntoView({ block: "nearest" });
}

function buildQueueItem(item) {
  const li = document.createElement("li");
  li.className = "queue-item";
  li.dataset.key = askKey(item);
  const row = document.createElement("div");
  row.className = "queue-row";
  const text = document.createElement("span");
  text.className = "queue-text";
  const label = document.createElement("span");
  label.className = "queue-label";
  const origin = document.createElement("span");
  origin.className = "queue-origin";
  text.append(label, origin);
  const wait = document.createElement("span");
  wait.className = "queue-wait";
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "btn small";
  btn.addEventListener("click", () => {
    const current = state.attention.find((x) => askKey(x) === li.dataset.key);
    if (current) jump(current);
  });
  row.append(text, wait, btn);
  li.append(row);
  return li;
}

function updateQueueItem(li, item) {
  li.querySelector(".queue-label").textContent = item.label;
  li.querySelector(".queue-origin").textContent = item.origin || "";
  li.querySelector(".queue-wait").textContent = waitLabel(item);
  const open = !item.seat && openAskKey === askKey(item);
  const btn = li.querySelector(".queue-row .btn");
  const verb = item.seat ? "Jump" : open ? "Close" : "Answer";
  btn.textContent = verb;
  btn.setAttribute("aria-label", `${verb}: ${item.label}`);
  if (item.seat) btn.removeAttribute("aria-expanded");
  else btn.setAttribute("aria-expanded", String(open));
  const card = li.querySelector(".ask");
  if (open && !card) li.append(buildAskCard(item));
  else if (!open && card) card.remove();
}

function renderQueue() {
  const items = state.attention;
  const waiting = items.filter((x) => x.kind !== "quiet").length;
  const title = waiting ? `${waiting} waiting for you` : items.length ? "Worth a look" : "";
  // Only touch the live region when it changes, so screen readers are not told the same thing again.
  if (els.queueTitle.textContent !== title) els.queueTitle.textContent = title;
  document.title = waiting ? `(${waiting}) ${PAGE_TITLE}` : PAGE_TITLE;
  syncByKey(els.queueList, items, buildQueueItem, updateQueueItem);

  const auto = autoHidden ? undefined : state.autoApproved;
  els.auto.hidden = !auto;
  if (auto) {
    const what = auto.count === 1 ? "1 request was" : `${auto.count} requests were`;
    els.autoText.textContent = `${what} approved instantly, before you could see it (latest: ${auto.label}). To decide yourself, check Auto-accept permissions in OpenCode's settings.`;
  }
  els.queue.dataset.waiting = String(waiting > 0);
  els.queue.hidden = !items.length && !auto;
}

// ---------- message log ----------

function buildMessage(role, text, tools, live) {
  const el = document.createElement("div");
  el.className = `msg ${role}${live ? " live" : ""}`;
  if (text) el.append(role === "assistant" ? formatted(text) : text);
  if (tools?.length) {
    const row = document.createElement("div");
    row.className = "msg-tools";
    for (const t of tools) {
      const chip = document.createElement("span");
      chip.className = "tool-chip";
      chip.textContent = t;
      row.append(chip);
    }
    el.append(row);
  }
  return el;
}

function buildActions(text) {
  const row = document.createElement("div");
  row.className = "msg-actions";
  const copy = document.createElement("button");
  copy.type = "button";
  copy.className = "btn small ghost";
  copy.textContent = "Copy";
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(text);
      copy.textContent = "Copied";
    } catch {
      copy.textContent = "Copy failed";
    }
    setTimeout(() => { copy.textContent = "Copy"; }, 1500);
  });
  const pass = document.createElement("button");
  pass.type = "button";
  pass.className = "btn small ghost";
  pass.textContent = "Send to…";
  pass.addEventListener("click", () => openHandoff(text));
  row.append(copy, pass);
  return row;
}

function renderLog(seat) {
  const log = els.log;
  const helper = seat.helpers.find((h) => h.id === helperId);
  const activity = helper ? helper.activity : seat.activity;
  const busy = activity === "busy" || activity === "retry";
  const live = helper ? busy : !seat.permission && !seat.form && (busy || seat.streaming);
  // Rebuild history only when it changed, so its buttons survive the many updates of a streaming reply.
  if (renderedLog !== messages) {
    renderedLog = messages;
    log.textContent = "";
    for (const m of messages) {
      const el = buildMessage(m.role, m.text, m.tools, false);
      if (m.role === "assistant" && m.text) el.append(buildActions(m.text));
      log.append(el);
    }
    log.scrollTop = log.scrollHeight;
  }
  const nearEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
  log.querySelector(".msg.live")?.remove();
  log.querySelector(".chat-empty")?.remove();
  if (live) {
    const text = helper ? "Working…" : seat.bubble || "Working…";
    const tool = helper ? helper.tool : seat.tool;
    log.append(buildMessage("assistant", text, tool ? [tool] : [], true));
  } else if (!messages.length) {
    const p = document.createElement("p");
    p.className = "chat-empty";
    p.textContent = shownSession(seat)
      ? helper ? "This helper has not written anything yet." : "No messages in this session yet. Say something below."
      : seat.fresh ? `A new conversation with ${seat.name}. Send a message to start it.`
      : `No session yet — send a message to start a new ${seat.role.toLowerCase()} session for ${seat.name}.`;
    log.append(p);
  }
  if (nearEnd) log.scrollTop = log.scrollHeight;
}

// ---------- handoffs ----------

const HANDOFF_LABELS = { sent: "waiting to be picked up", working: "working on it", waiting: "needs you", done: "finished", failed: "hit an error", stopped: "stopped" };

function renderHandoffs(seat) {
  const items = state.handoffs.filter((h) => h.fromSeat === seat.id || h.toSeat === seat.id).slice(0, 3);
  const key = JSON.stringify([seat.id, items]);
  els.handoffs.hidden = !items.length;
  if (els.handoffs.dataset.key === key) return;
  els.handoffs.dataset.key = key;
  els.handoffs.textContent = "";
  for (const h of items) {
    const sent = h.fromSeat === seat.id;
    const other = sent ? seatOf(h.toSeat) : seatOf(h.fromSeat);
    const li = document.createElement("li");
    li.dataset.status = h.status;
    const text = document.createElement("span");
    text.textContent = `${sent ? `Sent to ${other?.name ?? h.toSeat}` : `From ${h.fromName}`}: ${HANDOFF_LABELS[h.status]}`;
    li.append(text);
    if (other) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn small ghost";
      btn.textContent = `Open ${other.name}`;
      btn.addEventListener("click", () => select(other.id));
      li.append(btn);
    }
    els.handoffs.append(li);
  }
}

const chosenTarget = () => seatOf(els.targets.querySelector("input:checked")?.value);

function updateHandoffDialog() {
  for (const small of els.targets.querySelectorAll("small")) {
    const seat = seatOf(small.dataset.seat);
    if (seat) small.textContent = statusLabel(seat);
  }
  const target = chosenTarget();
  const status = statusOf(target);
  els.when.hidden = !(status === "busy" || status === "waiting");
  if (target) els.whenTitle.textContent = `${target.name} is in the middle of something. When should this arrive?`;
  els.handoffSend.textContent = target ? `Send to ${target.name}` : "Send";
  els.handoffSend.disabled = !target || sending;
}

function openHandoff(report) {
  const seat = chatSeat();
  const sessionID = seat && shownSession(seat);
  if (!sessionID) return;
  handoffFrom = { seat: seat.id, sessionID };
  els.dialogForm.reset();
  els.targets.textContent = "";
  for (const m of state.staff) {
    if (m.id === seat.id) continue;
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "radio";
    input.name = "to";
    input.value = m.id;
    const name = document.createElement("span");
    name.textContent = `${m.name}, ${m.role}`;
    const now = document.createElement("small");
    now.dataset.seat = m.id;
    label.append(input, name, now);
    els.targets.append(label);
  }
  const helper = seat.helpers.find((h) => h.id === sessionID);
  els.handoffText.value = `\n\nReport from ${helper ? `${seat.name}'s helper` : seat.name} (${seat.role}):\n\n${report}`;
  els.handoffNote.textContent = "";
  updateHandoffDialog();
  els.dialog.showModal();
  els.handoffText.setSelectionRange(0, 0);
  els.handoffText.scrollTop = 0;
}

async function sendHandoff() {
  const target = chosenTarget();
  if (!target || !handoffFrom || sending) return;
  sending = true;
  updateHandoffDialog();
  els.handoffNote.textContent = "";
  try {
    const delivery = els.when.hidden ? undefined : els.when.querySelector("input:checked").value;
    const res = await fetch("/api/handoff", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ from: handoffFrom.sessionID, to: target.id, text: els.handoffText.value, delivery, confirm: true }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    els.dialog.close();
    select(target.id);
  } catch (err) {
    els.handoffNote.textContent = err instanceof Error ? err.message : String(err);
  } finally {
    sending = false;
    updateHandoffDialog();
    renderChat();
  }
}

function announceHandoffs() {
  for (const h of state.handoffs) {
    const before = handoffSeen.get(h.id);
    handoffSeen.set(h.id, h.status);
    if (before && before !== h.status && (h.status === "done" || h.status === "failed")) {
      els.announce.textContent = `${seatOf(h.toSeat)?.name ?? h.toSeat} ${h.status === "done" ? "finished" : "hit an error on"} the work from ${h.fromName}`;
    }
  }
}

function renderHelpers(seat) {
  const box = els.helpers;
  const helpers = seat.helpers || [];
  box.hidden = helpers.length === 0;
  const key = JSON.stringify([helpers, helperId]);
  if (box.dataset.key === key) return; // chips are buttons: keep focus and clicks across updates
  box.dataset.key = key;
  box.textContent = "";
  if (!helpers.length) return;
  const title = document.createElement("span");
  title.className = "helpers-title";
  title.textContent = helpers.length === 1 ? "1 helper" : `${helpers.length} helpers`;
  box.append(title);
  for (const h of helpers) {
    const busy = h.activity === "busy" || h.activity === "retry";
    const chip = document.createElement("button");
    chip.type = "button";
    chip.setAttribute("aria-pressed", String(h.id === helperId));
    chip.addEventListener("click", () => openHelper(h.id === helperId ? null : h.id));
    chip.className = `helper-chip${busy ? " busy" : ""}${h.activity === "error" ? " error" : ""}`;
    const tail = busy ? (h.tool ? ` · ${TOOL_LABELS[h.tool] || h.tool}` : " · working") : h.activity === "error" ? " · error" : "";
    chip.textContent = `${h.agent || "helper"} — ${h.title || "subagent"}${tail}`;
    chip.title = `Read this helper's report · ${h.id} · ${h.activity}${h.tool ? ` · ${h.tool}` : ""}`;
    box.append(chip);
  }
}

function renderChat() {
  if (!selectedId || !state) return;
  const seat = chatSeat();
  if (!seat) return;
  conversations.render();
  els.chatName.textContent = seat.name;
  els.chatRole.textContent = [seat.role, seat.model?.name ?? seat.usedModel].filter(Boolean).join(" · ");
  els.chatRole.title = seat.blurb;
  const face = JSON.stringify([seat.id, seat.look]);
  if (els.chatPortrait.dataset.key !== face) {
    els.chatPortrait.dataset.key = face;
    paintPortrait(els.chatPortrait, seat.id, seat.look);
  }
  els.stop.disabled = !(seat.sessionID && (seat.activity === "busy" || seat.activity === "retry"));
  els.send.disabled = sending;
  const helper = seat.helpers.find((h) => h.id === helperId);
  els.helperBar.hidden = !helper;
  els.composer.hidden = Boolean(helper); // helpers answer to their specialist, not to the composer
  if (helper) {
    els.helperBack.textContent = `Back to ${seat.name}`;
    els.helperName.textContent = `Helper ${helper.agent || ""}: ${helper.title || "subagent"}`;
  }
  usage.renderChat(helper ? undefined : seat);
  renderHelpers(seat);
  renderHandoffs(seat);
  renderAsk(seat);
  renderLog(seat);
}

function render() {
  if (!state) return;
  ensureFloor();
  renderQueue();
  renderArrange();
  people.update(state, selectedId);
  paintRoom();
  if (selectedId) renderChat();
  if (els.dialog.open) updateHandoffDialog();
}

// ---------- live state ----------

function onState() {
  // The sidebar already says which project this is, so the heading says how it is going.
  const count = (status) => state.staff.filter((m) => statusOf(m) === status).length;
  const [busy, waiting, failed] = [count("busy"), count("waiting"), count("error")];
  const summary = [busy && `${busy} working`, waiting && `${waiting} waiting for you`, failed && `${failed} with an error`].filter(Boolean).join(", ") || "Everyone is free";
  if (els.summary.textContent !== summary) els.summary.textContent = summary;
  const moved = shownDirectory !== undefined && shownDirectory !== state.directory;
  shownDirectory = state.directory;
  if (moved) prevActivity = {}; // the same ids are other people there
  for (const seat of state.staff) {
    const prev = prevActivity[seat.id];
    if (prev && (prev === "busy" || prev === "retry") && (seat.activity === "idle" || seat.activity === "error")) {
      els.announce.textContent = `${seat.name} ${seat.activity === "error" ? "hit an error" : "finished"}`;
    }
    prevActivity[seat.id] = seat.activity;
    for (const h of seat.helpers) {
      if (h.id === helperId && prevActivity[h.id] === "busy" && h.activity !== "busy") messagesDirty = true;
      prevActivity[h.id] = h.activity;
    }
  }
  announceHandoffs();
  feed.update(state);
  projects.update(state);
  team.update(state);
  renderPanel();
  usage.update(state);
  ensureFloor();
  sim.setSeats(seats(), moved);
  if (picked && !seatOf(picked)) picked = null;
  if (selectedId && !seatOf(selectedId)) closeChat(); // sent home
  for (const seat of state.staff) sim.setStatus(seat.id, statusOf(seat));
  if (selectedId) {
    conversations.update(state);
    const seat = chatSeat();
    const working = seat.activity === "busy" || seat.activity === "retry";
    if (lastShown.id === seat.sessionID && lastShown.working && !working) messagesDirty = true;
    lastShown = { id: seat.sessionID, working };
    const shown = seat && shownSession(seat);
    if (shown && shown !== loadedSession && !sending) {
      // a session appeared for this desk (new one created, or seeded later)
      loadMessages(shown);
    } else if (seat && !shown && loadedSession) {
      loadedSession = null;
      messages = [];
      messagesDirty = false;
    } else if (shown && messagesDirty) {
      messagesDirty = false;
      loadMessages(shown);
    }
  }
  render();
}

function connect() {
  const es = new EventSource("/api/events");
  es.addEventListener("state", (event) => {
    try {
      state = JSON.parse(event.data);
    } catch {
      return;
    }
    setConn("live", "live");
    onState();
  });
  es.onopen = () => setConn("live", "live");
  es.onerror = () => setConn("reconnecting", "reconnecting…");
}

// ---------- wiring ----------

els.composer.addEventListener("submit", (e) => {
  e.preventDefault();
  send();
});
els.input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    send();
  }
});
els.input.addEventListener("input", () => {
  els.input.style.height = "auto";
  els.input.style.height = `${Math.min(140, els.input.scrollHeight)}px`;
});
els.stop.addEventListener("click", async () => {
  const seat = chatSeat();
  if (!seat?.sessionID) return;
  els.stop.disabled = true;
  await control({ action: "interrupt", sessionID: seat.sessionID });
  renderChat();
});

els.helperBack.addEventListener("click", () => {
  openHelper(null);
  els.input.focus({ preventScroll: true });
});
els.targets.addEventListener("change", updateHandoffDialog);
els.handoffCancel.addEventListener("click", () => els.dialog.close());
els.dialogForm.addEventListener("submit", (e) => {
  e.preventDefault(); // stay open until the server has accepted it
  sendHandoff();
});
els.look.addEventListener("change", () => {
  try { localStorage.setItem(LOOK_KEY, els.look.value); } catch { /* only this visit, then */ }
  applyLook(els.look.value);
});
els.hire.addEventListener("click", () => people.open());
els.arrange.addEventListener("click", () => {
  arranging = !arranging;
  picked = null;
  renderArrange();
});
els.edit.addEventListener("click", () => people.open(selectedId));
els.closeChat.addEventListener("click", closeChat);
els.teamBack.addEventListener("click", closeChat);
els.autoHide.addEventListener("click", () => {
  autoHidden = true;
  renderQueue();
});
setInterval(() => { // waiting times, the clock and daylight move on without events
  if (!state) return;
  renderQueue();
  paintRoom();
}, 30_000);

loadLooks();
connect();
