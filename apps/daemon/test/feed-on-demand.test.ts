/**
 * First visit to the web feed (decision 10/11/2026: the web feed is the main product, Telegram only notifies).
 * A profile with a topic but no snapshot yet gets its build queued and is told "building"; one with no topic is told
 * so and nothing is queued; a past `date` without a snapshot never queues anything.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  createDatabase,
  feedSnapshots,
  invites,
  profile,
  profileTopics,
  runMigrations,
  topics,
} from "@radard/db";
import { testUtils } from "better-auth/plugins";
import { sql } from "drizzle-orm";
import { digestSlot } from "../src/jobs/digest.ts";
import { createWebApp } from "../src/web/app.ts";
import { createAuth } from "../src/web/auth.ts";

const TEST_URL = process.env.TEST_DATABASE_URL ?? "postgres://localhost:5432/radard_test";
const db = createDatabase(TEST_URL, { max: 4 });
const OWNER = "chu.du.an@example.com";
const GUEST = "khach@example.com";
const NOW = new Date("2026-11-10T08:30:00Z"); // 15:30 VN, so the latest slot is 07:00 VN the same day

const auth = createAuth({
  db,
  config: {
    secret: "khoa-thu-nghiem-0123456789-0123456789",
    baseURL: "http://localhost:8080",
    bootstrapOwnerEmails: [OWNER],
    providers: {},
  },
  plugins: [testUtils()],
});

let queued: Array<{ profileId: number; slot: Date }> = [];
let failQueue = false;
const app = createWebApp({
  db,
  secret: undefined,
  auth: { auth, providers: [] },
  now: () => NOW,
  enqueueFeedBuild: async (profileId, slot) => {
    if (failQueue) throw new Error("queue down");
    queued.push({ profileId, slot });
    return "job-1";
  },
}).app;
const bare = createWebApp({
  db,
  secret: undefined,
  auth: { auth, providers: [] },
  now: () => NOW,
}).app;

async function login(email: string): Promise<Headers> {
  const ctx = await auth.$context;
  const { user } = await ctx.internalAdapter.createOAuthUser(
    { email, name: email, emailVerified: true },
    { providerId: "github", accountId: `gh-${email}` },
  );
  const t = (await auth.$context) as unknown as {
    test: { login(o: { userId: string }): Promise<{ headers: Headers }> };
  };
  return (await t.test.login({ userId: user.id })).headers;
}

let hGuest: Headers;
let guestProfile = 0;

beforeAll(async () => {
  await runMigrations(TEST_URL);
});
afterAll(async () => {
  await db.$bun.close();
});

beforeEach(async () => {
  queued = [];
  failQueue = false;
  await db.execute(
    sql`truncate "user", session, account, verification, invites, profile, topics, feed_snapshots restart identity cascade`,
  );
  await db.insert(profile).values({ id: 1, promptContext: "A", displayLang: "vi" });
  await db.insert(invites).values({ email: GUEST });
  await login(OWNER); // the bootstrap owner takes profile 1, so the guest gets a new profile
  hGuest = await login(GUEST);
  guestProfile = (await (await app.request("/api/me", { headers: hGuest })).json()).profileId;
});

async function giveTopic(profileId: number, active = true) {
  const [t] = await db
    .insert(topics)
    .values({
      name: `t${profileId}`,
      embedText: "x",
      description: "x",
      origin: "custom",
      ownerProfileId: profileId,
    })
    .returning({ id: topics.id });
  await db.insert(profileTopics).values({ profileId, topicId: t?.id ?? 0, active });
}

const feed = (h: Headers, q = "", a = app) => a.request(`/api/feed${q}`, { headers: h });

describe("GET /api/feed khi chưa có bản chụp nào", () => {
  test("hồ sơ có chủ đề: xếp việc dựng cho khung 07:00 gần nhất và báo building; mã lỗi vẫn là no_snapshot", async () => {
    await giveTopic(guestProfile);
    const res = await feed(hGuest);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "no_snapshot", state: "building" });
    expect(queued).toEqual([{ profileId: guestProfile, slot: digestSlot(NOW) }]);
    expect(digestSlot(NOW).toISOString()).toBe("2026-11-10T00:00:00.000Z");
  });

  test("hồ sơ chưa chọn chủ đề (hoặc chỉ chủ đề đã tắt): báo no_topics và không xếp việc", async () => {
    let res = await feed(hGuest);
    expect(await res.json()).toEqual({ error: "no_snapshot", state: "no_topics" });
    await giveTopic(guestProfile, false);
    res = await feed(hGuest);
    expect(await res.json()).toEqual({ error: "no_snapshot", state: "no_topics" });
    expect(queued).toEqual([]);
  });

  test("hàng đợi lỗi hoặc không nối: báo unavailable, trang không vỡ", async () => {
    await giveTopic(guestProfile);
    failQueue = true;
    expect(await (await feed(hGuest)).json()).toEqual({
      error: "no_snapshot",
      state: "unavailable",
    });
    expect(await (await feed(hGuest, "", bare)).json()).toEqual({
      error: "no_snapshot",
      state: "unavailable",
    });
  });

  test("hỏi một ngày cụ thể không có bản chụp: giữ nguyên 404 cũ và không xếp việc", async () => {
    await giveTopic(guestProfile);
    const res = await feed(hGuest, "?date=2026-11-01");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "no_snapshot" });
    expect(queued).toEqual([]);
  });

  test("đã có bản chụp (kể cả của ngày trước): trả bản đó và không xếp việc", async () => {
    await giveTopic(guestProfile);
    await db.insert(feedSnapshots).values({
      profileId: guestProfile,
      periodStart: new Date("2026-11-08T00:00:00Z"),
      periodEnd: new Date("2026-11-09T00:00:00Z"),
      status: "ready",
      selectSeed: 1,
      itemCount: 0,
    });
    const res = await feed(hGuest);
    expect(res.status).toBe(200);
    expect(queued).toEqual([]);
  });

  test("chỉ dựng cho chính người hỏi, không bao giờ cho hồ sơ khác", async () => {
    await giveTopic(guestProfile);
    await giveTopic(1);
    await feed(hGuest);
    expect(queued.map((q) => q.profileId)).toEqual([guestProfile]);
  });
});

describe("enqueueFeedBuild", () => {
  test("khoá theo (hồ sơ, khung giờ) và chặn gửi lặp trong cửa sổ throttle, để build lỗi không chạy lại ở mỗi lần tải trang", async () => {
    const { enqueueFeedBuild, FEED_BUILD_THROTTLE_SECONDS, QUEUE } = await import("../src/boss.ts");
    const calls: unknown[][] = [];
    const boss = {
      send: async (...a: unknown[]) => {
        calls.push(a);
        return "id";
      },
    };
    const slot = new Date("2026-11-10T00:00:00Z");
    await enqueueFeedBuild(boss as never, 7, slot);
    expect(calls).toEqual([
      [
        QUEUE.feed,
        { profileId: 7, slot: slot.toISOString() },
        { singletonKey: `p7:${slot.toISOString()}`, singletonSeconds: FEED_BUILD_THROTTLE_SECONDS },
      ],
    ]);
  });
});
