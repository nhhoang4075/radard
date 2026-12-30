#!/usr/bin/env bun
/**
 * radard CLI. The only command that calls a model is `process` (embedding, very cheap); `run` only calls
 * the source APIs.
 *
 * Each command is a function in the `COMMANDS` table, keyed by "command" or "command subcommand".
 */
import { pushFsToR2 } from "@radard/adapters/object-store-r2";
import {
  DEFAULT_RANK_CONFIG,
  formatEvalReport,
  PRECISION_MIN,
  parseSnapshot,
  RECALL_MIN,
  REFERENCE_VARIANTS,
  runEval,
  toSnapshot,
  type Weights,
} from "@radard/core";
import {
  dbUsageSink,
  deliveries,
  digests,
  docText,
  docTopicScores,
  documents,
  enabledRecipients,
  eventDocuments,
  events,
  feedback,
  fetchRuns,
  llmCalls,
  profile,
  profileChannels,
  profileOf,
  runMigrations,
  seedProfileChannel,
  sourceState,
  sources,
  topics,
} from "@radard/db";
import { desc, eq, gte, sql } from "drizzle-orm";
import { env } from "./env.ts";
import {
  createSpend,
  DEFAULT_EVAL_NOW,
  summary as evalSummary,
  runChatEval,
} from "./eval/chat-run.ts";
import { loadDays } from "./eval/load-days.ts";
import { runBaselines } from "./jobs/baselines.ts";
import { buildPlan, type DigestPlan, digestSlot, runDigestAll } from "./jobs/digest.ts";
import { type FetchDeps, runFetch } from "./jobs/fetch.ts";
import { applyDedupe, loadRoots, planDedupe } from "./jobs/knowledge-dedupe.ts";
import {
  exportPairs,
  labelPairs,
  PAIR_COUNT,
  parsePairFile,
  scoreResolver,
} from "./jobs/knowledge-eval.ts";
import { runExtraction } from "./jobs/knowledge-extract.ts";
import { knowledgeStats, mergeEntities, splitEntity } from "./jobs/knowledge-registry.ts";
import { backfillLearning } from "./jobs/learning-backfill.ts";
import { fetchPages } from "./jobs/pages.ts";
import { rebuildEvents, runProcess } from "./jobs/process.ts";
import { periodEndingAt, rankPeriod } from "./jobs/rank.ts";
import { listRepos, runRepoStats } from "./jobs/repo-stats.ts";
import { buildReport, formatReport, reportWindow } from "./jobs/report.ts";
import { refreshSince } from "./jobs/signals.ts";
import { backfillTaste, loadTaste, setTasteText } from "./jobs/taste-score.ts";
import { type CloseRelation, checkTopicOverlap, type OverlapCheck } from "./jobs/topic-overlap.ts";
import {
  MAYBE_MIN,
  PRESELECT_MIN,
  type SuggestResult,
  suggestTopics,
} from "./jobs/topic-suggest.ts";
import {
  addCustomTopic,
  describeTopic,
  embedPendingTopics,
  listLibrary,
  listProfileTopics,
  pickTopics,
  seedLibrary,
  setTopicActive,
} from "./jobs/topics.ts";
import { type FitReport, fitReport, loadFitData } from "./jobs/weights-fit.ts";
import {
  cliDefaultProfileId,
  createChatModel,
  createDecider,
  createDeps,
  createDigestDeps,
  createEmbedder,
  createExtractLlm,
  createLlm,
  createNotifier,
  createPagesDeps,
  createProcessDeps,
  createTasteLlm,
} from "./runtime.ts";
import { DEFAULT_PROFILE, DEFAULT_SOURCES } from "./sources/index.ts";
import { addInvite, listInvites, parseRole, revokeInvite } from "./web/invites.ts";
import { addOwner, listOwners, relinkProfile, removeOwner } from "./web/owners.ts";

