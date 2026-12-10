/** Fake profile for /_design/profile. */
import { type ProfileClient, ProfileError } from "./profile-client.ts";
import type { Profile, Topic } from "./types.ts";

const wait = () => new Promise((r) => setTimeout(r, 400));
const topic = (id: number, label: string, chosen: boolean): Topic => ({
  key: `l:${id}`,
  label,
  chosen,
});

export function fixtureProfileClient(): ProfileClient {
  const profile: Profile = {
    description:
      "Mình là kỹ sư phần mềm AI, làm hệ thống tích hợp LLM và agent bằng Python, TypeScript, Postgres; thích học thêm thuật toán và ML như xếp hạng, truy hồi, gom cụm.",
    promptContext:
      "AI software engineer building LLM and agent systems in Python, TypeScript and Postgres; interested in ranking, retrieval and clustering.",
    topics: [
      topic(1, "Model AI", true),
      topic(2, "Lập trình với AI", true),
      topic(3, "Xây ứng dụng LLM", true),
      topic(4, "Agent AI", true),
      topic(5, "Hạ tầng AI", false),
      topic(6, "Truy hồi và xếp hạng", false),
      topic(7, "Cơ sở dữ liệu vector", false),
    ],
    channels: [{ channel: "telegram", connected: true, enabled: true }],
    digest: { hourVn: 7, maxItems: 7 },
    taste: {
      text: "Bạn chấm tin giúp một kỹ sư AI/ML người Việt, đúng theo gu đọc của họ.\n\nRẤT THÍCH (điểm 5, hoặc 4 nếu chỉ khớp một phần)\n1. Nguyên lý, cơ chế, lập luận khoa học mới.",
      instruction: "Trả về DUY NHẤT một đối tượng JSON, không thêm chữ nào khác.",
      textChars: 1800,
      maxChars: 8000,
    },
  };
  return {
    get: async () => {
      await wait();
      return structuredClone(profile);
    },
    saveDescription: async (description) => {
      await wait();
      profile.description = description;
      return { description, promptContext: profile.promptContext, rewritten: true };
    },
    saveTaste: async (text) => {
      await wait();
      if (profile.taste) profile.taste.text = text;
      return { text };
    },
    suggest: async () => {
      await wait();
      return {
        suggestionId: "fixture",
        topics: profile.topics.slice(0, 6).map((t, i) => ({
          key: t.key,
          label: t.label,
          tier: t.chosen ? "followed" : i < 5 ? "preselect" : "maybe",
          checked: t.chosen || i < 5,
        })),
        newTopics: [
          {
            key: "n:0",
            label: "Ngôn ngữ, runtime và cơ sở dữ liệu",
            why: "Bạn làm hằng ngày với Python, TypeScript và Postgres; chưa có chủ đề nào theo dõi chính các công cụ này.",
          },
        ],
      };
    },
    draft: async (label, description) => {
      await wait();
      if (profile.topics.some((t) => t.label === label))
        throw new ProfileError(409, "duplicate_topic");
      return { draftId: `draft-${label}`, label, description, embedText: description };
    },
    saveTopics: async (body) => {
      await wait();
      for (const t of profile.topics) {
        if (body.on.includes(t.key)) t.chosen = true;
        if (body.off.includes(t.key)) t.chosen = false;
      }
      return {
        followed: profile.topics.filter((t) => t.chosen).length,
        topics: structuredClone(profile.topics),
      };
    },
  };
}
