import type { ReactNode } from "react";
import "./state.css";

/**
 * A fuller empty state than `State`: optional icon, title, explanation, an optional calm progress bar and an action.
 * `busy` marks a wait that ends by itself (announced politely, bar animates); without it the bar is not drawn.
 */
export function StatePanel({
  icon,
  title,
  children,
  action,
  busy,
  busyLabel,
}: {
  icon?: ReactNode;
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  busy?: boolean;
  busyLabel?: string;
}) {
  return (
    <section className="rd-state-panel" aria-busy={busy || undefined}>
      {icon ? (
        <span className="rd-state-panel__icon" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <h2>{title}</h2>
      {children ? <p>{children}</p> : null}
      {busy ? (
        <div
          className="rd-state-panel__bar"
          role="progressbar"
          aria-label={busyLabel}
          aria-valuetext={busyLabel}
        >
          <i />
        </div>
      ) : null}
      {action ? <div className="rd-state-panel__action">{action}</div> : null}
    </section>
  );
}
