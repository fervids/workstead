// The project switcher: every project OpenCode knows, who is busy there, and what waits for you.
// The user can pin projects to the top, put them in order, hide them, or take them off the list.

import { button, el, postJson } from "./api.js";

const $ = (id) => document.getElementById(id);

/** The window to add a folder as a project. */
function createAdder(added) {
  const els = { dialog: $("project-dialog"), form: $("project-form"), path: $("project-path"), open: $("project-open"), list: $("folder-list"), error: $("project-error"), save: $("project-save"), cancel: $("project-cancel") };
  let asked = 0;

  function row(name, path, isProject) {
    const li = el("li");
    const folder = button("folder", "", () => browse(path, true));
    folder.append(el("span", "", name));
    if (isProject) folder.append(el("small", "", "git"));
    li.append(folder);
    return li;
  }

  async function browse(path, keepFocus) {
    const mine = ++asked;
    els.error.textContent = "";
    try {
      const res = await fetch(`/api/folders${path ? `?path=${encodeURIComponent(path)}` : ""}`);
      const data = await res.json();
      if (mine !== asked) return;
      if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
      els.path.value = data.path;
      els.list.replaceChildren(...(data.parent ? [row("Up one folder", data.parent)] : []), ...data.folders.map((f) => row(f.name, f.path, f.project)));
      if (!data.folders.length) els.list.append(el("li", "folder-empty", "No folders in here."));
      els.list.scrollTop = 0;
      if (keepFocus) els.list.querySelector("button")?.focus();
    } catch (err) {
      if (mine === asked) els.error.textContent = err instanceof Error ? err.message : String(err);
    }
  }

  els.open.addEventListener("click", () => browse(els.path.value));
  els.cancel.addEventListener("click", () => els.dialog.close());
  els.form.addEventListener("submit", async (e) => {
    e.preventDefault(); // stay open until the server has accepted it
    if (els.save.disabled) return;
    els.save.disabled = true;
    els.error.textContent = "";
    try {
      await postJson("/api/projects", { action: "add", directory: els.path.value });
      els.dialog.close();
      added();
    } catch (err) {
      els.error.textContent = err instanceof Error ? err.message : String(err);
    } finally {
      els.save.disabled = false;
    }
  });

  return () => {
    els.path.value = "";
    els.list.replaceChildren();
    els.dialog.showModal();
    browse();
  };
}