const USAGE = `
radard — CLI

  db migrate                 Dựng hoặc cập nhật schema
  sources                    Liệt kê nguồn, trạng thái và số tài liệu
  sources seed               Thêm nguồn mặc định còn thiếu (không ghi đè nguồn đã có)
  run <id|tên>               Chạy fetch một nguồn ngay, không qua hàng đợi
  runs [--limit=20]          Các lượt fetch gần nhất
  docs [--since=24h] [--limit=20]   Tài liệu mới nhất
  usage [--since=7d]         Chi phí mô hình theo hồ sơ (hồ sơ trống = việc dùng chung: tóm tắt, xử lý tài liệu)

  profile                    Xem bối cảnh của bạn (dùng trong prompt digest, không để lọc)
  profile set "<bối cảnh>"   Đặt bối cảnh: nghề, stack, đang làm gì
  profile seed               Đặt bối cảnh mặc định TẠM nếu chưa có
  process                    Chạy phần xử lý ngay: embed, chấm điểm theo chủ đề, gộp sự kiện
  events [--since=24h] [--limit=20]  Sự kiện hoạt động gần nhất, nhiều tài liệu trước
  events rebuild [--decide]  Xoá sự kiện, gộp lại theo ngưỡng mới; giữ embedding (không tốn tiền).
                             Mặc định KHÔNG hỏi model quyết định cho vùng xám 0,85–0,9 (cả lịch sử
                             là ~1.700 lời gọi); --decide để hỏi
  reprocess --pages          Xoá embedding và điểm chủ đề của tài liệu đã có trang được link tới
                             (job pages), để embed lại cùng nội dung trang; rồi chạy events rebuild
  reprocess --all            Xoá toàn bộ dữ liệu dẫn xuất (doc_text, events) để tính lại;
                             dữ liệu thu thập giữ nguyên
  costs [--since=24h]        Chi phí gọi model theo việc
  knowledge extract --days=N [--limit=N] [--apply]
                             Trích thực thể cho sự kiện trong bể ứng viên; không có --apply thì chỉ
                             đếm sự kiện và ước chi phí, không gọi model
  knowledge stats            Số thực thể, alias, mention
  knowledge dedupe [--apply]  Gộp các thực thể trùng tên chính xác (cùng loại); không có --apply thì
                             chỉ liệt kê kế hoạch
  knowledge merge <from> <into> --reason="..."   Gộp thực thể from vào into (có log)
  knowledge split <id> [--reason="..."]          Tách thực thể đã gộp, nhận diện lại mention
  knowledge eval export --model-a=ID --model-b=ID --out=FILE [--n=150] [--apply]
                             Xuất cặp tên, hai model gán nhãn độc lập; bạn điền "label" trong "review"
  knowledge eval score --file=FILE [--apply]
                             Precision/recall của bộ nhận diện (ngưỡng 0,95 / 0,80); --apply để
                             hỏi model cho cặp vùng xám

  report [--since=7d]        Chấm các tiêu chí nghiệm thu 7 ngày (fetch, digest đúng giờ, phản hồi,
                             chi phí) cho các khung 07:00 tới khung gần nhất; chỉ đọc DB
  store check                Ghi, đọc lại rồi kiểm một key thử trên kho bản thô (đĩa hoặc R2)
  store push [--limit=N]     Chép bản thô từ DATA_DIR lên R2 (cần biến R2_*); key đã có thì bỏ qua

  learning backfill [--apply] [--force] [--snapshot=ID]
                             Ước lượng p_i, p_ij của cả danh sách web cho các bản chụp cũ (chưa có dữ
                             liệu version 2), dựng lại đầu vào từ candidate_pool và vector sự kiện
                             hiện tại. Mặc định chỉ báo cáo; --apply mới ghi vào meta.learningReplay
                             (không đè meta.learning)
  weights fit [--lambdas=0.5,2,10] [--epsilon=0.02] [--json]
                             Học thử trọng số điểm S từ nhãn 👍/👎, so với trọng số hiện tại trên các
                             ngày bị bỏ ra; chỉ đọc, không đổi trọng số đang dùng

  taste set --profile=ID --file=PATH
                             Đặt văn bản gu (taste_text) của hồ sơ từ file; in phiên bản prompt mới;
                             từ chối file rỗng. Hồ sơ không có taste_text thì không gọi LLM chấm gu L
  taste show --profile=ID    Xem phiên bản prompt và 200 ký tự đầu của taste_text
  taste score --profile=ID --days=N [--apply]
                             Chấm gu L cho mọi sự kiện trong candidate_pool N ngày gần nhất. Mặc định
                             chỉ báo số sự kiện chưa chấm và số lời gọi (không gọi model, không ghi);
                             --apply mới chấm, lưu event_llm_scores và điền candidate_pool.l, feed_items.l

  channels                   Người nhận digest (kênh, người nhận, hồ sơ, bật/tắt)
  channels add <hồ sơ> <kênh> <người nhận>
                             Nối người nhận với một hồ sơ (vd: channels add 1 telegram <chat_id>);
                             chạy lại không đổi gì. Chưa có dòng nào thì digest không gửi ai và bot
                             từ chối mọi chat

  invites                    Danh sách email được mời đăng nhập web
  invites add <email> [--role owner|member]
                             Mời một email (chữ thường), mặc định role member; chạy lại không đổi gì
  invites revoke <email>     Thu hồi: xoá lời mời chưa dùng và xoá tài khoản web cùng email (phiên hết
                             hiệu lực, hồ sơ và dữ liệu giữ nguyên); TỪ CHỐI nếu email đang là owner

  owners                     Danh sách owner (chủ dự án) kèm email; owner nằm trong DB, không trong env
  owners add <email>         User đã có: cấp role owner. Chưa có: tạo lời mời role=owner
  owners remove <email>      Gỡ role owner (không xoá user); TỪ CHỐI nếu là owner cuối cùng
  profiles relink <hồ sơ> <email> [--yes]
                             Đặt chủ của hồ sơ là user có email đó (user phải tồn tại và chưa có hồ sơ
                             khác); user cũ của hồ sơ bị gỡ. Không có --yes thì chỉ in điều sẽ xảy ra

  topics                     Thư viện chủ đề (✓ = đã chọn) và chủ đề của bạn
  topics seed                Nạp/cập nhật thư viện chủ đề từ code
  topics pick <key,key…>     Chọn chủ đề từ thư viện, rồi embed (1 request)
  topics add "<tên>" "<mô tả>" [--exclude]
                             Tự thêm chủ đề: LLM viết câu mô tả tiếng Anh, rồi embed
  topics on|off <id>         Bật / tắt một chủ đề của bạn (không xoá)
  topics check "<tên>" "<English description>"
                             Soát chủ đề gần giống trước khi thêm: model quyết định cho biết quan hệ
                             với mọi chủ đề có sẵn; chủ đề gần kèm tỉ lệ trùng tin và tin ví dụ.
                             Không lưu gì
  topics suggest [--text="<mô tả>"] [--json]
                             Gợi ý chủ đề từ lời mô tả (mặc định: bối cảnh đã lưu): model quyết định
                             chấm thư viện thành ba mức, LLM đề xuất chủ đề mới (đã soát gần giống).
                             Không lưu gì

  signals refresh [--since=30d]  Lấy lại điểm, bình luận mới nhất (HN) cho tài liệu từ mốc đó
  baselines                  Tính lại mặt bằng (trung vị, mốc 0,1%) ngay và in ra
  notify test                Gửi một tin thử có nút 👍/👎 tới chat của bạn (ghi vào deliveries)
  feedback [--limit=20]      Các phản hồi gần nhất

  eval [--closed] [--export f] [--snapshot f]
                             Bộ chấm bất biến: phát lại các ngày đã gửi, chấm NDCG theo nhãn 👍/👎
                             cho baseline, oracle, random (không gọi model). --closed: in cả tập
                             khoá kín và kết luận chung; --export: ghi dữ liệu ra JSON; --snapshot:
                             đọc JSON thay cho DB

  agent eval [--model=<id>] [--only=S1,D2] [--out=<file>] [--now=<iso>] [--max-usd=1]
             [--profile=ID] [--dry]
                             Bộ 30 câu eval chatbot (docs/chatbot-eval.md): gọi model thật qua đúng
                             đường của POST /api/chat, chấm bằng máy, không tính vào trần ngày.
                             --dry chỉ in câu hỏi và đáp án tính bằng SQL, không gọi model. Câu
                             injected ghi tài liệu thử, chỉ chạy trên database có tên chứa "test"

  rank [--at=<ISO>] [--refresh]  Chọn tin cho 24 giờ kết thúc ở --at (mặc định: bây giờ);
                             --refresh lấy lại điểm HN cho sự kiện qua cổng trước khi chấm

  repos [--limit=20]         Repo GitHub đang theo dõi: sao, tăng 24 giờ, tăng tốc (đo từ repo_stats;
                             chưa đủ hai lần đo thì số GitHub báo hoặc sao / tuổi, xem cột "cách tính")
  repos snapshot             Chụp số sao ngay (job repo_stats, cần GITHUB_TOKEN); repo đã chụp trong
                             12 giờ qua thì bỏ qua

  pages [--since=24h]        Trang được link tới (bài HN → blog, GitHub…): đếm theo trạng thái
  pages fetch [--since=30d]  Tải trang cho tài liệu từ mốc đó tới khi hết (lấy bù)

  digest                     Các bản điểm tin gần nhất (trạng thái, số tin, có tóm tắt không)
  digest --dry-run [--at=<ISO>]  In đúng bản điểm tin sẽ gửi cho khung 07:00 gần nhất (hoặc
                             khung chứa --at); gọi LLM và model quyết định thật (cổng vùng xám),
                             không gửi, không lưu plan
  digest --now               Gửi ngay bản của khung 07:00 gần nhất (đã gửi thì thôi; gửi dở thì
                             gửi tiếp phần thiếu)
`;

function flag(name: string, fallback: string): string {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
}

/** `--profile=ID` of the `taste` commands (required: no silent default, taste text is per profile). */
function tasteProfileId(): number {
  const id = Number(flag("profile", ""));
  if (!Number.isInteger(id) || id <= 0) throw new Error("thiếu --profile=ID");
  return id;
}

/** `24h` → 24, `7d` → 168. */
function parseHours(v: string): number {
  const m = /^(\d+)([hd])$/.exec(v);
  if (!m) throw new Error(`--since phải dạng 24h hoặc 7d, nhận "${v}"`);
  return Number(m[1]) * (m[2] === "d" ? 24 : 1);
}

function parseSince(v: string): Date {
  return new Date(Date.now() - parseHours(v) * 3600_000);
}

/** Value of a flag in the form `--name=v` or `--name v`; empty string if absent. */
function flagValue(name: string): string {
  const eq = flag(name, "");
  if (eq) return eq;
  const i = process.argv.indexOf(`--${name}`);
  const next = i >= 0 ? process.argv[i + 1] : undefined;
  return next && !next.startsWith("--") ? next : "";
}

/** `--seed=N` (integer 0 … 2^32−1): enables Gumbel selection with an explicit seed when previewing. */
function seedOption(): { selectSeed?: number } {
  const raw = flag("seed", "");
  if (!raw) return {};
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n >= 2 ** 32)
    throw new Error(`--seed phải là số nguyên từ 0 đến 4294967295, nhận "${raw}"`);
  return { selectSeed: n };
}

const since = () => parseSince(flag("since", "24h"));
const limit = () => Number(flag("limit", "20"));

