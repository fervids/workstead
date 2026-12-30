// Shows the formatting agents write (Markdown) without ever turning their text into HTML:
// the text is parsed into plain data here, and every piece is written with textContent.

const INLINE = /`([^`\n]+)`|\*\*([^*\n]+)\*\*|\*([^\s*](?:[^*\n]*[^\s*])?)\*|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g;
const FENCE = /^\s*(```|~~~)/;
const HEADING = /^#{1,6}\s+(.+)$/;
const ITEM = /^(\s*)(?:[-*+]|(\d{1,9})[.)])\s+(.*)$/;
const RULE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
const TABLE_LINE = /^\s*\|[\s:|-]+\|\s*$/;

/** Text split into [kind, text, href?] pieces; kind is "text", "code", "strong", "em" or "a". */
export function inline(text) {
  const out = [];
  let from = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > from) out.push(["text", text.slice(from, m.index)]);
    if (m[1] !== undefined) out.push(["code", m[1]]);
    else if (m[2] !== undefined) out.push(["strong", m[2]]);
    else if (m[3] !== undefined) out.push(["em", m[3]]);
    else out.push(["a", m[4], m[5]]);
    from = m.index + m[0].length;
  }
  if (from < text.length) out.push(["text", text.slice(from)]);
  return out;
}

const cells = (line) => line.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());

/** Blocks: { type: "p" | "h" | "pre", text }, { type: "ul" | "ol", items: [{ text, depth, number }] } or { type: "table", rows }. */
export function parse(text) {
  const blocks = [];
  const lines = String(text).replace(/\r\n?/g, "\n").split("\n");
  let open = null; // the paragraph or list that the next line can continue
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = FENCE.exec(line);
    if (fence) {
      const code = [];
      while (++i < lines.length && !lines[i].trim().startsWith(fence[1])) code.push(lines[i]);
      blocks.push({ type: "pre", text: code.join("\n") });
      open = null;
      continue;
    }
    if (!line.trim()) {
      if (open?.type === "p") open = null;
      else if (open) open.gap = true;
      continue;
    }
    if (RULE.test(line)) {
      open = null;
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({ type: "h", text: heading[1] });
      open = null;
      continue;
    }
    if (line.trim().startsWith("|") && TABLE_LINE.test(lines[i + 1] ?? "")) {
      const rows = [cells(line)];
      i++;
      while (lines[i + 1]?.trim().startsWith("|")) rows.push(cells(lines[++i]));
      blocks.push({ type: "table", rows });
      open = null;
      continue;
    }
    const item = ITEM.exec(line);
    if (item) {
      const depth = Math.min(3, Math.floor(item[1].replace(/\t/g, "  ").length / 2));
      const type = item[2] ? "ol" : "ul";
      if (!open || open.type === "p" || (open.type !== type && !depth)) blocks.push(open = { type, items: [] });
      open.items.push({ text: item[3], depth, number: item[2] ? Number(item[2]) : undefined });
      open.gap = false;
      continue;
    }
    if (open && open.type !== "p" && (!open.gap || /^\s{2,}/.test(line))) {
      open.items.at(-1).text += `\n${line.trim()}`;
      open.gap = false;
    } else if (open?.type === "p") {
      open.text += `\n${line}`;
    } else {
      blocks.push(open = { type: "p", text: line });
    }
  }
  return blocks;
}

/** The same text without the formatting marks, for one-line places such as speech bubbles. */
export function plain(text) {
  return parse(text)
    .map((b) => b.rows ? b.rows.map((r) => r.join(", ")).join("; ") : b.items ? b.items.map((x) => x.text).join(" · ") : b.text)
    .map((s) => inline(s).map((piece) => piece[1]).join(""))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

function fill(el, text) {
  for (const [kind, words, href] of inline(text)) {
    if (kind === "text") {
      el.append(words);
      continue;
    }
    const piece = document.createElement(kind);
    if (kind === "strong" || kind === "em") fill(piece, words); // code inside bold
    else piece.textContent = words;
    if (href) {
      piece.href = href;
      piece.target = "_blank";
      piece.rel = "noopener noreferrer";
      piece.title = href;
    }
    el.append(piece);
  }
  return el;
}

export function render(text) {
  const box = document.createElement("div");
  box.className = "md";
  for (const block of parse(text)) {
    const el = document.createElement(block.type === "h" ? "p" : block.type); // not a heading of this page
    if (block.type === "h") el.className = "md-h";
    if (block.items) {
      for (const item of block.items) {
        const li = fill(document.createElement("li"), item.text);
        if (item.depth) li.dataset.depth = String(item.depth);
        if (item.number !== undefined) li.value = item.number;
        else if (block.type === "ol") li.className = "md-dot";
        el.append(li);
      }
    } else if (block.rows) {
      block.rows.forEach((row, i) => {
        const tr = document.createElement("tr");
        tr.append(...row.map((cell) => fill(document.createElement(i ? "td" : "th"), cell)));
        el.append(tr);
      });
    } else if (block.type === "pre") {
      el.textContent = block.text;
    } else {
      fill(el, block.text);
    }
    box.append(el);
  }
  return box;
}
