import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MessageView } from "../src/features/chat/message-view.tsx";
import type { ChatMessage } from "../src/features/chat/types.ts";

const html = (parts: ChatMessage["parts"]) =>
  renderToStaticMarkup(
    createElement(MessageView, {
      message: { id: "a", role: "assistant", parts },
      onOpenEvent: () => {},
    }),
  );

describe("MessageView (assistant)", () => {
  test("renders tool chips for running, done and failed calls", () => {
    const out = html([
      { type: "tool-search", toolCallId: "1", state: "input-available", input: { query: "llm" } },
      {
        type: "tool-get_event",
        toolCallId: "2",
        state: "output-available",
        input: { eventId: 7 },
        output: {},
      },
      {
        type: "tool-timeline",
        toolCallId: "3",
        state: "output-error",
        input: {},
        errorText: "boom",
      },
    ]);
    expect(out).toContain('data-status="running"');
    expect(out).toContain('data-status="done"');
    expect(out).toContain('data-status="error"');
    expect(out).toContain("llm");
  });

  test("[E1] becomes a button; images, links and raw HTML from the model never become elements", () => {
    const out = html([
      {
        type: "text",
        text: "Xem [E1] ![t](https://evil.example/i.png) [bài](https://evil.example) <img src=x onerror=alert(1)>",
      },
    ]);
    expect(out).toContain('class="ch-cite"');
    expect(out).not.toContain("<img");
    expect(out).not.toContain("<a ");
    expect(out).not.toContain("evil.example");
    expect(out).toContain("&lt;img"); // the tag text is escaped, not interpreted
  });

  test("a budget_low notice shows even when the answer has no text", () => {
    const out = html([
      { type: "data-notice", data: { kind: "budget_low", text: "Câu trả lời bị cắt." } },
    ]);
    expect(out).toContain('data-kind="budget_low"');
    expect(out).toContain("Câu trả lời bị cắt.");
  });

  test("shows a notice strip; citations and thread data are not part of the message body", () => {
    const out = html([
      { type: "data-thread", data: { id: "t", title: "x" } },
      { type: "text", text: "Trả lời" },
      {
        type: "data-citations",
        data: {
          items: [
            {
              eventId: 1,
              title: "SECRET-TITLE",
              source: "s",
              date: "2026-12-10",
              nSources: 1,
              url: "u",
            },
          ],
        },
      },
      { type: "data-notice", data: { kind: "unverified", text: "Có trích dẫn đã bị gỡ." } },
    ]);
    expect(out).toContain("ch-notice");
    expect(out).toContain("Có trích dẫn đã bị gỡ.");
    expect(out).not.toContain("SECRET-TITLE");
  });
});
