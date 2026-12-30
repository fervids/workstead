// The team list, and the window to hire or edit someone.

import { button, el, postJson } from "./api.js";
import { CUTS, EXTRAS, HAIRS, SHIRTS, SKINS, baseLook, randomLook } from "./looks.js";
import { randomName } from "./names.js";
import { paintPortrait } from "./room.js";

const $ = (id) => document.getElementById(id);

/** Starting points for a new employee: [role, what they do, instructions]. */
const JOBS = [
  ["Frontend", "UI code · components · accessibility", "You build and fix user interfaces. Follow the project's existing components and styles. Check keyboard use, contrast and small screens before you call something done."],
  ["Backend", "APIs · data · performance", "You build and fix server code, APIs and data storage. Validate input, handle failures, and keep changes small. Run the project's tests before you report back."],
  ["Reviewer", "code review · bugs · risky changes", "You review code. Look for bugs, missing cases and risky changes, most serious first. Point to the file and line for each finding. Do not change files unless you are asked to."],
  ["Security", "vulnerabilities · secrets · dependencies", "You review the project for security problems: unsafe input, leaked secrets, weak access checks and vulnerable dependencies. Explain the impact and the smallest fix. Do not change files unless you are asked to."],
  ["Data", "queries · analysis · charts", "You answer questions with the project's data. State where each number comes from, and say when the data cannot answer the question."],
  ["Planner", "scope · tasks · next steps", "You turn goals into a short, ordered plan. Read the code first, name what is unclear, and keep each step small enough to check. Do not write code unless you are asked to."],
];

function portrait(id, look) {
  const canvas = el("canvas", "portrait");
  canvas.setAttribute("aria-hidden", "true");
  paintPortrait(canvas, id, look);
  return canvas;
}

