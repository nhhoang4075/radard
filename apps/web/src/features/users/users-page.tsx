/** "Người dùng" (owners only): invites with their status and spend; create, renew or revoke a link. */
import * as Popover from "@radix-ui/react-popover";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Ellipsis, UserPlus } from "lucide-react";
import { useState } from "react";
import { strings } from "../../lib/strings.vi.ts";
import { Badge, Button, IconButton, Skeleton, State, useToast } from "../../ui/index.ts";
import type { Invite, ResetLink, Role } from "./types.ts";
import { UsersError, usersClient } from "./users-client.ts";
import { InviteDialog, LinkDialog, ResetDialog, RevokeDialog } from "./users-dialogs.tsx";
import { actionsOf, dateOf, spendText, statusOf, usersErrorText } from "./users-view.ts";
import "./users.css";

const t = strings.users;
const KEY = ["admin-invites"] as const;

/** The open dialog. The one-time link lives only here, so closing the dialog drops it. */
export type UsersDialog =
  | { kind: "invite" }
  | { kind: "link"; link: ResetLink; email: string; reset?: boolean }
  | { kind: "reset"; invite: Invite }
  | { kind: "revoke"; invite: Invite }
  | null;

type Actions = { onNewLink(): void; onReset(): void; onRevoke(): void };

/** The "…" menu of a row; the destructive item is last, under a line. */
function RowMenu({ invite, onNewLink, onReset, onRevoke }: { invite: Invite } & Actions) {
  const [open, setOpen] = useState(false);
  const can = actionsOf(invite);
  if (!can.newLink && !can.reset && !can.revoke) return null;
  const item = (label: string, act: () => void, danger = false) => (
    <button
      type="button"
      data-danger={danger ? "" : undefined}
      onClick={() => {
        setOpen(false);
        act();
      }}
    >
      {label}
    </button>
  );
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <IconButton quiet label={t.actionsFor(invite.email)}>
          <Ellipsis aria-hidden />
        </IconButton>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="usr-menu" align="end" sideOffset={4}>
          {can.newLink ? item(t.newLink, onNewLink) : null}
          {can.reset ? item(t.reset, onReset) : null}
          {can.revoke ? <hr /> : null}
          {can.revoke ? item(t.revoke, onRevoke, true) : null}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function Row({ invite, ...actions }: { invite: Invite } & Actions) {
  const [status, text] = statusOf(invite);
  const date = dateOf(invite);
  return (
    <tr>
      <th scope="row" className="usr-who">
        <span className="usr-email" title={invite.email}>
          {invite.email}
        </span>
        <span className="usr-tag" data-role={invite.role}>
          {t.roles[invite.role]}
        </span>
      </th>
      <td className="usr-state">
        <Badge status={status}>{text}</Badge>
      </td>
      <td className="usr-num" data-label={t.columns.spend}>
        {spendText(invite)}
      </td>
      <td className="usr-date">
        {date.main}
        {date.sub ? <small>{date.sub}</small> : null}
      </td>
      <td className="usr-act">
        <RowMenu invite={invite} {...actions} />
      </td>
    </tr>
  );
}

function Table({
  invites,
  actionsFor,
}: {
  invites: Invite[];
  actionsFor(invite: Invite): Actions;
}) {
  return (
    <div className="usr-box">
      <table>
        <thead>
          <tr>
            <th scope="col" className="usr-who">
              {t.columns.user}
            </th>
            <th scope="col" className="usr-state">
              {t.columns.status}
            </th>
            <th scope="col" className="usr-num">
              {t.columns.spend}
            </th>
            <th scope="col" className="usr-date">
              {t.columns.date}
            </th>
            <th scope="col" className="usr-act">
              <span className="usr-hidden">{t.columns.actions}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {invites.map((i) => (
            <Row key={i.id} invite={i} {...actionsFor(i)} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** `initialDialog` is only set by the preview. */
export function UsersPage({ initialDialog = null }: { initialDialog?: UsersDialog }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<UsersDialog>(initialDialog);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const q = useQuery({ queryKey: KEY, queryFn: () => usersClient().list(), retry: false });
  const reload = () => void queryClient.invalidateQueries({ queryKey: KEY });
  const show = (next: UsersDialog) => {
    setError(undefined);
    setDialog(next);
  };

  // Plain calls instead of mutations: a mutation cache would keep the link after its dialog closed.
  const run = async (action: () => Promise<void>, failed: (text: string) => void) => {
    setBusy(true);
    setError(undefined);
    try {
      await action();
      reload();
    } catch (e) {
      failed(usersErrorText(e));
    } finally {
      setBusy(false);
    }
  };
  const create = (body: { email: string; role: Role }) =>
    run(async () => {
      const link = await usersClient().create(body);
      show({ kind: "link", link, email: body.email });
    }, setError);
  const newLink = (i: Invite) =>
    run(async () => {
      const link = await usersClient().newLink(i.id);
      show({ kind: "link", link, email: i.email });
    }, toast);
  const reset = (i: Invite) =>
    run(
      async () => {
        const link = await usersClient().resetPassword(i.id);
        show({ kind: "link", link, email: i.email, reset: true });
      },
      (text) => {
        show(null);
        toast(text);
      },
    );
  const revoke = (i: Invite) =>
    run(async () => {
      await usersClient().revoke(i.id);
      show(null);
      toast(t.revoked);
    }, toast);

  if (q.error instanceof UsersError && q.error.status === 403) return <State>{t.ownerOnly}</State>;
  return (
    <div className="usr-page">
      <div className="usr-bar">
        <span>{q.data ? t.count(q.data.invites.length) : null}</span>
        <Button icon={<UserPlus aria-hidden />} onClick={() => show({ kind: "invite" })}>
          {t.invite}
        </Button>
      </div>
      {q.isPending ? (
        <div className="usr-box usr-wait" role="status" aria-label={t.loading}>
          {["a", "b", "c", "d"].map((k) => (
            <Skeleton key={k} height="20px" />
          ))}
        </div>
      ) : null}
      {q.isError ? (
        <div className="usr-box">
          <State>
            {t.loadError}
            <div>
              <Button variant="secondary" size="sm" onClick={() => void q.refetch()}>
                {t.retry}
              </Button>
            </div>
          </State>
        </div>
      ) : null}
      {q.data && q.data.invites.length === 0 ? (
        <div className="usr-box">
          <State>{t.empty}</State>
        </div>
      ) : null}
      {q.data && q.data.invites.length > 0 ? (
        <Table
          invites={q.data.invites}
          actionsFor={(i) => ({
            onNewLink: () => void newLink(i),
            onReset: () => show({ kind: "reset", invite: i }),
            onRevoke: () => show({ kind: "revoke", invite: i }),
          })}
        />
      ) : null}
      {dialog?.kind === "invite" ? (
        <InviteDialog busy={busy} error={error} onCreate={create} onClose={() => show(null)} />
      ) : null}
      {dialog?.kind === "link" ? (
        <LinkDialog
          link={dialog.link}
          email={dialog.email}
          reset={dialog.reset ?? false}
          onClose={() => show(null)}
        />
      ) : null}
      {dialog?.kind === "reset" ? (
        <ResetDialog
          invite={dialog.invite}
          busy={busy}
          onConfirm={() => void reset(dialog.invite)}
          onClose={() => show(null)}
        />
      ) : null}
      {dialog?.kind === "revoke" ? (
        <RevokeDialog
          invite={dialog.invite}
          busy={busy}
          onConfirm={() => void revoke(dialog.invite)}
          onClose={() => show(null)}
        />
      ) : null}
    </div>
  );
}
