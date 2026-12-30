import type { InputHTMLAttributes, ReactNode } from "react";
import "./field.css";

/** Single-line input. `icon` comes first (e.g. a magnifier); `trailing` is a small control at the right, inside the box. */
export function Field({
  icon,
  trailing,
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & { icon?: ReactNode; trailing?: ReactNode }) {
  return (
    <span className="rd-field">
      {icon}
      <input {...rest} />
      {trailing}
    </span>
  );
}

export function FieldHelp({ children, aside }: { children?: ReactNode; aside?: ReactNode }) {
  return (
    <div className="rd-field-help">
      <span>{children}</span>
      {aside ? <span>{aside}</span> : null}
    </div>
  );
}
