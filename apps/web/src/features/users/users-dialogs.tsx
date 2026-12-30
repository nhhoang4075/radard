/** The three dialogs of the users page: invite, the one-time link, and confirming a revoke. */
import * as Dialog from "@radix-ui/react-dialog";
import { type FormEvent, type ReactNode, useId, useState } from "react";
import { formatDateAt } from "../../lib/format.ts";
import { strings } from "../../lib/strings.vi.ts";
import { Button, Field, Select } from "../../ui/index.ts";
import { EmailText } from "../auth/email-text.tsx";
import type { Invite, ResetLink, Role } from "./types.ts";

const t = strings.users;

function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose(): void;
  children: ReactNode;
}) {
  return (
    <Dialog.Root open onOpenChange={(open) => open || onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="usr-overlay" />
        {/* A stray click outside must not lose a link that is shown only once. */}
        <Dialog.Content
          className="usr-dialog"
          aria-describedby={undefined}
          onInteractOutside={(e) => e.preventDefault()}
        >
          <Dialog.Title>{title}</Dialog.Title>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function InviteDialog({
  busy,
  error,
  onCreate,
  onClose,
}: {
  busy: boolean;
  error: string | undefined;
  onCreate(body: { email: string; role: Role }): void;
  onClose(): void;
}) {
  const id = useId();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("member");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onCreate({ email: email.trim(), role });
  };
  return (
    <Modal title={t.invite} onClose={onClose}>
      <form onSubmit={submit}>
        <div className="usr-group">
          <label htmlFor={id}>{t.email}</label>
          <Field
            id={id}
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        <div className="usr-group">
          <span>{t.role}</span>
          <Select
            label={t.role}
            value={role}
            onChange={setRole}
            options={[
              { value: "member", label: t.roles.member },
              { value: "owner", label: t.roles.owner },
            ]}
          />
        </div>
        {error ? (
          <p role="alert" className="usr-error">
            {error}
          </p>
        ) : null}
        <div className="usr-buttons">
          <Button variant="secondary" onClick={onClose}>
            {t.cancel}
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? t.creating : t.create}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function LinkDialog({
  link,
  email,
  reset = false,
  onClose,
}: {
  link: ResetLink;
  email: string;
  reset?: boolean;
  onClose(): void;
}) {
  const title = reset ? t.resetLinkTitle : t.linkTitle;
  const once = reset ? t.resetLinkOnce : t.linkOnce;
  const [copied, setCopied] = useState<"yes" | "failed" | null>(null);
  const copy = () =>
    navigator.clipboard.writeText(link.url).then(
      () => setCopied("yes"),
      () => setCopied("failed"),
    );
  return (
    <Modal title={title} onClose={onClose}>
      <p>
        <EmailText text={t.linkFor(email)} email={email} />
      </p>
      <Field readOnly aria-label={title} value={link.url} onFocus={(e) => e.target.select()} />
      <p className="usr-muted">{once(formatDateAt(link.expiresAt))}</p>
      {copied === "failed" ? (
        <p role="alert" className="usr-error">
          {t.copyFailed}
        </p>
      ) : null}
      <div className="usr-buttons">
        <Button variant="secondary" onClick={onClose}>
          {t.close}
        </Button>
        <Button onClick={() => void copy()}>{copied === "yes" ? t.copied : t.copy}</Button>
      </div>
    </Modal>
  );
}

export function RevokeDialog({
  invite,
  busy,
  onConfirm,
  onClose,
}: {
  invite: Invite;
  busy: boolean;
  onConfirm(): void;
  onClose(): void;
}) {
  return (
    <Modal title={t.revokeTitle} onClose={onClose}>
      <p>
        <EmailText
          text={
            invite.status === "used" ? t.revokeUsed(invite.email) : t.revokePending(invite.email)
          }
          email={invite.email}
        />
      </p>
      <div className="usr-buttons">
        <Button variant="secondary" onClick={onClose}>
          {t.cancel}
        </Button>
        <Button variant="danger" disabled={busy} onClick={onConfirm}>
          {t.revoke}
        </Button>
      </div>
    </Modal>
  );
}

export function ResetDialog({
  invite,
  busy,
  onConfirm,
  onClose,
}: {
  invite: Invite;
  busy: boolean;
  onConfirm(): void;
  onClose(): void;
}) {
  return (
    <Modal title={t.resetTitle} onClose={onClose}>
      <p>
        <EmailText text={t.resetConfirm(invite.email)} email={invite.email} />
      </p>
      <div className="usr-buttons">
        <Button variant="secondary" onClick={onClose}>
          {t.cancel}
        </Button>
        <Button disabled={busy} onClick={onConfirm}>
          {busy ? t.creating : t.create}
        </Button>
      </div>
    </Modal>
  );
}
