/**
 * Minimal, safe markdown for model answers. It returns plain data (no HTML), so React renders it as text nodes.
 * Security (docs/chatbot-hoi-dap.html §7): images are dropped and links keep only their text, so a model
 * (or a poisoned document) cannot leak data through an image URL or send the user to an outside page.
 * The only links are `[E<id>]` citations, which the UI builds itself as buttons that open an event.
 */
export type Inline =
  | { kind: "text"; text: string }
  | { kind: "bold"; text: string }
  | { kind: "code"; text: string }
  | { kind: "cite"; eventId: number };

export type Block =
  | { kind: "p"; inline: Inline[] }
  | { kind: "h"; inline: Inline[] }
  | { kind: "ul"; items: Inline[][] }
  | { kind: "ol"; items: Inline[][] }
  | { kind: "pre"; text: string };

// Alternatives, in priority order: image (dropped) | link (text only) | citation | bold | code.
const TOKEN =
  /!\[[^\]]*\]\([^)]*\)|\[([^\]]+)\]\([^)]*\)|\[E(\d{1,9})\]|\*\*([^*\n]+)\*\*|`([^`\n]+)`/g;

export function parseInline(src: string): Inline[] {
  const out: Inline[] = [];
  const push = (text: string) => {
    if (!text) return;
    const last = out[out.length - 1];
    if (last?.kind === "text") last.text += text;
    else out.push({ kind: "text", text });
  };
  let at = 0;
  for (const m of src.matchAll(TOKEN)) {
    push(src.slice(at, m.index));
    at = m.index + m[0].length;
    if (m[2] !== undefined) out.push({ kind: "cite", eventId: Number(m[2]) });
    else if (m[3] !== undefined) out.push({ kind: "bold", text: m[3] });
    else if (m[4] !== undefined) out.push({ kind: "code", text: m[4] });
    else if (m[1] !== undefined) push(m[1]); // link: keep the label only
    // otherwise an image: dropped
  }
  push(src.slice(at));
  return out;
}

const UL = /^\s*[-*•]\s+(.*)$/;
const OL = /^\s*\d{1,3}[.)]\s+(.*)$/;
const HEADING = /^\s*#{1,6}\s+(.*)$/;

type Line = { kind: "fence" | "blank" } | { kind: "ul" | "ol" | "h" | "text"; text: string };

function classify(line: string): Line {
  if (line.trim().startsWith("```")) return { kind: "fence" };
  if (line.trim() === "") return { kind: "blank" };
  const ul = UL.exec(line);
  if (ul) return { kind: "ul", text: ul[1] ?? "" };
  const ol = OL.exec(line);
  if (ol) return { kind: "ol", text: ol[1] ?? "" };
  const h = HEADING.exec(line);
  if (h) return { kind: "h", text: h[1] ?? "" };
  return { kind: "text", text: line };
}

export function parseBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  let para: string[] = [];
  let list = null as { kind: "ul" | "ol"; items: Inline[][] } | null; // reset inside `flush`, which TS does not track
  let fence: string[] | null = null;
  const flush = () => {
    if (para.length) blocks.push({ kind: "p", inline: parseInline(para.join("\n")) });
    para = [];
    if (list) blocks.push(list);
    list = null;
  };
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    const line = classify(raw);
    if (fence) {
      if (line.kind === "fence") {
        blocks.push({ kind: "pre", text: fence.join("\n") });
        fence = null;
      } else fence.push(raw);
    } else if (line.kind === "fence") {
      flush();
      fence = [];
    } else if (line.kind === "ul" || line.kind === "ol") {
      if (list?.kind !== line.kind) flush();
      list ??= { kind: line.kind, items: [] };
      list.items.push(parseInline(line.text));
    } else if (line.kind === "h") {
      flush();
      blocks.push({ kind: "h", inline: parseInline(line.text) });
    } else if (line.kind === "text") {
      if (list) flush(); // a plain line ends a list
      para.push(line.text);
    } else flush(); // blank line
  }
  if (fence) blocks.push({ kind: "pre", text: fence.join("\n") }); // unclosed fence while streaming
  flush();
  return blocks;
}