/** Prints a plan in a form close to a message on the phone. */
function printPlan(plan: DigestPlan): void {
  const r = plan.ranking;
  console.log(
    `${plan.period.start} → ${plan.period.end}: ${r.candidates} ứng viên, ${r.passedGate} qua cổng, bị loại ${JSON.stringify(r.rejected)}`,
  );
  printGate(plan);
  console.log(
    `tóm tắt: ${plan.summarized ? "có" : "không"}${plan.llm?.error ? ` (lỗi: ${plan.llm.error})` : ""}\n`,
  );
  for (const [i, m] of [plan.header, ...plan.items.map((it) => it.message)].entries()) {
    const it = plan.items[i - 1];
    console.log(
      `── ${m.title}${it ? `   [S ${it.score.S}, R ${it.score.R}, P ${it.score.P}]` : ""}`,
    );
    for (const line of m.lines) console.log(`   ${line}`);
    for (const l of m.links ?? []) console.log(`   ${l.role}: ${l.label}  ${l.url}`);
    if (m.moreRelated) console.log(`   +${m.moreRelated} bài`);
    console.log();
  }
}

/** Decision-model gate: how many grey-zone events, how many were asked, and passed or rejected. */
function printGate(plan: DigestPlan): void {
  const d = plan.ranking.decision;
  if (!d) return;
  const c = d.counts;
  console.log(
    `cổng vùng xám (model ${d.model ?? "không có"}): ${c.inBand} sự kiện, hỏi ${c.asked}, qua ${c.passed}, loại ${c.rejected}, dùng luật cũ ${c.fallback}; hỏi ${d.ms} ms, cả bước xếp hạng ${plan.ranking.ms ?? "?"} ms`,
  );
  for (const e of d.events) {
    const p = e.probability === null ? "—" : e.probability.toFixed(2);
    const verdict = `${e.pass ? "qua" : "loại"}${e.fallback ? " (luật cũ)" : ""}`;
    console.log(
      `   R ${e.R.toFixed(2)} · p ${p} · ${verdict} · ${e.topic} · ${e.title.slice(0, 70)}`,
    );
  }
}

type Command = (deps: FetchDeps, arg: string | undefined) => Promise<void>;

