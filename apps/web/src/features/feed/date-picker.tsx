import * as Popover from "@radix-ui/react-popover";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";
import { dayLabel, todayVN } from "../../lib/format.ts";
import { strings } from "../../lib/strings.vi.ts";
import { IconButton } from "../../ui/index.ts";
import { addMonths, monthGrid } from "./calendar.ts";
import "../../ui/select/select.css";

/** Day of the Feed as a calendar: a dot marks days that have a digest, a ring marks today. */
export function DatePicker({
  dates,
  value,
  onChange,
}: {
  dates: string[];
  value: string;
  onChange: (date: string) => void;
}) {
  const t = strings.feed.filters;
  const today = todayVN();
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(value.slice(0, 7));
  const digests = new Set(dates);
  // Today and the open day stay pickable even before their digest exists.
  const available = new Set([...dates, value, today]);
  const months = [...available].map((d) => d.slice(0, 7)).sort();
  const [year, num] = month.split("-");
  return (
    <Popover.Root
      open={open}
      onOpenChange={(o) => {
        if (o) setMonth(value.slice(0, 7));
        setOpen(o);
      }}
    >
      <Popover.Trigger asChild>
        <button type="button" className="rd-chip rd-select-trigger" aria-label={t.day}>
          <span>{dayLabel(value, today)}</span>
          <ChevronDown aria-hidden="true" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="rd-select-menu fd-cal" align="start" sideOffset={6}>
          <div className="fd-cal-head">
            <IconButton
              quiet
              label={t.prevMonth}
              disabled={month <= (months[0] ?? month)}
              onClick={() => setMonth(addMonths(month, -1))}
            >
              <ChevronLeft aria-hidden />
            </IconButton>
            <span aria-live="polite">{t.month(Number(num), Number(year))}</span>
            <IconButton
              quiet
              label={t.nextMonth}
              disabled={month >= (months.at(-1) ?? month)}
              onClick={() => setMonth(addMonths(month, 1))}
            >
              <ChevronRight aria-hidden />
            </IconButton>
          </div>
          <div className="fd-cal-grid">
            {t.weekdaysShort.map((d) => (
              <abbr key={d}>{d}</abbr>
            ))}
            {monthGrid(month).map((d, i) =>
              d === null ? (
                // biome-ignore lint/suspicious/noArrayIndexKey: leading blanks have no identity.
                <span key={i} />
              ) : (
                <button
                  key={d}
                  type="button"
                  disabled={!available.has(d)}
                  aria-pressed={d === value}
                  aria-current={d === today ? "date" : undefined}
                  aria-label={`${dayLabel(d, today)}, ${digests.has(d) ? t.hasDigest : t.noDigest}`}
                  data-digest={digests.has(d) ? "" : undefined}
                  onClick={() => {
                    onChange(d);
                    setOpen(false);
                  }}
                >
                  {Number(d.slice(8))}
                </button>
              ),
            )}
          </div>
          <div className="fd-cal-key" aria-hidden="true">
            <span className="fd-cal-mark" data-key="digest">
              {t.hasDigest}
            </span>
            <span className="fd-cal-mark" data-key="today">
              {t.today}
            </span>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
