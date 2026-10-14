"use client";

import Link from "next/link";
import { monthLabel, peso, pesoShort } from "@/lib/format";

export type MonthBar = {
  /** YYYY-MM — also the month filter the bar links to. */
  key: string;
  /** Short axis label, e.g. "Jun". */
  label: string;
  total: number;
  /** Lighter bar: the current month is still filling up. */
  partial?: boolean;
  /** Darker bar: this month is in the active filter. */
  highlight?: boolean;
};

/**
 * The month bar strip shared by the admin dashboard, staff home and analytics.
 *
 * Every bar with spend behind it links to that month's entries, so the chart is
 * a way into the ledger rather than just a picture. Months with nothing in them
 * stay inert — tapping one would only land on an empty list.
 *
 * The whole column is the tap target, not just the bar: a quiet month's bar is
 * 4px tall, far too small to hit on a phone.
 *
 * It lives in one component because the strip is rendered from three separate
 * layouts, and behaviour added to only some of them is exactly the bug that
 * left staff without a Hub button for two months.
 */
export default function MonthTrendBars({
  months,
  maxTotal,
  showValues = false,
  dense = false,
  hrefSuffix = "",
}: {
  months: MonthBar[];
  maxTotal: number;
  /** Print the month's total under the axis label (home screens do). */
  showValues?: boolean;
  /** Tighter, paler strip for the 12-month analytics chart. */
  dense?: boolean;
  /** Extra query params for the entries link, e.g. "&from=analytics". */
  hrefSuffix?: string;
}) {
  const column = "flex-1 flex flex-col items-center gap-1 min-w-0";

  return (
    <div className={"flex h-28 " + (dense ? "gap-1.5" : "gap-2")}>
      {months.map((m) => {
        const tip = `${monthLabel(m.key)}: ${peso(m.total)}${m.partial ? " (partial)" : ""}`;
        const body = (
          <>
            <div className="w-full flex-1 flex items-end">
              <div
                className={
                  "w-full rounded-t " +
                  (m.highlight
                    ? "bg-leaf-500"
                    : m.partial
                      ? "bg-leaf-200"
                      : dense
                        ? "bg-leaf-300"
                        : "bg-leaf-400")
                }
                style={{
                  height: `${(m.total / maxTotal) * 100}%`,
                  minHeight: m.total > 0 ? "4px" : "0",
                }}
              />
            </div>
            <p className={(dense ? "text-[9px]" : "text-[10px]") + " text-ink-500"}>{m.label}</p>
            {showValues && (
              <p className="text-[10px] text-ink-700 font-medium">{pesoShort(m.total)}</p>
            )}
          </>
        );

        if (m.total <= 0) {
          return (
            <div key={m.key} className={column} title={tip}>
              {body}
            </div>
          );
        }

        return (
          <Link
            key={m.key}
            href={`/entries?month=${m.key}${hrefSuffix}`}
            title={`${tip} · tap for the entries`}
            aria-label={`${monthLabel(m.key)}, ${peso(m.total)}. Show the entries for this month.`}
            className={column + " rounded hover:bg-sand-100 active:bg-sand-200"}
          >
            {body}
          </Link>
        );
      })}
    </div>
  );
}
