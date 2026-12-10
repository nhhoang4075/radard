export const queryKeys = {
  me: ["me"] as const,
  providers: ["providers"] as const,
  feed: (date: string | undefined) => ["feed", date ?? "latest"] as const,
  feedDates: ["feed-dates"] as const,
  event: (id: number) => ["event", id] as const,
  forMe: (id: number) => ["for-me", id] as const,
  chatThreads: ["chat-threads"] as const,
  chatThread: (id: string) => ["chat-thread", id] as const,
  chatUsage: ["chat-usage"] as const,
  entities: (q: string, type: string | null) => ["entities", q, type ?? "all"] as const,
  entity: (id: number) => ["entity", id] as const,
  entityMap: ["entity-map"] as const,
};
