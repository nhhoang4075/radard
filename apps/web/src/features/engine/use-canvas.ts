/** Pan (drag, scroll) and zoom (⌘/Ctrl + scroll, buttons) of the engine canvas. The view fits until it is moved. */
import { useCallback, useEffect, useRef, useState } from "react";

type View = { x: number; y: number; z: number };
const clamp = (z: number) => Math.min(1.8, Math.max(0.2, z));

export function useCanvas(ready: boolean) {
  const box = useRef<HTMLDivElement>(null);
  const world = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  const [view, setView] = useState<View>({ x: 0, y: 0, z: 1 });

  const fit = useCallback(() => {
    const c = box.current;
    const w = world.current;
    if (!c || !w || !c.clientWidth) return;
    moved.current = false;
    const z = clamp(
      Math.min((c.clientWidth - 48) / w.offsetWidth, (c.clientHeight - 90) / w.offsetHeight, 1),
    );
    setView({ x: (c.clientWidth - w.offsetWidth * z) / 2, y: 20, z });
  }, []);

  /** Zoom about a point of the canvas; without one, about its centre. */
  const zoom = useCallback((factor: number, at?: { x: number; y: number }) => {
    const c = box.current;
    if (!c) return;
    moved.current = true;
    const p = at ?? { x: c.clientWidth / 2, y: c.clientHeight / 2 };
    setView((v) => {
      const z = clamp(v.z * factor);
      const r = z / v.z;
      return { x: p.x - (p.x - v.x) * r, y: p.y - (p.y - v.y) * r, z };
    });
  }, []);

  useEffect(() => {
    const c = box.current;
    if (!ready || !c) return;
    const sizes = new ResizeObserver(() => {
      if (!moved.current) fit();
    });
    sizes.observe(c);
    const pan = (dx: number, dy: number) => {
      moved.current = true;
      setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (!e.ctrlKey && !e.metaKey) return pan(-e.deltaX, -e.deltaY);
      const b = c.getBoundingClientRect();
      zoom(e.deltaY < 0 ? 1.1 : 1 / 1.1, { x: e.clientX - b.left, y: e.clientY - b.top });
    };
    let last: { x: number; y: number } | null = null;
    const down = (e: PointerEvent) => {
      if ((e.target as HTMLElement).closest("button")) return;
      last = { x: e.clientX, y: e.clientY };
      c.setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      if (!last) return;
      pan(e.clientX - last.x, e.clientY - last.y);
      last = { x: e.clientX, y: e.clientY };
    };
    const up = () => {
      last = null;
    };
    c.addEventListener("wheel", onWheel, { passive: false });
    c.addEventListener("pointerdown", down);
    c.addEventListener("pointermove", move);
    c.addEventListener("pointerup", up);
    return () => {
      sizes.disconnect();
      c.removeEventListener("wheel", onWheel);
      c.removeEventListener("pointerdown", down);
      c.removeEventListener("pointermove", move);
      c.removeEventListener("pointerup", up);
    };
  }, [ready, fit, zoom]);

  return { box, world, view, fit, zoom };
}
