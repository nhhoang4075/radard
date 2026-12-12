/**
 * Turns one day of engine numbers into the layers and blocks of the canvas. Only numbers the API returns: a value it
 * does not know is left out, never replaced by a guess. Pure, so it can be tested without a browser.
 */
import { formatDateTime } from "../../lib/format.ts";
import { strings } from "../../lib/strings.vi.ts";
import type { EngineData, LlmRow } from "./types.ts";

export type Kind = "trigger" | "input" | "compute" | "filter" | "output";
export type Status = "ok" | "warn" | "bad" | "off";
export type Row = [label: string, value: string];
export type Section = { title: string; rows: Row[] };
export type Block = {
  id: string;
  kind: Kind;
  name: string;
  /** Short line under the name. */
  sub: string;
  about: string;
  model: boolean;
  /** The model is asked only for the hard cases. */
  grey?: boolean;
  /** Runs on its own schedule beside the other blocks, not after them. */
  side?: boolean;
  sections: Section[];
};
export type Layer = {
  id: string;
  name: string;
  /** What came in and went out. */
  io: string;
  /** Label of the line to the next layer. */
  out: string;
  status: Status;
  statusText: string;
  blocks: Block[];
  /** A branch of its own, not a step of the digest. */
  branch?: boolean;
};

const t = strings.engine;
export const num = (n: number): string => n.toLocaleString("vi-VN");
export const usd = (n: number): string =>
  `$${n.toLocaleString("en-US", { minimumFractionDigits: 3, maximumFractionDigits: 4 })}`;

/** Rows whose value is unknown are dropped; a section left empty is dropped too. */
const section = (
  title: string,
  rows: [string, number | string | null | undefined][],
): Section[] => {
  const known = rows.flatMap(([label, v]): Row[] =>
    v === null || v === undefined ? [] : [[label, typeof v === "number" ? num(v) : v]],
  );
  return known.length ? [{ title, rows: known }] : [];
};

const modelSection = (llm: readonly LlmRow[], tasks: readonly string[]): Section[] =>
  llm
    .filter((r) => tasks.includes(r.task))
    .flatMap((r) =>
      section(t.llm.title(r.task), [
        [t.llm.calls, r.calls],
        [t.llm.failed, r.failed || null],
        [t.llm.tokens, `${num(r.inputTokens)} / ${num(r.outputTokens)}`],
        [t.llm.cost, usd(r.costUsd)],
      ]),
    );

const block = (
  id: string,
  kind: Kind,
  texts: { name: string; about: string },
  sub: string,
  sections: Section[],
  model = false,
): Block => ({ id, kind, ...texts, sub, sections, model });

const flow = (from: number | null, to: number | null): string =>
  from === null || to === null ? "" : t.io(num(from), num(to));
const count = (n: number | null, unit: (v: string) => string): string =>
  n === null ? "" : unit(num(n));

function collectLayer(d: EngineData): Layer {
  const { sources, linkedPages: p } = d.collect;
  const sum = (f: (s: (typeof sources)[number]) => number) => sources.reduce((a, s) => a + f(s), 0);
  const runs = sum((s) => s.runs);
  const failed = sum((s) => s.failedRuns);
  const fetched = sum((s) => s.fetched);
  const fresh = sum((s) => s.new);
  const enabled = sources.filter((s) => s.enabled).length;
  const perSource: Section[] = sources.flatMap((s) =>
    section(s.name, [
      [t.rows.runs, s.runs],
      [t.rows.failedRuns, s.failedRuns || null],
      [t.rows.fetched, s.fetched],
      [t.rows.fresh, s.new],
      [t.rows.lastRun, s.lastRunAt ? formatDateTime(s.lastRunAt) : null],
      [t.rows.error, s.lastStatus === "error" ? s.lastError : null],
    ]),
  );
  return {
    id: "collect",
    name: t.layers.collect,
    io: t.fresh(num(fresh)),
    out: t.docs(num(fresh)),
    status: runs === 0 ? "off" : failed > 0 ? "warn" : "ok",
    statusText: runs === 0 ? t.status.idle : failed > 0 ? t.status.failures(failed) : t.status.done,
    blocks: [
      block("schedule", "trigger", t.blocks.schedule, t.sources(enabled), [
        ...section(t.sections.run, [
          [t.rows.enabled, enabled],
          [t.rows.runs, runs],
        ]),
      ]),
      block("fetch", "input", t.blocks.fetch, t.fetched(num(fetched)), perSource),
      block("store", "output", t.blocks.store, t.fresh(num(fresh)), [
        ...section(t.sections.run, [[t.rows.fresh, fresh]]),
      ]),
      {
        ...block("pages", "input", t.blocks.pages, t.pages(num(p.ok)), [
          ...section(t.sections.run, [
            [t.rows.pagesOk, p.ok],
            [t.rows.pagesBlocked, p.blocked],
            [t.rows.pagesSkipped, p.skipped],
            [t.rows.pagesFailed, p.failed],
          ]),
        ]),
        side: true,
      },
    ],
  };
}