export function createProjects(announce) {
  const list = $("project-list");
  const follow = $("project-follow");
  const note = $("project-note");
  const add = $("project-add");
  const menu = $("project-menu");
  const toggle = $("project-hidden-toggle");
  const hiddenList = $("project-hidden");
  let state = { projects: [] };
  let key = "";

  async function show(directory) {
    note.textContent = "";
    follow.disabled = true;
    try {
      await postJson("/api/project", directory ? { directory } : {});
    } catch (err) {
      note.textContent = err instanceof Error ? err.message : String(err);
      key = ""; // put the switches back to what is really showing
    } finally {
      follow.disabled = false;
    }
  }

  async function change(p, action, more) {
    note.textContent = "";
    try {
      await postJson("/api/projects", { action, directory: p.directory, ...more });
      return true;
    } catch (err) {
      note.textContent = err instanceof Error ? err.message : String(err);
      return false;
    }
  }

  // ---------- order ----------

  /** The projects a project can change places with: pinned ones stay above the others. */
  const group = (p) => state.projects.filter((x) => !x.hidden && x.onTop === p.onTop);

  /** Put a project at a place in its group. */
  async function place(p, index) {
    const others = group(p).filter((x) => x.directory !== p.directory);
    // Behind the last one of the group: in front of whatever follows it in the whole list.
    const last = state.projects.findIndex((x) => x.directory === others.at(-1)?.directory);
    const before = others[index] ?? state.projects.slice(last + 1).find((x) => x.directory !== p.directory);
    if (await change(p, "move", { before: before?.directory })) announce(`${p.name} is now ${index + 1} of ${others.length + 1}`);
  }

  let dragged = null;
  const endDrag = () => {
    dragged = null;
    for (const li of list.children) delete li.dataset.drop;
  };

  function makeDraggable(li, p) {
    li.draggable = true;
    const target = () => {
      if (!dragged || dragged.directory === p.directory) return undefined;
      const places = group(dragged).map((x) => x.directory);
      const to = places.indexOf(p.directory);
      return to < 0 ? undefined : { to, side: to > places.indexOf(dragged.directory) ? "after" : "before" };
    };
    li.addEventListener("dragstart", (e) => {
      dragged = p;
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", p.name);
    });
    li.addEventListener("dragover", (e) => {
      const at = target();
      if (!at) return;
      e.preventDefault();
      li.dataset.drop = at.side;
    });
    li.addEventListener("dragleave", () => delete li.dataset.drop);
    li.addEventListener("drop", (e) => {
      e.preventDefault();
      const at = target();
      if (at) place(dragged, at.to);
      endDrag();
    });
    li.addEventListener("dragend", endDrag);
  }

  // ---------- menu ----------

  const menuButton = (directory) => [...list.querySelectorAll(".project-more")].find((x) => x.dataset.directory === directory);

  function openMenu(p, control) {
    const peers = group(p);
    const at = peers.findIndex((x) => x.directory === p.directory);
    const item = (label, run, hint) => {
      const b = button("menu-item", "", async () => {
        menu.hidePopover();
        await run();
      });
      b.append(el("span", "", label));
      if (hint) b.append(el("small", "", hint));
      return b;
    };
    const up = item("Move up", () => place(p, at - 1));
    const down = item("Move down", () => place(p, at + 1));
    up.disabled = at === 0;
    down.disabled = at === peers.length - 1;
    menu.replaceChildren(
      item(p.onTop ? "Unpin" : "Pin to top", () => change(p, p.onTop ? "unpin" : "pin")),
      up, down,
      item("Hide", async () => { if (await change(p, "hide")) announce(`${p.name} is hidden`); }, "Approvals from there still show up"),
      item("Remove from list", async () => { if (await change(p, "remove")) note.textContent = `${p.name} is off the list. To bring it and its team back, add its folder again.`; }, "Its folder and files stay as they are"),
    );
    menu.setAttribute("aria-label", `Change ${p.name}`);
    menu.dataset.directory = p.directory;
    menu.showPopover();
    const from = control.getBoundingClientRect();
    const box = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(from.left, innerWidth - box.width - 8))}px`;
    menu.style.top = `${from.bottom + box.height + 12 > innerHeight ? Math.max(8, from.top - box.height - 4) : from.bottom + 4}px`;
    menu.querySelector("button").focus();
  }

  menu.addEventListener("keydown", (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const items = [...menu.querySelectorAll("button:not(:disabled)")];
    items[(items.indexOf(document.activeElement) + step + items.length) % items.length].focus();
  });
  // The list may have been drawn again while the menu was open, and its button with it.
  menu.addEventListener("toggle", (e) => {
    if (e.newState === "closed" && document.activeElement === document.body) menuButton(menu.dataset.directory)?.focus();
  });

  // ---------- list ----------

  function buildRow(p) {
    const li = el("li", "project-row");
    const row = button("project", "", () => show(p.directory));
    const current = p.directory === state.directory;
    if (current) row.setAttribute("aria-current", "true");
    row.title = p.directory;
    row.dataset.directory = p.directory;
    const text = el("span", "project-text");
    // Two folders can share a name: then the parent folder tells them apart.
    const twin = state.projects.some((x) => x !== p && x.name === p.name);
    const doing = p.working ? `${p.working} working` : "quiet";
    const name = el("span", "project-name", p.name);
    if (p.onTop) name.append(el("span", "pin-mark"), el("span", "sr-only", ", pinned"));
    text.append(name, el("span", "project-sub", twin ? `${p.directory.split(/[\\/]/).filter(Boolean).at(-2) ?? ""} · ${doing}` : doing));
    const lights = el("span", "project-mark");
    lights.dataset.state = p.waiting ? "waiting" : p.working ? "busy" : "idle";
    row.append(lights, text);
    if (p.waiting) {
      const badge = el("span", "badge", String(p.waiting));
      badge.append(el("span", "sr-only", " waiting for you"));
      row.append(badge);
    }
    li.append(row);
    if (p.hidden) {
      const back = button("btn small ghost", "Show", () => change(p, "unhide"));
      back.setAttribute("aria-label", `Show ${p.name} in the list again`);
      li.append(back);
      return li;
    }
    const more = button("btn small ghost project-more", "⋯", () => openMenu(p, more));
    more.setAttribute("aria-label", `Pin, move, hide or remove ${p.name}`);
    more.title = "Pin, move, hide or remove";
    more.dataset.directory = p.directory;
    li.append(more);
    makeDraggable(li, p);
    return li;
  }

  add.addEventListener("click", createAdder(() => add.focus()));
  follow.addEventListener("change", () => show(follow.checked ? undefined : follow.dataset.directory));

  toggle.addEventListener("click", () => {
    hiddenList.hidden = !hiddenList.hidden;
    toggle.setAttribute("aria-expanded", String(!hiddenList.hidden));
  });

  return {
    update(latest) {
      state = latest;
      const next = JSON.stringify([state.directory, state.pinned, state.projects.map((p) => [p.directory, p.working, p.waiting, p.onTop, p.hidden])]);
      if (next === key) return;
      add.hidden = state.privacy === "minimal";
      const before = follow.dataset.directory;
      key = next;
      follow.checked = !state.pinned;
      follow.dataset.directory = state.directory || "";
      const active = document.activeElement;
      const focused = list.contains(active) ? { directory: active.dataset.directory, more: active.classList.contains("project-more") } : undefined;
      const hidden = state.projects.filter((p) => p.hidden);
      const waiting = hidden.reduce((n, p) => n + p.waiting, 0);
      list.replaceChildren(...state.projects.filter((p) => !p.hidden).map(buildRow));
      hiddenList.replaceChildren(...hidden.map(buildRow));
      toggle.hidden = !hidden.length;
      if (!hidden.length) {
        hiddenList.hidden = true;
        toggle.setAttribute("aria-expanded", "false");
      }
      toggle.textContent = `${hidden.length} hidden${waiting ? ` · ${waiting} waiting for you` : ""}`;
      if (focused) ([...list.querySelectorAll(focused.more ? ".project-more" : ".project")].find((x) => x.dataset.directory === focused.directory) ?? add).focus();
      const name = state.projects.find((p) => p.directory === state.directory)?.name ?? "";
      if (before && before !== state.directory && name) announce(`Now showing ${name}`);
    },
  };
}