const COMMANDS: Record<string, Command> = {
  "sources seed": async ({ db }) => {
    const added = await db
      .insert(sources)
      .values(DEFAULT_SOURCES)
      .onConflictDoNothing()
      .returning();
    console.log(
      added.length ? `đã thêm: ${added.map((s) => s.name).join(", ")}` : "không có nguồn mới",
    );
  },

  sources: async ({ db }) => {
    const rows = await db
      .select({
        id: sources.id,
        name: sources.name,
        kind: sources.kind,
        cadence: sources.cadence,
        enabled: sources.enabled,
        lastOkAt: sourceState.lastOkAt,
        failCount: sourceState.failCount,
        docs: sql<number>`(select count(*)::int from documents d where d.source_id = ${sources.id})`,
      })
      .from(sources)
      .leftJoin(sourceState, eq(sourceState.sourceId, sources.id))
      .orderBy(sources.id);
    console.table(rows);
  },

  run: async (deps, arg) => {
    if (!arg) throw new Error("thiếu nguồn: run <id|tên>");
    const [source] = await deps.db
      .select()
      .from(sources)
      .where(/^\d+$/.test(arg) ? eq(sources.id, Number(arg)) : eq(sources.name, arg));
    if (!source) throw new Error(`không tìm thấy nguồn "${arg}"`);
    console.log(await runFetch(source.id, deps));
  },

  runs: async ({ db }) => {
    const rows = await db
      .select({
        id: fetchRuns.id,
        source: sources.name,
        startedAt: fetchRuns.startedAt,
        status: fetchRuns.status,
        fetched: fetchRuns.nFetched,
        new: fetchRuns.nNew,
        error: fetchRuns.error,
        note: fetchRuns.note,
      })
      .from(fetchRuns)
      .innerJoin(sources, eq(sources.id, fetchRuns.sourceId))
      .orderBy(desc(fetchRuns.id))
      .limit(limit());
    console.table(rows);
  },

  usage: async ({ db }) => {
    const from = parseSince(flag("since", "7d"));
    const rows = await db.execute<{
      profile: string;
      calls: number;
      failed: number;
      cost_usd: number;
    }>(sql`
      select coalesce(profile_id::text, 'dùng chung') as profile,
             count(*)::int as calls,
             count(*) filter (where not ok)::int as failed,
             round(sum(cost_usd)::numeric, 4)::float as cost_usd
      from llm_calls
      where at >= ${from}
      group by profile_id
      order by sum(cost_usd) desc`);
    console.table(rows);
    const tasks = await db.execute<{
      profile: string;
      task: string;
      calls: number;
      cost_usd: number;
    }>(sql`
      select coalesce(profile_id::text, 'dùng chung') as profile, task, count(*)::int as calls,
             round(sum(cost_usd)::numeric, 4)::float as cost_usd
      from llm_calls
      where at >= ${from} and profile_id is not null
      group by profile_id, task
      order by profile_id, sum(cost_usd) desc`);
    console.table(tasks);
  },

  docs: async ({ db }) => {
    const rows = await db
      .select({
        id: documents.id,
        source: sources.name,
        publishedAt: documents.publishedAt,
        title: documents.title,
        url: documents.urlCanonical,
      })
      .from(documents)
      .innerJoin(sources, eq(sources.id, documents.sourceId))
      .where(gte(documents.fetchedAt, since()))
      .orderBy(desc(documents.publishedAt))
      .limit(limit());
    console.table(rows);
  },

  "profile set": async ({ db }) => {
    const promptContext = process.argv[4];
    if (!promptContext) throw new Error('thiếu mô tả: profile set "…"');
    const profileId = cliDefaultProfileId();
    // Update exactly this profile's row; create it if absent.
    const updated = await db
      .update(profile)
      .set({ promptContext, updatedAt: new Date() })
      .where(eq(profile.id, profileId))
      .returning({ id: profile.id });
    if (updated.length === 0) await db.insert(profile).values({ id: profileId, promptContext });
    console.log("đã lưu bối cảnh");
  },

  "profile seed": async ({ db }) => {
    const added = await db
      .insert(profile)
      .values({ id: cliDefaultProfileId(), promptContext: DEFAULT_PROFILE })
      .onConflictDoNothing()
      .returning();
    console.log(added.length ? "đã đặt mô tả mặc định (TẠM)" : "đã có profile, giữ nguyên");
  },

  profile: async ({ db }) => {
    const [p] = await db.select().from(profile).where(eq(profile.id, cliDefaultProfileId()));
    console.log(p ?? "chưa có profile");
  },

  "topics seed": async ({ db }) => {
    console.log(await seedLibrary(db));
  },

  topics: async ({ db }) => {
    let group = "";
    for (const t of await listLibrary(db, cliDefaultProfileId())) {
      if (t.groupName !== group) {
        group = t.groupName;
        console.log(`\n${group}`);
      }
      console.log(`  ${t.chosen ? "✓" : " "} ${t.key.padEnd(14)} ${t.name}`);
    }
    const mine = await listProfileTopics(db, cliDefaultProfileId());
    console.log("\nChủ đề của bạn");
    if (mine.length === 0) console.log("  (chưa có: topics pick <key,…> hoặc topics add)");
    for (const t of mine) {
      const flags = [t.origin, t.kind, t.active ? "bật" : "tắt", t.embedded ? "" : "chưa embed"];
      console.log(
        `  ${String(t.id).padStart(3)}  ${t.label}  (${flags.filter(Boolean).join(", ")})`,
      );
      console.log(`       ${t.embedText}`);
    }
  },

  "topics pick": async ({ db }) => {
    const keys = (process.argv[4] ?? "")
      .split(",")
      .map((k) => k.trim())
      .filter(Boolean);
    if (keys.length === 0) throw new Error("thiếu key: topics pick agents,llm_apps");
    console.log(`đã chọn ${await pickTopics(db, cliDefaultProfileId(), keys)} chủ đề`);
    await embedTopicsNow(db);
  },

  "topics add": async ({ db }) => {
    const [label, text] = [process.argv[4], process.argv[5]];
    if (!label || !text) throw new Error('cần tên và mô tả: topics add "<tên>" "<mô tả>"');
    const llm = createLlm(db);
    if (!llm) throw new Error("chưa có AI_GATEWAY_API_KEY: không viết được câu mô tả");
    const embedText = await describeTopic(llm, label, text);
    const kind = process.argv.includes("--exclude") ? "exclude" : "include";
    const id = await addCustomTopic(db, cliDefaultProfileId(), {
      label,
      description: text,
      embedText,
      kind,
    });
    console.log(`đã thêm chủ đề ${id}: ${label}\n  câu dùng để embed: ${embedText}`);
    await embedTopicsNow(db);
  },

  "topics check": async ({ db }) => {
    const [label, embedText] = [process.argv[4], process.argv[5]];
    if (!label || !embedText)
      throw new Error('cần tên và câu mô tả tiếng Anh: topics check "<tên>" "<description>"');
    const embedder = createEmbedder(db);
    if (!embedder) throw new Error("chưa có embedder: không đo được tỉ lệ trùng tin");
    const started = Date.now();
    const res = await checkTopicOverlap(
      { db, profileId: cliDefaultProfileId(), embedder, decider: createDecider(db) },
      { label, embedText },
    );
    printOverlap(label, res, Date.now() - started);
  },

  "topics suggest": async ({ db }) => {
    let text = flag("text", "");
    if (!text) {
      const [p] = await db
        .select({ promptContext: profile.promptContext })
        .from(profile)
        .where(eq(profile.id, cliDefaultProfileId()));
      if (!p) throw new Error('chưa có bối cảnh: profile set "…" hoặc --text="…"');
      text = p.promptContext;
    }
    const started = Date.now();
    const res = await suggestTopics(
      {
        db,
        profileId: cliDefaultProfileId(),
        decider: createDecider(db),
        llm: createLlm(db),
        embedder: createEmbedder(db),
      },
      text,
    );
    if (process.argv.includes("--json")) console.log(JSON.stringify(res, null, 2));
    else printSuggest(res, Date.now() - started);
  },

  "topics on": async ({ db }) => {
    if (!(await setTopicActive(db, cliDefaultProfileId(), Number(process.argv[4]), true)))
      throw new Error("không có id đó");
    console.log("đã bật");
    await embedTopicsNow(db);
  },

  "topics off": async ({ db }) => {
    if (!(await setTopicActive(db, cliDefaultProfileId(), Number(process.argv[4]), false)))
      throw new Error("không có id đó");
    console.log("đã tắt");
  },

  "signals refresh": async ({ db, http }) => {
    console.log(await refreshSince(db, http, parseSince(flag("since", "30d"))));
  },

  baselines: async ({ db }) => {
    const rows = await runBaselines(db);
    const names = new Map(
      (await db.select({ id: sources.id, name: sources.name }).from(sources)).map((s) => [
        s.id,
        s.name,
      ]),
    );
    const topicNames = new Map(
      (await db.select({ id: topics.id, label: topics.name }).from(topics)).map((t) => [
        t.id,
        t.label,
      ]),
    );
    console.table(
      rows.map((r) => ({
        metric: r.metric,
        source: r.sourceId === null ? "(chung)" : names.get(r.sourceId),
        topic: r.topicId === null ? "" : topicNames.get(r.topicId),
        median: Number(r.median.toFixed(3)),
        p999: Number(r.p999.toFixed(3)),
        n: r.n,
      })),
    );
  },

  "learning backfill": async ({ db }) => {
    const rows = await backfillLearning(db, {
      profileId: cliDefaultProfileId(),
      apply: process.argv.includes("--apply"),
      force: process.argv.includes("--force"),
      ...(flag("snapshot", "") ? { snapshotId: Number(flag("snapshot", "")) } : {}),
    });
    console.table(
      rows.map((r) => ({
        bản_chụp: r.snapshotId,
        ngày: r.day,
        kết_quả: r.status === "estimated" ? "đã ước lượng" : "bỏ qua",
        chạy_lại_đúng_danh_sách: r.replayExact === undefined ? "" : r.replayExact ? "có" : "không",
        tin_thật_được_chọn_lại: r.replayHits === undefined ? "" : `${r.replayHits}/${r.feedItems}`,
        tổng_p: r.sumP ?? "",
        số_cặp: r.pairs ?? "",
        ms: r.ms ?? "",
        lý_do: r.reason ?? "",
      })),
    );
    const est = rows.filter((r) => r.status === "estimated");
    const exact = est.filter((r) => r.replayExact).length;
    console.log(
      `${est.length}/${rows.length} bản chụp ước lượng được; ${exact} bản chạy lại ra đúng danh sách thật. ` +
        (process.argv.includes("--apply")
          ? "Đã ghi vào meta.learningReplay."
          : "Chưa ghi gì (thêm --apply để ghi)."),
    );
  },

  "knowledge extract": async ({ db }) => {
    const days = Number(flag("days", ""));
    if (!(days > 0)) throw new Error("cách dùng: knowledge extract --days=N [--limit=N] [--apply]");
    const apply = process.argv.includes("--apply");
    const max = Number(flag("limit", "0"));
    const r = await runExtraction(
      {
        db,
        llm: apply ? createExtractLlm(db) : null,
        embedder: apply ? createEmbedder(db) : null,
      },
      { days, apply, ...(max > 0 ? { limit: max } : {}) },
    );
    console.log(`${r.pending} sự kiện chưa trích, ${r.calls} lời gọi trích xuất`);
    if (!apply)
      return console.log(
        `ước tính ${r.estimatedCostUsd?.toFixed(4)} USD (chưa gồm vùng xám và embedding); chưa gọi model (thêm --apply)`,
      );
    if (r.skipped) return console.log("chưa có AI_GATEWAY_API_KEY, bỏ qua");
    console.log(
      `đã trích ${r.extracted}, lỗi ${r.failed}; ${r.mentions} mention, ${r.created} thực thể mới, ${r.resolveCalls} lời gọi vùng xám`,
    );
  },

  "knowledge stats": async ({ db }) => {
    const { entities: byType, ...totals } = await knowledgeStats(db);
    console.table(byType);
    console.log(
      `đã gộp ${totals.merged}, alias ${totals.aliases}, mention ${totals.mentions}, sự kiện đã trích ${totals.extractedEvents}`,
    );
  },

  "knowledge dedupe": async ({ db }) => {
    const plan = planDedupe(await loadRoots(db));
    const roots = plan.reduce((n, g) => n + g.merge.length, 0);
    const mentions = plan.reduce((n, g) => n + g.merge.reduce((m, r) => m + r.mentions, 0), 0);
    for (const g of plan.slice(0, 15))
      console.log(
        `${g.type} "${g.leader.name}" #${g.leader.id} (${g.leader.mentions} mention): gộp ${g.merge.length} thực thể, giữ riêng ${g.keep.length}`,
      );
    console.log(`${plan.length} tên, ${roots} thực thể sẽ gộp (${mentions} mention được nối lại)`);
    if (!process.argv.includes("--apply")) return console.log("chưa ghi gì (thêm --apply)");
    console.log(`đã gộp ${await applyDedupe(db, plan)} thực thể`);
  },

  "knowledge merge": async ({ db }) => {
    const [from, into] = [Number(process.argv[4]), Number(process.argv[5])];
    const reason = flagValue("reason");
    if (!from || !into || !reason)
      throw new Error('cách dùng: knowledge merge <from> <into> --reason="..."');
    const target = await mergeEntities(db, from, into, reason, "cli");
    console.log(`đã gộp ${from} vào ${target}`);
  },

  "knowledge split": async ({ db }) => {
    const id = Number(process.argv[4]);
    if (!id) throw new Error("cách dùng: knowledge split <id> [--reason=...]");
    const r = await splitEntity(db, id, flagValue("reason") || "tách tay", "cli");
    console.log(`đã tách ${id} khỏi ${r.from}, chuyển ${r.moved} mention`);
  },

  "knowledge eval": async ({ db }) => {
    const apply = process.argv.includes("--apply");
    if (process.argv[4] === "export") {
      const [modelA, modelB, out] = [flag("model-a", ""), flag("model-b", ""), flag("out", "")];
      if (!modelA || !modelB || modelA === modelB || !out)
        throw new Error("cần --model-a, --model-b (hai model khác nhau) và --out=FILE");
      const pairs = await exportPairs(db, Number(flag("n", String(PAIR_COUNT))));
      if (!apply)
        return console.log(
          `${pairs.length} cặp, ${pairs.length * 2} lời gọi; chưa gọi model, chưa ghi file (thêm --apply)`,
        );
      const [a, b] = [createExtractLlm(db, modelA), createExtractLlm(db, modelB)];
      if (!a || !b) throw new Error("chưa có AI_GATEWAY_API_KEY, không gọi được model");
      const file = await labelPairs(pairs, a, b);
      await Bun.write(out, `${JSON.stringify(file, null, 2)}\n`);
      return console.log(
        `đã ghi ${out}: ${file.review.length} cặp cần xem, ${file.agreed.length} cặp hai model đồng ý`,
      );
    }
    const path = flag("file", "");
    if (process.argv[4] !== "score" || !path)
      throw new Error("cách dùng: knowledge eval export|score ... (xem trợ giúp)");
    const r = await scoreResolver(
      db,
      parsePairFile(await Bun.file(path).text()),
      apply ? createExtractLlm(db) : null,
      apply ? createEmbedder(db) : null,
    );
    for (const e of r.errors)
      console.log(
        `sai #${e.pair.id} ${e.pair.type}: ${e.pair.a.name} / ${e.pair.b.name}, nhãn ${e.truth}, đoán ${e.predicted}`,
      );
    const pct = (x: number | null) => (x === null ? "-" : x.toFixed(3));
    console.log(
      `${r.scored} cặp (còn ${r.unresolved} cặp chưa có nhãn, ${r.grey} cặp vùng xám${apply ? "" : " tính là different"})`,
    );
    console.log(
      `precision ${pct(r.precision)} (ngưỡng ${PRECISION_MIN}), recall ${pct(r.recall)} (ngưỡng ${RECALL_MIN}): ${r.unresolved ? "CHƯA KẾT LUẬN" : r.pass ? "ĐẠT" : "KHÔNG ĐẠT"}`,
    );
  },

  "taste set": async ({ db }) => {
    const file = flag("file", "");
    if (!file) throw new Error("cách dùng: taste set --profile=ID --file=PATH");
    const version = await setTasteText(db, tasteProfileId(), await Bun.file(file).text());
    console.log(`đã lưu taste_text của hồ sơ ${tasteProfileId()}, phiên bản prompt ${version}`);
  },

  "taste show": async ({ db }) => {
    const taste = await loadTaste(db, tasteProfileId());
    if (!taste) return console.log(`hồ sơ ${tasteProfileId()} chưa có taste_text`);
    console.log(`phiên bản prompt ${taste.version}\n${taste.text.slice(0, 200)}`);
  },

  "taste score": async ({ db }) => {
    const days = Number(flag("days", ""));
    if (!(days > 0)) throw new Error("cách dùng: taste score --profile=ID --days=N [--apply]");
    const apply = process.argv.includes("--apply");
    const r = await backfillTaste(
      db,
      apply ? createTasteLlm(db) : null,
      tasteProfileId(),
      days,
      apply,
    );
    if (r.version === null) return console.log("hồ sơ chưa có taste_text, không có gì để chấm");
    console.log(
      `phiên bản ${r.version}: ${r.events} sự kiện, đã có điểm ${r.cached}, chưa chấm ${r.uncached}, ${r.calls} lời gọi model`,
    );
    console.log(
      apply
        ? `đã chấm ${r.scored} sự kiện mới; điền l cho ${r.updatedPool} dòng candidate_pool và ${r.updatedFeed} dòng feed_items`
        : "chưa gọi model, chưa ghi gì (thêm --apply để chấm)",
    );
  },

  "weights fit": async ({ db }) => {
    const lambdas = flag("lambdas", "0.5,2,10")
      .split(",")
      .map((x) => Number(x));
    if (lambdas.some((x) => !(x >= 0))) throw new Error("--lambdas phải là danh sách số ≥ 0");
    const eps = flag("epsilon", "");
    const data = await loadFitData(db, cliDefaultProfileId());
    const report = fitReport(
      data,
      DEFAULT_RANK_CONFIG.weights,
      lambdas,
      eps ? Number(eps) : undefined,
    );
    if (process.argv.includes("--json")) return console.log(JSON.stringify(report, null, 2));
    printFitReport(report);
  },

  channels: async ({ db }) => {
    const rows = await db.select().from(profileChannels).orderBy(profileChannels.id);
    console.table(
      rows.map((r) => ({
        hồ_sơ: r.profileId,
        kênh: r.channel,
        người_nhận: r.recipient,
        bật: r.enabled,
      })),
    );
  },

  "channels add": async ({ db }) => {
    const [profileArg, channel, recipient] = process.argv.slice(4);
    const profileId = Number(profileArg);
    if (!Number.isInteger(profileId) || !channel || !recipient) {
      throw new Error("cách dùng: channels add <hồ sơ> <kênh> <người nhận>");
    }
    const owner = await profileOf(db, channel, recipient);
    if (owner !== null && owner !== profileId) {
      throw new Error(`người nhận này đã thuộc hồ sơ ${owner}`);
    }
    const added = await seedProfileChannel(db, { profileId, channel, recipient });
    if (!added && owner === null) throw new Error(`không có hồ sơ ${profileId}`);
    console.log(added ? "đã thêm" : "đã có sẵn, không đổi");
  },

  invites: async ({ db }) => {
    const rows = await listInvites(db);
    console.table(rows.map((r) => ({ email: r.email, mời_lúc: r.createdAt, dùng_lúc: r.usedAt })));
  },

  "invites add": async ({ db }) => {
    const role = parseRole(flagValue("role") || "member");
    const res = await addInvite(db, process.argv[4] ?? "", role);
    console.log(
      res.added
        ? `đã mời ${res.email} (role ${res.role})`
        : `${res.email} đã được mời (role ${res.role}), không đổi`,
    );
  },

  "invites revoke": async ({ db }) => {
    const r = await revokeInvite(db, process.argv[4] ?? "");
    const invite = r.inviteRemoved ? "đã xoá lời mời chưa dùng" : "không có lời mời chưa dùng";
    const usr = r.userRemoved
      ? "đã xoá tài khoản web (phiên hết hiệu lực, hồ sơ giữ nguyên)"
      : "không có tài khoản web";
    console.log(`${r.email}: ${invite}; ${usr}`);
  },

  owners: async ({ db }, sub) => {
    // `owners add|remove` are handled separately below; `owners <anything else>` is not guessed.
    if (sub) throw new Error("cách dùng: owners | owners add <email> | owners remove <email>");
    const rows = await listOwners(db);
    if (rows.length === 0) console.log("chưa có owner nào");
    else console.table(rows.map((r) => ({ email: r.email, tên: r.name, từ: r.since })));
  },

  "owners add": async ({ db }) => {
    const r = await addOwner(db, process.argv[4] ?? "");
    const msg = {
      granted: "đã cấp role owner",
      already: "đã là owner, không đổi",
      invited: "chưa có tài khoản: đã tạo lời mời role owner (đăng nhập lần đầu sẽ thành owner)",
      invite_updated: "chưa có tài khoản: lời mời được đặt role owner",
    }[r.kind];
    console.log(`${r.email}: ${msg}`);
  },

  "owners remove": async ({ db }) => {
    const r = await removeOwner(db, process.argv[4] ?? "");
    console.log(`${r.email}: đã gỡ role owner (tài khoản giữ nguyên)`);
  },

  "profiles relink": async ({ db }) => {
    const [profileArg, email] = process.argv.slice(4);
    if (!profileArg || !email || email.startsWith("--"))
      throw new Error("cách dùng: profiles relink <hồ sơ> <email> [--yes]");
    const yes = process.argv.includes("--yes");
    const r = await relinkProfile(db, Number(profileArg), email, yes);
    if (r.noop) return console.log(`hồ sơ ${r.profileId} đã thuộc ${r.email}, không đổi`);
    const prev = r.previousUser
      ? `user cũ ${r.previousUser.email ?? r.previousUser.id} sẽ mất hồ sơ này`
      : "hồ sơ hiện chưa có chủ";
    if (!r.applied) {
      console.log(
        `sẽ nối hồ sơ ${r.profileId} với ${r.email}; ${prev}. Chạy lại kèm --yes để thực hiện`,
      );
      return;
    }
    console.log(
      `đã nối hồ sơ ${r.profileId} với ${r.email}; ${prev.replace("sẽ mất", "đã bị gỡ khỏi")}`,
    );
  },

  "notify test": async ({ db }) => {
    const notifier = createNotifier();
    if (!notifier) throw new Error("chưa đặt TELEGRAM_BOT_TOKEN trong .env");
    const [first] = (await enabledRecipients(db, notifier.channel)).filter(
      (r) => r.profileId === cliDefaultProfileId(),
    );
    if (!first) throw new Error("chưa có người nhận: chạy `channels add` trước");
    const n = { notifier, recipient: first.recipient };
    const msg = {
      kind: "system" as const,
      title: "radard: tin thử <bước 4> & nút bấm",
      lines: [
        "Bấm 👍 hoặc 👎 bên dưới. Bot (vai trò bot trong bun run dev) sẽ ghi vào bảng feedback.",
        "Tiêu đề có < và & để kiểm escape HTML. Link hiện tên miền, bấm vào mở địa chỉ đầy đủ.",
      ],
      links: [
        { url: "https://grammy.dev/guide/", label: "grammy.dev", role: "main" as const },
        {
          url: "https://core.telegram.org/bots/api",
          label: "core.telegram.org",
          role: "related" as const,
        },
        {
          url: "https://github.com/grammyjs/grammY",
          label: "github.com",
          role: "related" as const,
        },
        {
          url: "https://news.ycombinator.com/item?id=1",
          label: "HN · ví dụ",
          role: "discussion" as const,
        },
      ],
      moreRelated: 2,
      actions: [
        { id: "like" as const, label: "👍" },
        { id: "dislike" as const, label: "👎" },
      ],
    };
    const { messageId } = await n.notifier.send(n.recipient, msg);
    // No digest: the `test` delivery stands alone, so the tap can still be linked back to one item without mixing
    // it into real feedback (analysis only takes `kind = 'event'`).
    await db.insert(deliveries).values({
      profileId: cliDefaultProfileId(),
      channel: n.notifier.channel,
      recipient: n.recipient,
      messageId,
      kind: "test",
      title: msg.title,
      body: msg.lines.join("\n"),
    });
    console.log(`đã gửi tin thử, message_id ${messageId}`);
  },

  "agent eval": async ({ db }) => {
    const dry = process.argv.includes("--dry");
    const now = new Date(flag("now", DEFAULT_EVAL_NOW));
    if (Number.isNaN(now.getTime())) throw new Error("--now phải là thời điểm ISO");
    const maxUsd = Number(flag("max-usd", "1"));
    if (!(maxUsd > 0)) throw new Error("--max-usd phải là số dương");
    const profileId = Number(flag("profile", String(cliDefaultProfileId())));
    if (!Number.isSafeInteger(profileId) || profileId <= 0) {
      throw new Error("--profile phải là mã hồ sơ");
    }
    const spend = createSpend(dbUsageSink(db));
    const model = dry
      ? null
      : createChatModel(db, { model: flag("model", "") || undefined, sink: spend.sink });
    const results = await runChatEval({
      db,
      profileId,
      now,
      only: flag("only", "").split(",").filter(Boolean),
      maxUsd,
      model,
      embedder: dry ? null : createEmbedder(db, spend.sink),
      dry,
      spend,
      print: (l) => console.log(l),
    });
    if (!dry) for (const l of evalSummary(results, spend)) console.log(l);
    const out = flag("out", "");
    if (out) {
      const run = { now: now.toISOString(), model: model?.model ?? null, profileId, dry };
      const totals = { costUsd: spend.usd, unknownCostCalls: spend.unknown };
      await Bun.write(out, JSON.stringify({ ...run, ...totals, results }, null, 2));
      console.log(`đã ghi ${out}`);
    }
  },

  eval: async ({ db }) => {
    const snapshotPath = flagValue("snapshot");
    const days = snapshotPath
      ? parseSnapshot(await Bun.file(snapshotPath).json())
      : await loadDays(db).then((r) => {
          if (r.skipped > 0) console.log(`(bỏ ${r.skipped} tin vì plan không có điểm đã lưu)`);
          return r.days;
        });
    const exportPath = flagValue("export");
    if (exportPath) {
      await Bun.write(exportPath, `${JSON.stringify(toSnapshot(days), null, 2)}\n`);
      console.log(`Đã ghi ${days.length} ngày ra ${exportPath}`);
    }
    console.log(
      formatEvalReport(
        runEval(days, REFERENCE_VARIANTS, { includeClosed: process.argv.includes("--closed") }),
      ),
    );
  },

  feedback: async ({ db }) => {
    const rows = await db
      .select({
        id: feedback.id,
        at: feedback.createdAt,
        kind: feedback.kind,
        delivery: feedback.deliveryId,
        title: sql<string>`left(${deliveries.title}, 60)`,
      })
      .from(feedback)
      .leftJoin(deliveries, eq(deliveries.id, feedback.deliveryId))
      .where(eq(feedback.profileId, cliDefaultProfileId()))
      .orderBy(desc(feedback.id))
      .limit(limit());
    console.table(rows);
  },

  rank: async ({ db, http }) => {
    const at = flag("at", "");
    const period = periodEndingAt(at ? new Date(at) : new Date());
    const r = await rankPeriod(db, period, {
      profileId: cliDefaultProfileId(),
      // Preview: does not overwrite the taste clusters in use.
      persistInterests: false,
      // Default T = 0 (deterministic); noise only appears when the user passes `--seed N` explicitly.
      ...seedOption(),
      ...(process.argv.includes("--refresh") ? { http } : {}),
    });
    const f = (x: number) => Number(x.toFixed(2));
    console.log(
      `${period.start.toISOString()} → ${period.end.toISOString()}: ${r.candidates} sự kiện ứng viên, ${r.passedGate} qua cổng R ≥ ${r.config.gateR}`,
    );
    console.table(
      r.picked.map((p) => ({
        title: p.event.title.slice(0, 60),
        S: f(p.S),
        phạt: f(p.penalty),
        R: f(p.c.R),
        P: f(p.c.P),
        C: f(p.c.C),
        A: f(p.c.A),
        F: f(p.c.F),
        N: f(p.c.N),
        "chủ đề": p.c.topicId === null ? "" : r.topicLabels.get(p.c.topicId),
        nguồn: r.sourceNames.get(p.c.sourceId),
        "giữ chỗ": p.reserved ? "✓" : "",
      })),
    );
    const reasons = new Map<string, number>();
    for (const x of r.rejected) reasons.set(x.reason, (reasons.get(x.reason) ?? 0) + 1);
    console.log("bị loại:", Object.fromEntries(reasons));
    const near = r.rejected
      .filter((x) => x.reason !== "gate")
      .sort((a, b) => b.S - a.S)
      .slice(0, 5)
      .map((x) => ({
        title: x.event.title.slice(0, 60),
        S: f(x.S),
        R: f(x.c.R),
        "lý do": x.reason,
      }));
    if (near.length) console.table(near);
  },

  repos: async ({ db }) => {
    const basis = { measured: "đo", reported: "GitHub báo", age: "sao / tuổi" } as const;
    const rows = (await listRepos(db)).slice(0, limit());
    if (rows.length === 0) return console.log("chưa theo dõi repo nào");
    console.table(
      rows.map((r) => ({
        repo: r.repo,
        sao: r.stars ?? "",
        "tăng 24h": r.gain24h ?? "",
        "tăng tốc": r.accel ?? "",
        "cách tính": r.basis ? basis[r.basis] : "",
        "đo lúc": r.observedAt?.toISOString().slice(0, 16) ?? "",
      })),
    );
  },

  "repos snapshot": async ({ db, http }) => {
    console.log(await runRepoStats({ db, http }));
  },

  pages: async ({ db }) => {
    const rows = await db.execute(sql`
      select status, count(*)::int n, count(distinct split_part(url, '/', 3))::int hosts
      from linked_pages where fetched_at >= ${since()} group by 1 order by 2 desc`);
    console.table([...rows]);
  },

  "pages fetch": async (base) => {
    const deps = createPagesDeps(base);
    const from = parseSince(flag("since", "30d"));
    const total = { considered: 0, ok: 0, blocked: 0, skipped: 0, failed: 0, deferred: 0 };
    for (;;) {
      const out = await fetchPages(deps, { since: from, limit: 500, concurrency: 16 });
      // No URLs left, or the whole batch was deferred (no row is written, so the next loop selects exactly the same).
      if (out.considered === out.deferred) break;
      for (const k of Object.keys(total) as (keyof typeof total)[]) total[k] += out[k];
      console.log(new Date().toISOString(), total);
    }
    console.log("xong", total);
  },

  digest: async (base) => {
    const { db, http } = base;
    if (process.argv.includes("--dry-run")) {
      const at = flag("at", "");
      const slot = digestSlot(at ? new Date(at) : new Date());
      const llm = createLlm(db);
      if (!llm) console.log("(chưa có AI_GATEWAY_API_KEY: bản không tóm tắt, cổng dùng luật R)");
      printPlan(
        await buildPlan(
          { db, profileId: cliDefaultProfileId(), http, llm, decider: createDecider(db) },
          slot,
          undefined,
          seedOption().selectSeed,
        ),
      );
      return;
    }
    if (process.argv.includes("--now")) {
      const deps = createDigestDeps(base);
      if (!deps) throw new Error("chưa đặt TELEGRAM_BOT_TOKEN trong .env");
      console.log(await runDigestAll(deps));
      return;
    }
    const rows = await db
      .select()
      .from(digests)
      .where(eq(digests.profileId, cliDefaultProfileId()))
      .orderBy(desc(digests.periodEnd))
      .limit(limit());
    console.table(
      rows.map((r) => {
        const plan = (r.meta as { plan?: DigestPlan }).plan;
        return {
          id: r.id,
          "khung (UTC)": r.periodEnd.toISOString().slice(0, 16),
          status: r.status,
          tin: plan?.items.length ?? "",
          "tóm tắt": plan ? (plan.summarized ? "✓" : "không") : "",
          sentAt: r.sentAt?.toISOString().slice(0, 16) ?? "",
          error: r.error?.slice(0, 60) ?? "",
        };
      }),
    );
  },

  process: async (deps) => {
    const pdeps = createProcessDeps(deps);
    if (!pdeps) {
      throw new Error("chưa cấu hình embedder: đặt AI_GATEWAY_API_KEY, hoặc EMBEDDER=fake để thử");
    }
    console.log(await runProcess(pdeps));
  },

  events: async ({ db }) => {
    const rows = await db
      .select({
        id: events.id,
        nDocs: events.nDocs,
        lastSeen: events.lastSeenAt,
        title: sql<string>`left(${events.title}, 70)`,
        // Name `events.id` explicitly: in a subquery a bare "id" would be read as another table's id.
        sources: sql<string>`(select string_agg(distinct s.name, ', ') from event_documents ed
          join documents d on d.id = ed.document_id join sources s on s.id = d.source_id
          where ed.event_id = events.id)`,
      })
      .from(events)
      .where(gte(events.lastSeenAt, since()))
      .orderBy(desc(events.nDocs), desc(events.lastSeenAt))
      .limit(limit());
    console.table(rows);
  },

  "events rebuild": async (deps) => {
    // Keep doc_text (embeddings) and topic scores; only re-merge the events: costs no model money.
    // Stop the daemon first: a parallel process run would merge duplicate documents.
    const pdeps = createProcessDeps(deps);
    if (!pdeps) throw new Error("chưa cấu hình embedder");
    const decide = process.argv.includes("--decide");
    if (decide && !pdeps.decider) throw new Error("--decide cần AI_GATEWAY_API_KEY");
    const started = Date.now();
    const out = await rebuildEvents(pdeps, { decide });
    const seconds = (Date.now() - started) / 1000;
    const clustered = out.joinedByUrl + out.joinedByVector + out.joinedByDecision + out.created;
    console.log({
      ...out,
      seconds,
      msPerDoc: Math.round((seconds * 1000) / Math.max(1, clustered)),
    });
  },

  reprocess: async ({ db }) => {
    if (process.argv.includes("--pages")) {
      // Document embedded before its page existed (title only) that the page can now be fetched for.
      const rows = await db.execute<{ n: number }>(sql`
        with target as (
          select d.id from documents d
          join linked_pages lp on lp.url_canonical = d.url_canonical and lp.status = 'ok'
        ), s as (
          delete from doc_topic_scores where document_id in (select id from target)
        ), t as (
          delete from doc_text where document_id in (select id from target) returning 1
        )
        select count(*)::int n from t`);
      console.log(`đã xoá embedding của ${[...rows][0]?.n ?? 0} tài liệu; chạy \`events rebuild\``);
      return;
    }
    // Deleting tens of thousands of rows (recomputing costs embedding money): require typing --all explicitly.
    if (!process.argv.includes("--all"))
      throw new Error("lệnh này xoá mọi dữ liệu dẫn xuất: gõ reprocess --all");
    await db.execute(sql`truncate ${eventDocuments}, ${events}, ${docTopicScores}, ${docText}`);
    await db.update(topics).set({ embedding: null, embeddingModel: null });
    console.log("đã xoá dữ liệu dẫn xuất; chạy `process` để tính lại");
  },

  "store check": async ({ store }) => {
    // Key outside `raw/` so it does not mix with real raw copies; writing it several times is harmless.
    const key = "check/radard.txt";
    const body = new TextEncoder().encode(`radard ${new Date().toISOString()}`);
    await store.put(key, body, "text/plain");
    const back = await store.get(key);
    const same = back !== null && Buffer.from(back).equals(Buffer.from(body));
    if (!same || !(await store.exists(key))) throw new Error("kho bản thô: đọc lại không khớp");
    console.log(`kho bản thô ${env.objectStore}: ghi, đọc lại và exists đều đúng`);
  },

  "store push": async () => {
    const { endpoint, bucket, accessKeyId, secretAccessKey } = env.r2;
    if (!endpoint || !bucket || !accessKeyId || !secretAccessKey)
      throw new Error(
        "store push cần R2_ENDPOINT, R2_BUCKET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY",
      );
    const limit = flag("limit", "");
    const out = await pushFsToR2(
      env.dataDir,
      { endpoint, bucket, accessKeyId, secretAccessKey },
      { limit: limit ? Number(limit) : undefined, onProgress: (n) => console.log(`… ${n}`) },
    );
    console.log(`${out.files} file: đẩy ${out.uploaded}, đã có ${out.skipped}`);
  },

  report: async ({ db }) => {
    const window = reportWindow(new Date(), parseHours(flag("since", "7d")));
    for (const block of formatReport(await buildReport(db, cliDefaultProfileId(), window))) {
      if (typeof block === "string") console.log(block);
      else console.table(block);
    }
  },

  costs: async ({ db }) => {
    const rows = await db
      .select({
        task: llmCalls.task,
        model: llmCalls.model,
        costSource: llmCalls.costSource,
        calls: sql<number>`count(*)::int`,
        failed: sql<number>`count(*) filter (where not ${llmCalls.ok})::int`,
        inputTokens: sql<number>`sum(${llmCalls.inputTokens})::int`,
        usd: sql<string>`round(sum(${llmCalls.costUsd})::numeric, 6)::text`,
      })
      .from(llmCalls)
      .where(gte(llmCalls.at, since()))
      .groupBy(llmCalls.task, llmCalls.model, llmCalls.costSource);
    console.table(rows);
  },
};

