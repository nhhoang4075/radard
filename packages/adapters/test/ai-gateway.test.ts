import { describe, expect, test } from "bun:test";
import type { UsageEvent } from "@radard/core";
import { MockLanguageModelV4 } from "ai/test";
import { gatewayLlm, rateLimitWait, reportedCost } from "../src/ai-gateway.ts";

describe("rateLimitWait", () => {
  test("đọc thời gian chờ từ lỗi rate limit thật của Gateway (06/10/2026)", () => {
    const err = new Error(
      "Rate limit exceeded for alibaba/qwen3-embedding-0.6b for provider deepinfra: this team's limit of 5 requests per minute (across all regions) was reached. Retry after 60s.",
    );
    err.name = "GatewayRateLimitError";
    expect(rateLimitWait(err)).toBe(60);
  });

  test("lỗi rate limit không ghi thời gian thì chờ 60 giây", () => {
    const err = new Error("Rate limit exceeded");
    expect(rateLimitWait(err)).toBe(60);
  });

  test("lỗi khác không phải rate limit", () => {
    expect(rateLimitWait(new Error("Free tier users do not have access to this model"))).toBeNull();
  });
});

describe("reportedCost", () => {
  test("đọc chi phí và generationId Gateway báo (mẫu thật 11/10/2026)", () => {
    const meta = { gateway: { cost: "0.0000036", generationId: "gen_01M4N1YJXDTXQCZJGQ6XHNZET2" } };
    expect(reportedCost(meta)).toEqual({
      cost: 0.0000036,
      generationId: "gen_01M4N1YJXDTXQCZJGQ6XHNZET2",
    });
  });
  test("không có thông tin chi phí thì trả null để dùng giá ước tính", () => {
    expect(reportedCost(undefined)).toBeNull();
    expect(reportedCost({ gateway: {} })).toBeNull();
    expect(reportedCost({ gateway: { cost: "abc" } })).toBeNull();
  });
});

describe("gatewayLlm: tuỳ chọn tắt thinking và nhiệt độ", () => {
  function mock() {
    return new MockLanguageModelV4({
      provider: "gateway",
      modelId: "anthropic/claude-haiku-5.5",
      doGenerate: async () => ({
        content: [{ type: "text", text: '{"score": 4}' }],
        finishReason: { unified: "stop", raw: "stop" },
        usage: {
          inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 5, text: 5, reasoning: 0 },
        },
        warnings: [],
        providerMetadata: { gateway: { cost: "0.0001" } },
      }),
    });
  }

  test("thinking: false và temperature được chuyển xuống model; usage báo qua onUsage", async () => {
    const model = mock();
    const events: UsageEvent[] = [];
    const llm = gatewayLlm({
      model,
      sink: async (e) => {
        events.push(e);
      },
    });
    let usage: unknown;
    const text = await llm.generateText({
      task: "taste_score",
      system: "s",
      prompt: "p",
      maxOutputTokens: 800,
      thinking: false,
      temperature: 0,
      onUsage: (u) => {
        usage = u;
      },
    });
    expect(text).toBe('{"score": 4}');
    const call = model.doGenerateCalls[0];
    expect(call?.providerOptions).toEqual({ anthropic: { thinking: { type: "disabled" } } });
    expect(call?.temperature).toBe(0);
    expect(call?.maxOutputTokens).toBe(800);
    expect(usage).toEqual({ inputTokens: 10, outputTokens: 5, costUsd: 0.0001 });
    expect(events[0]?.task).toBe("taste_score");
  });

  test("không yêu cầu thì không thêm providerOptions và temperature", async () => {
    const model = mock();
    const llm = gatewayLlm({ model, sink: async () => {} });
    await llm.generateText({ task: "digest", prompt: "p", maxOutputTokens: 100 });
    const call = model.doGenerateCalls[0];
    expect(call?.providerOptions).toBeUndefined();
    expect(call?.temperature).toBeUndefined();
  });
});