function processLayer(d: EngineData): Layer {
  const { documents, events, merged } = d.process;
  return {
    id: "process",
    name: t.layers.process,
    io: flow(documents, events),
    out: t.events(num(events)),
    status: documents === 0 ? "off" : "ok",
    statusText: documents === 0 ? t.status.idle : t.status.done,
    blocks: [
      block("extract", "compute", t.blocks.extract, t.docs(num(documents)), [
        ...section(t.sections.run, [[t.rows.documents, documents]]),
      ]),
      {
        ...block(
          "merge",
          "compute",
          t.blocks.merge,
          t.events(num(events)),
          [
            ...section(t.sections.run, [
              [t.rows.events, events],
              [t.rows.mergedUrl, merged.url],
              [t.rows.mergedVector, merged.vector],
              [t.rows.mergedDecision, merged.decision],
            ]),
            ...modelSection(d.llm, ["decide_same_story"]),
          ],
          true,
        ),
        grey: true,
      },
    ],
  };
}

function gateLayer(d: EngineData): Layer {
  const r = d.rank;
  return {
    id: "gate",
    name: t.layers.gate,
    io: flow(r.candidates, r.passedGate),
    out: count(r.passedGate, t.events),
    status: r.passedGate === null ? "off" : "ok",
    statusText: r.passedGate === null ? t.status.unknown : t.status.done,
    blocks: [
      {
        ...block(
          "gate",
          "filter",
          t.blocks.gate,
          count(r.passedGate, t.kept),
          [
            ...section(t.sections.run, [
              [t.rows.in, r.candidates],
              [t.rows.kept, r.passedGate],
            ]),
            ...section(t.sections.grey, [
              [t.rows.inBand, r.gate?.inBand],
              [t.rows.asked, r.gate?.asked],
              [t.rows.passed, r.gate?.passed],
              [t.rows.rejected, r.gate?.rejected],
              [t.rows.fallback, r.gate?.fallback],
            ]),
            ...modelSection(d.llm, ["decide_topic_gate"]),
          ],
          true,
        ),
        grey: true,
      },
    ],
  };
}

function rankLayer(d: EngineData): Layer {
  const r = d.rank;
  const reasons = Object.entries(r.rejected ?? {}).map(
    ([k, v]) => [t.reasons[k as keyof typeof t.reasons] ?? k, v] as [string, number],
  );
  return {
    id: "rank",
    name: t.layers.rank,
    io: flow(r.passedGate, r.selected),
    out: count(r.selected, t.items),
    status: r.selected === null ? "off" : "ok",
    statusText: r.selected === null ? t.status.unknown : t.status.done,
    blocks: [
      block(
        "signals",
        "input",
        t.blocks.signals,
        count(r.signals?.refreshed ?? null, t.items),
        section(t.sections.run, [[t.rows.refreshed, r.signals?.refreshed]]),
      ),
      block(
        "taste",
        "compute",
        t.blocks.taste,
        count(r.taste?.scored ?? null, t.scored),
        [
          ...section(t.sections.run, [[t.rows.scored, r.taste?.scored]]),
          ...modelSection(d.llm, ["taste_score"]),
        ],
        true,
      ),
      block(
        "score",
        "compute",
        t.blocks.score,
        r.ms === null
          ? ""
          : t.seconds((r.ms / 1000).toLocaleString("vi-VN", { maximumFractionDigits: 1 })),
        [],
      ),
      block("select", "filter", t.blocks.select, count(r.selected, t.items), [
        ...section(t.sections.run, [
          [t.rows.in, r.passedGate],
          [t.rows.selected, r.selected],
          [t.rows.floor, r.feedFloor === null ? null : r.feedFloor.toFixed(2).replace(".", ",")],
        ]),
        ...section(t.sections.dropped, reasons),
      ]),
    ],
  };
}

