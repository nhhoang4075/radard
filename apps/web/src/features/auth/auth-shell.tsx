/** Frame shared by the sign-in and invite pages, and the labelled inputs they use. */
import { Eye, EyeOff } from "lucide-react";
import { type InputHTMLAttributes, type ReactNode, useId, useState } from "react";
import { strings } from "../../lib/strings.vi.ts";
import { Field, IconButton } from "../../ui/index.ts";
import { Logo } from "../../ui/logo/index.ts";
import "./auth.css";

export function AuthShell({ prompt, children }: { prompt?: string; children: ReactNode }) {
  return (
    <main className="auth-page">
      <div className="auth-card">
        <header className="auth-head">
          <Logo size={44} />
          <h1>{strings.appName}</h1>
          {prompt ? <p>{prompt}</p> : null}
        </header>
        {children}
      </div>
    </main>
  );
}

export function AuthError({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="auth-error">
      {children}
    </p>
  );
}

type InputProps = InputHTMLAttributes<HTMLInputElement> & { label: string; help?: string };

export function AuthInput({ label, help, type, ...rest }: InputProps) {
  const id = useId();
  const [shown, setShown] = useState(false);
  const secret = type === "password";
  return (
    <div className="auth-input">
      <label htmlFor={id}>{label}</label>
      <Field
        {...rest}
        id={id}
        type={secret && shown ? "text" : type}
        trailing={
          secret ? (
            <IconButton
              quiet
              label={shown ? strings.login.hidePassword : strings.login.showPassword}
              onClick={() => setShown((v) => !v)}
            >
              {shown ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
            </IconButton>
          ) : null
        }
      />
      {help ? <small>{help}</small> : null}
    </div>
  );
}
