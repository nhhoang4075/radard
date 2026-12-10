/** Which topics are shown in which group, and what "Lưu" sends. Pure, so it can be tested without a browser. */
import type { Draft, SaveTopics, Suggestions, Tier, Topic } from "./types.ts";

export type Choice = { key: string; label: string; note?: string; fresh?: boolean };
export type Group = { id: Tier | "chosen" | "other" | "new"; items: Choice[] };

export function topicGroups(
  topics: readonly Topic[],
  suggestions: Suggestions | null,
  drafts: readonly Draft[],
): Group[] {
  const fresh: Choice[] = [
    ...(suggestions?.newTopics ?? []).map((t) => ({
      key: t.key,
      label: t.label,
      note: t.why,
      fresh: true,
    })),
    ...drafts.map((d) => ({ key: d.draftId, label: d.label, note: d.description, fresh: true })),
  ];
  const listed = suggestions
    ? (["preselect", "maybe", "followed"] as const).map((tier) => ({
        id: tier,
        items: suggestions.topics.filter((t) => t.tier === tier),
      }))
    : [
        { id: "chosen" as const, items: topics.filter((t) => t.chosen) },
        { id: "other" as const, items: topics.filter((t) => !t.chosen) },
      ];
  // A followed topic the suggestion does not mention stays visible.
  const shown = new Set(listed.flatMap((g) => g.items.map((i) => i.key)));
  const rest = suggestions ? topics.filter((t) => t.chosen && !shown.has(t.key)) : [];
  return [
    ...listed,
    { id: "chosen" as const, items: rest },
    { id: "new" as const, items: fresh },
  ].filter((g) => g.items.length > 0);
}

/** What is ticked before the user touches anything. */
export function initialChecked(
  topics: readonly Topic[],
  suggestions: Suggestions | null,
): Set<string> {
  const checked = new Set(topics.filter((t) => t.chosen).map((t) => t.key));
  for (const t of suggestions?.topics ?? []) {
    if (t.checked) checked.add(t.key);
    else checked.delete(t.key);
  }
  return checked;
}

/** Only the differences are sent; keys not mentioned stay as they are. `null` when there is nothing to save. */
export function topicChanges(
  topics: readonly Topic[],
  checked: ReadonlySet<string>,
  suggestions: Suggestions | null,
  drafts: readonly Draft[],
): SaveTopics | null {
  const on = topics.filter((t) => !t.chosen && checked.has(t.key)).map((t) => t.key);
  const off = topics.filter((t) => t.chosen && !checked.has(t.key)).map((t) => t.key);
  const add = (suggestions?.newTopics ?? []).filter((t) => checked.has(t.key)).map((t) => t.key);
  const made = drafts.filter((d) => checked.has(d.draftId)).map((d) => d.draftId);
  if (!on.length && !off.length && !add.length && !made.length) return null;
  return {
    on,
    off,
    ...(add.length && suggestions ? { suggestionId: suggestions.suggestionId, add } : {}),
    ...(made.length ? { drafts: made } : {}),
  };
}
