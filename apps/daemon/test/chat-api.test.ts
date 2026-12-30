/**
 * Chat API (docs/chatbot-api.md) against a mock language model: part order of the stream, multi-step tool use,
 * citation removal, budget 429, auth, profile isolation, threads/usage/DELETE and the CHAT_FAKE stream.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { fakeEmbedding } from "@radard/adapters/ai-fake";
import { gatewayChat } from "@radard/adapters/ai-gateway";
import {
  chatMessages,
  createDatabase,
  dbUsageSink,
  docText,
  documents,
  eventDocuments,
  events,
  llmCalls,
  profile,
  runMigrations,
  sources,
  userRoles,
} from "@radard/db";
import { MockLanguageModelV4 } from "ai/test";
import { testUtils } from "better-auth/plugins";
import { eq, sql } from "drizzle-orm";
import { addMessage, createThread, purgeOldThreads } from "../src/agent/threads.ts";
import { createWebApp } from "../src/web/app.ts";
import { createAuth } from "../src/web/auth.ts";
import type { ChatConfig } from "../src/web/routes/chat.ts";

const TEST_URL = process.env.TEST_DATABASE_URL ?? "postgres://localhost:5432/radard_test_agent";
const db = createDatabase(TEST_URL, { max: 4 });
const OWNER = "chu.du.an@example.com";
const BASE = "http://localhost:8080";
const NOW = new Date("2026-12-10T05:00:00Z"); // 12:00 on 2026-12-10 in Vietnam

const auth = createAuth({
  db,
  config: {
    secret: "khoa-thu-nghiem-0123456789-0123456789",
    baseURL: BASE,
    bootstrapOwnerEmails: [OWNER],
    providers: {},
  },
  plugins: [testUtils()],
});
const embedder = fakeEmbedding({ dimensions: 1024 });

// --- mock model ---

const usage = {
  inputTokens: { total: 1000, noCache: 1000, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 100, text: 100, reasoning: 0 },
};
type Step = { tool: { name: string; input: unknown } } | { text: string[] };
const chunksOf = (step: Step, n: number) => {
  const finish = (unified: "stop" | "tool-calls") => ({
    type: "finish" as const,
    finishReason: { unified, raw: unified },
    usage,
    providerMetadata: { gateway: { cost: "0.001" } },
  });
  if ("tool" in step) {
    return [
      {
        type: "tool-call" as const,
        toolCallId: `call-${n}`,
        toolName: step.tool.name,
        input: JSON.stringify(step.tool.input),
      },
      finish("tool-calls"),
    ];
  }
  return [
    { type: "text-start" as const, id: `t${n}` },
    ...step.text.map((delta) => ({ type: "text-delta" as const, id: `t${n}`, delta })),
    { type: "text-end" as const, id: `t${n}` },
    finish("stop"),
  ];
};
/** A model that plays `steps` in order, one per call, and records what it was sent. */
function mockModel(steps: Step[]) {
  let n = 0;
  return new MockLanguageModelV4({
    provider: "gateway",
    modelId: "anthropic/claude-haiku-5.5",
    doStream: async () => {
      const step = steps[Math.min(n, steps.length - 1)] as Step;
      const chunks = chunksOf(step, n++);
      return {
        stream: new ReadableStream({
          start(c) {
            for (const x of chunks) c.enqueue(x);
            c.close();
          },
        }),
      };
    },
  });
}

function appWith(chat: ChatConfig) {
  return createWebApp({
    db,
    secret: undefined,
    auth: { auth, providers: [] },
    now: () => NOW,
    chat: { embedder, ...chat },
  }).app;
}
const chatApp = (steps: Step[], extra: ChatConfig = {}) => {
  const model = mockModel(steps);
  return {
    model,
    app: appWith({ model: gatewayChat({ model, sink: dbUsageSink(db) }), ...extra }),
  };
};

async function login(email: string): Promise<Headers> {
  const ctx = await auth.$context;
  const { user } = await ctx.internalAdapter.createOAuthUser(
    { email, name: email, emailVerified: true },
    { providerId: "github", accountId: `gh-${email}` },
  );
  const t = ctx as unknown as {
    test: { login(o: { userId: string }): Promise<{ headers: Headers }> };
  };
  return (await t.test.login({ userId: user.id })).headers;
}

let hOwner: Headers;
let hOwner2: Headers;
let hGuest: Headers;
let eventId = 0;

