/** Sign-in, invite and users pages on fake data, for the owner to review: /_design/users?s=… Dev only. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useSearch } from "@tanstack/react-router";
import { type ReactNode, useEffect, useMemo } from "react";
import {
  AuthError,
  type AuthGateway,
  resetAuthGateway,
  setAuthGateway,
} from "../features/auth/auth-gateway.ts";
import { InvitePage } from "../features/auth/invite-page.tsx";
import { LoginPage } from "../features/auth/login-page.tsx";
import { ResetPage } from "../features/auth/reset-page.tsx";
import {
  resetUsersClient,
  setUsersClient,
  type UsersClient,
  UsersError,
} from "../features/users/users-client.ts";
import { type UsersDialog, UsersPage } from "../features/users/users-page.tsx";
import { queryKeys } from "../lib/query-keys.ts";
import { strings } from "../lib/strings.vi.ts";
import { AppShell } from "../shell/app-shell.tsx";
import { DEMO_INVITES, DEMO_LINK, DEMO_RESET } from "./users-fixtures.ts";
import "./users-preview.css";

export const USERS_VIEWS = [
  "login",
  "login-error",
  "login-invite",
  "invite-loading",
  "invite-invalid",
  "invite-form",
  "invite-submitting",
  "invite-error",
  "reset-form",
  "reset-invalid",
  "reset-done",
  "users-empty",
  "users-list",
  "users-created",
  "users-reset-created",
] as const;
export type UsersView = (typeof USERS_VIEWS)[number];

const never = <T,>() => new Promise<T>(() => {});

function fakeGateway(view: UsersView): AuthGateway {
  return {
    signInSocial: async () => {},
    signInEmail: async () => {
      throw new AuthError(401, "INVALID_EMAIL_OR_PASSWORD");
    },
    checkInvite: async () => {
      if (view === "invite-loading") return never();
      if (view === "invite-invalid") throw new AuthError(404, "invalid_invite");
      return { emailHint: "t***@gmail.com" };
    },
    acceptInvite: async () => {
      throw new AuthError(409, "account_exists");
    },
    resetPassword: async () => {},
    toLogin: () => {},
    enter: () => {},
  };
}

function fakeUsers(view: UsersView): UsersClient {
  let invites = view === "users-empty" ? [] : [...DEMO_INVITES];
  return {
    list: async () => ({ invites }),
    create: async ({ email, role }) => {
      if (invites.some((i) => i.email === email)) throw new UsersError(409, "already_invited");
      const id = invites.length + 100;
      invites = [
        ...invites,
        {
          id,
          email,
          role,
          status: "pending",
          hasLink: true,
          createdAt: new Date().toISOString(),
          usedAt: null,
          linkExpiresAt: DEMO_LINK.expiresAt,
          spend7dUsd: null,
        },
      ];
      return { ...DEMO_LINK, id };
    },
    newLink: async (id) => ({ ...DEMO_LINK, id }),
    resetPassword: async () => DEMO_RESET,
    revoke: async (id) => {
      invites = invites.filter((i) => i.id !== id);
    },
  };
}

const CREATED: Partial<Record<UsersView, UsersDialog>> = {
  "users-created": { kind: "link", link: DEMO_LINK, email: "moi@example.com" },
  "users-reset-created": {
    kind: "link",
    link: DEMO_RESET,
    email: "minh.tran@example.com",
    reset: true,
  },
};

function screenOf(view: UsersView): ReactNode {
  switch (view) {
    case "login":
      return <LoginPage />;
    case "login-error":
      return <LoginPage formError={strings.login.badCredentials} />;
    case "login-invite":
      return <LoginPage error="invite_required" />;
    case "invite-loading":
    case "invite-invalid":
    case "invite-form":
      return <InvitePage token={view} />;
    case "invite-submitting":
      return <InvitePage token={view} initial={{ busy: true }} />;
    case "invite-error":
      return <InvitePage token={view} initial={{ error: strings.invite.errors.invalid_invite }} />;
    case "reset-form":
      return <ResetPage token={view} />;
    case "reset-invalid":
      return <ResetPage token={view} initial="invalid" />;
    case "reset-done":
      return <ResetPage token={view} initial="done" />;
    default:
      return (
        <AppShell crumb={strings.nav.items.users} isOwner>
          <UsersPage initialDialog={CREATED[view] ?? null} />
        </AppShell>
      );
  }
}

export function UsersPreview() {
  const { s } = useSearch({ from: "/_design/users" });
  const view = USERS_VIEWS.find((x) => x === s) ?? "login";
  const client = useMemo(() => {
    const c = new QueryClient();
    c.setQueryData(queryKeys.providers, { providers: ["github"] });
    return c;
  }, []);
  const users = useMemo(() => fakeUsers(view), [view]);

  // Set during render, and again in the effect (StrictMode runs the cleanup between passes).
  const install = () => {
    setAuthGateway(fakeGateway(view));
    setUsersClient(users);
  };
  install();
  useEffect(() => {
    install();
    return () => {
      resetAuthGateway();
      resetUsersClient();
    };
  });
  return (
    <QueryClientProvider client={client}>
      {screenOf(view)}
      <nav className="usd-switch">
        {USERS_VIEWS.map((x) => (
          <a key={x} href={`?s=${x}`} aria-current={x === view ? "page" : undefined}>
            {x}
          </a>
        ))}
      </nav>
    </QueryClientProvider>
  );
}
