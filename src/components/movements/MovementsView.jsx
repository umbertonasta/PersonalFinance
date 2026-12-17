import { useEffect, useMemo, useState } from "react";
import {
  CircleHelp,
  Download,
  Edit3,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import { loadTaxonomy } from "@/lib/taxonomyDb";
import { todayIso } from "@/lib/dateRanges";

const euro = new Intl.NumberFormat("it-IT", {
  style: "currency",
  currency: "EUR",
});
const PAGE = 100;

const PERIODS = [
  ["all", "Tutto l'archivio"],
  ["month", "Mese selezionato"],
  ["30d", "Ultimi 30 giorni"],
  ["90d", "Ultimi 90 giorni"],
  ["year", "Quest'anno"],
  ["custom", "Personalizzato"],
];
const SORTS = [
  ["date_desc", "Più recenti"],
  ["date_asc", "Meno recenti"],
  ["amount_desc", "Importo più alto"],
  ["amount_asc", "Importo più basso"],
];

function daysBefore(iso, days) {
  const date = new Date(`${iso}T12:00:00`);
  date.setDate(date.getDate() - days);
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function formatDate(iso) {
  const [y, m, d] = String(iso || "").split("-");
  return y ? `${d}/${m}/${y}` : "";
}

function merchantOf(transaction) {
  return (transaction.normalized_merchant || transaction.description || "").trim();
}

function toCsv(rows) {
  const escape = (value) => `"${String(value ?? "").replace(/"/g, '""')}"`;
  const header = ["data", "tipo", "importo", "descrizione", "esercente", "categoria", "origine"];
  const lines = rows.map((t) =>
    [
      t.date,
      t.type === "income" ? "entrata" : "spesa",
      Number(t.amount).toFixed(2).replace(".", ","),
      t.description,
      merchantOf(t),
      t.category || "",
      t.source,
    ]
      .map(escape)
      .join(";"),
  );
  return [header.map(escape).join(";"), ...lines].join("\n");
}

const fieldClass =
  "h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-[0.82rem] text-slate-950 outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-950 dark:text-white";

export default function MovementsView({
  transactions,
  month,
  needsClassification,
  onEdit,
  onReview,
  onDelete,
}) {
  const [taxonomy, setTaxonomy] = useState({ categories: [], subcategories: [], microcategories: [] });
  const [query, setQuery] = useState("");
  const [type, setType] = useState("all");
  const [categoryId, setCategoryId] = useState("all");
  const [subId, setSubId] = useState("all");
  const [microId, setMicroId] = useState("all");
  const [merchant, setMerchant] = useState("");
  const [minAmount, setMinAmount] = useState("");
  const [maxAmount, setMaxAmount] = useState("");
  const [period, setPeriod] = useState("all");
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");
  const [onlyReview, setOnlyReview] = useState(false);
  const [sort, setSort] = useState("date_desc");
  const [visible, setVisible] = useState(PAGE);
  const [showFilters, setShowFilters] = useState(true);

  useEffect(() => {
    let cancelled = false;
    loadTaxonomy({ includeHidden: true })
      .then((data) => {
        if (!cancelled) setTaxonomy(data);
      })
      .catch(console.error);
    return () => {
      cancelled = true;
    };
  }, [transactions]);

  const subOptions = useMemo(
    () =>
      (taxonomy.subcategories || []).filter(
        (item) => categoryId === "all" || categoryId === "none" || item.category_id === categoryId,
      ),
    [taxonomy, categoryId],
  );
  const microOptions = useMemo(() => {
    const allowed = new Set(subOptions.map((item) => item.id));
    return (taxonomy.microcategories || []).filter((item) =>
      subId !== "all" ? item.subcategory_id === subId : allowed.has(item.subcategory_id),
    );
  }, [taxonomy, subOptions, subId]);

  const categoryById = useMemo(
    () => new Map(taxonomy.categories.map((item) => [item.id, item])),
    [taxonomy],
  );

  const range = useMemo(() => {
    const today = todayIso();
    if (period === "month") return { start: `${month}-01`, end: `${month}-31` };
    if (period === "30d") return { start: daysBefore(today, 29), end: today };
    if (period === "90d") return { start: daysBefore(today, 89), end: today };
    if (period === "year") return { start: `${today.slice(0, 4)}-01-01`, end: today };
    if (period === "custom")
      return { start: customStart || "", end: customEnd || "" };
    return { start: "", end: "" };
  }, [period, month, customStart, customEnd]);

  const merchantOptions = useMemo(() => {
    const counts = new Map();
    for (const t of transactions) {
      const name = merchantOf(t);
      if (name) counts.set(name, (counts.get(name) || 0) + 1);
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 300)
      .map(([name]) => name);
  }, [transactions]);

  const filtered = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    const merchantText = merchant.trim().toLowerCase();
    const min = minAmount === "" ? null : Number(String(minAmount).replace(",", "."));
    const max = maxAmount === "" ? null : Number(String(maxAmount).replace(",", "."));

    const rows = transactions.filter((t) => {
      if (type !== "all" && t.type !== type) return false;
      if (categoryId === "none" ? t.category_id : categoryId !== "all" && t.category_id !== categoryId)
        return false;
      if (subId !== "all" && t.subcategory_id !== subId) return false;
      if (microId !== "all" && t.microcategory_id !== microId) return false;
      if (onlyReview && !needsClassification(t)) return false;
      if (range.start && t.date < range.start) return false;
      if (range.end && t.date > range.end) return false;
      const amount = Number(t.amount);
      if (min != null && Number.isFinite(min) && amount < min) return false;
      if (max != null && Number.isFinite(max) && amount > max) return false;
      if (merchantText && !merchantOf(t).toLowerCase().includes(merchantText)) return false;
      if (terms.length) {
        const haystack = [
          t.description,
          t.raw_description,
          t.normalized_merchant,
          t.notes,
          t.category,
          categoryById.get(t.category_id)?.name,
        ]
          .join(" ")
          .toLowerCase();
        if (!terms.every((term) => haystack.includes(term))) return false;
      }
      return true;
    });

    const by = {
      date_desc: (a, b) => b.date.localeCompare(a.date),
      date_asc: (a, b) => a.date.localeCompare(b.date),
      amount_desc: (a, b) => Number(b.amount) - Number(a.amount),
      amount_asc: (a, b) => Number(a.amount) - Number(b.amount),
    }[sort];
    return rows.sort(by);
  }, [
    transactions,
    query,
    type,
    categoryId,
    subId,
    microId,
    merchant,
    minAmount,
    maxAmount,
    range,
    onlyReview,
    sort,
    categoryById,
    needsClassification,
  ]);

  const summary = useMemo(() => {
    let income = 0;
    let expenses = 0;
    let expenseCount = 0;
    const byMerchant = new Map();
    for (const t of filtered) {
      const amount = Number(t.amount);
      if (t.type === "income") income += amount;
      else {
        expenses += amount;
        expenseCount += 1;
        const name = merchantOf(t) || "Senza nome";
        byMerchant.set(name, (byMerchant.get(name) || 0) + amount);
      }
    }
    return {
      income,
      expenses,
      balance: income - expenses,
      average: expenseCount ? expenses / expenseCount : 0,
      top: [...byMerchant.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6),
    };
  }, [filtered]);

  const activeFilters = [
    query && `“${query}”`,
    type !== "all" && (type === "income" ? "Solo entrate" : "Solo spese"),
    categoryId !== "all" &&
      (categoryId === "none" ? "Senza categoria" : categoryById.get(categoryId)?.name),
    subId !== "all" && (taxonomy.subcategories || []).find((x) => x.id === subId)?.name,
    microId !== "all" && (taxonomy.microcategories || []).find((x) => x.id === microId)?.name,
    merchant && `Esercente: ${merchant}`,
    minAmount !== "" && `da ${minAmount} €`,
    maxAmount !== "" && `fino a ${maxAmount} €`,
    period !== "all" && PERIODS.find(([id]) => id === period)?.[1],
    onlyReview && "Da classificare",
  ].filter(Boolean);

  function resetFilters() {
    setQuery("");
    setType("all");
    setCategoryId("all");
    setSubId("all");
    setMicroId("all");
    setMerchant("");
    setMinAmount("");
    setMaxAmount("");
    setPeriod("all");
    setCustomStart("");
    setCustomEnd("");
    setOnlyReview(false);
    setVisible(PAGE);
  }

  // Ogni cambio di filtro riparte dalla prima pagina.
  function withReset(setter) {
    return (value) => {
      setter(value);
      setVisible(PAGE);
    };
  }

  function exportCsv() {
    const blob = new Blob(["\uFEFF" + toCsv(filtered)], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `movimenti-${todayIso()}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  const shown = filtered.slice(0, visible);

  return (
    <div className="space-y-3">
      <section className="rounded-2xl border border-black/[0.06] bg-white p-3 shadow-sm dark:border-white/10 dark:bg-[var(--surface)] sm:p-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-56 flex-1">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              value={query}
              onChange={(e) => withReset(setQuery)(e.target.value)}
              placeholder="Cerca in tutto l'archivio: esercente, descrizione, note, categoria…"
              aria-label="Cerca nei movimenti"
              className={`${fieldClass} w-full pl-9`}
            />
          </div>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value)}
            aria-label="Ordinamento"
            className={fieldClass}
          >
            {SORTS.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => setShowFilters((current) => !current)}
            className="flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-[0.82rem] font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-white/5"
            aria-expanded={showFilters}
          >
            <SlidersHorizontal size={14} />
            Filtri
            {activeFilters.length > 0 && (
              <span className="grid h-5 min-w-5 place-items-center rounded-full bg-indigo-600 px-1 text-[0.68rem] font-semibold text-white">
                {activeFilters.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={exportCsv}
            disabled={!filtered.length}
            className="flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-[0.82rem] font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-white/5"
            title="Scarica i movimenti filtrati in CSV"
          >
            <Download size={14} />
            CSV
          </button>
        </div>

        {showFilters && (
          <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <label className="block">
              <span className="mb-1 block text-[0.7rem] font-medium text-slate-400">Periodo</span>
              <select
                value={period}
                onChange={(e) => withReset(setPeriod)(e.target.value)}
                className={`${fieldClass} w-full`}
              >
                {PERIODS.map(([id, label]) => (
                  <option key={id} value={id}>
                    {id === "month" ? `${label} (${month})` : label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-[0.7rem] font-medium text-slate-400">Tipo</span>
              <select
                value={type}
                onChange={(e) => withReset(setType)(e.target.value)}
                className={`${fieldClass} w-full`}
              >
                <option value="all">Entrate e spese</option>
                <option value="expense">Solo spese</option>
                <option value="income">Solo entrate</option>
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-[0.7rem] font-medium text-slate-400">Categoria</span>
              <select
                value={categoryId}
                onChange={(e) => {
                  withReset(setCategoryId)(e.target.value);
                  setSubId("all");
                  setMicroId("all");
                }}
                className={`${fieldClass} w-full`}
              >
                <option value="all">Tutte</option>
                <option value="none">Senza categoria</option>
                {taxonomy.categories.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.icon} {item.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-[0.7rem] font-medium text-slate-400">Sottocategoria</span>
              <select
                value={subId}
                onChange={(e) => {
                  withReset(setSubId)(e.target.value);
                  setMicroId("all");
                }}
                className={`${fieldClass} w-full`}
              >
                <option value="all">Tutte</option>
                {subOptions.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.icon} {item.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-[0.7rem] font-medium text-slate-400">Microcategoria</span>
              <select
                value={microId}
                onChange={(e) => withReset(setMicroId)(e.target.value)}
                className={`${fieldClass} w-full`}
              >
                <option value="all">Tutte</option>
                {microOptions.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-[0.7rem] font-medium text-slate-400">Esercente</span>
              <input
                list="movements-merchants"
                value={merchant}
                onChange={(e) => withReset(setMerchant)(e.target.value)}
                placeholder="Es. Esselunga"
                className={`${fieldClass} w-full`}
              />
              <datalist id="movements-merchants">
                {merchantOptions.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            </label>

            {period === "custom" && (
              <>
                <label className="block">
                  <span className="mb-1 block text-[0.7rem] font-medium text-slate-400">Dal</span>
                  <input
                    type="date"
                    value={customStart}
                    onChange={(e) => withReset(setCustomStart)(e.target.value)}
                    className={`${fieldClass} w-full`}
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[0.7rem] font-medium text-slate-400">Al</span>
                  <input
                    type="date"
                    value={customEnd}
                    onChange={(e) => withReset(setCustomEnd)(e.target.value)}
                    className={`${fieldClass} w-full`}
                  />
                </label>
              </>
            )}

            <label className="block">
              <span className="mb-1 block text-[0.7rem] font-medium text-slate-400">Importo da (€)</span>
              <input
                inputMode="decimal"
                value={minAmount}
                onChange={(e) => withReset(setMinAmount)(e.target.value)}
                placeholder="0"
                className={`${fieldClass} w-full`}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[0.7rem] font-medium text-slate-400">Importo fino a (€)</span>
              <input
                inputMode="decimal"
                value={maxAmount}
                onChange={(e) => withReset(setMaxAmount)(e.target.value)}
                placeholder="Nessun limite"
                className={`${fieldClass} w-full`}
              />
            </label>
            <label className="flex items-end gap-2 pb-2 text-[0.82rem] text-slate-600 dark:text-slate-300">
              <input
                type="checkbox"
                checked={onlyReview}
                onChange={(e) => withReset(setOnlyReview)(e.target.checked)}
              />
              Solo da classificare
            </label>
          </div>
        )}

        {activeFilters.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            {activeFilters.map((label) => (
              <span
                key={label}
                className="rounded-full bg-slate-950/[0.06] px-2.5 py-1 text-[0.72rem] font-medium text-slate-600 dark:bg-white/10 dark:text-slate-300"
              >
                {label}
              </span>
            ))}
            <button
              type="button"
              onClick={resetFilters}
              className="flex items-center gap-1 rounded-full px-2 py-1 text-[0.72rem] font-medium text-indigo-600 hover:underline dark:text-violet-300"
            >
              <X size={12} /> Azzera filtri
            </button>
          </div>
        )}
      </section>

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Movimenti" value={String(filtered.length)} />
        <Stat label="Entrate" value={euro.format(summary.income)} tone="emerald" />
        <Stat label="Spese" value={euro.format(summary.expenses)} tone="rose" />
        <Stat
          label="Saldo"
          value={euro.format(summary.balance)}
          tone={summary.balance >= 0 ? "emerald" : "rose"}
        />
        <Stat label="Spesa media" value={euro.format(summary.average)} />
      </section>

      {summary.top.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="mr-1 text-slate-400">Dove va il denaro:</span>
          {summary.top.map(([name, total]) => (
            <button
              key={name}
              type="button"
              onClick={() => withReset(setMerchant)(name)}
              className="rounded-full border border-slate-200 px-2.5 py-1 font-medium text-slate-600 hover:border-indigo-400 hover:text-slate-950 dark:border-white/10 dark:text-slate-300 dark:hover:text-white"
              title="Filtra per questo esercente"
            >
              {name} · {euro.format(total)}
            </button>
          ))}
        </div>
      )}

      <section className="overflow-hidden rounded-2xl border border-black/[0.06] bg-white shadow-sm dark:border-white/10 dark:bg-[var(--surface)]">
        {shown.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-400">
            Nessun movimento corrisponde ai filtri.
            {activeFilters.length > 0 && (
              <button
                type="button"
                onClick={resetFilters}
                className="ml-2 font-medium text-indigo-600 hover:underline dark:text-violet-300"
              >
                Azzera filtri
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="hidden grid-cols-[5.5rem_minmax(0,1fr)_12rem_8rem_6.5rem] gap-3 border-b border-black/[0.06] px-4 py-2 text-[0.68rem] font-semibold uppercase tracking-[0.1em] text-slate-400 dark:border-white/[0.07] md:grid">
              <span>Data</span>
              <span>Movimento</span>
              <span>Categoria</span>
              <span className="text-right">Importo</span>
              <span />
            </div>
            <ul>
              {shown.map((t) => (
                <Row
                  key={t.id}
                  t={t}
                  category={categoryById.get(t.category_id)}
                  review={needsClassification(t)}
                  onEdit={() => onEdit(t)}
                  onReview={() => onReview(t)}
                  onDelete={() => onDelete(t)}
                />
              ))}
            </ul>
          </>
        )}
      </section>

      {filtered.length > visible && (
        <div className="flex items-center justify-center gap-3 pb-4 text-xs text-slate-400">
          <span>
            {visible} di {filtered.length}
          </span>
          <button
            type="button"
            onClick={() => setVisible((current) => current + PAGE)}
            className="rounded-lg border border-slate-200 px-3 py-1.5 font-medium text-slate-600 hover:bg-slate-50 dark:border-white/10 dark:text-slate-300 dark:hover:bg-white/5"
          >
            Mostra altri {Math.min(PAGE, filtered.length - visible)}
          </button>
        </div>
      )}
    </div>
  );
}

function Stat({ label, value, tone }) {
  const color =
    tone === "emerald"
      ? "text-emerald-600 dark:text-emerald-300"
      : tone === "rose"
        ? "text-rose-600 dark:text-rose-300"
        : "text-slate-950 dark:text-white";
  return (
    <div className="rounded-xl border border-black/[0.06] bg-white px-3.5 py-2.5 dark:border-white/10 dark:bg-[var(--surface)]">
      <p className="text-[0.72rem] font-medium text-slate-500 dark:text-slate-400">{label}</p>
      <p className={`mt-0.5 truncate text-base font-semibold tabular-nums ${color}`}>{value}</p>
    </div>
  );
}

function Row({ t, category, review, onEdit, onReview, onDelete }) {
  const color = category?.color || "#f97316";
  const income = t.type === "income";
  const source = t.source === "csv" ? "CSV" : t.source === "bank" ? "Banca" : "Manuale";
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 border-b border-black/[0.05] px-4 py-2.5 last:border-b-0 hover:bg-slate-950/[0.03] dark:border-white/[0.06] dark:hover:bg-white/[0.04] md:grid-cols-[5.5rem_minmax(0,1fr)_12rem_8rem_6.5rem]">
      <span className="order-2 text-xs tabular-nums text-slate-400 md:order-none md:text-[0.8rem]">
        {formatDate(t.date)}
        {t.bank_status === "pending" && " · in sospeso"}
      </span>
      <div className="order-1 col-span-1 min-w-0 md:order-none">
        <b className="block truncate text-[0.86rem] font-semibold">{t.description}</b>
        <span className="block truncate text-[0.72rem] text-slate-400">
          {source}
          {t.raw_description && t.raw_description !== t.description
            ? ` · ${t.raw_description}`
            : ""}
        </span>
      </div>
      <span className="hidden min-w-0 items-center gap-2 md:flex">
        <span
          className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-sm"
          style={{ background: `${color}22` }}
        >
          {category?.icon || "❓"}
        </span>
        <span className="truncate text-[0.82rem] text-slate-600 dark:text-slate-300">
          {category?.name || t.category || "Da classificare"}
        </span>
      </span>
      <b
        className={`order-1 text-right text-[0.9rem] font-semibold tabular-nums md:order-none ${
          income ? "text-emerald-600 dark:text-emerald-300" : "text-rose-600 dark:text-rose-300"
        }`}
      >
        {income ? "+" : "−"}
        {euro.format(t.amount)}
      </b>
      <span className="order-4 col-span-2 flex items-center justify-between gap-2 md:col-span-1 md:justify-end">
        <span className="truncate text-xs text-slate-400 md:hidden">
          {category?.icon || "❓"} {category?.name || t.category || "Da classificare"}
        </span>
        <span className="flex shrink-0 items-center gap-0.5">
          {review && (
            <button
              onClick={onReview}
              className="rounded-lg bg-amber-400/15 p-1.5 text-amber-600 hover:bg-amber-400/25 dark:text-amber-300"
              title="Classifica"
              aria-label="Classifica"
            >
              <CircleHelp size={15} />
            </button>
          )}
          <button
            onClick={onEdit}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-950/[0.06] hover:text-slate-950 dark:hover:bg-white/10 dark:hover:text-white"
            title="Modifica"
            aria-label="Modifica"
          >
            <Edit3 size={15} />
          </button>
          <button
            onClick={onDelete}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/10 hover:text-rose-500"
            title="Elimina"
            aria-label="Elimina"
          >
            <Trash2 size={15} />
          </button>
        </span>
      </span>
    </li>
  );
}
