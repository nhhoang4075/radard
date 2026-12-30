/** "Người dùng" (owners only): invites with their status and spend; create, renew or revoke a link. */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { UserPlus } from "lucide-react";
import { useState } from "react";
import { strings } from "../../lib/strings.vi.ts";
import { Badge, Button, Skeleton, State, useToast } from "../../ui/index.ts";
import type { Invite, ResetLink, Role } from "./types.ts";
import { UsersError, usersClient } from "./users-client.ts";
import { InviteDialog, LinkDialog, ResetDialog, RevokeDialog } from "./users-dialogs.tsx";
import { actionsOf, datesText, spendText, statusOf, usersErrorText } from "./users-view.ts";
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

function Row({
  invite,
  onNewLink,
  onReset,
  onRevoke,
}: {
  invite: Invite;
  onNewLink(): void;
  onReset(): void;
  onRevoke(): void;
}) {
  const [status, text] = statusOf(invite);
  const can = actionsOf(invite);
  return (
    <tr>
      <th scope="row">{invite.email}</th>
      <td>{t.roles[invite.role]}</td>
      <td>
        <Badge status={status}>{text}</Badge>
      </td>
      <td className="usr-num">{spendText(invite)}</td>
      <td>{datesText(invite)}</td>
      <td>
        {can.newLink ? (
          <Button variant="ghost" size="sm" onClick={onNewLink}>
            {t.newLink}
          </Button>
        ) : null}
        {can.reset ? (
          <Button variant="ghost" size="sm" onClick={onReset}>
            {t.reset}
          </Button>
        ) : null}
        {can.revoke ? (
          <Button variant="ghost" size="sm" onClick={onRevoke}>
            {t.revoke}
          </Button>
        ) : null}
      </td>
    </tr>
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
        <Button icon={<UserPlus aria-hidden />} onClick={() => show({ kind: "invite" })}>
          {t.invite}
        </Button>
      </div>
      {q.isPending ? (
        <div role="status" aria-label={t.loading}>
          <Skeleton height="180px" />
        </div>
      ) : null}
      {q.isError ? (
        <State>
          {t.loadError}
          <div>
            <Button variant="secondary" size="sm" onClick={() => void q.refetch()}>
              {t.retry}
            </Button>
          </div>
        </State>
      ) : null}
      {q.data && q.data.invites.length === 0 ? <State>{t.empty}</State> : null}
      {q.data && q.data.invites.length > 0 ? (
        <div className="usr-table">
          <table>
            <thead>
              <tr>
                <th scope="col">{t.columns.email}</th>
                <th scope="col">{t.columns.role}</th>
                <th scope="col">{t.columns.status}</th>
                <th scope="col" className="usr-num">
                  {t.columns.spend}
                </th>
                <th scope="col">{t.columns.dates}</th>
                <th scope="col">{t.columns.actions}</th>
              </tr>
            </thead>
            <tbody>
              {q.data.invites.map((i) => (
                <Row
                  key={i.id}
                  invite={i}
                  onNewLink={() => void newLink(i)}
                  onReset={() => show({ kind: "reset", invite: i })}
                  onRevoke={() => show({ kind: "revoke", invite: i })}
                />
              ))}
            </tbody>
          </table>
        </div>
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