function digestState(g: EngineData["digest"]): [Status, string] {
  if (g === null) return ["off", t.status.noDigest];
  if (g.status === "failed") return ["bad", t.status.failed];
  if (g.status === "sending") return ["ok", t.status.sending];
  const missing = g.planned - g.sent;
  return missing > 0 ? ["warn", t.status.missing(missing)] : ["ok", t.status.sent];
}

function feedLayer(d: EngineData): Layer {
  const n = d.rank.selected;
  return {
    id: "feed",
    name: t.layers.feed,
    io: count(n, t.items),
    out: count(d.digest?.planned ?? null, t.top),
    status: n === null ? "off" : "ok",
    statusText: n === null ? t.status.unknown : t.status.done,
    blocks: [
      block(
        "summarise",
        "compute",
        t.blocks.summarise,
        count(n, t.items),
        modelSection(d.llm, ["digest", "digest_labels"]),
        true,
      ),
      block("snapshot", "output", t.blocks.snapshot, count(n, t.items), [
        ...section(t.sections.run, [[t.rows.items, n]]),
      ]),
    ],
  };
}

function digestLayer(d: EngineData): Layer {
  const g = d.digest;
  const [status, statusText] = digestState(g);
  return {
    id: "digest",
    name: t.layers.digest,
    io: g === null ? "" : t.sentOf(g.sent, g.planned),
    out: "",
    status,
    statusText,
    blocks: [
      block("send", "output", t.blocks.send, g === null ? "" : t.sentOf(g.sent, g.planned), [
        ...section(t.sections.run, [
          [t.rows.planned, g?.planned],
          [t.rows.sent, g?.sent],
          [t.rows.sentAt, g?.sentAt ? formatDateTime(g.sentAt) : null],
          [t.rows.error, g?.error],
        ]),
      ]),
      block("feedback", "input", t.blocks.feedback, t.votes(d.feedback.up, d.feedback.down), [
        ...section(t.sections.run, [
          [t.rows.up, d.feedback.up],
          [t.rows.down, d.feedback.down],
        ]),
      ]),
    ],
  };
}

function knowledgeState(k: EngineData["knowledge"]): [Status, string] {
  if (!k) return ["off", t.status.unknown];
  return k.enabled ? ["ok", t.status.on] : ["off", t.status.disabled];
}

function knowledgeLayer(d: EngineData): Layer {
  const k = d.knowledge;
  const [status, statusText] = knowledgeState(k);
  return {
    id: "knowledge",
    name: t.layers.knowledge,
    io: "",
    out: "",
    status,
    statusText,
    branch: true,
    blocks: [
      block(
        "entities",
        "compute",
        t.blocks.entities,
        count(k?.entities ?? null, t.entities),
        [
          ...section(t.sections.run, [
            [t.rows.mentions, k?.mentions],
            [t.rows.entities, k?.entities],
          ]),
          ...modelSection(d.llm, ["entity_extract", "entity_resolve"]),
        ],
        true,
      ),
    ],
  };
}

export const engineLayers = (d: EngineData): Layer[] =>
  [collectLayer, processLayer, gateLayer, rankLayer, feedLayer, digestLayer, knowledgeLayer].map(
    (f) => f(d),
  );

/** All model calls of the window, for the total above the canvas. */
export const llmTotal = (llm: readonly LlmRow[]): { cost: number; calls: number } =>
  llm.reduce((a, r) => ({ cost: a.cost + r.costUsd, calls: a.calls + r.calls }), {
    cost: 0,
    calls: 0,
  });

export const llmSections = (llm: readonly LlmRow[]): Section[] =>
  modelSection(
    llm,
    llm.map((r) => r.task),
  );