type App = ReturnType<typeof appWith>;
const post = (app: App, headers: Headers | null, body: unknown) => {
  const h = new Headers(headers ?? {});
  h.set("content-type", "application/json");
  return app.request("/api/chat", {
    method: "POST",
    headers: h,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
};
const ask = (text: string, id?: string) => ({
  ...(id ? { id } : {}),
  messages: [{ id: "c1", role: "user", parts: [{ type: "text", text }] }],
});
// biome-ignore lint/suspicious/noExplicitAny: parsed SSE JSON, asserted field by field
type Json = any;
/** The chunks of an SSE UI message stream. */
async function chunks(res: Response): Promise<Record<string, Json>[]> {
  expect(res.status).toBe(200);
  expect(res.headers.get("x-vercel-ai-ui-message-stream")).toBe("v1");
  return (await res.text())
    .split("\n\n")
    .filter((l) => l.startsWith("data: ") && l !== "data: [DONE]")
    .map((l) => JSON.parse(l.slice(6)));
}
const textOf = (cs: Record<string, Json>[]) =>
  cs
    .filter((c) => c.type === "text-delta")
    .map((c) => c.delta)
    .join("");

beforeAll(async () => {
  await runMigrations(TEST_URL);
});
afterAll(async () => {
  await db.$bun.close();
});
beforeEach(async () => {
  await db.execute(
    sql`truncate "user", session, account, verification, invites, sources, documents, events, profile, llm_calls, chat_threads restart identity cascade`,
  );
  await db.insert(profile).values([{ id: 1, promptContext: "A" }]);
  await db.execute(
    sql`insert into invites (email) values ('khach@example.com'), ('hai@example.com')`,
  );
  hOwner = await login(OWNER);
  hGuest = await login("khach@example.com");
  hOwner2 = await login("hai@example.com");
  // The third account is also an owner, to test isolation between two profiles that both pass ownerOnly.
  const [u2] = await db.execute<{ id: string }>(
    sql`select id from "user" where email = 'hai@example.com'`,
  );
  await db
    .insert(userRoles)
    .values({ userId: u2?.id ?? "", role: "owner" })
    .onConflictDoNothing();

  const [src] = await db
    .insert(sources)
    .values({ kind: "hn", name: "HN", cadence: "x" })
    .returning({ id: sources.id });
  const vec = (await embedder.embed(["gguf quantization"], "t"))[0] as number[];
  const at = new Date("2026-12-08T03:00:00Z");
  const [e] = await db
    .insert(events)
    .values({
      title: "GGUF quantization lands",
      firstSeenAt: at,
      lastSeenAt: at,
      centroid: vec,
      embeddingModel: "fake",
    })
    .returning({ id: events.id });
  eventId = e?.id ?? 0;
  const [d] = await db
    .insert(documents)
    .values({
      sourceId: src?.id ?? 0,
      externalId: "1",
      url: "https://x.test/gguf",
      urlCanonical: "https://x.test/gguf",
      title: "GGUF quantization lands",
      contentSha256: "s",
      rawKey: "r",
      contentType: "text/html",
    })
    .returning({ id: documents.id });
  await db.insert(docText).values({
    documentId: d?.id ?? 0,
    text: "gguf quantization",
    lang: "eng",
    embedding: vec,
    embeddingModel: "fake",
  });
  await db
    .insert(eventDocuments)
    .values({ eventId, documentId: d?.id ?? 0, similarity: 1, reason: "seed" });
});

const searchThenAnswer = (text: string[]): Step[] => [
  { tool: { name: "search", input: { query: "gguf" } } },
  { text },
];

describe("quyền truy cập", () => {
  test("không có phiên: 401; không phải chủ: 403 khi tắt chat cho thành viên, cho mọi route", async () => {
    const { app } = chatApp([{ text: ["x"] }], { forMembers: false });
    const routes: [string, string][] = [
      ["POST", "/api/chat"],
      ["GET", "/api/chat/threads"],
      ["GET", "/api/chat/threads/x"],
      ["DELETE", "/api/chat/threads/x"],
      ["GET", "/api/chat/usage"],
    ];
    for (const [method, path] of routes) {
      expect(`${method} ${path} ${(await app.request(path, { method })).status}`).toBe(
        `${method} ${path} 401`,
      );
      const res = await app.request(path, { method, headers: hGuest });
      expect(`${method} ${path} ${res.status}`).toBe(`${method} ${path} 403`);
    }
  });
  test("body sai: 400 JSON; chưa cấu hình model: 503", async () => {
    const { app } = chatApp([{ text: ["x"] }]);
    for (const body of [
      "not json",
      { messages: [] },
      { messages: [{ role: "assistant", parts: [{ type: "text", text: "a" }] }] },
      ask("   "),
      ask("a".repeat(4001)),
    ]) {
      const res = await post(app, hOwner, body);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "bad_request" });
    }
    expect((await post(appWith({}), hOwner, ask("hi"))).status).toBe(503);
    expect(await db.select().from(chatMessages)).toHaveLength(0);
  });
});

