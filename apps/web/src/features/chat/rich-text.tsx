import type { ReactNode } from "react";
import { type Block, type Inline, parseBlocks } from "../../lib/chat-text.ts";
import { keyed } from "../../lib/keyed.ts";
import { strings } from "../../lib/strings.vi.ts";

function Inlines({
  items,
  onCite,
}: {
  items: Inline[];
  onCite: (eventId: number) => void;
}): ReactNode {
  return keyed(items).map(({ x, k }) => {
    switch (x.kind) {
      case "text":
        return x.text;
      case "bold":
        return <strong key={k}>{x.text}</strong>;
      case "code":
        return <code key={k}>{x.text}</code>;
      case "cite":
        return (
          <button
            key={k}
            type="button"
            className="ch-cite"
            aria-label={strings.chat.cite(x.eventId)}
            onClick={() => onCite(x.eventId)}
          >
            E{x.eventId}
          </button>
        );
      default:
        return null;
    }
  });
}

function BlockView({ b, onCite }: { b: Block; onCite: (eventId: number) => void }) {
  switch (b.kind) {
    case "p":
      return (
        <p>
          <Inlines items={b.inline} onCite={onCite} />
        </p>
      );
    case "h":
      return (
        <p className="ch-h">
          <Inlines items={b.inline} onCite={onCite} />
        </p>
      );
    case "pre":
      return <pre>{b.text}</pre>;
    case "ul":
    case "ol": {
      const List = b.kind;
      return (
        <List>
          {keyed(b.items).map(({ x, k }) => (
            <li key={k}>
              <Inlines items={x} onCite={onCite} />
            </li>
          ))}
        </List>
      );
    }
  }
}

/** Model text as React nodes: no raw HTML, no images, no outside links; `[E123]` becomes a button. */
export function RichText({ text, onCite }: { text: string; onCite: (eventId: number) => void }) {
  return (
    <div className="ch-rich">
      {keyed(parseBlocks(text)).map(({ x, k }) => (
        <BlockView key={k} b={x} onCite={onCite} />
      ))}
    </div>
  );
}
