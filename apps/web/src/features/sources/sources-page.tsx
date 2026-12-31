/** "Nguồn": every source with its schedule and health (screen 5), and the panel to add, edit or run one. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PanelRightClose } from "lucide-react";
import { useState } from "react";
import { formatDateTime } from "../../lib/format.ts";
import { queryKeys } from "../../lib/query-keys.ts";
import { useStickyError } from "../../lib/sticky-error.ts";
import { strings } from "../../lib/strings.vi.ts";
import { ShellPanel, useShellPanel } from "../../shell/app-shell.tsx";
import { Badge, Button, IconButton, Skeleton, State, useToast } from "../../ui/index.ts";
import { errorText, kindName, SourceForm } from "./source-form.tsx";
import { ago, cadenceText, notModifiedText, statusOf, summaryOf } from "./source-view.ts";
import { SourcesError, sourcesClient } from "./sources-client.ts";
import type { Source } from "./types.ts";
import "../chat/chat.css";
import "./sources.css";

const t = strings.sources;
/** What the panel shows: one source, its edit form, or the form for a new one. */
type Open = { id: number; edit: boolean } | "new" | null;

function Details({ s, onRun, onEdit }: { s: Source; onRun(): void; onEdit(): void }) {
  const [status, text] = statusOf(s);
  const run = s.lastRun;
  const rows: [string, string | number | null | undefined][] = [
    [t.fields.kind, kindName(s.kind)],
    [t.fields.cadence, cadenceText(s.cadence)],
    [t.columns.lastRun, run ? formatDateTime(run.startedAt) : t.status.never],
    [t.detail.fetched, run?.nFetched],
    [t.detail.fresh, run?.nNew],
    [t.columns.new24h, s.new24h],
    [t.detail.lastNew, s.lastNewAt ? formatDateTime(s.lastNewAt) : null],
  ];
  return (
    <>
      <h2>{s.name}</h2>
      <Badge status={status}>{text}</Badge>
      <dl className="src-rows">
        {rows.map(([label, value]) =>
          value === null || value === undefined ? null : (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ),
        )}
      </dl>
      {run?.error ? <p className="src-error">{run.error}</p> : null}
      {run?.note ? <p className="src-note">{run.note}</p> : null}
      <div className="src-actions">
        <Button onClick={onRun}>{t.run}</Button>
        <Button variant="secondary" onClick={onEdit}>
          {t.edit}
        </Button>
      </div>
    </>
  );
}

const lastRunText = (s: Source): string => {
  if (!s.lastRun) return "—";
  return s.lastRun.status === "running" ? t.running : ago(s.lastRun.startedAt);
};

function Row({
  s,
  current,
  busy,
  onOpen,
  onRun,
  onToggle,
}: {
  s: Source;
  current: boolean;
  busy: boolean;
  onOpen(): void;
  onRun(): void;
  onToggle(): void;
}) {
  const [status, text] = statusOf(s);
  const trouble = s.status === "error" || s.status === "silent";
  return (
    <tr data-current={current || undefined}>
      <th scope="row">
        <button type="button" onClick={onOpen}>
          {s.name}
        </button>
      </th>
      <td>{s.kind}</td>
      <td>{cadenceText(s.cadence)}</td>
      <td>{lastRunText(s)}</td>
      <td className="src-num">{s.new24h}</td>
      <td className="src-num">{notModifiedText(s)}</td>
      <td>
        <Badge status={status}>{text}</Badge>
      </td>
      <td>
        <input
          type="checkbox"
          role="switch"
          className="src-switch"
          aria-label={t.enable(s.name)}
          aria-checked={s.enabled}
          checked={s.enabled}
          disabled={busy}
          onChange={onToggle}
        />
      </td>
      <td>
        <Button variant="ghost" onClick={trouble ? onOpen : onRun}>
          {trouble ? t.view : t.run}
        </Button>
      </td>
    </tr>
  );
}

