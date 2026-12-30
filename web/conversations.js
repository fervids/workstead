// The list above the chat: read and continue an earlier conversation, or start a new one.
// The desk keeps showing the working or most recent conversation; this only changes the chat.

const $ = (id) => document.getElementById(id);
const RELOAD_MS = 1000;
const NEW = "new";

/** What the chat needs to know about a conversation that is not the desk's own. */
const BLANK = {
  sessionID: undefined, activity: "idle", bubble: "", streaming: false, tool: undefined, permission: undefined, form: undefined,
  helpers: [], quiet: false, cost: undefined, context: undefined, compacting: false,
};

function when(at) {
  const date = new Date(at);
  const time = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return date.toDateString() === new Date().toDateString() ? time : `${date.toLocaleDateString([], { day: "numeric", month: "short" })} ${time}`;
}

export function label(c) {
  const status = c.waiting ? "needs you" : c.activity === "busy" || c.activity === "retry" ? "working" : c.activity === "error" ? "hit an error" : "";
  return [c.title || "Untitled", when(c.updatedAt), status].filter(Boolean).join(" · ");
}

export function createConversations({ onPick, onChange }) {
  const box = $("chat-conversations");
  const select = $("conversation");
  const fresh = $("conversation-new");
  let seatId = null;
  let seat = null;       // the desk's live state
  let directory;
  let list = [];
  let choice = null;     // null follows the desk, NEW is not started yet, else a session id
  let seq = 0;
  let loadedKey = "";
  let timer = null;
  let loadedAt = 0;

  async function load() {
    clearTimeout(timer);
    timer = null;
    const mine = ++seq;
    loadedAt = Date.now();
    try {
      const res = await fetch(`/api/conversations?seat=${encodeURIComponent(seatId)}`);
      if (!res.ok) throw new Error(String(res.status));
      const next = (await res.json()).conversations;
      if (mine !== seq) return;
      list = next;
      if (choice && choice !== NEW && choice !== seat?.sessionID && !list.some((c) => c.sessionID === choice)) choice = null; // deleted
      onChange();
    } catch {
      // the next change tries again
      if (mine === seq) loadedKey = "";
    }
  }

  /** At most one request a second, however fast events arrive. */
  function reload() {
    if (!timer) timer = setTimeout(load, Math.max(0, loadedAt + RELOAD_MS - Date.now()));
  }

  function pick(id) {
    choice = id === seat?.sessionID ? null : id;
    onPick();
  }

  select.addEventListener("change", () => pick(select.value));
  fresh.addEventListener("click", () => pick(NEW));

  return {
    show: pick,

    /** Another person was selected (or nobody): show their desk's conversation. */
    open(id) {
      seatId = id;
      seat = null;
      list = [];
      choice = null;
      loadedKey = "";
      loadedAt = 0;
      seq++;
      clearTimeout(timer);
      timer = null;
    },

    update(state) {
      if (directory !== state.directory) {
        directory = state.directory;
        choice = null;
        list = [];
        loadedKey = "";
      }
      seat = state.staff.find((m) => m.id === seatId);
      if (!seat) return;
      // A picked conversation can change without the desk changing; otherwise the desk says when the list did.
      const elsewhere = choice && choice !== NEW && choice !== seat.sessionID;
      const key = JSON.stringify([seat.sessionID, seat.sessions, seat.activity, elsewhere ? state.version : ""]);
      if (key === loadedKey) return;
      loadedKey = key;
      reload();
    },

    view(live) {
      if (!live || !choice || choice === live.sessionID) return live;
      if (choice === NEW) return { ...live, ...BLANK, fresh: true };
      // The person's chosen model applies to new conversations; an older one says what it used itself.
      return { ...live, ...BLANK, model: undefined, usedModel: undefined, ...list.find((c) => c.sessionID === choice), sessionID: choice };
    },

    /** Where the next message goes. */
    target() {
      return !choice ? {} : choice === NEW ? { fresh: true } : { sessionID: choice };
    },

    sent(sessionID) {
      if (choice) choice = sessionID;
    },

    render() {
      const current = choice ?? seat?.sessionID ?? "";
      box.hidden = !list.length;
      fresh.disabled = choice === NEW;
      const options = list.map((c) => [c.sessionID, label(c)]);
      if (choice === NEW) options.unshift([NEW, "New conversation"]);
      else if (current && !list.some((c) => c.sessionID === current)) options.unshift([current, "This conversation"]);
      const key = JSON.stringify(options);
      if (select.dataset.key !== key) {
        select.dataset.key = key;
        select.replaceChildren(...options.map(([value, text]) => new Option(text, value)));
      }
      if (select.value !== current) select.value = current;
    },
  };
}
