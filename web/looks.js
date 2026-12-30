// What each character looks like. Pure data and colour maths, shared by the room and the portraits.

export const SKINS = ["#f6d3b3", "#e9b98c", "#c98f62", "#9a6440", "#6b4229"];
export const HAIRS = ["#2a2b33", "#4a3029", "#7a5a3c", "#c98f3f", "#e0c27a", "#8a3d4a", "#c9553a", "#2f4b7c", "#6a4a9a", "#b9bcc6"];
export const SHIRTS = ["#d9772f", "#e0604d", "#c65d8a", "#8a5ac9", "#5a6ee0", "#4aa3df", "#3f8f7a", "#6aa84a", "#d8a932", "#5b6472"];
export const CUTS = [["short", "Short"], ["long", "Long"], ["bun", "Bun"], ["curly", "Curly"], ["cap", "Cap"], ["bald", "Bald"]];
export const EXTRAS = [["none", "Nothing"], ["glasses", "Glasses"], ["headphones", "Headphones"]];
const PROPS = ["swatches", "papers", "terminal", "bugjar", "globe", "cactus", "duck"];

/** The standard team. `prop` is what stands on the desk. */
const TEAM = {
  designer: { skin: "#e9b98c", hair: "#4a3029", shirt: "#d9772f", cut: "bun", extra: "none", prop: "swatches" },
  docs: { skin: "#f6d3b3", hair: "#7a5a3c", shirt: "#3f8f7a", cut: "short", extra: "glasses", prop: "papers" },
  ops: { skin: "#e9b98c", hair: "#2a2b33", shirt: "#5a6ee0", cut: "short", extra: "headphones", prop: "terminal" },
  qa: { skin: "#c98f62", hair: "#8a3d4a", shirt: "#c65d8a", cut: "long", extra: "none", prop: "bugjar" },
  researcher: { skin: "#e9b98c", hair: "#2f4b7c", shirt: "#4aa3df", cut: "long", extra: "glasses", prop: "globe" },
  "lead-developer": { skin: "#9a6440", hair: "#2a2b33", shirt: "#d8a932", cut: "curly", extra: "headphones", prop: "duck" },
};

/** Mix a #rrggbb colour towards white (amount > 0) or black (amount < 0). */
export function shade(hex, amount) {
  const target = amount > 0 ? 255 : 0;
  const k = Math.abs(amount);
  const mix = [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - k) + target * k));
  return `#${mix.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/** Stable number for an id, so someone without a saved look always looks the same. */
function hash(text) {
  let h = 7;
  for (const c of text) h = (h * 31 + c.codePointAt(0)) >>> 0;
  return h;
}

/** The five choices that make up a look, for the editor. */
export function baseLook(id, look) {
  if (look) return look;
  if (TEAM[id]) return TEAM[id];
  const h = hash(id);
  return { skin: SKINS[h % SKINS.length], hair: HAIRS[(h >> 3) % HAIRS.length], shirt: SHIRTS[(h >> 7) % SHIRTS.length], cut: CUTS[(h >> 11) % CUTS.length][0], extra: EXTRAS[(h >> 14) % EXTRAS.length][0] };
}

export function randomLook(rng = Math.random) {
  const pick = (list) => list[Math.floor(rng() * list.length)];
  return { skin: pick(SKINS), hair: pick(HAIRS), shirt: pick(SHIRTS), cut: pick(CUTS)[0], extra: pick(EXTRAS)[0] };
}

const cache = new Map();

/** A look with every colour the painter needs. */
export function resolveLook(id, look) {
  const key = look ? `${id}|${Object.values(look).join()}` : id;
  let full = cache.get(key);
  if (!full) {
    const base = baseLook(id, look);
    full = {
      ...base,
      prop: TEAM[id]?.prop ?? PROPS[hash(id) % PROPS.length],
      jaw: shade(base.skin, -0.08), shine: shade(base.hair, 0.18), shade: shade(base.shirt, -0.2), accent: shade(base.shirt, 0.65),
    };
    cache.set(key, full);
  }
  return full;
}

/** An unused desk. */
export const NOBODY = { skin: "#000000", shirt: "#4a4640", shade: "#3b3732", accent: "#00000000", prop: "" };