export function createPeople({ select, statusOf, statusLabel, announce }) {
  const els = {
    list: $("roster-list"), bench: $("bench-list"), benchBox: $("bench"), count: $("roster-count"), note: $("roster-note"),
    dialog: $("employee"), form: $("employee-form"), title: $("employee-title"), source: $("employee-source"), jobs: $("employee-jobs"), jobsBox: $("employee-jobs-box"),
    agentBox: $("employee-agent-box"), agent: $("employee-agent"), name: $("employee-name"), role: $("employee-role"), blurb: $("employee-blurb"),
    textBox: $("employee-text-box"), text: $("employee-text"), textNote: $("employee-text-note"), portrait: $("employee-portrait"), look: $("employee-look"), shuffle: $("employee-shuffle"),
    random: $("employee-random"), written: document.querySelector("#employee .written"), write: $("employee-write"), writeNote: $("employee-write-note"), model: $("employee-model"), modelNote: $("employee-model-note"),
    error: $("employee-error"), save: $("employee-save"), cancel: $("employee-cancel"), home: $("employee-home"), remove: $("employee-remove"),
  };
  let state = null;
  let key = "";
  let editing = null; // employee id, or null while hiring
  let place;          // project the window is about, also when another one comes on screen meanwhile
  let desk;           // desk a new employee was asked for
  let look = null;
  let info = { employees: [], available: [], models: [], desks: 12 };
  let saving = false;
  let opening = 0;
  let own = false;     // the user typed the specialization or instructions, so nothing may replace them unasked
  let writing = null;  // the request that is writing them

  // ---------- list ----------

  function buildRow(m) {
    const li = el("li");
    const row = button("person", "", () => select(m.id));
    row.dataset.seat = m.id;
    const text = el("span", "person-text");
    const top = el("span", "person-top");
    top.append(el("span", "person-name", m.name), el("span", "person-role", m.role));
    const line = el("span", "person-state");
    line.append(el("span", "dot"), el("span", "person-status"));
    text.append(top, line);
    row.append(portrait(m.id, m.look), text);
    li.append(row);
    return li;
  }

  function buildBench(m) {
    const li = el("li", "bench-row");
    li.append(portrait(m.id, m.look), el("span", "person-name", m.name));
    const back = button("btn small", "Back", () => change({ action: "back", id: m.id }, back));
    back.setAttribute("aria-label", `Bring back ${m.name}`);
    const edit = button("btn small ghost", "Edit", () => open(m.id));
    edit.setAttribute("aria-label", `Edit ${m.name}`);
    li.append(edit, back);
    return li;
  }

  async function change(body, control) {
    els.note.textContent = "";
    if (control) control.disabled = true;
    try {
      return await postJson("/api/employees", { ...body, directory: state.directory });
    } catch (err) {
      els.note.textContent = err instanceof Error ? err.message : String(err);
      return undefined;
    } finally {
      if (control) control.disabled = false;
    }
  }

  function update(next, selected) {
    state = next;
    const nextKey = JSON.stringify([state.staff.map((m) => [m.id, m.name, m.role, m.look]), state.bench]);
    if (nextKey !== key) {
      key = nextKey;
      els.list.replaceChildren(...state.staff.map(buildRow));
      els.bench.replaceChildren(...state.bench.map(buildBench));
      els.benchBox.hidden = !state.bench.length;
      els.count.textContent = `${state.staff.length} of ${info.desks} desks`;
    }
    for (const row of els.list.querySelectorAll(".person")) {
      const seat = state.staff.find((m) => m.id === row.dataset.seat);
      row.dataset.state = statusOf(seat);
      row.setAttribute("aria-pressed", String(seat.id === selected));
      const status = row.querySelector(".person-status");
      const text = statusLabel(seat) + (seat.helpers.length ? ` · +${seat.helpers.length} helping` : "");
      if (status.textContent !== text) status.textContent = text;
    }
  }

  // ---------- window ----------

  const source = () => els.source.querySelector("input:checked")?.value ?? "new";

  function swatches(name, label, options, colors) {
    const set = el("fieldset", "look-row");
    set.append(el("legend", "", label));
    options.forEach(([value, text], i) => {
      const item = el("label", colors ? "swatch" : "chip");
      const input = el("input");
      input.type = "radio";
      input.name = name;
      input.value = value;
      input.checked = look[name] === value;
      if (colors) {
        input.setAttribute("aria-label", `${label} ${i + 1}`);
        const dot = el("span", "swatch-dot");
        dot.style.backgroundColor = value;
        item.append(input, dot);
      } else item.append(input, el("span", "", text));
      set.append(item);
    });
    return set;
  }

  function renderLook() {
    const pairs = (list, value) => (list.includes(value) ? list : [value, ...list]).map((c) => [c, ""]);
    els.look.replaceChildren(
      swatches("skin", "Skin", pairs(SKINS, look.skin), true), swatches("hair", "Hair colour", pairs(HAIRS, look.hair), true),
      swatches("shirt", "Clothes", pairs(SHIRTS, look.shirt), true), swatches("cut", "Hair", CUTS, false), swatches("extra", "Wearing", EXTRAS, false),
    );
    paintPortrait(els.portrait, editing ?? "new", look);
  }

  function renderSource() {
    const hired = editing === null;
    const existing = hired && source() === "agent";
    const person = info.employees.find((p) => p.id === editing);
    els.source.hidden = !hired || !info.available.length;
    els.jobsBox.hidden = !hired || existing;
    els.agentBox.hidden = !existing;
    els.textBox.hidden = existing;
    els.text.disabled = !hired && info.hidden;
    els.textNote.textContent = els.text.disabled ? "Hidden, because the office runs in private mode."
      : hired || person?.created ? "OpenCode gives them this at the start of every conversation."
      : "Added to what your own agent file says, in this project. The file stays as it is; leave this empty to use only the file.";
    els.write.textContent = existing ? "Generate specialization" : "Generate instructions";
    els.save.textContent = hired ? "Hire" : "Save";
  }

  function pickAgent() {
    const agent = info.available.find((a) => a.id === els.agent.value);
    if (!agent) return;
    const label = agent.name.replace(/[-_\s]+/g, " ").trim() || agent.id;
    els.role.value = (label[0].toUpperCase() + label.slice(1)).slice(0, els.role.maxLength);
    els.blurb.value = "";
    own = false;
    write();
    look = baseLook(agent.id);
    renderLook();
  }

  function pickJob([role, blurb, text]) {
    els.role.value = role;
    els.blurb.value = blurb;
    els.text.value = text;
    own = false;
    stopWriting("Ready to use. Change anything you like.");
    els.name.focus();
    els.name.select();
  }

  /** Someone else than everyone here, and than the name on the form now. */
  const freeName = () => randomName([...info.employees.map((p) => p.name), els.name.value]);

  function stopWriting(note) {
    writing = null;
    els.written.dataset.busy = "false";
    els.write.disabled = false;
    els.writeNote.textContent = note;
  }

  /** Have the specialization and instructions written from the job. They stay editable. */
  async function write() {
    const role = els.role.value.trim();
    if (!role) {
      stopWriting("Type a job first.");
      els.role.focus();
      return;
    }
    // An agent of the user's own is described by OpenCode; someone hired here only by their job.
    const known = info.employees.find((p) => p.id === editing);
    const agent = known ? (known.created ? undefined : known.id) : (source() === "agent" ? els.agent.value : undefined);
    const mine = postJson("/api/employees/draft", { role, agent, model: chosenModel() });
    writing = mine;
    els.written.dataset.busy = "true";
    els.write.disabled = true;
    els.writeNote.textContent = "Writing…";
    try {
      const text = await mine;
      if (writing !== mine) return; // the form has moved on
      els.blurb.value = text.blurb;
      if (!els.text.disabled) els.text.value = text.instructions;
      own = false;
      stopWriting(text.written ? "Written for this job. Change anything you like." : "No model could write this, so it is a plain start. Change it as you like.");
    } catch (err) {
      if (writing === mine) stopWriting(err instanceof Error ? err.message : String(err));
    }
  }

  // ---------- model ----------

  const modelKey = (m) => JSON.stringify([m.providerID, m.id]);
  const chosenModel = () => {
    if (!els.model.value) return null;
    const [providerID, id] = JSON.parse(els.model.value);
    return { providerID, id };
  };

  function renderModels(current) {
    const byProvider = Map.groupBy(info.models, (m) => m.providerID);
    els.model.replaceChildren(new Option("OpenCode decides", ""), ...[...byProvider].map(([provider, models]) => {
      const group = el("optgroup");
      group.label = provider;
      group.append(...models.map((m) => new Option(m.name, modelKey(m))));
      return group;
    }));
    if (current && !info.models.some((m) => modelKey(m) === modelKey(current))) els.model.append(new Option(`${current.name} (not available now)`, modelKey(current)));
    els.model.value = current ? modelKey(current) : "";
    els.modelNote.textContent = info.models.length ? "Used in this project only, also by the conversation they have open." : "OpenCode lists no models right now.";
  }

  async function open(id = null, atDesk) {
    const mine = ++opening;
    const directory = state.directory;
    els.note.textContent = "";
    try {
      const res = await fetch(`/api/employees${directory ? `?directory=${encodeURIComponent(directory)}` : ""}`);
      if (!res.ok) throw new Error(`Request failed (${res.status})`);
      info = await res.json();
    } catch (err) {
      els.note.textContent = err instanceof Error ? err.message : String(err);
      return;
    }
    if (mine !== opening || els.dialog.open) return;
    const person = info.employees.find((p) => p.id === id);
    if (id && !person) return;
    editing = person ? person.id : null;
    place = directory;
    desk = atDesk;
    els.form.reset();
    els.error.textContent = "";
    const project = state.projects.find((p) => p.directory === directory)?.name;
    els.title.textContent = person ? `Edit ${person.name}` : project ? `Hire someone for ${project}` : "Hire someone";
    els.agent.replaceChildren(...info.available.map((a) => new Option(a.name === a.id ? a.id : `${a.name} (${a.id})`, a.id)));
    look = person ? { ...baseLook(person.id, person.look) } : randomLook();
    delete look.prop;
    els.name.value = person?.name ?? freeName();
    els.role.value = person?.role ?? "";
    els.blurb.value = person?.blurb ?? "";
    els.text.value = person?.instructions ?? "";
    els.home.hidden = !person || person.desk === null;
    els.remove.hidden = !person || person.desk !== null;
    els.remove.textContent = "Remove for good";
    delete els.remove.dataset.sure;
    own = Boolean(person);
    stopWriting(person ? person.instructions ? "Replaces the text below with a new version. Nothing changes until you save." : "Writes the specialization and instructions for this job. Nothing changes until you save." : "Type a job, and these are written for you.");
    renderModels(person?.model);
    renderSource();
    renderLook();
    els.dialog.showModal();
    (person ? els.name : els.role).focus();
  }

  async function save(body, done) {
    if (saving) return;
    saving = true;
    els.save.disabled = true;
    els.error.textContent = "";
    try {
      const { employee } = await postJson("/api/employees", { ...body, directory: place });
      els.dialog.close();
      done?.(employee);
    } catch (err) {
      els.error.textContent = err instanceof Error ? err.message : String(err);
    } finally {
      saving = false;
      els.save.disabled = false;
    }
  }

  for (const job of JOBS) els.jobs.append(button("btn small", job[0], () => pickJob(job)));
  els.source.addEventListener("change", () => {
    renderSource();
    if (source() === "agent") pickAgent();
  });
  els.agent.addEventListener("change", pickAgent);
  els.look.addEventListener("change", (e) => {
    look = { ...look, [e.target.name]: e.target.value };
    paintPortrait(els.portrait, editing ?? "new", look);
  });
  els.shuffle.addEventListener("click", () => {
    look = randomLook();
    renderLook();
  });
  els.random.addEventListener("click", () => { els.name.value = freeName(); });
  els.write.addEventListener("click", write);
  for (const field of [els.blurb, els.text]) field.addEventListener("input", () => {
    own = true;
    if (writing) stopWriting("Using your own words.");
  });
  els.role.addEventListener("change", () => {
    if (els.role.value.trim() && !own) write();
  });
  els.dialog.addEventListener("close", () => { writing = null; });
  els.cancel.addEventListener("click", () => els.dialog.close());
  els.home.addEventListener("click", () => {
    const name = els.name.value;
    save({ action: "home", id: editing }, () => announce(`${name} went home`));
  });
  els.remove.addEventListener("click", () => {
    if (!els.remove.dataset.sure) {
      els.remove.dataset.sure = "true";
      els.remove.textContent = "Really remove?";
      return;
    }
    save({ action: "delete", id: editing, confirm: true });
  });
  els.form.addEventListener("submit", async (e) => {
    e.preventDefault(); // stay open until the server has accepted it
    if (writing) {
      const wait = writing;
      els.save.disabled = true;
      await wait.catch(() => {});
      els.save.disabled = false;
      if (!els.dialog.open) return;
    }
    const employee = { name: els.name.value, role: els.role.value, blurb: els.blurb.value, look, model: chosenModel() };
    if (!els.text.disabled && !els.textBox.hidden) employee.instructions = els.text.value;
    if (editing) save({ action: "update", id: editing, employee });
    else save({ action: "hire", employee, desk, ...(source() === "agent" ? { agent: els.agent.value } : {}) }, (hired) => announce(`${hired.name} joined the office`));
  });

  return { update, open, change };
}
