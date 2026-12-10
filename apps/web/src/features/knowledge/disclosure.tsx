import { ChevronDown } from "lucide-react";
import { type ReactNode, useState } from "react";
import { strings } from "../../lib/strings.vi.ts";
import { Button } from "../../ui/index.ts";

/** "Show more" in the app's button style; the content stays after the button's own row. */
export function Disclosure({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="kn-more-block">
      <Button variant="secondary" size="sm" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {open ? strings.knowledge.collapse : label}
        <ChevronDown aria-hidden />
      </Button>
      {open ? children : null}
    </div>
  );
}
