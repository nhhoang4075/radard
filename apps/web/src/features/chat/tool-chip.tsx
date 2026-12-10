import { AlertCircle, Check, ChevronRight, Loader } from "lucide-react";
import { useState } from "react";
import { strings } from "../../lib/strings.vi.ts";
import {
  stringifyForChip,
  summarizeInput,
  type ToolPartView,
  toolName,
  toolStatus,
} from "./chat-parts.ts";

const ICON = { running: Loader, done: Check, error: AlertCircle } as const;

/** One tool call as a chip: name + short input, state icon; click to open parameters and result. */
export function ToolChip({ part }: { part: ToolPartView }) {
  const [open, setOpen] = useState(false);
  const t = strings.chat;
  const status = toolStatus(part.state);
  const name = toolName(part);
  const Icon = ICON[status];
  const summary = summarizeInput(part.input);
  const input = stringifyForChip(part.input);
  const output = stringifyForChip(part.output);
  return (
    <div className="ch-tool" data-status={status} data-open={open ? "" : undefined}>
      <button
        type="button"
        className="ch-tool-head"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon aria-hidden className="ch-tool-state" />
        <span className="ch-tool-name">{t.tools[name] ?? t.toolFallback}</span>
        {summary ? <span className="ch-tool-sum">{summary}</span> : null}
        <span className="rd-sr">{t.toolStatus[status]}</span>
        <ChevronRight aria-hidden className="ch-tool-chev" />
      </button>
      {open ? (
        <div className="ch-tool-body">
          <span className="rd-label">{t.toolInput}</span>
          <pre>{input.text || t.toolPending}</pre>
          {status === "error" ? (
            <>
              <span className="rd-label">{t.toolError}</span>
              <pre>{part.errorText ?? ""}</pre>
            </>
          ) : (
            <>
              <span className="rd-label">{t.toolOutput}</span>
              <pre>
                {output.text || t.toolPending}
                {output.cut ? `\n${t.toolCut}` : ""}
              </pre>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
