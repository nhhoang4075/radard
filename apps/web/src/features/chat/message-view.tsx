import { Info } from "lucide-react";
import { keyed } from "../../lib/keyed.ts";
import { strings } from "../../lib/strings.vi.ts";
import { isToolPart, type ToolPartView } from "./chat-parts.ts";
import { RichText } from "./rich-text.tsx";
import { ToolChip } from "./tool-chip.tsx";
import type { ChatMessage } from "./types.ts";

type Part = ChatMessage["parts"][number];

/** Consecutive tool parts form one row of chips; text and notices keep their order around them. */
function group(parts: readonly Part[]) {
  const out: ({ kind: "tools"; tools: ToolPartView[] } | { kind: "part"; part: Part })[] = [];
  for (const part of parts) {
    if (isToolPart(part)) {
      const last = out[out.length - 1];
      if (last?.kind === "tools") last.tools.push(part as ToolPartView);
      else out.push({ kind: "tools", tools: [part as ToolPartView] });
    } else out.push({ kind: "part", part });
  }
  return out;
}

export function MessageView({
  message,
  onOpenEvent,
}: {
  message: ChatMessage;
  onOpenEvent: (eventId: number) => void;
}) {
  if (message.role === "user") {
    const text = message.parts.map((p) => (p.type === "text" ? p.text : "")).join("");
    return (
      <div className="ch-msg ch-user">
        <span className="rd-sr">{strings.chat.roles.user}</span>
        <p>{text}</p>
      </div>
    );
  }
  return (
    <div className="ch-msg ch-bot">
      <span className="rd-sr">{strings.chat.roles.assistant}</span>
      {keyed(group(message.parts)).map(({ x: g, k }) => {
        if (g.kind === "tools") {
          return (
            <div key={k} className="ch-tools">
              {g.tools.map((t) => (
                <ToolChip key={t.toolCallId} part={t} />
              ))}
            </div>
          );
        }
        const p = g.part;
        // data-thread and data-citations are shown elsewhere (thread list, right column).
        if (p.type === "text") {
          return p.text ? <RichText key={k} text={p.text} onCite={onOpenEvent} /> : null;
        }
        if (p.type === "data-notice") {
          return (
            <div key={k} className="ch-notice" data-kind={p.data.kind} role="note">
              <Info aria-hidden />
              <span className="rd-sr">{strings.chat.notice}: </span>
              {p.data.text}
            </div>
          );
        }
        return null;
      })}
    </div>
  );
}
