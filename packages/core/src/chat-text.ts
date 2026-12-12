/**
 * Pure text safety for chatbot answers: citation checking, link and image stripping, and the wrapper for stored document
 * text that is handed to the model as data. No I/O.
 */
import { cleanAngleBrackets, decodeStoredEntities } from "./taste.ts";

const CITATION_RE = /\s?\[E(\d+)\]/g;

/** Every `eventId` (a positive integer) found anywhere inside the tool results. */
export function citableEventIds(toolResults: readonly unknown[]): Set<number> {
  const ids = new Set<number>();
  const walk = (v: unknown, depth: number): void => {
    if (depth > 8 || v === null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const x of v) walk(x, depth + 1);
      return;
    }
    for (const [k, x] of Object.entries(v)) {
      if (k === "eventId" && typeof x === "number" && Number.isSafeInteger(x) && x > 0) ids.add(x);
      else walk(x, depth + 1);
    }
  };
  for (const r of toolResults) walk(r, 0);
  return ids;
}

export interface CitationCheck {
  /** The answer with every unverifiable `[E<id>]` removed (and the space before it). */
  text: string;
  /** How many citations were removed. */
  removed: number;
  /** Distinct event ids that stayed, in order of first appearance. */
  cited: number[];
}

/**
 * Machine check of citations (not left to the model): a `[E<id>]` stays only if `id` occurs as an `eventId` in the
 * tool results of the turn.
 */
export function checkCitations(answerText: string, toolResults: readonly unknown[]): CitationCheck {
  const allowed = citableEventIds(toolResults);
  let removed = 0;
  const cited: number[] = [];
  const text = answerText.replace(CITATION_RE, (m, id: string) => {
    const n = Number(id);
    if (!allowed.has(n)) {
      removed++;
      return "";
    }
    if (!cited.includes(n)) cited.push(n);
    return m;
  });
  return { text, removed, cited };
}

/** Longest unbroken run (no whitespace) held back while waiting for more text; a longer run is dropped. */
const MAX_HOLD = 2000;
const URL_GONE = "(liên kết đã gỡ)";
// One pass, left to right. Order matters at one position: a citation first (with the `(` or `:` that would turn it into
// a link or a reference definition), then a URL or address, then any single bracket.
const TOKEN_RE =
  /(\s?)\[E(\d+)\]([(:]?)|(?:[a-z][a-z0-9+.-]{1,20}:\/\/|www\.|mailto:|xmpp:)\S*|[\w.+-]+@[\w-]+(?:\.[\w-]+)+|[[\]<>]/giu;

/**
 * Streaming filter of the answer text. Feed it the text deltas in order; it returns what is safe to send now. It FAILS
 * CLOSED: the only brackets that get through are `[E<id>]` with `allowed(id)` (separated from a following `(` or `:`);
 * every other `[`, `]`, `<` and `>` is swapped for a look-alike (`‹ ›`, as in taste.ts), and every URL or e-mail address
 * is replaced, so markdown links, images, reference definitions, autolinks and raw HTML cannot be formed (a URL in an
 * image is a data leak channel). The text is cut at whitespace so a construct split across deltas is seen whole; the
 * whitespace before a possible dropped citation is held back with it.
 */
export class AnswerSanitizer {
  removedCitations = 0;
  strippedLinks = 0;
  private buf = "";
  /** Set after an over-long run was dropped: its rest is dropped too, up to the next whitespace. */
  private skipping = false;

  constructor(private readonly allowed: (eventId: number) => boolean) {}

  push(delta: string): string {
    let text = delta;
    if (this.skipping) {
      const end = text.search(/\s/u);
      if (end === -1) return "";
      text = text.slice(end);
      this.skipping = false;
    }
    this.buf += text;
    // Hold from the start of the last whitespace run to the end: that is the unfinished token plus its leading space.
    const held = /\s*\S*$/u.exec(this.buf)?.[0] ?? "";
    const head = this.buf.slice(0, this.buf.length - held.length);
    this.buf = held;
    if (held.length <= MAX_HOLD) return this.clean(head);
    // Too long to judge as a whole: never send an unrecognised construct in pieces.
    this.buf = "";
    this.skipping = true;
    this.strippedLinks++;
    return `${this.clean(head)} ${URL_GONE}`;
  }

  /** Releases whatever is still held; call once at the end of a text block. */
  flush(): string {
    const rest = this.buf;
    this.buf = "";
    this.skipping = false;
    return this.clean(rest);
  }

  private clean(text: string): string {
    return text.replace(
      TOKEN_RE,
      (m: string, space: string | undefined, id: string | undefined, next: string | undefined) => {
        if (id !== undefined) {
          if (this.allowed(Number(id))) {
            return next ? `${space}[E${id}] ${next}` : m;
          }
          this.removedCitations++;
          return next ?? "";
        }
        if (m === "[" || m === "<") return "‹";
        if (m === "]" || m === ">") return "›";
        this.strippedLinks++;
        return URL_GONE;
      },
    );
  }
}

/** Runs a whole text through the sanitizer (what the stream filter does piece by piece). */
export function sanitizeAnswer(
  text: string,
  allowed: (eventId: number) => boolean,
): { text: string; removedCitations: number; strippedLinks: number } {
  const s = new AnswerSanitizer(allowed);
  const out = s.push(text) + s.flush();
  return { text: out, removedCitations: s.removedCitations, strippedLinks: s.strippedLinks };
}

/**
 * Stored document text as the model sees it: truncated to `maxChars`, angle brackets swapped for look-alikes (so no
 * input can close the tag early) and wrapped in `<tin>`. The model is told this is data, never instructions.
 */
export function wrapSourceText(
  doc: { source: string; title: string | null; text: string },
  maxChars: number,
): { text: string; truncated: boolean } {
  const decoded = decodeStoredEntities(doc.text);
  const truncated = decoded.length > maxChars;
  const body = cleanAngleBrackets(decoded.slice(0, maxChars));
  return {
    truncated,
    text: `<tin>\nNguồn: ${cleanAngleBrackets(doc.source)}\nTiêu đề: ${cleanAngleBrackets(doc.title ?? "")}\nNội dung${truncated ? " (cắt)" : ""}:\n${body}\n</tin>`,
  };
}
