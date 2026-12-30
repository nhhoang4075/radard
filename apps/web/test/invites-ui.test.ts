import { describe, expect, test } from "bun:test";
import { AuthError } from "../src/features/auth/auth-gateway.ts";
import {
  acceptErrorText,
  isDeadInvite,
  passwordOk,
  signInErrorText,
} from "../src/features/auth/auth-text.ts";
import type { Invite } from "../src/features/users/types.ts";
import { UsersError } from "../src/features/users/users-client.ts";
import {
  actionsOf,
  spendText,
  statusOf,
  usersErrorText,
} from "../src/features/users/users-view.ts";
import { strings } from "../src/lib/strings.vi.ts";

const invite = (over: Partial<Invite>): Invite => ({
  id: 1,
  email: "a@example.com",
  role: "member",
  status: "pending",
  hasLink: true,
  createdAt: "2026-12-28T03:10:00.000Z",
  usedAt: null,
  linkExpiresAt: null,
  spend7dUsd: null,
  ...over,
});

describe("đăng nhập và nhận lời mời", () => {
  test("sai thông tin đăng nhập chỉ có một câu chung", () => {
    for (const status of [400, 401, 403]) {
      expect(signInErrorText(new AuthError(status, "x"))).toBe(strings.login.badCredentials);
    }
    expect(signInErrorText(new AuthError(429, "x"))).toBe(strings.login.unavailable);
    expect(signInErrorText(new TypeError("network"))).toBe(strings.login.unavailable);
  });

  test("mỗi mã lỗi khi nhận lời mời có câu riêng", () => {
    const codes = [
      "invalid_invite",
      "bad_request",
      "account_exists",
      "rate_limited",
      "accept_failed",
    ] as const;
    for (const code of codes) {
      expect(acceptErrorText(new AuthError(400, code))).toBe(strings.invite.errors[code]);
    }
    expect(acceptErrorText(new Error("x"))).toBe(strings.invite.errors.accept_failed);
  });

  test("chỉ invalid_invite mới coi là liên kết hỏng", () => {
    expect(isDeadInvite(new AuthError(404, "invalid_invite"))).toBe(true);
    expect(isDeadInvite(new AuthError(429, "rate_limited"))).toBe(false);
  });

  test("mật khẩu từ 10 đến 128 ký tự", () => {
    expect(passwordOk("a".repeat(9))).toBe(false);
    expect(passwordOk("a".repeat(10))).toBe(true);
    expect(passwordOk("a".repeat(128))).toBe(true);
    expect(passwordOk("a".repeat(129))).toBe(false);
  });
});

describe("trang người dùng", () => {
  test("huy hiệu trạng thái", () => {
    expect(statusOf(invite({ status: "pending" }))[1]).toBe("Đang chờ");
    expect(statusOf(invite({ status: "expired" }))[1]).toBe("Hết hạn");
    expect(statusOf(invite({ status: "used" }))[1]).toBe("Đã vào");
  });

  test("chi phí là gạch ngang khi chưa vào", () => {
    expect(spendText(invite({}))).toBe("—");
    expect(spendText(invite({ status: "used", spend7dUsd: 0.18 }))).toBe("0,18");
  });

  test("thao tác theo vai trò và trạng thái", () => {
    expect(actionsOf(invite({ status: "expired" }))).toEqual({ newLink: true, revoke: true });
    expect(actionsOf(invite({ status: "used" }))).toEqual({ newLink: false, revoke: true });
    expect(actionsOf(invite({ role: "owner" }))).toEqual({ newLink: false, revoke: false });
  });

  test("mã lỗi ra câu tiếng Việt", () => {
    expect(usersErrorText(new UsersError(409, "already_invited"))).toBe("Email này đã được mời.");
    expect(usersErrorText(new UsersError(500, "boom"))).toBe(strings.users.errors.failed);
  });
});
