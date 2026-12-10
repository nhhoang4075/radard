import { useRouter } from "@tanstack/react-router";
import type { AnchorHTMLAttributes } from "react";

/** In-app link from a plain path (the preview swaps the paths, so the typed `Link` does not fit). */
export function AppLink({
  href,
  ...rest
}: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  const router = useRouter();
  return (
    <a
      {...rest}
      href={href}
      onClick={(e) => {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        router.history.push(href);
      }}
    />
  );
}