/** Embeds right away the topic just selected or added; with no embedder yet, leave it to the next process run. */
const RELATION_VI: Record<CloseRelation, string> = {
  same: "trùng",
  narrower: "hẹp hơn",
  broader: "rộng hơn",
};

function printOverlap(label: string, res: OverlapCheck, ms: number): void {
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  if (!res.ran) {
    console.log(
      `"${label}": chưa soát được (không có model quyết định hoặc lời gọi lỗi), ${ms} ms`,
    );
    return;
  }
  console.log(
    `"${label}": hỏi ${res.asked} chủ đề, model ${res.model}, so ${res.docs} tin, ${ms} ms`,
  );
  if (res.candidates.length === 0) console.log("  mọi chủ đề có sẵn đều khác");
  for (const c of res.candidates) {
    const state = c.enabled ? "đang bật" : "chưa bật";
    console.log(
      `\n  ${c.label} [${c.origin} ${c.topicId}, ${state}]: ${RELATION_VI[c.relation]} (${c.relation}, ${c.probability.toFixed(2)}), trùng ${pct(c.ratio)} tin`,
    );
    for (const t of c.shared) console.log(`    cả hai: ${t.slice(0, 110)}`);
    for (const t of c.onlyNew) console.log(`    chỉ mới: ${t.slice(0, 110)}`);
  }
}

