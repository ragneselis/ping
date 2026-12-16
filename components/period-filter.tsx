"use client";

import { FilterRow, Segmented } from "@/components/filter-controls";
import { useQueryState } from "@/components/use-query-state";
import { DEFAULT_PERIOD, PERIODS, type Period } from "@/lib/period";

/**
 * The Market insights period: This week (live postings, the default) or a longer stretch from the
 * archive. Lives in the URL (?period=) beside the direction, like every other filter.
 */
export function PeriodFilter({ period }: { period: Period }) {
  const { set } = useQueryState();
  return (
    <FilterRow>
      <Segmented
        label="Period"
        items={PERIODS.map((p) => ({ value: p.value, label: p.label }))}
        isActive={(v) => v === period}
        onSelect={(v) => set("period", v === DEFAULT_PERIOD ? null : v)}
      />
    </FilterRow>
  );
}
