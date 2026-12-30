import { describe, expect, test } from "bun:test";
import { AuthError } from "../src/features/auth/auth-gateway.ts";
import {
  acceptErrorText,
  isDeadInvite,
  isDeadReset,
  passwordOk,
  resetFormError,
  signInErrorText,
} from "../src/features/auth/auth-text.ts";
import type { Invite } from "../src/features/users/types.ts";
import { UsersError } from "../src/features/users/users-client.ts";
import {
  actionsOf,
  dateOf,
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

describe("đặt lại mật khẩu", () => {
  test("kiểm tra biểu mẫu trước khi gửi", () => {
    expect(resetFormError("a".repeat(9), "a".repeat(9))).toBe(strings.invite.errors.bad_request);
    expect(resetFormError("a".repeat(10), "b".repeat(10))).toBe(strings.reset.mismatch);
    expect(resetFormError("a".repeat(10), "a".repeat(10))).toBeUndefined();
  });

  test("lỗi 400 nghĩa là liên kết hỏng", () => {
    expect(isDeadReset(new AuthError(400, "INVALID_TOKEN"))).toBe(true);
    expect(isDeadReset(new AuthError(500, "failed"))).toBe(false);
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
    const open = { newLink: true, reset: false, revoke: true };
    expect(actionsOf(invite({ status: "expired" }))).toEqual(open);
    expect(actionsOf(invite({ role: "owner", status: "pending" }))).toEqual(open);
    expect(actionsOf(invite({ role: "owner", status: "expired" }))).toEqual(open);
    expect(actionsOf(invite({ status: "used" }))).toEqual({
      newLink: false,
      reset: true,
      revoke: true,
    });
    expect(actionsOf(invite({ role: "owner", status: "used" }))).toEqual({
      newLink: false,
      reset: false,
      revoke: false,
    });
  });

  test("cột ngày: ngày vào, nếu chưa thì ngày mời kèm hạn liên kết", () => {
    const joined = dateOf(invite({ status: "used", usedAt: "2026-12-29T08:30:00.000Z" }));
    expect(joined).toEqual({ main: "Vào 15:30 ngày 29/12", sub: null });
    const waiting = dateOf(invite({ linkExpiresAt: "2027-01-03T03:10:00.000Z" }));
    expect(waiting.sub).toBe("Liên kết hết hạn lúc 10:10 ngày 03/01");
    expect(dateOf(invite({ status: "expired" })).sub).toBeNull();
  });

  test("mã lỗi ra câu tiếng Việt", () => {
    expect(usersErrorText(new UsersError(409, "already_invited"))).toBe("Email này đã được mời.");
    expect(usersErrorText(new UsersError(500, "boom"))).toBe(strings.users.errors.failed);
  });
});
