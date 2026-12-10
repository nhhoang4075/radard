/** "Hướng dẫn chấm điểm" (project owner only): the editable rubric behind the L score. */
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { strings } from "../../lib/strings.vi.ts";
import { Button, Card, FieldHelp, Textarea } from "../../ui/index.ts";
import { profileClient } from "./profile-client.ts";
import { errorText } from "./profile-errors.ts";
import type { Taste } from "./types.ts";

export function TasteCard({ taste, onSaved }: { taste: Taste; onSaved(): void }) {
  const t = strings.profile.taste;
  const [text, setText] = useState(taste.text);
  const save = useMutation({
    mutationFn: () => profileClient().saveTaste(text.trim()),
    onSuccess: onSaved,
  });
  const changed = text.trim() !== taste.text.trim();
  const note = save.isError ? errorText(save.error) : save.isSuccess && !changed ? t.saved : null;
  return (
    <Card className="pf-card pf-wide">
      <span className="rd-label">{t.label}</span>
      <Textarea
        className="pf-taste"
        aria-label={t.label}
        maxLength={taste.maxChars}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <FieldHelp aside={`${text.length} / ${taste.maxChars}`}>{t.help}</FieldHelp>
      <div className="pf-actions">
        <Button disabled={!text.trim() || !changed || save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? t.saving : t.save}
        </Button>
      </div>
      {note ? (
        <p className="pf-note" role="status">
          {note}
        </p>
      ) : null}
    </Card>
  );
}
