/** Machine-enforced rules for apps/web (docs/cau-truc-web.html section 6). */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const SRC = join(import.meta.dir, "../src");

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
const files = walk(SRC);
const rel = (f: string) => relative(SRC, f);

describe("apps/web", () => {
  test("không import @radard/db hoặc @radard/core (chỉ kiểu qua @radard/daemon/app)", () => {
    for (const f of files.filter((f) => /\.tsx?$/.test(f))) {
      expect([rel(f), /@radard\/(db|core|adapters)/.test(readFileSync(f, "utf8"))]).toEqual([
        rel(f),
        false,
      ]);
    }
  });

  test("mã màu thô (#hex, rgb(, hsl() chỉ nằm trong design/tokens.css", () => {
    for (const f of files.filter((f) => /\.(css|tsx?)$/.test(f) && !f.endsWith("tokens.css"))) {
      if (f.endsWith("routeTree.gen.ts")) continue;
      const src = readFileSync(f, "utf8");
      expect([rel(f), /#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/i.test(src)]).toEqual([rel(f), false]);
    }
  });

  test("chỉ giao diện sáng: không prefers-color-scheme: dark", () => {
    for (const f of files.filter((f) => f.endsWith(".css"))) {
      expect(readFileSync(f, "utf8")).not.toMatch(/prefers-color-scheme:\s*dark/);
    }
  });

  test("ui/, shell/, features/ không đọc token tầng 1 (--rd-gray-*, --rd-blue-*...)", () => {
    const tier1 = /var\(\s*--rd-(gray|green|amber|red|blue|violet|white|ink)-/;
    for (const f of files.filter((f) => /\.(css|tsx?)$/.test(f) && !f.endsWith("tokens.css"))) {
      expect([rel(f), tier1.test(readFileSync(f, "utf8"))]).toEqual([rel(f), false]);
    }
  });

  test("ui/ không biết nghiệp vụ: không import features/, shell/, routes/", () => {
    for (const f of files.filter((f) => rel(f).startsWith("ui/") && /\.tsx?$/.test(f))) {
      expect([
        rel(f),
        /from\s+"\.\.\/\.\.\/(features|shell|routes)\//.test(readFileSync(f, "utf8")),
      ]).toEqual([rel(f), false]);
    }
  });

  test("không đổ bóng và không bóng chữ ngoài tokens.css (phong cách phẳng)", () => {
    for (const f of files.filter((f) => f.endsWith(".css") && !f.endsWith("tokens.css"))) {
      expect([rel(f), /box-shadow\s*:\s*(?!none)/.test(readFileSync(f, "utf8"))]).toEqual([
        rel(f),
        false,
      ]);
    }
  });

  const css = files.filter((f) => f.endsWith(".css"));
  const bare = (f: string) => readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

  test("mọi z-index dùng token --rd-z-*", () => {
    for (const f of css) {
      const values = [...bare(f).matchAll(/z-index\s*:\s*([^;}]+)/g)].map((m) => m[1]?.trim());
      const loose = values.filter((v) => !/^var\(--rd-z-[a-z]+\)$/.test(v ?? ""));
      expect([rel(f), loose]).toEqual([rel(f), []]);
    }
  });

  test("thang lớp đúng thứ tự: popover nằm trên hộp thoại, dưới tooltip và toast", () => {
    const tokens = bare(join(SRC, "design/tokens.css"));
    const order = ["raised", "sticky", "overlay", "popover", "tooltip", "toast"];
    const values = order.map((n) =>
      Number(tokens.match(new RegExp(`--rd-z-${n}:\\s*(\\d+)`))?.[1]),
    );
    expect(values).toEqual([...values].sort((a, b) => a - b));
    expect(new Set(values).size).toBe(order.length);
  });

  test("lớp nổi và hộp thoại dùng đúng tầng", () => {
    const layerOf = (file: string, selector: string) => {
      const rule = bare(join(SRC, file))
        .split("}")
        .find((r) => r.split("{")[0]?.trim() === selector);
      return rule?.match(/z-index\s*:\s*var\(--rd-z-([a-z]+)\)/)?.[1];
    };
    expect(layerOf("ui/select/select.css", ".rd-select-menu")).toBe("popover");
    expect(layerOf("features/users/users.css", ".usr-menu")).toBe("popover");
    expect(layerOf("features/users/users.css", ".usr-dialog")).toBe("overlay");
    expect(layerOf("features/users/users.css", ".usr-overlay")).toBe("overlay");
    expect(layerOf("ui/tooltip/tooltip.css", ".rd-tooltip")).toBe("tooltip");
    expect(layerOf("ui/toast/toast.css", ".rd-toast-viewport")).toBe("toast");
  });
});
