/** Fake map with the density of a real week: dense clusters, a few bridges and a few lone entities. */
import type { EntityMap, EntityType, MapEdge, MapNode } from "../../features/knowledge/types.ts";

type Row = [string, EntityType];
const CLUSTERS: Row[][] = [
  [
    ["Nova-7B", "model"],
    ["Lab Alpha", "organization"],
    ["Nova-3B", "model"],
    ["Base-8B", "model"],
    ["ExtractBench", "benchmark"],
    ["Alpha API", "product"],
    ["Nova-7B-Instruct", "model"],
    ["JSON mode", "technique"],
    ["Alpha Cloud", "product"],
  ],
  [
    ["vLLM", "library"],
    ["llama.cpp", "library"],
    ["Ollama", "library"],
    ["Lượng tử hoá 4-bit", "technique"],
    ["Speculative decoding", "technique"],
    ["Sparse attention", "technique"],
    ["Nova-7B-Q4", "model"],
    ["SGLang", "library"],
    ["GPU 24GB", "product"],
  ],
  [
    ["MCP", "technique"],
    ["Lab Beta", "organization"],
    ["Beta Code", "product"],
    ["Beta-13B", "model"],
    ["AgentBench", "benchmark"],
    ["ruflo", "library"],
    ["OpenTodo", "product"],
    ["Agent memory", "technique"],
    ["ToolHub", "product"],
  ],
  [
    ["HNSW", "technique"],
    ["pgvector", "library"],
    ["Rerank-S", "model"],
    ["Lab Gamma", "organization"],
    ["RetrievalSet", "dataset"],
    ["Embedding-M", "model"],
    ["RAG", "technique"],
    ["Qdrant", "library"],
    ["BEIR", "benchmark"],
  ],
  [
    ["Khuếch tán rời rạc", "technique"],
    ["Lab Delta", "organization"],
    ["Delta-Diffuse", "model"],
    ["TextSet-2", "dataset"],
    ["An Trần", "person"],
    ["Looped transformer", "technique"],
    ["Floodgates", "technique"],
    ["GLM-5", "model"],
    ["Nanbeige-3B", "model"],
  ],
  [
    ["Lab Epsilon", "organization"],
    ["Epsilon Vision", "model"],
    ["ImageSet-X", "dataset"],
    ["VisionBench", "benchmark"],
    ["Diffusers", "library"],
    ["Epsilon Studio", "product"],
    ["LoRA", "technique"],
    ["Bình Lê", "person"],
    ["ComfyUI", "library"],
  ],
];
const LONE: Row[] = [
  ["Rust 2.0", "library"],
  ["Mira Chen", "person"],
  ["Lab Zeta", "organization"],
  ["SafetyBench", "benchmark"],
  ["PromptSet", "dataset"],
  ["Zeta Phone", "product"],
];

export function denseMap(): EntityMap {
  let seed = 7;
  const rand = (n: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % n;
  };
  const nodes: MapNode[] = [];
  const groups = CLUSTERS.map((rows) =>
    rows.map(([name, type], i) => {
      const id = nodes.length + 1;
      nodes.push({ id, name, type, mentions: i === 0 ? 38 + rand(12) : 3 + rand(18) });
      return id;
    }),
  );
  for (const [name, type] of LONE)
    nodes.push({ id: nodes.length + 1, name, type, mentions: 1 + rand(5) });

  const edges: MapEdge[] = [];
  const seen = new Set<string>();
  const link = (a: number, b: number, weight: number) => {
    const key = a < b ? `${a}-${b}` : `${b}-${a}`;
    if (a === b || seen.has(key)) return;
    seen.add(key);
    const x = nodes[a - 1]?.name;
    const y = nodes[b - 1]?.name;
    edges.push({
      a,
      b,
      stories: Array.from({ length: weight }, (_, i) => `Tin ${i + 1}: ${x} và ${y}`),
    });
  };
  for (const g of groups) {
    const hub = g[0] as number;
    for (const id of g.slice(1)) link(hub, id, 2 + rand(6));
    for (let n = 0; n < 24; n++)
      link(g[rand(g.length)] as number, g[rand(g.length)] as number, 1 + rand(2));
  }
  while (edges.length < 200) {
    const g = groups[rand(groups.length)] as number[];
    const h = groups[rand(groups.length)] as number[];
    link(g[rand(3)] as number, h[rand(3)] as number, 1);
  }
  return { nodes, edges };
}
