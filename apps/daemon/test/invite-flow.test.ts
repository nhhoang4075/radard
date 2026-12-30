/**
 * Invite links end to end against a real database: the owner creates and manages invites, the invitee opens the
 * link, retypes the invited email, sets a password and gets a session, and later signs in with email + password.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createDatabase, invites, runMigrations, user } from "@radard/db";
import { testUtils } from "better-auth/plugins";
import { eq, sql } from "drizzle-orm";
import { createWebApp } from "../src/web/app.ts";
import { createAuth } from "../src/web/auth.ts";

const TEST_URL = process.env.TEST_DATABASE_URL ?? "postgres://localhost:5432/radard_test_invites";
const db = createDatabase(TEST_URL, { max: 4 });
const OWNER = "chu.du.an@example.com";
const GUEST = "thay@example.com";
const BASE = "http://localhost:8080";
const PASSWORD = "mat-khau-du-dai-1";
let NOW = new Date("2026-12-31T05:00:00Z");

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
const { app } = createWebApp({
  db,
  secret: undefined,
  auth: { auth, providers: [] },
  now: () => NOW,
});

let hOwner: Headers;

async function login(email: string): Promise<Headers> {
  const ctx = await auth.$context;
  const { user: u } = await ctx.internalAdapter.createOAuthUser(
    { email, name: email, emailVerified: true },
    { providerId: "github", accountId: `gh-${email}` },
  );
  const t = ctx as unknown as {
    test: { login(o: { userId: string }): Promise<{ headers: Headers }> };
  };
  return (await t.test.login({ userId: u.id })).headers;
}

let nextIp = 0;
const call = (
  method: string,
  path: string,
  o: { headers?: Headers | null; body?: unknown; ip?: string } = {},
) => {
  const h = new Headers(o.headers ?? {});
  h.set("origin", BASE);
  // A fresh client address per call, so the per-address limit of the public route does not leak between tests.
  h.set("x-forwarded-for", o.ip ?? `10.0.${Math.floor(++nextIp / 250)}.${nextIp % 250}`);
  if (o.body !== undefined) h.set("content-type", "application/json");
  return app.request(path, {
    method,
    headers: h,
    ...(o.body === undefined ? {} : { body: JSON.stringify(o.body) }),
  });
};
const tokenOf = (url: string) => url.split("/invite/")[1] ?? "";
const accept = (token: string, body: Record<string, unknown>) =>
  call("POST", `/api/invite/${token}/accept`, { body });

async function invite(email = GUEST, role?: string) {
  const res = await call("POST", "/api/admin/invites", {
    headers: hOwner,
    body: role ? { email, role } : { email },
  });
  return { res, body: (await res.json()) as Record<string, any> };
}

beforeAll(async () => {
  await runMigrations(TEST_URL);
});
afterAll(async () => {
  await db.$bun.close();
});
beforeEach(async () => {
  NOW = new Date("2026-12-31T05:00:00Z");
  await db.execute(
    sql`truncate "user", session, account, verification, invites, profile restart identity cascade`,
  );
  hOwner = await login(OWNER);
});

describe("quản lý lời mời (chủ dự án)", () => {
  test("không có phiên: 401; không phải chủ: 403", async () => {
    expect((await call("GET", "/api/admin/invites")).status).toBe(401);
    await db.insert(invites).values({ email: "khach@example.com" });
    const hMember = await login("khach@example.com");
    for (const [m, p] of [
      ["GET", "/api/admin/invites"],
      ["POST", "/api/admin/invites"],
      ["POST", "/api/admin/invites/1/link"],
      ["DELETE", "/api/admin/invites/1"],
    ] as const) {
      expect(
        (await call(m, p, { headers: hMember, body: m === "POST" ? {} : undefined })).status,
      ).toBe(403);
    }
  });

  test("tạo lời mời trả đường dẫn một lần; danh sách không lộ lại và chỉ lưu bản băm", async () => {
    const { res, body } = await invite();
    expect(res.status).toBe(201);
    expect(body.url).toStartWith(`${BASE}/invite/`);
    expect(body.role).toBe("member");
    const list = await (await call("GET", "/api/admin/invites", { headers: hOwner })).json();
    const row = list.invites.find((i: any) => i.email === GUEST);
    expect(row).toMatchObject({
      status: "pending",
      hasLink: true,
      role: "member",
      spend7dUsd: null,
    });
    expect(JSON.stringify(list)).not.toContain(tokenOf(body.url));
    const [stored] = await db.select().from(invites).where(eq(invites.email, GUEST));
    expect(stored?.tokenHash).not.toBe(tokenOf(body.url));
    expect(stored?.tokenHash).toHaveLength(64);
  });

  test("email sai: 400; email đã được mời: 409; vai trò không hợp lệ: 400", async () => {
    expect((await invite("khong-phai-email")).res.status).toBe(400);
    expect((await invite()).res.status).toBe(201);
    expect((await invite()).res.status).toBe(409);
    expect((await invite("a@example.com", "root")).res.status).toBe(400);
  });

  test("tạo lại đường dẫn: cái cũ chết ngay, cái mới dùng được; lời mời đã dùng thì 409", async () => {
    const first = await invite();
    const id = first.body.id;
    const again = await (
      await call("POST", `/api/admin/invites/${id}/link`, { headers: hOwner })
    ).json();
    expect(again.url).not.toBe(first.body.url);
    expect((await call("GET", `/api/invite/${tokenOf(first.body.url)}`)).status).toBe(404);
    expect((await call("GET", `/api/invite/${tokenOf(again.url)}`)).status).toBe(200);
    expect((await accept(tokenOf(again.url), { email: GUEST, password: PASSWORD })).status).toBe(
      200,
    );
    const res = await call("POST", `/api/admin/invites/${id}/link`, { headers: hOwner });
    expect(res.status).toBe(409);
    expect((await call("POST", "/api/admin/invites/9999/link", { headers: hOwner })).status).toBe(
      404,
    );
  });
});

describe("nhận lời mời", () => {
  test("xem trước chỉ lộ email đã che và không tiêu thụ liên kết", async () => {
    const { body } = await invite();
    const t = tokenOf(body.url);
    for (let i = 0; i < 3; i++) {
      const res = await call("GET", `/api/invite/${t}`);
      expect(await res.json()).toEqual({ emailHint: "t***@example.com" });
    }
    expect((await call("GET", "/api/invite/khong-co-ma-nay-dau-nhe-ban")).status).toBe(404);
  });

  test("đúng email + mật khẩu: tạo tài khoản, hồ sơ trống, phiên đăng nhập; liên kết dùng một lần", async () => {
    const { body } = await invite();
    const t = tokenOf(body.url);
    const res = await accept(t, {
      email: ` ${GUEST.toUpperCase()} `,
      password: PASSWORD,
      name: "Thầy",
    });
    expect(res.status).toBe(200);
    const cookie = res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    expect(cookie).toContain("session_token");

    const me = await call("GET", "/api/me", { headers: new Headers({ cookie }) });
    expect(me.status).toBe(200);
    expect(await me.json()).toMatchObject({ name: "Thầy" });
    // A member: the owner-only list is closed to them.
    expect(
      (await call("GET", "/api/admin/invites", { headers: new Headers({ cookie }) })).status,
    ).toBe(403);

    const [inv] = await db.select().from(invites).where(eq(invites.email, GUEST));
    expect(inv?.usedAt).not.toBeNull();
    const [u] = await db.select().from(user).where(eq(user.email, GUEST));
    expect(u?.emailVerified).toBe(true);

    // The link cannot be used twice.
    expect((await accept(t, { email: GUEST, password: PASSWORD })).status).toBe(404);
    expect((await call("GET", `/api/invite/${t}`)).status).toBe(404);
  });

  test("sai email: 404 như liên kết hỏng và liên kết vẫn dùng được cho đúng người", async () => {
    const { body } = await invite();
    const t = tokenOf(body.url);
    const wrong = await accept(t, { email: "ke-lay-link@example.com", password: PASSWORD });
    expect(wrong.status).toBe(404);
    expect(await wrong.json()).toEqual({ error: "invalid_invite" });
    expect(
      (await db.select().from(user).where(eq(user.email, "ke-lay-link@example.com"))).length,
    ).toBe(0);
    expect((await accept(t, { email: GUEST, password: PASSWORD })).status).toBe(200);
  });

  test("5 lần gõ sai email thì liên kết chết, kể cả với email đúng; tạo lại thì dùng được", async () => {
    const { body } = await invite();
    const t = tokenOf(body.url);
    for (let i = 0; i < 5; i++) {
      expect((await accept(t, { email: `doan${i}@example.com`, password: PASSWORD })).status).toBe(
        404,
      );
    }
    expect((await accept(t, { email: GUEST, password: PASSWORD })).status).toBe(404);
    expect((await call("GET", `/api/invite/${t}`)).status).toBe(404);
    const fresh = await (
      await call("POST", `/api/admin/invites/${body.id}/link`, { headers: hOwner })
    ).json();
    expect((await accept(tokenOf(fresh.url), { email: GUEST, password: PASSWORD })).status).toBe(
      200,
    );
  });

  test("đoán song song cũng không vượt quá 5 lần", async () => {
    const { body } = await invite();
    const t = tokenOf(body.url);
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        accept(t, { email: `doan${i}@example.com`, password: PASSWORD }),
      ),
    );
    expect(results.map((r) => r.status)).toEqual(Array(8).fill(404));
    const [row] = await db.select().from(invites).where(eq(invites.email, GUEST));
    expect(row?.failedAttempts).toBe(5);
    expect((await accept(t, { email: GUEST, password: PASSWORD })).status).toBe(404);
  });

  test("mật khẩu ngắn hoặc body thừa trường: 400 và không tiêu thụ liên kết", async () => {
    const { body } = await invite();
    const t = tokenOf(body.url);
    expect((await accept(t, { email: GUEST, password: "ngan" })).status).toBe(400);
    expect((await accept(t, { email: GUEST, password: PASSWORD, role: "owner" })).status).toBe(400);
    expect((await call("GET", `/api/invite/${t}`)).status).toBe(200);
  });

  test("liên kết hết hạn: 404", async () => {
    const { body } = await invite();
    NOW = new Date("2027-01-08T05:00:01Z"); // 7 days + 1 s later
    expect((await call("GET", `/api/invite/${tokenOf(body.url)}`)).status).toBe(404);
    expect((await accept(tokenOf(body.url), { email: GUEST, password: PASSWORD })).status).toBe(
      404,
    );
    const list = await (await call("GET", "/api/admin/invites", { headers: hOwner })).json();
    expect(list.invites.find((i: any) => i.email === GUEST).status).toBe("expired");
  });

  test("vai trò owner của lời mời được áp dụng khi nhận", async () => {
    const { body } = await invite("chu2@example.com", "owner");
    const res = await accept(tokenOf(body.url), { email: "chu2@example.com", password: PASSWORD });
    const cookie = res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    // An owner: the owner-only list opens.
    const list = await call("GET", "/api/admin/invites", { headers: new Headers({ cookie }) });
    expect(list.status).toBe(200);
  });
});

describe("giới hạn tần suất của route công khai", () => {
  test("quá 20 yêu cầu mỗi phút từ một địa chỉ: 429 kèm Retry-After; địa chỉ khác không bị ảnh hưởng", async () => {
    const ip = "203.0.113.9";
    let last: Response | null = null;
    for (let i = 0; i < 21; i++)
      last = await call("GET", "/api/invite/khong-co-ma-nay-dau-nhe-ban", { ip });
    expect(last?.status).toBe(429);
    expect(
      (await call("GET", "/api/invite/khong-co-ma-nay-dau-nhe-ban", { ip: "203.0.113.10" })).status,
    ).toBe(404);
  });
});

describe("đăng nhập bằng email và mật khẩu", () => {
  test("đăng nhập lại được sau khi nhận lời mời; sai mật khẩu bị từ chối", async () => {
    const { body } = await invite();
    await accept(tokenOf(body.url), { email: GUEST, password: PASSWORD });
    const ok = await call("POST", "/api/auth/sign-in/email", {
      body: { email: GUEST, password: PASSWORD },
    });
    expect(ok.status).toBe(200);
    expect(ok.headers.getSetCookie().join(";")).toContain("session_token");
    const bad = await call("POST", "/api/auth/sign-in/email", {
      body: { email: GUEST, password: "sai-mat-khau-roi" },
    });
    expect(bad.status).toBeGreaterThanOrEqual(400);
  });

  test("không ai tự đăng ký được qua endpoint công khai", async () => {
    const res = await call("POST", "/api/auth/sign-up/email", {
      body: { email: "ke-la@example.com", password: PASSWORD, name: "x" },
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect((await db.select().from(user).where(eq(user.email, "ke-la@example.com"))).length).toBe(
      0,
    );
  });
});

describe("đặt lại mật khẩu", () => {
  const NEW_PASSWORD = "mat-khau-moi-cua-thay-2";
  const resetWith = (token: string, newPassword: string) =>
    call("POST", "/api/auth/reset-password", { body: { newPassword, token } });
  const signIn = (password: string) =>
    call("POST", "/api/auth/sign-in/email", { body: { email: GUEST, password } });

  async function enrolled() {
    const made = await invite();
    const res = await accept(tokenOf(made.body.url), { email: GUEST, password: PASSWORD });
    const cookie = res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    return { id: made.body.id as number, cookie };
  }

  test("chủ dự án tạo đường dẫn; đặt mật khẩu mới thì mật khẩu cũ và các phiên cũ vô hiệu", async () => {
    const { id, cookie } = await enrolled();
    const res = await call("POST", `/api/admin/invites/${id}/reset`, { headers: hOwner });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.url).toStartWith(`${BASE}/reset/`);
    const token = body.url.split("/reset/")[1];

    expect((await resetWith(token, NEW_PASSWORD)).status).toBe(200);
    expect((await signIn(PASSWORD)).status).toBeGreaterThanOrEqual(400);
    expect((await signIn(NEW_PASSWORD)).status).toBe(200);
    // The session opened before the reset no longer works.
    expect((await call("GET", "/api/me", { headers: new Headers({ cookie }) })).status).toBe(401);
    // One use only.
    expect((await resetWith(token, "mot-mat-khau-khac-3")).status).toBeGreaterThanOrEqual(400);
  });

  test("mỗi người chỉ có một đường dẫn đặt lại còn sống: tạo mới thì cái cũ chết; đặt xong thì cái còn lại chết", async () => {
    const { id } = await enrolled();
    const make = async () =>
      (
        await (await call("POST", `/api/admin/invites/${id}/reset`, { headers: hOwner })).json()
      ).url.split("/reset/")[1] as string;
    const first = await make();
    const second = await make();
    expect((await resetWith(first, NEW_PASSWORD)).status).toBeGreaterThanOrEqual(400);
    const third = await make();
    const [{ n }] = (await db.execute<{ n: number }>(
      sql`select count(*)::int as n from verification where identifier like 'reset-password:%'`,
    )) as [{ n: number }];
    expect(n).toBe(1); // only `third`: `second` was replaced by it
    expect((await resetWith(second, NEW_PASSWORD)).status).toBeGreaterThanOrEqual(400);
    expect((await resetWith(third, NEW_PASSWORD)).status).toBe(200);
    const [{ left }] = (await db.execute<{ left: number }>(
      sql`select count(*)::int as left from verification where identifier like 'reset-password:%'`,
    )) as [{ left: number }];
    expect(left).toBe(0);
  });

  test("hết hạn sau 1 giờ; mật khẩu mới quá ngắn bị từ chối mà không tiêu thụ đường dẫn", async () => {
    const { id } = await enrolled();
    const token = (
      await (await call("POST", `/api/admin/invites/${id}/reset`, { headers: hOwner })).json()
    ).url.split("/reset/")[1];
    expect((await resetWith(token, "ngan")).status).toBeGreaterThanOrEqual(400);
    expect((await resetWith(token, NEW_PASSWORD)).status).toBe(200);

    const again = await (
      await call("POST", `/api/admin/invites/${id}/reset`, { headers: hOwner })
    ).json();
    // Better Auth checks expiry against the real clock, so age the stored entry instead of moving the injected one.
    const [entry] = await db.execute<{ expires_at: Date }>(
      sql`select expires_at from verification where identifier = ${`reset-password:${again.url.split("/reset/")[1]}`}`,
    );
    expect(new Date(entry?.expires_at ?? 0).getTime()).toBe(NOW.getTime() + 3_600_000);
    await db.execute(sql`update verification set expires_at = now() - interval '1 second'`);
    expect(
      (await resetWith(again.url.split("/reset/")[1], NEW_PASSWORD)).status,
    ).toBeGreaterThanOrEqual(400);
  });

  test("không tạo được cho người chưa vào, chủ dự án, id lạ; người không phải chủ bị 403", async () => {
    const pending = await invite("chua-vao@example.com");
    expect(
      (await call("POST", `/api/admin/invites/${pending.body.id}/reset`, { headers: hOwner }))
        .status,
    ).toBe(409);
    expect((await call("POST", "/api/admin/invites/9999/reset", { headers: hOwner })).status).toBe(
      404,
    );
    await db.insert(invites).values({ email: OWNER, role: "owner", usedAt: NOW });
    const [row] = await db.select().from(invites).where(eq(invites.email, OWNER));
    const res = await call("POST", `/api/admin/invites/${row?.id}/reset`, { headers: hOwner });
    expect(await res.json()).toEqual({ error: "owner_protected" });
    const { cookie } = await enrolled();
    expect(
      (
        await call("POST", `/api/admin/invites/${pending.body.id}/reset`, {
          headers: new Headers({ cookie }),
        })
      ).status,
    ).toBe(403);
  });
});

describe("thu hồi", () => {
  test("thu hồi lời mời chưa dùng: liên kết chết; thu hồi người đã vào: khoá tài khoản", async () => {
    const a = await invite("a@example.com");
    expect(
      (await call("DELETE", `/api/admin/invites/${a.body.id}`, { headers: hOwner })).status,
    ).toBe(204);
    expect((await call("GET", `/api/invite/${tokenOf(a.body.url)}`)).status).toBe(404);

    const b = await invite();
    await accept(tokenOf(b.body.url), { email: GUEST, password: PASSWORD });
    expect(
      (await call("DELETE", `/api/admin/invites/${b.body.id}`, { headers: hOwner })).status,
    ).toBe(204);
    expect((await db.select().from(user).where(eq(user.email, GUEST))).length).toBe(0);
    const signIn = await call("POST", "/api/auth/sign-in/email", {
      body: { email: GUEST, password: PASSWORD },
    });
    expect(signIn.status).toBeGreaterThanOrEqual(400);
  });

  test("không thu hồi được chủ dự án; id không có: 404", async () => {
    await db.insert(invites).values({ email: OWNER, role: "owner", usedAt: NOW });
    const [row] = await db.select().from(invites).where(eq(invites.email, OWNER));
    const res = await call("DELETE", `/api/admin/invites/${row?.id}`, { headers: hOwner });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "owner_protected" });
    expect((await call("DELETE", "/api/admin/invites/9999", { headers: hOwner })).status).toBe(404);
  });
});
