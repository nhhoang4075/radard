import { describe, expect, test } from "bun:test";
import { initialChecked, topicChanges, topicGroups } from "../src/features/profile/topic-choice.ts";
import type { Suggestions, Topic } from "../src/features/profile/types.ts";

const topics: Topic[] = [
  { key: "l:1", label: "A", chosen: true },
  { key: "l:2", label: "B", chosen: false },
];
const suggestions: Suggestions = {
  suggestionId: "s1",
  topics: [{ key: "l:2", label: "B", tier: "preselect", checked: true }],
  newTopics: [{ key: "n:0", label: "C", why: "because" }],
};

describe("topic choice", () => {
  test("sends nothing when nothing changed", () => {
    expect(topicChanges(topics, initialChecked(topics, null), null, [])).toBeNull();
  });
  test("sends only the differences, with the suggestion id when a new topic is added", () => {
    const checked = new Set(["l:2", "n:0"]);
    expect(topicChanges(topics, checked, suggestions, [])).toEqual({
      on: ["l:2"],
      off: ["l:1"],
      suggestionId: "s1",
      add: ["n:0"],
    });
  });
  test("keeps a followed topic visible when the suggestion does not list it", () => {
    const groups = topicGroups(topics, suggestions, []);
    expect(groups.map((g) => g.id)).toEqual(["preselect", "chosen", "new"]);
  });
});
