import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

// Un limite mensile per categoria. Vuoto o 0 = nessun budget per quella categoria.
export default function BudgetEditor({ categories, budgets, onSave }) {
  // Lo stato parte dai budget ricevuti; il genitore usa `key` per rimontare il form
  // quando i budget cambiano (es. dopo il salvataggio o una ricarica dal cloud).
  const [values, setValues] = useState(() =>
    Object.fromEntries(
      Object.entries(budgets || {}).map(([name, limit]) => [name, String(limit)]),
    ),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  // Include anche budget di categorie non più presenti in tassonomia, così non spariscono in silenzio.
  const names = [
    ...new Set([
      ...categories.map((item) => item.name),
      ...Object.keys(budgets || {}),
    ]),
  ];

  async function handleSubmit(event) {
    event.preventDefault();
    const next = {};
    for (const name of names) {
      const raw = String(values[name] ?? "").trim().replace(",", ".");
      if (raw === "") continue;
      const amount = Number(raw);
      if (!Number.isFinite(amount) || amount < 0) {
        setError(`Importo non valido per "${name}".`);
        return;
      }
      if (amount > 0) next[name] = amount;
    }
    setError("");
    setSaving(true);
    try {
      await onSave(next);
    } catch (err) {
      setError(err?.message || "Salvataggio non riuscito.");
    } finally {
      setSaving(false);
    }
  }

  if (!names.length) {
    return (
      <p className="text-sm text-slate-400">
        Crea prima almeno una categoria nella sezione Organizzazione.
      </p>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        {names.map((name) => (
          <label key={name} className="flex items-center justify-between gap-3">
            <span className="min-w-0 truncate text-sm font-semibold">{name}</span>
            <div className="flex w-32 shrink-0 items-center gap-1">
              <Input
                inputMode="decimal"
                placeholder="—"
                aria-label={`Budget mensile ${name}`}
                value={values[name] ?? ""}
                onChange={(event) =>
                  setValues((current) => ({ ...current, [name]: event.target.value }))
                }
                className="text-right"
              />
              <span className="text-sm text-slate-400">€</span>
            </div>
          </label>
        ))}
      </div>
      {error && (
        <p role="alert" className="text-sm font-semibold text-rose-600">
          {error}
        </p>
      )}
      <Button type="submit" disabled={saving} className="h-11 rounded-xl">
        {saving ? "Salvataggio..." : "Salva budget"}
      </Button>
    </form>
  );
}
