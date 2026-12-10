/** "Về bạn": the description, and the English version radard uses. */
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { strings } from "../../lib/strings.vi.ts";
import { Button, Card, FieldHelp, Textarea } from "../../ui/index.ts";
import { profileClient } from "./profile-client.ts";
import { errorText } from "./profile-errors.ts";
import type { Profile } from "./types.ts";

const MAX = 4000;

export function AboutCard({ profile, onSaved }: { profile: Profile; onSaved(): void }) {
  const t = strings.profile.about;
  const [text, setText] = useState(profile.description ?? "");
  const [english, setEnglish] = useState(false);
  const save = useMutation({
    mutationFn: () => profileClient().saveDescription(text.trim()),
    onSuccess: onSaved,
  });
  const note = save.isError
    ? errorText(save.error)
    : save.data
      ? save.data.rewritten
        ? t.saved
        : t.notRewritten[save.data.reason ?? "unavailable"]
      : null;
  return (
    <Card className="pf-card">
      <span className="rd-label">{t.label}</span>
      <h2>{t.title}</h2>
      <Textarea
        aria-label={t.title}
        maxLength={MAX}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <FieldHelp aside={`${text.length} / ${MAX}`}>{t.help}</FieldHelp>
      <div className="pf-actions">
        <Button disabled={!text.trim() || save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? t.saving : t.save}
        </Button>
        {profile.promptContext ? (
          <Button variant="ghost" aria-expanded={english} onClick={() => setEnglish((v) => !v)}>
            {english ? t.hideEnglish : t.showEnglish}
          </Button>
        ) : null}
      </div>
      {note ? (
        <p className="pf-note" role="status">
          {note}
        </p>
      ) : null}
      {english ? (
        <p className="pf-english" lang="en">
          {profile.promptContext}
        </p>
      ) : null}
    </Card>
  );
}
