import { useState } from "react";
import { Download, FileUp, Play } from "lucide-react";
import {
  createMicrocategory,
  loadTaxonomy,
  updateMicrocategory,
} from "@/lib/taxonomyDb";
import { updateTransaction } from "@/lib/financeDb";

const norm = (value) => String(value || "").trim().toLowerCase();

function download(name, content) {
  const blob = new Blob([JSON.stringify(content, null, 1)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

// Applica un file di proposte (rinomine, nuove microcategorie, assegnazioni).
// Prima mostra l'anteprima; scrive solo dopo conferma e scarica un file di
// annullamento con i valori precedenti. Salta ogni movimento che nel frattempo
// è cambiato (microcategoria già presente o sottocategoria diversa).
export default function UnifyImport({ transactions, onApplied }) {
  const [plan, setPlan] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");

  async function readFile(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setError("");
    setProgress("");
    try {
      const data = JSON.parse(await file.text());
      if (data.version !== 1 || !Array.isArray(data.assignments))
        throw new Error("Formato del file non riconosciuto");
      const taxonomy = await loadTaxonomy({ includeHidden: true });
      const subs = taxonomy.subcategories;
      const micros = taxonomy.microcategories;
      const subByName = (name) => subs.find((s) => norm(s.name) === norm(name));
      const microOf = (subId, name) =>
        micros.find(
          (m) => m.subcategory_id === subId && norm(m.name) === norm(name),
        );
      const txById = new Map(transactions.map((t) => [t.id, t]));

      const renames = [];
      for (const r of data.renames || []) {
        const sub = subByName(r.subcategory);
        const micro = sub && microOf(sub.id, r.from);
        if (micro) renames.push({ micro, to: r.to, sub });
      }
      const renamedTo = new Map(
        renames.map((r) => [`${r.sub.id}|${norm(r.micro.name)}`, r.to]),
      );
      const toCreate = [];
      for (const m of data.newMicrocategories || []) {
        const sub = subByName(m.subcategory);
        if (sub && !microOf(sub.id, m.name)) toCreate.push({ ...m, sub });
      }
      const created = new Set(toCreate.map((m) => `${m.sub.id}|${norm(m.name)}`));
      const apply = [];
      const skipped = [];
      for (const a of data.assignments) {
        const tx = txById.get(a.transactionId);
        const sub = subByName(a.subcategory);
        if (!tx || !sub || tx.subcategory_id !== sub.id || tx.microcategory_id) {
          skipped.push(a);
          continue;
        }
        const exists = microOf(sub.id, a.microcategory);
        const will = created.has(`${sub.id}|${norm(a.microcategory)}`);
        const renamedFrom = [...renamedTo.values()].includes(a.microcategory);
        if (!exists && !will && !renamedFrom) {
          skipped.push(a);
          continue;
        }
        apply.push({ ...a, sub });
      }
      setPlan({ renames, toCreate, apply, skipped });
    } catch (e) {
      setPlan(null);
      setError(e.message || "File non valido");
    }
  }

  async function run() {
    setBusy(true);
    setError("");
    try {
      const txById = new Map(transactions.map((t) => [t.id, t]));
      download(`annulla-unificazione-${new Date().toISOString().slice(0, 10)}.json`, {
        renames: plan.renames.map((r) => ({ id: r.micro.id, name: r.micro.name })),
        transactions: plan.apply.map((a) => ({
          id: a.transactionId,
          microcategory_id: txById.get(a.transactionId)?.microcategory_id ?? null,
        })),
      });
      for (const r of plan.renames) {
        await updateMicrocategory(r.micro.id, { name: r.to });
      }
      for (const m of plan.toCreate) {
        await createMicrocategory({
          subcategoryId: m.sub.id,
          name: m.name,
          icon: m.icon,
        });
      }
      const taxonomy = await loadTaxonomy({ includeHidden: true });
      let done = 0;
      for (const a of plan.apply) {
        const micro = taxonomy.microcategories.find(
          (m) => m.subcategory_id === a.sub.id && norm(m.name) === norm(a.microcategory),
        );
        if (!micro) continue;
        await updateTransaction(a.transactionId, { microcategoryId: micro.id });
        done += 1;
        setProgress(`${done} / ${plan.apply.length} movimenti aggiornati`);
      }
      setProgress(`Fatto: ${done} movimenti aggiornati`);
      setPlan(null);
      await onApplied?.();
    } catch (e) {
      setError(`Interrotto: ${e.message || e}. Le modifiche già fatte restano; ricarica il file per riprendere.`);
    } finally {
      setBusy(false);
    }
  }

  const byMicro = new Map();
  for (const a of plan?.apply || []) {
    const key = `${a.sub.name} › ${a.microcategory}`;
    byMicro.set(key, (byMicro.get(key) || 0) + 1);
  }

  return (
    <div className="space-y-3 text-sm">
      <p className="text-slate-500 dark:text-slate-400">
        Carica un file di proposte: vedi l&apos;anteprima, e solo dopo la tua conferma
        le modifiche vengono salvate. Prima di scrivere viene scaricato un file per annullare.
      </p>
      <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 font-medium hover:bg-slate-50 dark:border-white/15 dark:hover:bg-white/5">
        <FileUp size={15} /> Scegli file .json
        <input type="file" accept="application/json,.json" className="hidden" onChange={readFile} disabled={busy} />
      </label>
      {error && <p className="text-rose-500">{error}</p>}
      {progress && <p className="text-emerald-600 dark:text-emerald-300">{progress}</p>}
      {plan && (
        <div className="space-y-3 rounded-xl border border-slate-200 p-3 dark:border-white/10">
          <p className="font-semibold">Anteprima</p>
          <ul className="list-disc space-y-1 pl-5">
            {plan.renames.map((r) => (
              <li key={r.micro.id}>
                Rinomina «{r.micro.name}» → «{r.to}» ({r.sub.name})
              </li>
            ))}
            {plan.toCreate.map((m) => (
              <li key={`${m.sub.id}${m.name}`}>
                Nuova microcategoria «{m.name}» in {m.sub.name}
              </li>
            ))}
            {[...byMicro.entries()].map(([key, n]) => (
              <li key={key}>
                {n} movimenti → {key}
              </li>
            ))}
          </ul>
          {plan.skipped.length > 0 && (
            <p className="text-slate-500">
              {plan.skipped.length} movimenti saltati perché già modificati o non trovati.
            </p>
          )}
          <button
            type="button"
            onClick={run}
            disabled={busy || plan.apply.length === 0}
            className="cta-button inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 font-semibold text-white disabled:opacity-50"
          >
            {busy ? <Download size={15} /> : <Play size={15} />}
            {busy ? "Applico…" : `Applica ${plan.apply.length} modifiche`}
          </button>
        </div>
      )}
    </div>
  );
}
