/** Set a new password from a one-time reset link. There is no address field: the token names the account. */
import { type FormEvent, useState } from "react";
import { strings } from "../../lib/strings.vi.ts";
import { Button } from "../../ui/index.ts";
import { authGateway } from "./auth-gateway.ts";
import { AuthError, AuthInput, AuthShell } from "./auth-shell.tsx";
import { isDeadReset, PASSWORD_MAX, resetFormError } from "./auth-text.ts";

const t = strings.reset;

export type ResetStep = "form" | "invalid" | "done";

/** `initial` is only set by the preview. */
export function ResetPage({ token, initial = "form" }: { token: string; initial?: ResetStep }) {
  const [step, setStep] = useState<ResetStep>(initial);
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const problem = resetFormError(password, again);
    setError(problem);
    if (problem) return;
    setBusy(true);
    try {
      await authGateway().resetPassword(token, password);
      setStep("done");
    } catch (err) {
      if (isDeadReset(err)) setStep("invalid");
      else setError(t.failed);
    } finally {
      setBusy(false);
    }
  };
  if (step !== "form") {
    return (
      <AuthShell>
        <p className="auth-note">
          <b>{step === "done" ? t.done : t.invalid}</b>
          {step === "invalid" ? (
            <>
              <br />
              {t.invalidHint}
            </>
          ) : null}
        </p>
        <Button onClick={() => authGateway().toLogin()}>{strings.login.signIn}</Button>
      </AuthShell>
    );
  }
  return (
    <AuthShell prompt={t.prompt}>
      <form className="auth-form" onSubmit={(e) => void submit(e)}>
        <AuthInput
          label={t.password}
          help={strings.invite.passwordRule}
          type="password"
          autoComplete="new-password"
          maxLength={PASSWORD_MAX}
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <AuthInput
          label={t.again}
          type="password"
          autoComplete="new-password"
          maxLength={PASSWORD_MAX}
          required
          value={again}
          onChange={(e) => setAgain(e.target.value)}
        />
        {error ? <AuthError>{error}</AuthError> : null}
        <Button type="submit" disabled={busy}>
          {busy ? t.saving : t.submit}
        </Button>
      </form>
    </AuthShell>
  );
}
