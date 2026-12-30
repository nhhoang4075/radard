import { ArrowUp, Square } from "lucide-react";
import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from "react";
import { strings } from "../../lib/strings.vi.ts";

const MAX_LENGTH = 4000;

export function Composer({
  initialText = "",
  autoFocus = false,
  busy,
  disabled,
  onSend,
  onStop,
}: {
  initialText?: string;
  /** Focus the field on mount, caret after the prefilled text. */
  autoFocus?: boolean;
  busy: boolean;
  disabled: boolean;
  onSend: (text: string) => void;
  onStop: () => void;
}) {
  const t = strings.chat.composer;
  const [text, setText] = useState(initialText);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = field.current;
    if (!autoFocus || !el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, [autoFocus]);
  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    const v = text.trim();
    if (!v || busy || disabled) return;
    onSend(v);
    setText("");
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter sends; Shift+Enter is a newline. While an input method (Vietnamese Telex/VNI) is composing, Enter commits the word.
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };
  return (
    <form className="ch-composer" onSubmit={submit}>
      <textarea
        ref={field}
        aria-label={t.label}
        placeholder={t.placeholder}
        rows={1}
        maxLength={MAX_LENGTH}
        value={text}
        disabled={disabled}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKeyDown}
      />
      {busy ? (
        <button type="button" className="ch-send" aria-label={t.stop} onClick={onStop}>
          <Square aria-hidden />
        </button>
      ) : (
        <button
          type="submit"
          className="ch-send"
          aria-label={t.send}
          disabled={disabled || text.trim() === ""}
        >
          <ArrowUp aria-hidden />
        </button>
      )}
    </form>
  );
}