function printSuggest(res: SuggestResult, ms: number): void {
  const p = (x: number) => x.toFixed(2);
  const tierLines = (title: string, list: SuggestResult["preselect"]) => {
    console.log(`\n${title}`);
    if (list.length === 0) console.log("  (không có)");
    for (const s of list) console.log(`  ${p(s.probability)}  ${s.key.padEnd(14)} ${s.label}`);
  };
  if (res.ran.library) {
    tierLines(`Tích sẵn (≥ ${PRESELECT_MIN})`, res.preselect);
    tierLines(`Có thể bạn quan tâm (≥ ${MAYBE_MIN})`, res.maybe);
    tierLines("Không gợi ý", res.notSuggested);
  } else {
    console.log(
      `chưa chấm thư viện: ${res.errors.library ?? "không có model quyết định (AI_GATEWAY_API_KEY)"}`,
    );
  }
  console.log("\nChủ đề mới (ngoài thư viện)");
  if (!res.ran.newTopics) {
    console.log(`  chưa đề xuất: ${res.errors.newTopics ?? "không có LLM (AI_GATEWAY_API_KEY)"}`);
  } else if (res.newTopics.length === 0) {
    console.log("  (không có: thư viện đã đủ)");
  }
  for (const t of res.newTopics) {
    console.log(`  ${t.name}: ${t.why}`);
    console.log(`    ${t.embedText}`);
    if (!t.overlapChecked) console.log("    chưa soát chủ đề gần giống");
    for (const c of t.related) {
      console.log(`    ${RELATION_VI[c.relation]} "${c.label}" (${p(c.probability)})`);
    }
  }
  for (const d of res.dropped) {
    const r = d.relatedTo;
    console.log(`  bỏ "${d.name}": ${RELATION_VI[r.relation]} "${r.label}" (${p(r.probability)})`);
  }
  console.log(`\n${ms} ms`);
}

