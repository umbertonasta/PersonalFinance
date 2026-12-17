import { CalendarDays, GitCompareArrows } from "lucide-react";
import { COMPARISON_OPTIONS, PERIOD_PRESETS, todayIso } from "@/lib/dateRanges";

export default function PeriodSelector({
  preset,
  onPresetChange,
  comparison,
  onComparisonChange,
  range,
  customRange,
  onCustomRangeChange,
  comparisonRange,
  customComparisonRange,
  onCustomComparisonRangeChange,
}) {
  const today = todayIso();

  return (
    <section className="rounded-2xl border border-black/[0.06] bg-white p-3 shadow-sm dark:border-white/10 dark:bg-[var(--surface)]">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[0.68rem] font-semibold uppercase tracking-[0.12em] text-slate-400">
            <CalendarDays size={13} /> Periodo analizzato
          </div>
          <h2 className="mt-0.5 truncate text-base font-semibold capitalize text-slate-950 dark:text-white">
            {range.label}
            {comparisonRange && (
              <span className="ml-2 text-xs font-normal normal-case text-slate-400">
                vs {comparisonRange.label}
              </span>
            )}
          </h2>
        </div>

        <div className="grid gap-2 sm:grid-cols-2 lg:w-[30rem]">
          <label className="block">
            <span className="sr-only">Intervallo</span>
            <select
              key={`period-${preset}`}
              name="analysis-period"
              autoComplete="off"
              value={preset}
              onChange={(event) => onPresetChange(event.target.value)}
              className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-[0.82rem] font-medium text-slate-950 outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            >
              {PERIOD_PRESETS.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>

          <label className="block">
            <span className="sr-only">Confronto</span>
            <div className="flex items-center gap-1.5">
              <GitCompareArrows size={14} className="shrink-0 text-slate-400" />
              <select
                key={`comparison-${comparison}-${preset}`}
                name="analysis-comparison"
                autoComplete="off"
                value={comparison}
                onChange={(event) => onComparisonChange(event.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-[0.82rem] font-medium text-slate-950 outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                {COMPARISON_OPTIONS.filter(
                  (option) => option.id !== "preset:all",
                ).map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
          </label>
        </div>
      </div>

      {preset === "custom" && (
        <div className="mt-4 grid gap-3 rounded-2xl bg-slate-50/70 p-4 dark:bg-slate-800/45 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1.5 block text-xs font-bold text-slate-500">
              Dal giorno
            </span>
            <input
              type="date"
              value={customRange.start}
              max={
                customRange.end && customRange.end < today
                  ? customRange.end
                  : today
              }
              onChange={(event) =>
                onCustomRangeChange({
                  ...customRange,
                  start: event.target.value,
                })
              }
              className="h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-950 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-bold text-slate-500">
              Al giorno
            </span>
            <input
              type="date"
              value={customRange.end}
              min={customRange.start || undefined}
              max={today}
              onChange={(event) =>
                onCustomRangeChange({ ...customRange, end: event.target.value })
              }
              className="h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-950 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
          </label>
        </div>
      )}

      {comparison === "preset:custom" && (
        <div className="mt-4 grid gap-3 rounded-2xl border border-violet-200 bg-violet-50/70 p-4 dark:border-violet-500/20 dark:bg-violet-500/10 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1.5 block text-xs font-bold text-slate-500 dark:text-slate-400">
              Confronta dal giorno
            </span>
            <input
              type="date"
              value={customComparisonRange.start}
              max={
                customComparisonRange.end && customComparisonRange.end < today
                  ? customComparisonRange.end
                  : today
              }
              onChange={(event) =>
                onCustomComparisonRangeChange({
                  ...customComparisonRange,
                  start: event.target.value,
                })
              }
              className="h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-950 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-bold text-slate-500 dark:text-slate-400">
              Confronta al giorno
            </span>
            <input
              type="date"
              value={customComparisonRange.end}
              min={customComparisonRange.start || undefined}
              max={today}
              onChange={(event) =>
                onCustomComparisonRangeChange({
                  ...customComparisonRange,
                  end: event.target.value,
                })
              }
              className="h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-950 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
          </label>
        </div>
      )}

    </section>
  );
}