function SourcePanel({
  open,
  current,
  kinds,
  show,
  reload,
  onRun,
}: {
  open: Open;
  current: Source | undefined;
  kinds: string[];
  show(next: Open): void;
  reload(): void;
  onRun(s: Source): void;
}) {
  const editing = open === "new" || (typeof open === "object" && !!open?.edit);
  const back = (): Open => (current ? { id: current.id, edit: false } : null);
  let body = current ? (
    <Details
      s={current}
      onRun={() => onRun(current)}
      onEdit={() => show({ id: current.id, edit: true })}
    />
  ) : null;
  if (editing && (open === "new" || current)) {
    body = (
      <SourceForm
        key={current?.id ?? "new"}
        {...(current ? { source: current } : {})}
        kinds={kinds}
        onSaved={(s) => {
          reload();
          show({ id: s.id, edit: false });
        }}
        onCancel={() => show(back())}
      />
    );
  }
  return (
    <ShellPanel>
      <section className="ch-panel" aria-label={t.panel} data-hidden={body ? undefined : ""}>
        <header>
          <span className="rd-label">{open === "new" ? t.add : t.panel}</span>
          <span className="ch-panel-close">
            <IconButton quiet label={strings.shell.close} onClick={() => show(null)}>
              <PanelRightClose aria-hidden />
            </IconButton>
          </span>
        </header>
        {body}
      </section>
    </ShellPanel>
  );
}

export function SourcesPage() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const panel = useShellPanel();
  const [open, setOpen] = useState<Open>(null);
  const q = useQuery({
    queryKey: queryKeys.sources,
    queryFn: () => sourcesClient().list(),
    retry: false,
    refetchInterval: 15_000,
  });
  // The poll refetches a query that may hold only an error: keep that error instead of flashing the skeleton.
  const shown = useStickyError("sources", q.status, q.error);
  const reload = () => void queryClient.invalidateQueries({ queryKey: queryKeys.sources });
  const run = useMutation({
    mutationFn: (s: Source) => sourcesClient().run(s.id),
    onSuccess: (_r, s) => {
      toast(t.queued(s.name));
      reload();
    },
    onError: (e) => toast(errorText(e)),
  });
  const toggle = useMutation({
    mutationFn: (s: Source) => sourcesClient().update(s.id, { enabled: !s.enabled }),
    onSuccess: reload,
    onError: (e) => toast(errorText(e)),
  });
  const show = (next: Open) => {
    setOpen(next);
    panel.setOpen(next !== null);
  };

  if (shown.isPending) {
    return (
      <div className="src-page" aria-busy="true">
        <Skeleton height="260px" />
      </div>
    );
  }
  if (shown.isError || !q.data) {
    const forbidden = shown.error instanceof SourcesError && shown.error.status === 403;
    return (
      <div className="src-page">
        <State title={forbidden ? t.forbidden : t.error}>
          {forbidden ? null : <Button onClick={() => void q.refetch()}>{t.retry}</Button>}
        </State>
      </div>
    );
  }
  const { sources, kinds } = q.data;
  const sum = summaryOf(sources);
  const current =
    typeof open === "object" && open ? sources.find((s) => s.id === open.id) : undefined;

  return (
    <div className="src-page">
      <div className="src-bar">
        <span>{t.summary(sum.total, sum.healthy, sum.warnings)}</span>
        <Button variant="secondary" onClick={() => show("new")}>
          {t.add}
        </Button>
      </div>
      <div className="src-table">
        <table>
          <thead>
            <tr>
              {Object.values(t.columns).map((c) => (
                <th key={c} scope="col">
                  {c}
                </th>
              ))}
              <th scope="col" aria-label={t.actions} />
            </tr>
          </thead>
          <tbody>
            {sources.map((s) => (
              <Row
                key={s.id}
                s={s}
                current={current?.id === s.id}
                busy={toggle.isPending}
                onOpen={() => show({ id: s.id, edit: false })}
                onRun={() => run.mutate(s)}
                onToggle={() => toggle.mutate(s)}
              />
            ))}
          </tbody>
        </table>
      </div>
      <SourcePanel
        open={open}
        current={current}
        kinds={kinds}
        show={show}
        reload={reload}
        onRun={(x) => run.mutate(x)}
      />
    </div>
  );
}