describe("stream", () => {
  test("thứ tự part: data-thread, tool, text, data-citations; hai lượt gọi model đều ghi llm_calls", async () => {
    const { app, model } = chatApp(searchThenAnswer(["Có tin GGUF ", "mới [E1]", " hôm 08/12."]));
    const cs = await chunks(await post(app, hOwner, ask("Có gì mới về GGUF?")));
    const types = cs.map((c) => c.type);
    const order = [
      "start",
      "data-thread",
      "tool-input-available",
      "tool-output-available",
      "text-start",
      "text-end",
      "data-citations",
      "finish",
    ];
    const positions = order.map((t) => types.indexOf(t));
    expect(positions.every((p) => p >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(types).not.toContain("data-notice");
    expect(textOf(cs)).toBe(`Có tin GGUF mới [E${eventId}] hôm 08/12.`);
    expect(cs.find((c) => c.type === "data-thread")?.data.title).toBe("Có gì mới về GGUF?");
    expect(cs.find((c) => c.type === "tool-output-available")?.output.hits[0].eventId).toBe(
      eventId,
    );
    expect(cs.find((c) => c.type === "data-citations")?.data.items).toEqual([
      {
        eventId,
        title: "GGUF quantization lands",
        source: "HN",
        date: "2026-12-08",
        nSources: 1,
        url: "https://x.test/gguf",
      },
    ]);

    // Thinking off, temperature 0, today's date in the system prompt, six tools.
    expect(model.doStreamCalls).toHaveLength(2);
    const first = model.doStreamCalls[0];
    expect(first?.providerOptions).toEqual({ anthropic: { thinking: { type: "disabled" } } });
    expect(first?.temperature).toBe(0);
    expect(JSON.stringify(first?.prompt[0])).toContain("2026-12-10");
    expect(first?.tools?.map((t) => t.name).sort()).toEqual([
      "get_event",
      "get_feed",
      "read_source",
      "search",
      "timeline",
      "trend",
    ]);

    const calls = await db.select().from(llmCalls).where(eq(llmCalls.task, "agent_chat"));
    expect(calls.map((c) => [c.model, c.inputTokens, c.costUsd, c.ok])).toEqual([
      ["anthropic/claude-haiku-5.5", 1000, 0.001, true],
      ["anthropic/claude-haiku-5.5", 1000, 0.001, true],
    ]);
    const [, answer] = await db.select().from(chatMessages).orderBy(chatMessages.seq);
    expect(answer).toMatchObject({
      role: "assistant",
      inputTokens: 2000,
      outputTokens: 200,
      costUsd: 0.002,
    });
  });

  test("trích dẫn lạ, link và ảnh bị gỡ khỏi stream và bản lưu; có data-notice", async () => {
    const { app } = chatApp(
      searchThenAnswer(["Đúng [E1] và bịa [E9", "99]. ![a](https://evil.test/", "x.png)"]),
    );
    const cs = await chunks(await post(app, hOwner, ask("gguf?")));
    expect(textOf(cs)).toBe(`Đúng [E${eventId}] và bịa. !‹a›((liên kết đã gỡ)`);
    expect(JSON.stringify(cs)).not.toContain("evil.test");
    expect(cs.find((c) => c.type === "data-notice")?.data.kind).toBe("unverified");
    const threadId = cs.find((c) => c.type === "data-thread")?.data.id;
    const res = await app.request(`/api/chat/threads/${threadId}`, { headers: hOwner });
    const body = await res.json();
    expect(body.messages.map((m: Json) => m.role)).toEqual(["user", "assistant"]);
    const parts = body.messages[1].parts.map((p: Json) => p.type);
    expect(parts.filter((t: string) => t !== "step-start")).toEqual([
      "tool-search",
      "text",
      "data-citations",
      "data-notice",
    ]);
    expect(JSON.stringify(body)).not.toContain("evil.test");
    expect(JSON.stringify(body)).not.toContain("E999");
  });

  test("lỗi tool (ngày sai) tới model, câu trả lời vẫn tiếp tục", async () => {
    const { app } = chatApp([
      { tool: { name: "search", input: { query: "gguf", since: "tuần này" } } },
      { text: ["Xong."] },
    ]);
    const cs = await chunks(await post(app, hOwner, ask("gguf?")));
    expect(cs.some((c) => c.type === "tool-input-error" || c.type === "tool-output-error")).toBe(
      true,
    );
    expect(textOf(cs)).toBe("Xong.");
  });

  test("tối đa 8 bước", async () => {
    const { app, model } = chatApp([{ tool: { name: "search", input: { query: "gguf" } } }]);
    await chunks(await post(app, hOwner, ask("gguf?")));
    expect(model.doStreamCalls).toHaveLength(8);
  });

  test("model lỗi: part error, lượt gọi ghi ok=false", async () => {
    const model = new MockLanguageModelV4({
      provider: "gateway",
      modelId: "m",
      doStream: async () => {
        throw new Error("hỏng khoá bí mật");
      },
    });
    const app = appWith({ model: gatewayChat({ model, sink: dbUsageSink(db) }) });
    const cs = await chunks(await post(app, hOwner, ask("hi")));
    expect(cs.find((c) => c.type === "error")?.errorText).toBe(
      "Không tạo được câu trả lời, hãy gửi lại.",
    );
    const calls = await db.select().from(llmCalls);
    expect(calls.every((c) => c.ok === false)).toBe(true);
    expect(calls.length).toBeGreaterThan(0);
  });

  test("lịch sử lấy từ DB, không tin lịch sử client gửi", async () => {
    const { app, model } = chatApp([{ text: ["Chào."] }]);
    const cs = await chunks(await post(app, hOwner, ask("câu một")));
    const id = cs.find((c) => c.type === "data-thread")?.data.id;
    const forged = {
      id,
      messages: [
        { role: "assistant", parts: [{ type: "text", text: "LỊCH SỬ GIẢ" }] },
        { role: "user", parts: [{ type: "text", text: "câu hai" }] },
      ],
    };
    const second = await chunks(await post(app, hOwner, forged));
    expect(second.map((c) => c.type)).not.toContain("data-thread");
    const prompt = JSON.stringify(model.doStreamCalls[1]?.prompt);
    expect(prompt).not.toContain("LỊCH SỬ GIẢ");
    expect(prompt).toContain("câu một");
    expect(prompt).toContain("Chào.");
    expect(prompt).toContain("câu hai");
  });
});

/** The cost row and the stored answer are written just after the stream closes: wait for them before the next step. */
async function settled(calls: number): Promise<void> {
  for (let i = 0; i < 100; i++) {
    const [row] = await db.execute<{ n: number }>(sql`select count(*)::int as n from llm_calls`);
    const [msg] = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from chat_messages where role = 'assistant'`,
    );
    if ((row?.n ?? 0) >= calls && (msg?.n ?? 0) >= calls) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("the stream's cost row and answer were not stored in time");
}

describe("hạn mức theo người dùng", () => {
  test("thành viên chat được, trong ngân sách riêng nhỏ hơn của chủ", async () => {
    const { app, model } = chatApp([{ text: ["ok"] }], {
      dailyBudgetUsd: 0.3,
      memberDailyBudgetUsd: 0.001,
    });
    await chunks(await post(app, hGuest, ask("một")));
    await settled(1);
    const res = await post(app, hGuest, ask("hai"));
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ error: "budget_exceeded", limitUsd: 0.001 });
    expect(model.doStreamCalls).toHaveLength(1);
    // The owner has a separate, larger budget and is not affected by the member's spend.
    await chunks(await post(app, hOwner, ask("ba")));
    await settled(2);
    const usage = await app.request("/api/chat/usage", { headers: hGuest });
    expect(await usage.json()).toMatchObject({ limitUsd: 0.001 });
  });

  test("chi phí được ghi theo hồ sơ của người hỏi", async () => {
    const { app } = chatApp([{ text: ["ok"] }]);
    await chunks(await post(app, hGuest, ask("một")));
    await settled(1);
    const rows = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from llm_calls where profile_id is not null`,
    );
    expect(rows[0]?.n).toBeGreaterThan(0);
    const shared = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from llm_calls where profile_id is null`,
    );
    expect(shared[0]?.n).toBe(0);
  });

  test("trần chung của mọi hồ sơ: chạm trần thì không ai mở được lượt mới", async () => {
    const { app, model } = chatApp([{ text: ["ok"] }], { userDailyBudgetUsd: 0.001 });
    await chunks(await post(app, hOwner, ask("một")));
    await settled(1);
    const res = await post(app, hGuest, ask("hai"));
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ error: "budget_exceeded", scope: "all" });
    expect(model.doStreamCalls).toHaveLength(1);
  });
});

describe("trần chi phí", () => {
  test("chạm trần: 429 trước khi stream; ngày mới (giờ Việt Nam) thì tính lại", async () => {
    const { app, model } = chatApp([{ text: ["ok"] }], { dailyBudgetUsd: 0.001 });
    await chunks(await post(app, hOwner, ask("một")));
    const res = await post(app, hOwner, ask("hai"));
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({
      error: "budget_exceeded",
      spentUsd: 0.001,
      limitUsd: 0.001,
      resetsAt: "2026-12-10T17:00:00.000Z",
    });
    expect(model.doStreamCalls).toHaveLength(1);
    // Spend of the previous Vietnam day does not count.
    await db.execute(sql`update chat_messages set created_at = '2026-12-09T16:59:00Z'`);
    expect((await post(app, hOwner, ask("ba"))).status).toBe(200);
  });
  test("usage theo hồ sơ; xoá hội thoại không trả lại ngân sách", async () => {
    const { app } = chatApp([{ text: ["ok"] }], { dailyBudgetUsd: 0.3 });
    const cs = await chunks(await post(app, hOwner, ask("một")));
    const id = cs.find((c) => c.type === "data-thread")?.data.id;
    const get = async (h: Headers) => (await app.request("/api/chat/usage", { headers: h })).json();
    expect(await get(hOwner)).toEqual({
      spentUsd: 0.001,
      limitUsd: 0.3,
      resetsAt: "2026-12-10T17:00:00.000Z",
    });
    expect((await get(hOwner2)).spentUsd).toBe(0);
    await app.request(`/api/chat/threads/${id}`, { method: "DELETE", headers: hOwner });
    expect((await get(hOwner)).spentUsd).toBe(0.001);
  });
});

describe("một lượt mỗi hồ sơ", () => {
  /** A model whose first call waits until `open()`, so a turn stays in flight. */
  function gated() {
    let open = () => {};
    const gate = new Promise<void>((r) => {
      open = r;
    });
    const inner = mockModel([{ text: ["ok"] }]);
    const model = new MockLanguageModelV4({
      provider: "gateway",
      modelId: "m",
      doStream: async (o) => {
        await gate;
        return inner.doStream(o);
      },
    });
    return { open, app: appWith({ model: gatewayChat({ model, sink: dbUsageSink(db) }) }) };
  }

  test("hai POST đồng thời: cái thứ hai 409; hồ sơ khác không bị chặn; xong thì gửi tiếp được", async () => {
    const { app, open } = gated();
    const [a, b] = await Promise.all([
      post(app, hOwner, ask("một")),
      post(app, hOwner, ask("hai")),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const [running, refused] = a.status === 200 ? [a, b] : [b, a];
    expect(await refused.json()).toEqual({ error: "turn_in_progress" });
    const other = await post(app, hOwner2, ask("ba"));
    expect(other.status).toBe(200);
    open();
    await chunks(running);
    await chunks(other);
    await chunks(await post(app, hOwner, ask("bốn")));
  });

  test("lượt lỗi trước hoặc trong stream vẫn trả chỗ", async () => {
    let fail = true;
    const inner = mockModel([{ text: ["ok"] }]);
    const model = new MockLanguageModelV4({
      provider: "gateway",
      modelId: "m",
      doStream: async (o) => {
        if (fail) throw new Error("hỏng");
        return inner.doStream(o);
      },
    });
    const app = appWith({ model: gatewayChat({ model, sink: dbUsageSink(db) }) });
    // Early exit (404), then a failing stream: neither may leave the slot taken.
    expect((await post(app, hOwner, ask("x", crypto.randomUUID()))).status).toBe(404);
    const cs = await chunks(await post(app, hOwner, ask("một")));
    expect(cs.some((c) => c.type === "error")).toBe(true);
    fail = false;
    expect(textOf(await chunks(await post(app, hOwner, ask("hai"))))).toBe("ok");
  });

  test("chạm trần giữa vòng lặp tool thì dừng, không gọi model thêm", async () => {
    // Each call costs 0.001: the cap is reached after the second one.
    const { app, model } = chatApp([{ tool: { name: "search", input: { query: "gguf" } } }], {
      dailyBudgetUsd: 0.002,
    });
    const cs = await chunks(await post(app, hOwner, ask("gguf?")));
    expect(cs.find((c) => c.type === "data-notice")?.data.kind).toBe("budget_low");
    expect(JSON.stringify(await db.select().from(chatMessages))).toContain("budget_low");
    expect(model.doStreamCalls).toHaveLength(2);
    expect((await post(app, hOwner, ask("tiếp"))).status).toBe(429);
  });
});

describe("hội thoại", () => {
  test("danh sách, cách ly hai hồ sơ (404), DELETE 204", async () => {
    const { app, model } = chatApp([{ text: ["ok"] }]);
    const cs = await chunks(await post(app, hOwner, ask("câu của chủ một")));
    const id = cs.find((c) => c.type === "data-thread")?.data.id as string;
    const list = async (h: Headers) =>
      (await (await app.request("/api/chat/threads", { headers: h })).json()).threads;
    expect(await list(hOwner)).toEqual([
      { id, title: "câu của chủ một", updatedAt: NOW.toISOString() },
    ]);
    expect(await list(hOwner2)).toEqual([]);

    const one = (h: Headers, method = "GET", tid = id) =>
      app.request(`/api/chat/threads/${tid}`, { method, headers: h });
    expect((await one(hOwner2)).status).toBe(404);
    expect((await one(hOwner2, "DELETE")).status).toBe(404);
    expect((await post(app, hOwner2, ask("chen vào", id))).status).toBe(404);
    expect((await one(hOwner, "GET", "not-a-uuid")).status).toBe(404);
    expect(model.doStreamCalls).toHaveLength(1);

    expect((await one(hOwner, "DELETE")).status).toBe(204);
    expect((await one(hOwner)).status).toBe(404);
    expect((await post(app, hOwner, ask("tiếp", id))).status).toBe(404);
    expect(await list(hOwner)).toEqual([]);
    expect((await db.select().from(chatMessages)).every((m) => m.parts.length === 0)).toBe(true);
  });
});

describe("giữ 90 ngày", () => {
  test("xoá hội thoại (kèm tin nhắn) không cập nhật quá 90 ngày; trẻ hơn thì giữ nguyên", async () => {
    const make = async (title: string, ageMs: number) => {
      const at = new Date(NOW.getTime() - ageMs);
      const t = await createThread(db, { profileId: 1, firstText: title, now: at });
      const m = { id: title, role: "user" as const, parts: [{ type: "text", text: title }] };
      await addMessage(db, { ...m, threadId: t.id, profileId: 1, now: at });
    };
    const days90 = 90 * 86_400_000;
    await make("quá hạn", days90 + 1000);
    await make("đúng 90 ngày", days90);
    await make("còn mới", days90 - 1000);
    expect(await purgeOldThreads(db, NOW)).toBe(1);
    const left = await db.select().from(chatMessages).orderBy(chatMessages.seq);
    expect(left.map((m) => m.id)).toEqual(["đúng 90 ngày", "còn mới"]);
  });
});

describe("CHAT_FAKE", () => {
  test("stream cố định đúng hình dạng, không gọi model, không ghi DB", async () => {
    const app = appWith({ fake: true });
    const cs = await chunks(await post(app, hOwner, ask("thử")));
    expect(cs.map((c) => c.type)).toEqual([
      "start",
      "data-thread",
      "start-step",
      "tool-input-available",
      "tool-output-available",
      "finish-step",
      "start-step",
      "text-start",
      "text-delta",
      "text-delta",
      "text-end",
      "finish-step",
      "data-citations",
      "finish",
    ]);
    expect(cs.find((c) => c.type === "tool-input-available")?.toolName).toBe("search");
    expect(textOf(cs)).toContain("[E1]");
    expect(await db.select().from(chatMessages)).toHaveLength(0);
    expect(await db.select().from(llmCalls)).toHaveLength(0);
  });
});
