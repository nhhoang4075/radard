/** Accept an invite link: check it, then set a password for the invited address. Nothing is posted until submit. */
import { useQuery } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { strings } from "../../lib/strings.vi.ts";
import { Button, Skeleton } from "../../ui/index.ts";
import { authGateway } from "./auth-gateway.ts";
import { AuthError, AuthInput, AuthShell } from "./auth-shell.tsx";
import { acceptErrorText, isDeadInvite, PASSWORD_MAX, passwordOk } from "./auth-text.ts";
import { EmailText } from "./email-text.tsx";

const t = strings.invite;

/** `initial` is only set by the preview, to show the sending and failed states. */
export type InviteFormState = { busy?: boolean; error?: string };

function InviteForm({
  token,
  emailHint,
  initial,
}: {
  token: string;
  emailHint: string;
  initial?: InviteFormState | undefined;
}) {
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(initial?.busy ?? false);
  const [error, setError] = useState(initial?.error);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!passwordOk(password)) {
      setError(t.errors.bad_request);
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      const shownName = name.trim();
      await authGateway().acceptInvite(token, {
        email: email.trim(),
        password,
        ...(shownName ? { name: shownName } : {}),
      });
      authGateway().enter();
    } catch (err) {
      setError(acceptErrorText(err));
      setBusy(false);
    }
  };
  return (
    <form className="auth-form" onSubmit={(e) => void submit(e)}>
      <p className="auth-note">
        <EmailText text={t.sentTo(emailHint)} email={emailHint} />
      </p>
      <AuthInput
        label={t.email}
        type="email"
        autoComplete="username"
        required
        value={email}
        onChange={(e) => setEmail(e.target.value)}
      />
      <AuthInput
        label={t.name}
        autoComplete="name"
        maxLength={100}
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <AuthInput
        label={t.password}
        help={t.passwordRule}
        type="password"
        autoComplete="new-password"
        maxLength={PASSWORD_MAX}
        required
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />
      {error ? <AuthError>{error}</AuthError> : null}
      {error === t.errors.account_exists ? (
        <Button variant="secondary" onClick={() => authGateway().toLogin()}>
          {strings.login.signIn}
        </Button>
      ) : null}
      <Button type="submit" disabled={busy}>
        {busy ? t.sending : t.submit}
      </Button>
    </form>
  );
}

export function InvitePage({ token, initial }: { token: string; initial?: InviteFormState }) {
  const invite = useQuery({
    queryKey: ["invite", token],
    queryFn: () => authGateway().checkInvite(token),
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnWindowFocus: false,
  });
  if (invite.isPending) {
    return (
      <AuthShell prompt={t.checking}>
        <div className="auth-form">
          <Skeleton height="var(--rd-control-height)" />
          <Skeleton height="var(--rd-control-height)" />
        </div>
      </AuthShell>
    );
  }
  if (invite.isError) {
    return isDeadInvite(invite.error) ? (
      <AuthShell>
        <p className="auth-note">
          <b>{t.invalid}</b>
          <br />
          {t.invalidHint}
        </p>
        <Button variant="secondary" onClick={() => authGateway().toLogin()}>
          {strings.login.signIn}
        </Button>
      </AuthShell>
    ) : (
      <AuthShell>
        <AuthError>{t.checkFailed}</AuthError>
        <Button variant="secondary" onClick={() => void invite.refetch()}>
          {t.retry}
        </Button>
      </AuthShell>
    );
  }
  return (
    <AuthShell prompt={t.prompt}>
      <InviteForm token={token} emailHint={invite.data.emailHint} initial={initial} />
    </AuthShell>
  );
}