function printFitReport(r: FitReport): void {
  const d = r.data;
  console.log(
    `${d.pairs} cặp trong ${d.days} ngày (👍 ${d.labels.like}, 👎 ${d.labels.dislike}); ` +
      `p_ij chính xác ${d.exactSnapshots} bản chụp, ước lượng ${d.estimatedSnapshots}, bỏ ${d.poorEstimateSnapshots} (ước lượng lệch quá, chọn lại < 80% tin thật) và ${d.skippedSnapshots} (chưa có dữ liệu version 2); bỏ ${d.skippedNoL} cặp vì thiếu L`,
  );
  const pct = (a: { accuracy: number; pairs: number }) =>
    Number.isNaN(a.accuracy) ? "-" : `${(a.accuracy * 100).toFixed(1)}% (${a.pairs})`;
  const row = (
    name: string,
    plain: FitReport["baseline"]["plain"],
    ipw: FitReport["baseline"]["ipw"],
  ) => ({
    cách: name,
    "👍>👎": pct(plain["like>dislike"]),
    "👍>chưa bấm": pct(plain["like>none"]),
    "👍>👎 (IPW)": pct(ipw["like>dislike"]),
    "👍>chưa bấm (IPW)": pct(ipw["like>none"]),
  });
  console.log("\nTỉ lệ cặp xếp đúng trên ngày bị bỏ ra (số cặp trong ngoặc):");
  console.table([
    row("trọng số hiện tại", r.baseline.plain, r.baseline.ipw),
    ...r.lambdas.map((l) => row(`học, neo λ=${l.lambda}`, l.heldOut, l.heldOutIpw)),
  ]);
  const f = (x: number) => Number(x.toFixed(3));
  console.log(`Đề xuất (λ=${r.bestLambda}, tổng = 1, mỗi trọng số ≥ ε):`);
  console.table(
    (Object.keys(r.weights.current) as (keyof Weights)[]).map((k) => ({
      thành_phần: k,
      hiện_tại: f(r.weights.current[k]),
      đề_xuất: f(r.weights.proposed[k]),
    })),
  );
  console.log(
    r.beatsCurrent
      ? "Kết luận: bản học HƠN trọng số hiện tại trên cả hai loại cặp (có và không IPW)."
      : "Kết luận: bản học KHÔNG hơn trọng số hiện tại trên cả hai loại cặp; số mẫu còn ít nên chênh lệch nhỏ nằm trong sai số.",
  );
}

async function embedTopicsNow(db: FetchDeps["db"]): Promise<void> {
  const embedder = createEmbedder(db);
  if (!embedder) return console.log("chưa có embedder: chủ đề sẽ được embed ở lượt process sau");
  const n = await embedPendingTopics(db, embedder);
  if (n > 0) console.log(`đã embed ${n} chủ đề`);
}

async function main(): Promise<void> {
  const [cmd, sub] = process.argv.slice(2);
  if (cmd === "db" && sub === "migrate") return runMigrations(env.databaseUrl);

  // "command subcommand" first (e.g. `sources seed`), then "command" with its arguments (e.g. `run 1`).
  const withSub = COMMANDS[`${cmd} ${sub}`];
  const command = withSub ?? (cmd ? COMMANDS[cmd] : undefined);
  if (!command) {
    console.log(USAGE);
    return;
  }
  const deps = createDeps();
  try {
    await command(deps, withSub ? undefined : sub);
  } finally {
    await deps.db.$bun.close();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
