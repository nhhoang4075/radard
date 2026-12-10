/** "Chủ đề theo dõi": tick or untick, then save. Suggestions and own topics only create anything on save. */
import { useMutation } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { strings } from "../../lib/strings.vi.ts";
import { Button, Card, CheckCard, Field, Textarea, useToast } from "../../ui/index.ts";
import { profileClient } from "./profile-client.ts";
import { errorText } from "./profile-errors.ts";
import { initialChecked, topicChanges, topicGroups } from "./topic-choice.ts";
import type { Draft, Profile, Suggestions } from "./types.ts";

function OwnTopic({ onDraft }: { onDraft(d: Draft): void }) {
  const t = strings.profile.topics;
  const [label, setLabel] = useState("");
  const [description, setDescription] = useState("");
  const draft = useMutation({
    mutationFn: () => profileClient().draft(label.trim(), description.trim()),
    onSuccess: (d) => {
      onDraft(d);
      setLabel("");
      setDescription("");
    },
  });
  return (
    <form
      className="pf-own"
      onSubmit={(e) => {
        e.preventDefault();
        draft.mutate();
      }}
    >
      <Field
        aria-label={t.ownName}
        placeholder={t.ownName}
        maxLength={60}
        value={label}
        onChange={(e) => setLabel(e.target.value)}
      />
      <Textarea
        aria-label={t.ownAbout}
        placeholder={t.ownAbout}
        maxLength={1000}
        value={description}
        onChange={(e) => setDescription(e.target.value)}
      />
      <div className="pf-actions">
        <Button
          type="submit"
          variant="secondary"
          disabled={!label.trim() || !description.trim() || draft.isPending}
        >
          {draft.isPending ? t.drafting : t.ownAdd}
        </Button>
        {draft.isError ? <span className="pf-note">{errorText(draft.error)}</span> : null}
      </div>
    </form>
  );
}

export function TopicsCard({
  profile,
  suggestions,
  suggesting,
  suggestError,
  onSaved,
}: {
  profile: Profile;
  suggestions: Suggestions | null;
  suggesting: boolean;
  suggestError: Error | null;
  onSaved(): void;
}) {
  const t = strings.profile.topics;
  const toast = useToast();
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [own, setOwn] = useState(false);
  const [checked, setChecked] = useState(() => initialChecked(profile.topics, suggestions));
  // A new suggestion ticks what it proposes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new suggestion resets the ticks, not a refetch.
  useEffect(() => {
    if (suggestions) setChecked(initialChecked(profile.topics, suggestions));
  }, [suggestions]);

  const changes = topicChanges(profile.topics, checked, suggestions, drafts);
  const save = useMutation({
    mutationFn: async () => (changes ? profileClient().saveTopics(changes) : null),
    onSuccess: (result) => {
      if (!result) return;
      setDrafts([]);
      setChecked(initialChecked(result.topics, null));
      toast(t.saved(result.followed));
      onSaved();
    },
  });
  const toggle = (key: string) =>
    setChecked((current) => {
      const next = new Set(current);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  return (
    <Card className="pf-card pf-wide">
      <span className="rd-label">{t.label}</span>
      <h2>{t.title}</h2>
      {suggesting ? (
        <p className="pf-note" role="status">
          {t.suggesting}
        </p>
      ) : null}
      {suggestError ? (
        <p className="pf-note" role="alert">
          {errorText(suggestError)}
        </p>
      ) : null}
      {topicGroups(profile.topics, suggestions, drafts).map((g) => (
        <section key={g.id} className="pf-group">
          <span className="rd-label">{t.groups[g.id]}</span>
          <div>
            {g.items.map((item) => (
              <CheckCard
                key={item.key}
                dashed={item.fresh}
                checked={checked.has(item.key)}
                onChange={() => toggle(item.key)}
                label={
                  <>
                    {item.label}
                    {item.note ? <small>{item.note}</small> : null}
                  </>
                }
              />
            ))}
          </div>
        </section>
      ))}
      <div className="pf-actions">
        <Button disabled={!changes || save.isPending} onClick={() => save.mutate()}>
          {t.save(checked.size)}
        </Button>
        <Button variant="ghost" aria-expanded={own} onClick={() => setOwn((v) => !v)}>
          {t.ownOpen}
        </Button>
      </div>
      {save.isError ? (
        <p className="pf-note" role="alert">
          {errorText(save.error)}
        </p>
      ) : null}
      {own ? (
        <OwnTopic
          onDraft={(d) => {
            setDrafts((list) => [...list.filter((x) => x.draftId !== d.draftId), d]);
            setChecked((c) => new Set(c).add(d.draftId));
          }}
        />
      ) : null}
    </Card>
  );
}
