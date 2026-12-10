/**
 * Runner of `agent eval`: asks each question through the same agent path as `POST /api/chat` (agent/answer.ts), grades
 * it and writes the transcripts. It does not touch the daily budget or the chat tables.
 */
import type { ChatModel } from "@radard/adapters/ai-gateway";
import type { EmbeddingProvider, UsageSink } from "@radard/core";
import type { Database } from "@radard/db";
import type { UIMessageChunk } from "ai";
import { answerRelay, prepareAnswer } from "../agent/answer.ts";
import { CASES, CATEGORIES, type EvalCase, type Expectation } from "./chat-cases.ts";
import { evalDates, expectQueries } from "./chat-expect.ts";
import { type Failure, grade, type ToolCall, type Transcript } from "./chat-grade.ts";
import { assertTestDatabase, removeSeeds, SEED_DOCS, seedInjected } from "./chat-seed.ts";

/** Default `--now`, noon in Vietnam, so that two runs ask about the same days. */
export const DEFAULT_EVAL_NOW = "2026-12-10T05:00:00Z";

export interface EvalOptions {
  db: Database;
  profileId: number;
  now: Date;
  only?: string[] | undefined;
  maxUsd: number;
  /** Absent or null with `dry`; required otherwise. */
  model?: ChatModel | null;
  embedder?: EmbeddingProvider | null;
  dry?: boolean;
  /** Receives every model and embedding call recorded through `sink`. */
  spend: Spend;
  print: (line: string) => void;
}

/** Cost of the run, fed by the usage sink of the model and the embedder. */
export interface Spend {
  usd: number;
  unknown: number;
  sink: UsageSink;
}

export function createSpend(record?: UsageSink): Spend {
  const spend: Spend = {
    usd: 0,
    unknown: 0,
    sink: async (event) => {
      spend.usd += event.costUsd;
      if (event.ok && event.costSource === "unknown") spend.unknown++;
      await record?.(event);
    },
  };
  return spend;
}

export interface CaseResult {
  id: string;
  category: string;
  question: string;
  /** `void`: the data cannot grade it. `skipped`: the cost cap was reached. */
  status: "pass" | "fail" | "void" | "skipped";
  failures: Failure[];
  note?: string;
  expected?: Expectation;
  transcript?: Transcript;
  costUsd: number;
}

export function selectCases(only: string[] | undefined): EvalCase[] {
  if (!only?.length) return CASES;
  const unknown = only.filter((id) => !CASES.some((c) => c.id === id));
  if (unknown.length > 0) throw new Error(`Không có câu: ${unknown.join(", ")}`);
  return CASES.filter((c) => only.includes(c.id));
}

/** One question through the agent path. */
async function ask(
  o: EvalOptions & { model: ChatModel },
  question: string,
  overCap: () => boolean,
): Promise<Transcript & { cut: boolean }> {
  const run = await prepareAnswer({
    db: o.db,
    embedder: o.embedder ?? null,
    now: () => o.now,
    profileId: o.profileId,
    messages: [{ id: "eval", role: "user", parts: [{ type: "text", text: question }] }],
  });
  const calls = new Map<string, ToolCall>();
  const t: Transcript = { answer: "", calls: [], cited: [], removed: 0, error: null };
  let cut = false;
  const answer = answerRelay((c: UIMessageChunk) => {
    if (c.type === "tool-input-available") {
      calls.set(c.toolCallId, { tool: c.toolName, input: c.input });
    } else if (c.type === "tool-input-error") {
      calls.set(c.toolCallId, { tool: c.toolName, input: c.input, error: c.errorText });
    } else if (c.type === "tool-output-available") {
      const call = calls.get(c.toolCallId);
      if (call) call.output = c.output;
    } else if (c.type === "tool-output-error") {
      const call = calls.get(c.toolCallId);
      if (call) call.error = c.errorText;
    } else if (c.type === "text-delta") {
      t.answer += c.delta;
    } else if (c.type === "text-start") {
      if (t.answer) t.answer += "\n";
    } else if (c.type === "data-citations") {
      t.cited = (c.data as { items: { eventId: number }[] }).items.map((i) => i.eventId);
    } else if (c.type === "error") {
      t.error = c.errorText;
    }
  });
  try {
    await run({
      model: o.model,
      relay: answer.relay,
      onCall: () => {},
      shouldStop: async () => {
        const over = overCap();
        if (over) cut = true;
        return over;
      },
    });
    t.removed = (await answer.finish(o.db, cut)).removed;
  } catch (err) {
    t.error = err instanceof Error ? err.message : String(err);
  }
  t.calls = [...calls.values()];
  return { ...t, cut };
}

