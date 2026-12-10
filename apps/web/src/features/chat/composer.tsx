import { ArrowUp, Square } from "lucide-react";
import { type FormEvent, type KeyboardEvent, useState } from "react";
import { strings } from "../../lib/strings.vi.ts";
import { Button, Textarea } from "../../ui/index.ts";

const MAX_LENGTH = 4000;

export function Composer({
  busy,
  disabled,
  onSend,
  onStop,
}: {
  busy: boolean;
  disabled: boolean;
  onSend: (text: string) => void;
  onStop: () => void;
}) {
  const t = strings.chat.composer;
  const [text, setText] = useState("");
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
      <Textarea
        aria-label={t.label}
        placeholder={t.placeholder}
        rows={2}
        maxLength={MAX_LENGTH}
        value={text}
        disabled={disabled}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKeyDown}
      />
      <div className="ch-composer-foot">
        <span>{t.hint}</span>
        {busy ? (
          <Button variant="secondary" size="sm" onClick={onStop}>
            <Square aria-hidden />
            {t.stop}
          </Button>
        ) : (
          <Button size="sm" type="submit" disabled={disabled || text.trim() === ""}>
            <ArrowUp aria-hidden />
            {t.send}
          </Button>
        )}
      </div>
    </form>
  );
}
