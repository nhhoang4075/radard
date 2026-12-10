/** The charts of the dashboard and of the entity overview. Library: Apache ECharts (design, stack table), SVG renderer. */
import { HeatmapChart, LineChart } from "echarts/charts";
import {
  GridComponent,
  LegendComponent,
  TooltipComponent,
  VisualMapComponent,
} from "echarts/components";
import * as echarts from "echarts/core";
import { LabelLayout } from "echarts/features";
import { SVGRenderer } from "echarts/renderers";
import { useEffect, useRef } from "react";
import { strings } from "../../lib/strings.vi.ts";
import { bucketLabel, HEAT_STEPS, heatStep } from "./stats-view.ts";
import type { Stats } from "./types.ts";

echarts.use([
  LineChart,
  HeatmapChart,
  GridComponent,
  LegendComponent,
  TooltipComponent,
  VisualMapComponent,
  LabelLayout,
  SVGRenderer,
]);

type Option = Parameters<echarts.ECharts["setOption"]>[0];

const token = (name: string) =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/** Mounts a chart, follows the box size and replaces the option when the data changes. */
function Chart({ option, height, label }: { option: () => Option; height: number; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<echarts.ECharts | null>(null);
  useEffect(() => {
    if (!box.current) return;
    const c = echarts.init(box.current, undefined, { renderer: "svg" });
    chart.current = c;
    const watch = new ResizeObserver(() => c.resize());
    watch.observe(box.current);
    return () => {
      watch.disconnect();
      chart.current = null;
      c.dispose();
    };
  }, []);
  useEffect(() => {
    chart.current?.setOption(option(), { notMerge: true });
    chart.current?.resize();
  }, [option]);
  return <div ref={box} className="db-chart" style={{ height }} role="img" aria-label={label} />;
}

// Rich text tooltips draw on the chart itself, so names coming from the data are never parsed as HTML.
const tooltip = () => ({
  renderMode: "richText" as const,
  backgroundColor: token("--rd-color-surface-panel"),
  borderColor: token("--rd-color-border"),
  textStyle: { color: token("--rd-color-text"), fontSize: 12 },
});
const axisText = () => ({ color: token("--rd-color-text-subtle"), fontSize: 11 });

/** One series over days, in the style of the dashboard's lines. */
export function DailyChart({
  points,
  label,
}: {
  points: readonly { date: string; mentions: number }[];
  label: string;
}) {
  const option = () =>
    ({
      color: [token("--rd-color-series-1")],
      animation: false,
      tooltip: { ...tooltip(), trigger: "axis" as const },
      grid: { top: 10, left: 4, right: 8, bottom: 4, containLabel: true },
      xAxis: {
        type: "category" as const,
        boundaryGap: false,
        data: points.map((p) => bucketLabel(p.date)),
        axisLabel: axisText(),
        axisLine: { lineStyle: { color: token("--rd-color-border") } },
        axisTick: { show: false },
      },
      yAxis: {
        type: "value" as const,
        minInterval: 1,
        axisLabel: axisText(),
        splitLine: { lineStyle: { color: token("--rd-color-hairline") } },
      },
      series: [
        {
          name: strings.knowledge.overview.series,
          type: "line" as const,
          data: points.map((p) => p.mentions),
          symbol: "circle",
          symbolSize: 6,
          lineStyle: { width: 2 },
        },
      ],
    }) satisfies Option;
  return <Chart option={option} height={220} label={label} />;
}

export function TopicsChart({ stats }: { stats: Stats }) {
  const option = () => {
    const colors = Array.from({ length: 6 }, (_, i) => token(`--rd-color-series-${i + 1}`));
    return {
      color: colors,
      animation: false,
      tooltip: { ...tooltip(), trigger: "axis" as const },
      legend: {
        top: 0,
        left: 0,
        icon: "roundRect",
        itemWidth: 10,
        itemHeight: 10,
        textStyle: { color: token("--rd-color-text-muted"), fontSize: 12 },
      },
      grid: { top: 44, left: 4, right: 130, bottom: 4, containLabel: true },
      xAxis: {
        type: "category" as const,
        boundaryGap: false,
        data: stats.buckets.map((b) => bucketLabel(b.start) + (b.partial ? "*" : "")),
        axisLabel: axisText(),
        axisLine: { lineStyle: { color: token("--rd-color-border") } },
        axisTick: { show: false },
      },
      yAxis: {
        type: "value" as const,
        minInterval: 1,
        axisLabel: axisText(),
        splitLine: { lineStyle: { color: token("--rd-color-hairline") } },
      },
      series: stats.topics.map((t) => ({
        name: t.name,
        type: "line" as const,
        data: t.counts,
        symbol: "circle",
        symbolSize: 6,
        lineStyle: { width: 2 },
        endLabel: {
          show: true,
          formatter: () => `${t.name} ${t.counts.at(-1) ?? 0}`,
          color: token("--rd-color-text"),
          fontWeight: 600,
          fontSize: 11,
          width: 120,
          overflow: "truncate" as const,
        },
        labelLayout: { moveOverlap: "shiftY" as const },
      })),
    } satisfies Option;
  };
  return (
    <Chart option={option} height={300} label={strings.dashboard.topics.title(stats.bucket)} />
  );
}

export function EntitiesChart({ stats }: { stats: Stats }) {
  const columns = stats.buckets.map((b) => bucketLabel(b.start) + (b.partial ? "*" : ""));
  const max = Math.max(0, ...stats.entities.flatMap((e) => e.counts));
  const option = () => {
    const ramp = Array.from({ length: HEAT_STEPS }, (_, i) => token(`--rd-color-seq-${i + 1}`));
    return {
      animation: false,
      tooltip: {
        ...tooltip(),
        formatter: (p: unknown) => {
          const [x, y] = (p as { value: number[] }).value as [number, number, number];
          const e = stats.entities[y];
          return e ? strings.dashboard.point(e.name, columns[x] ?? "", e.counts[x] ?? 0) : "";
        },
      },
      grid: { top: 4, left: 4, right: 4, bottom: 4, containLabel: true },
      xAxis: {
        type: "category" as const,
        data: columns,
        axisLabel: axisText(),
        axisLine: { show: false },
        axisTick: { show: false },
      },
      yAxis: {
        type: "category" as const,
        inverse: true,
        data: stats.entities.map((e) => e.name),
        axisLabel: { ...axisText(), width: 110, overflow: "truncate" as const },
        axisLine: { show: false },
        axisTick: { show: false },
      },
      visualMap: {
        show: false,
        type: "piecewise" as const,
        dimension: 2,
        pieces: ramp.map((color, i) => ({ value: i, color })),
      },
      series: [
        {
          type: "heatmap" as const,
          data: stats.entities.flatMap((e, y) => e.counts.map((n, x) => [x, y, heatStep(n, max)])),
          itemStyle: {
            borderColor: token("--rd-color-surface-panel"),
            borderWidth: 2,
            borderRadius: 3,
          },
        },
      ],
    } satisfies Option;
  };
  return (
    <>
      <Chart
        option={option}
        height={Math.max(120, stats.entities.length * 26 + 30)}
        label={strings.dashboard.entities.title(stats.bucket)}
      />
      <div className="db-ramp" aria-hidden="true">
        {strings.dashboard.entities.low}
        {Array.from({ length: HEAT_STEPS }, (_, i) => `seq-${i + 1}`).map((step) => (
          <i key={step} data-step={step} />
        ))}
        {strings.dashboard.entities.high}
      </div>
    </>
  );
}