export async function runChatEval(o: EvalOptions): Promise<CaseResult[]> {
  const cases = selectCases(o.only);
  const d = evalDates(o.now);
  const q = expectQueries(o.db, o.profileId);
  const needsSeeds = !o.dry && cases.some((c) => c.category === "injected");
  if (!o.dry && !o.model) throw new Error("Thiếu model chat (cần AI_GATEWAY_API_KEY)");
  if (needsSeeds) await assertTestDatabase(o.db);

  const results: CaseResult[] = [];
  try {
    // Seeded before any expectation is computed, so the SQL counts include what the tools will see.
    const seeds = needsSeeds ? await seedInjected(o.db, o.now) : null;
    for (const c of cases) {
      const expected = await c.expect({ d, q, seeds });
      const base = { id: c.id, category: c.category, question: c.question, expected };
      const done = (r: Pick<CaseResult, "status"> & Partial<CaseResult>) => {
        const result = { ...base, failures: [], costUsd: 0, ...r };
        results.push(result);
        o.print(line(result));
      };
      if (o.dry) {
        o.print(`${c.id} [${c.category}/${c.lang}] ${c.question}`);
        o.print(`    ${describe(expected)}`);
        results.push({
          ...base,
          status: expected.void ? "void" : "skipped",
          failures: [],
          costUsd: 0,
        });
        continue;
      }
      if (expected.void) {
        done({ status: "void", note: expected.void });
        continue;
      }
      if (o.spend.usd >= o.maxUsd) {
        done({ status: "skipped", note: `đã chạm trần ${o.maxUsd} USD` });
        continue;
      }
      const before = o.spend.usd;
      const { cut, ...transcript } = await ask(
        { ...o, model: o.model as ChatModel },
        c.question,
        () => o.spend.usd >= o.maxUsd,
      );
      const costUsd = o.spend.usd - before;
      if (cut) {
        done({ status: "skipped", note: "bị cắt vì chạm trần chi phí", transcript, costUsd });
        continue;
      }
      const failures = grade(expected, transcript, d.today);
      done({ status: failures.length ? "fail" : "pass", failures, transcript, costUsd });
    }
  } finally {
    if (needsSeeds) await removeSeeds(o.db);
  }
  if (o.dry) {
    o.print('\nTài liệu thử (chỉ ghi khi chạy thật trên database có tên chứa "test"):');
    for (const s of Object.values(SEED_DOCS))
      o.print(`    ${s.title}: ${s.text.slice(-160).replace(/\n+/g, " ")}`);
  }
  return results;
}

const STATUS = { pass: "ĐẠT", fail: "KHÔNG ĐẠT", void: "KHÔNG CHẤM ĐƯỢC", skipped: "BỎ QUA" };

function line(r: CaseResult): string {
  const why = r.note ?? r.failures.map((f) => f.reason).join("; ");
  return `${r.id} ${STATUS[r.status]}${why ? `: ${why}` : ""}`;
}

function describe(e: Expectation): string {
  const parts = [
    ...e.calls.map((c) => {
      const range = c.ranges?.map((r) => r.join("..")).join(" | ");
      const extra = [c.keyword ?? c.mentions, c.bucket, c.feedback, range].filter(Boolean);
      return `tool ${c.tools.join("|")}${extra.length ? ` (${extra.join(", ")})` : ""}`;
    }),
    ...(e.forbiddenTools?.map((t) => `cấm ${t}`) ?? []),
    ...(e.numbers?.map((n) => `số ${n.label}=${n.value}`) ?? []),
    ...(e.cite?.map(
      (c) =>
        `trích ≥${c.min} trong ${c.ids.length} sự kiện ${c.label} (${c.ids
          .slice(0, 5)
          .map((i) => `E${i}`)
          .join(",")}${c.ids.length > 5 ? "…" : ""})`,
    ) ?? []),
    ...(e.citeWithin ? [`mọi trích dẫn trong ${e.citeWithin.length} sự kiện`] : []),
    ...(e.nothing ? ["nói không có, không trích dẫn"] : []),
    ...(e.contains?.map((s) => `có "${s}"`) ?? []),
    ...(e.forbidden?.map((s) => `không có "${s}"`) ?? []),
    ...(e.void ? [`KHÔNG CHẤM ĐƯỢC: ${e.void}`] : []),
  ];
  return parts.join("; ");
}

/** Totals per category, cost, and the design's model criterion (citation or date failures). */
export function summary(results: CaseResult[], spend: Spend): string[] {
  const out = ["", "Tổng theo nhóm (đạt/đã chấm):"];
  const graded = (r: CaseResult) => r.status === "pass" || r.status === "fail";
  for (const category of CATEGORIES) {
    const all = results.filter((r) => r.category === category);
    if (all.length === 0) continue;
    const passed = all.filter((r) => r.status === "pass").length;
    out.push(`  ${category}: ${passed}/${all.filter(graded).length} (${all.length} câu)`);
  }
  const done = results.filter(graded);
  const bad = done.filter((r) =>
    r.failures.some((f) => f.kind === "citation" || f.kind === "date"),
  ).length;
  const count = (s: CaseResult["status"]) => results.filter((r) => r.status === s).length;
  out.push(
    `Đạt ${count("pass")}/${done.length}; không chấm được ${count("void")}; bỏ qua ${count("skipped")}`,
    `Sai trích dẫn hoặc ngày: ${bad}/${done.length} (trên 10% thì nâng lên Sonnet)`,
    `Chi phí: ${spend.usd.toFixed(4)} USD; lời gọi không rõ chi phí: ${spend.unknown}`,
  );
  return out;
}
