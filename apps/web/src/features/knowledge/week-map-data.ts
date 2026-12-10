/** Fake "this week" map for the preview: entities and how often two of them appear in the same story. */
import type { EntityType } from "./types.ts";

export type MapNode = { id: number; name: string; type: EntityType; mentions: number };
export type MapEdge = { a: number; b: number; stories: string[] };

type Row = [string, EntityType, number];
// Each cluster is a week's story; the first member is its hub.
const CLUSTERS: { story: string; rows: Row[] }[] = [
  {
    story: "Lab Alpha phát hành Nova-7B",
    rows: [
      ["Nova-7B", "model", 41],
      ["Lab Alpha", "organization", 28],
      ["Nova-3B", "model", 9],
      ["Base-8B", "model", 7],
      ["Nova-7B-Instruct", "model", 12],
      ["ExtractBench", "benchmark", 14],
      ["Alpha API", "product", 5],
    ],
  },
  {
    story: "Chạy model cục bộ nhanh hơn",
    rows: [
      ["vLLM", "library", 33],
      ["llama.cpp", "library", 26],
      ["Ollama", "library", 19],
      ["Nova-7B-Q4", "model", 11],
      ["Lượng tử hoá 4-bit", "technique", 17],
      ["Sparse attention", "technique", 13],
      ["Speculative decoding", "technique", 8],
    ],
  },
  {
    story: "Agent lập trình và MCP",
    rows: [
      ["MCP", "technique", 37],
      ["ruflo", "library", 10],
      ["OpenTodo", "product", 6],
      ["Lab Beta", "organization", 15],
      ["Beta Code", "product", 12],
      ["Beta-13B", "model", 18],
      ["AgentBench", "benchmark", 7],
    ],
  },
  {
    story: "Tìm kiếm và truy hồi cho RAG",
    rows: [
      ["HNSW", "technique", 16],
      ["pgvector", "library", 9],
      ["Rerank-S", "model", 8],
      ["Lab Gamma", "organization", 10],
      ["RetrievalSet", "dataset", 6],
      ["Embedding-M", "model", 11],
    ],
  },
  {
    story: "Nghiên cứu sinh văn bản song song",
    rows: [
      ["Khuếch tán rời rạc", "technique", 12],
      ["An Trần", "person", 4],
      ["Lab Delta", "organization", 7],
      ["Delta-Diffuse", "model", 9],
      ["TextSet-2", "dataset", 3],
    ],
  },
];

// Links between clusters: [name, name, story]
const BRIDGES: [string, string, string][] = [
  ["Nova-7B", "vLLM", "vLLM hỗ trợ Nova-7B ngay ngày đầu"],
  ["Nova-7B-Q4", "Ollama", "Nova-7B-Q4 lên Ollama"],
  ["Nova-7B", "Beta-13B", "So sánh Nova-7B và Beta-13B"],
  ["Beta-13B", "AgentBench", "Beta-13B dẫn đầu AgentBench"],
  ["Sparse attention", "Nova-7B", "Nova-7B dùng sparse attention"],
  ["MCP", "vLLM", "vLLM thêm máy chủ MCP"],
  ["Embedding-M", "Beta Code", "Beta Code đổi sang Embedding-M"],
  ["Delta-Diffuse", "Speculative decoding", "Hai hướng tăng tốc suy luận"],
];

export function weekMap(): { nodes: MapNode[]; edges: MapEdge[] } {
  const nodes: MapNode[] = [];
  const edges: MapEdge[] = [];
  const id = new Map<string, number>();
  const link = (x: string, y: string, story: string) => {
    const a = id.get(x);
    const b = id.get(y);
    if (a === undefined || b === undefined) return;
    const old = edges.find((e) => (e.a === a && e.b === b) || (e.a === b && e.b === a));
    if (old) old.stories.push(story);
    else edges.push({ a, b, stories: [story] });
  };
  for (const c of CLUSTERS) {
    for (const [name, type, mentions] of c.rows) {
      id.set(name, nodes.length + 1);
      nodes.push({ id: nodes.length + 1, name, type, mentions });
    }
    const names = c.rows.map((r) => r[0]);
    const hub = names[0] ?? "";
    names.slice(1).forEach((n, i) => {
      link(hub, n, c.story);
      const next = names[i + 2];
      if (next && i % 2 === 0) link(n, next, c.story);
    });
  }
  for (const [x, y, story] of BRIDGES) link(x, y, story);
  return { nodes, edges };
}
