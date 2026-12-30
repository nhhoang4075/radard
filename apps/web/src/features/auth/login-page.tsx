import { useQuery } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { strings } from "../../lib/strings.vi.ts";
import { Button } from "../../ui/index.ts";
import { authGateway } from "./auth-gateway.ts";
import { AuthError, AuthInput, AuthShell } from "./auth-shell.tsx";
import { signInErrorText } from "./auth-text.ts";
import { GitHubMark } from "./github-mark.tsx";
import { providersQuery } from "./use-session.ts";

const t = strings.login;

function PasswordForm({ initialError }: { initialError?: string | undefined }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(initialError);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await authGateway().signInEmail(email.trim(), password);
      authGateway().enter();
    } catch (err) {
      setError(signInErrorText(err));
      setBusy(false);
    }
  };
  return (
    <form className="auth-form" onSubmit={(e) => void submit(e)}>
      <AuthInput
        label={t.email}
        type="email"
        autoComplete="username"
        required
        value={email}
        onChange={(e) => setEmail(e.target.value)}
      />
      <AuthInput
        label={t.password}
        type="password"
        autoComplete="current-password"
        required
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />
      {error ? <AuthError>{error}</AuthError> : null}
      <Button type="submit" disabled={busy}>
        {busy ? t.signingIn : t.signIn}
      </Button>
    </form>
  );
}

/** `error` is the `?error=` code of a failed provider sign-in. `formError` is only set by the preview. */
export function LoginPage({ error, formError }: { error?: string; formError?: string }) {
  const providers = useQuery(providersQuery);
  const list = providers.data?.providers ?? [];
  return (
    <AuthShell prompt={t.prompt}>
      {error ? <AuthError>{t.errors[error] ?? t.failed}</AuthError> : null}
      {providers.isError ? <AuthError>{t.unavailable}</AuthError> : null}
      {list.map((id) => (
        <Button
          key={id}
          variant="secondary"
          icon={id === "github" ? <GitHubMark /> : null}
          onClick={() => void authGateway().signInSocial(id)}
        >
          {t.with(strings.providerNames[id] ?? id)}
        </Button>
      ))}
      {list.length > 0 ? <div className="auth-or">{t.or}</div> : null}
      <PasswordForm initialError={formError} />
    </AuthShell>
  );
}
