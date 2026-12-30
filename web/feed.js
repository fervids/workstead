// Activity feed under the floor: what the agents did, and what is new since you last looked.
// All names and titles are written with textContent.

const $ = (id) => document.getElementById(id);
const SEEN_KEY = "workstead:feed-seen";

const minutes = (ms) => {
  const min = Math.round(ms / 60_000);
  if (min < 1) return "less than a minute";
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
};

/** [what happened, dot colour] for one entry. */
export function describe(e) {
  const who = e.helper ? `${e.name}'s helper ${e.helper}` : e.name;
  const took = e.durationMs === undefined ? "" : minutes(e.durationMs);
  const after = took && ` after ${took}`;
  if (e.kind === "handoff") return [`${who}'s report was sent to ${e.toName}`, ""];
  if (e.kind === "question") {
    if (e.status === "waiting") return [`${who} has a question for you`, "waiting"];
    return [`${who} asked a question: ${e.status}`, ""];
  }
  if (e.kind === "approval") {
    const asked = `${who} asked to use ${e.action}`;
    if (e.status === "waiting") return [`${who} needs your approval to use ${e.action}`, "waiting"];
    if (e.status === "auto") return [`${asked}: approved instantly by OpenCode`, ""];
    if (e.status === "dropped") return [`${asked}: the run ended before an answer`, ""];
    return [`${asked}: ${e.status}`, ""];
  }
  if (e.status === "working") return [`${who} started working`, "busy"];
  if (e.status === "failed") return [`${who} hit an error${after}`, "bad"];
  if (e.status === "stopped") return [`${who} was stopped${after}`, ""];
  if (e.status === "ended") return [`${who} is no longer working`, ""];
  return [`${who} finished${took && ` in ${took}`}`, "good"];
}

/** "2 finished, 1 hit an error" for the entries that arrived while nobody was looking. */
export function summarize(entries) {
  const count = (fn) => entries.filter(fn).length;
  const parts = [
    [count((e) => e.kind === "run" && e.status === "done"), "finished"],
    [count((e) => e.kind === "run" && e.status === "failed"), "hit an error"],
    [count((e) => e.kind === "run" && e.status === "stopped"), "stopped"],
    [count((e) => e.status === "waiting"), "waiting for you"],
  ];
  return parts.filter(([n]) => n).map(([n, label]) => `${n} ${label}`).join(", ");
}

function timeLabel(at) {
  const date = new Date(at);
  const time = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (date.toDateString() === new Date().toDateString()) return time;
  return `${date.toLocaleDateString([], { day: "numeric", month: "short" })} ${time}`;
}

export function createFeed(openSeat) {
  const list = $("feed-list");
  const who = $("feed-who");
  const away = $("feed-away");
  const empty = $("feed-empty");
  let entries = [];
  let wanted = "";    // revision and floor the office last announced
  let loadedKey = ""; // the one this list was built from
  let loading = false;
  let looking = !document.hidden;
  let returned = true; // the next list shows what happened while away
  let awayFrom = Infinity;
  let awayTo = 0;
  try { awayFrom = Number(localStorage.getItem(SEEN_KEY) ?? "Infinity"); } catch { /* storage may be off */ }

  const newest = () => entries[0]?.at ?? 0;
  const isNew = (e) => e.at > awayFrom && e.at <= awayTo;

  function buildRow(e) {
    const [text, tone] = describe(e);
    const li = document.createElement("li");
    li.className = "feed-row";
    li.dataset.tone = tone;
    li.dataset.new = String(isNew(e));
    const time = document.createElement("time");
    time.dateTime = new Date(e.at).toISOString();
    time.textContent = timeLabel(e.at);
    const dot = document.createElement("span");
    dot.className = "dot";
    const what = document.createElement("span");
    what.className = "feed-what";
    const more = document.createElement("span");
    more.className = "feed-more";
    more.textContent = [e.title, e.project && `project ${e.project}`].filter(Boolean).map((x) => ` · ${x}`).join("");
    what.append(document.createTextNode(text), more);
    li.append(time, dot, what);
    // A handoff opens the desk that has the work now.
    const seat = e.toSeat || e.seat;
    if (seat) {
      const open = document.createElement("button");
      open.type = "button";
      open.className = "btn small ghost";
      open.textContent = `Open ${e.toSeat ? e.toName : e.name}`;
      open.dataset.entry = String(e.id);
      open.addEventListener("click", () => openSeat(seat));
      li.append(open);
    }
    return li;
  }

  function render() {
    const shown = who.value ? entries.filter((e) => e.seat === who.value || e.toSeat === who.value) : entries;
    const top = list.scrollTop;
    const focused = list.contains(document.activeElement) ? document.activeElement.dataset.entry : undefined;
    list.replaceChildren(...shown.map(buildRow));
    list.scrollTop = top;
    if (focused) list.querySelector(`[data-entry="${focused}"]`)?.focus({ preventScroll: true });
    list.hidden = !shown.length;
    empty.hidden = shown.length > 0;
    empty.textContent = who.value ? "Nothing from this specialist since the office opened." : "Nothing has happened since the office opened.";
    const summary = summarize(entries.filter(isNew));
    away.hidden = !summary;
    away.textContent = summary ? `While you were away: ${summary}` : "";
  }

  async function load() {
    if (loading || loadedKey === wanted) return;
    loading = true;
    const key = wanted;
    let ok = false;
    try {
      const res = await fetch("/api/feed");
      if (!res.ok) throw new Error(String(res.status));
      entries = (await res.json()).entries;
      loadedKey = key;
      ok = true;
      if (looking && returned) {
        returned = false;
        awayTo = newest();
      }
      render();
    } catch {
      // the next state update tries again
    } finally {
      loading = false;
    }
    if (ok) load(); // more may have happened meanwhile
  }

  document.addEventListener("visibilitychange", () => {
    looking = !document.hidden;
    if (!looking) {
      if (!loadedKey) return; // left before the list was ever shown
      awayFrom = newest();
      awayTo = 0;
      returned = true;
      try { localStorage.setItem(SEEN_KEY, String(newest())); } catch { /* only this visit, then */ }
      return;
    }
    loadedKey = ""; // the hidden tab may have missed updates
    load();
  });
  who.addEventListener("change", render);

  return {
    update(state) {
      const people = JSON.stringify(state.staff.map((m) => [m.id, m.name]));
      if (people !== who.dataset.people) { // hired, renamed or sent home
        const chosen = who.value;
        who.dataset.people = people;
        who.length = 1;
        for (const m of state.staff) who.append(new Option(m.name, m.id));
        who.value = state.staff.some((m) => m.id === chosen) ? chosen : "";
        if (who.value !== chosen) render();
      }
      wanted = `${state.feedRev}|${state.directory}`;
      load();
    },
  };
}
