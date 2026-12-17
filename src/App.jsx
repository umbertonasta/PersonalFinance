import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  BarChart3,
  Building2,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CircleHelp,
  Cloud,
  Database,
  Download,
  Edit3,
  Inbox,
  Landmark,
  Link2,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  Trash2,
  Upload,
  Wallet,
  X,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  createInstallmentPlan,
  createTransaction,
  deleteInstallmentPlan,
  deleteTransaction,
  deleteMerchantRule,
  loadFinanceData,
  saveBudgets,
  setTransactionTags,
  updateMerchantRule,
  updateTransaction,
  updateInstallmentPlan,
  linkTransactionToInstallment,
  unlinkTransactionFromInstallment,
  upsertMerchantRule,
} from "@/lib/financeDb";
const CsvImporter = lazy(() => import("@/components/CsvImporter"));
import { importCsvTransactions } from "@/lib/csvFinanceDb";
const TaxonomyManager = lazy(() => import("@/components/taxonomy/TaxonomyManager"));
import { loadTaxonomy } from "@/lib/taxonomyDb";
import BudgetEditor from "@/components/BudgetEditor";
const TransactionDetailsEditor = lazy(() => import("@/components/transactions/TransactionDetailsEditor"));
const OverviewDashboard = lazy(() => import("@/components/dashboard/OverviewDashboard"));

const euro = new Intl.NumberFormat("it-IT", {
  style: "currency",
  currency: "EUR",
});
const pad2 = (n) => String(n).padStart(2, "0");
// Data/mese nel fuso orario locale (toISOString usa UTC e sbaglia giorno dopo mezzanotte).
const localDateKey = (d = new Date()) =>
  `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const currentMonth = localDateKey().slice(0, 7);
const today = () => localDateKey();
const monthKey = (d) => d.slice(0, 7);
const labelMonth = (key) =>
  new Date(`${key}-01T12:00:00`).toLocaleDateString("it-IT", {
    month: "long",
    year: "numeric",
  });
const shiftMonth = (key, n) => {
  const d = new Date(`${key}-01T12:00:00`);
  d.setMonth(d.getMonth() + n);
  return localDateKey(d).slice(0, 7);
};

const CATEGORIES = [
  { name: "Casa", icon: "🏠", color: "#8b5cf6" },
  { name: "Alimentari", icon: "🛒", color: "#10b981" },
  { name: "Trasporti", icon: "🚗", color: "#3b82f6" },
  { name: "Tempo libero", icon: "🎉", color: "#f59e0b" },
  { name: "Shopping", icon: "🛍️", color: "#ec4899" },
  { name: "Salute", icon: "❤️", color: "#ef4444" },
  { name: "Formazione", icon: "📚", color: "#06b6d4" },
  { name: "Viaggi", icon: "✈️", color: "#14b8a6" },
  { name: "Abbonamenti", icon: "🔁", color: "#6366f1" },
  { name: "Investimenti", icon: "📈", color: "#0f766e" },
  { name: "Altro", icon: "📦", color: "#64748b" },
];
const cat = (name) =>
  CATEGORIES.find((c) => c.name === name) || {
    name: name || "Da classificare",
    icon: "❓",
    color: "#f97316",
  };

function needsClassification(transaction) {
  return (
    Boolean(transaction) &&
    (transaction.review_status !== "verified" || !transaction.category_id)
  );
}

const demoImports = [
  {
    type: "expense",
    amount: 35,
    date: today(),
    description: "ESSO STAZIONE 4821",
    raw_description: "PAGAMENTO CARTA ESSO STAZIONE 4821",
    normalized_merchant: "Esso",
    external_id: `mock-${Date.now()}-1`,
    bank_status: "booked",
  },
  {
    type: "expense",
    amount: 12,
    date: today(),
    description: "SUMUP *BAR CENTRALE",
    raw_description: "SUMUP *BAR CENTRALE VARESE",
    normalized_merchant: "Bar Centrale",
    external_id: `mock-${Date.now()}-2`,
    bank_status: "booked",
  },
  {
    type: "expense",
    amount: 7.99,
    date: today(),
    description: "PP*492047",
    raw_description: "PAGAMENTO PP*492047",
    normalized_merchant: "",
    external_id: `mock-${Date.now()}-3`,
    bank_status: "pending",
  },
];

function extractMerchantPattern(rawDescription) {
  return String(rawDescription || "")
    .toUpperCase()
    .replace(/^PAGAMENTO CARTA\s+/, "")
    .replace(/^PAGAMENTO POS\s+/, "")
    .replace(/^PAGAMENTO\s+/, "")
    .replace(/\s+/g, " ")
    .trim();
}

function classify(raw, rules) {
  const originalText = String(
    raw.raw_description || raw.description || "",
  ).toUpperCase();

  if (/KLARNA/i.test(originalText)) {
    return {
      normalized_merchant:
        raw.normalized_merchant || raw.description || "Klarna",
      category: null,
      category_id: null,
      subcategory_id: null,
      microcategory_id: null,
      suggested_category: null,
      confidence: 0,
      review_status: "needs_review",
    };
  }
  const personalRule = rules.find((rule) => {
    return rule.active && originalText.includes(rule.pattern.toUpperCase());
  });

  if (personalRule) {
    return {
      description: personalRule.normalized_merchant || raw.description,
      normalized_merchant: personalRule.normalized_merchant || "",
      category: personalRule.category,
      category_id: personalRule.category_id || null,
      subcategory_id: personalRule.subcategory_id || null,
      microcategory_id: personalRule.remember_microcategory
        ? personalRule.microcategory_id || null
        : null,
      suggested_category: null,
      confidence: 1,
      review_status: "verified",
      rule_id: personalRule.id,
    };
  }

  const knownMerchants = [
    {
      pattern: "ESSELUNGA",
      merchant: "Esselunga",
      category: "Alimentari",
      confidence: 0.98,
    },
    {
      pattern: "LIDL",
      merchant: "Lidl",
      category: "Alimentari",
      confidence: 0.98,
    },
    {
      pattern: "NETFLIX",
      merchant: "Netflix",
      category: "Abbonamenti",
      confidence: 0.99,
    },
    {
      pattern: "SPOTIFY",
      merchant: "Spotify",
      category: "Abbonamenti",
      confidence: 0.99,
    },
    {
      pattern: "TRENORD",
      merchant: "Trenord",
      category: "Trasporti",
      confidence: 0.98,
    },
    {
      pattern: "ESSO",
      merchant: "Esso",
      category: "Trasporti",
      confidence: 0.96,
    },
    {
      pattern: "AMZN",
      merchant: "Amazon",
      category: "Shopping",
      confidence: 0.64,
    },
    {
      pattern: "AMAZON",
      merchant: "Amazon",
      category: "Shopping",
      confidence: 0.64,
    },
    {
      pattern: "BOOKING",
      merchant: "Booking",
      category: "Viaggi",
      confidence: 0.84,
    },
  ];

  const knownMerchant = knownMerchants.find((item) => {
    return originalText.includes(item.pattern);
  });

  if (!knownMerchant) {
    return {
      normalized_merchant: "",
      category: null,
      suggested_category: null,
      confidence: 0.1,
      review_status: "unclassified",
    };
  }

  if (knownMerchant.confidence >= 0.9) {
    return {
      description: knownMerchant.merchant,
      normalized_merchant: knownMerchant.merchant,
      category: knownMerchant.category,
      suggested_category: null,
      confidence: knownMerchant.confidence,
      review_status: "verified",
    };
  }

  return {
    description: knownMerchant.merchant,
    normalized_merchant: knownMerchant.merchant,
    category: null,
    suggested_category: knownMerchant.category,
    confidence: knownMerchant.confidence,
    review_status: "needs_review",
  };
}

function LazyFallback() {
  return (
    <div className="grid min-h-[30vh] place-items-center" role="status" aria-label="Caricamento">
      <RefreshCw className="animate-spin text-slate-400" />
    </div>
  );
}

function Modal({ open, onClose, children, wide = false }) {
  const panelRef = useRef(null);
  // onClose è quasi sempre una funzione inline: lo teniamo in un ref così l'effetto
  // (focus iniziale) parte solo all'apertura e non ad ogni render.
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    if (!open) return undefined;
    const previouslyFocused = document.activeElement;
    const panel = panelRef.current;
    const focusables = () =>
      panel
        ? [
            ...panel.querySelectorAll(
              'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
            ),
          ]
        : [];
    (focusables()[0] || panel)?.focus();

    function onKeyDown(event) {
      if (event.key === "Escape") {
        event.stopPropagation();
        onCloseRef.current?.();
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusables();
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      if (previouslyFocused instanceof HTMLElement) previouslyFocused.focus();
    };
  }, [open]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/50 p-0 backdrop-blur-sm sm:items-center sm:p-4"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onMouseDown={onClose}
        >
          <motion.div
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            tabIndex={-1}
            initial={{ y: 40, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 30, opacity: 0 }}
            className={`max-h-[92vh] w-full overflow-auto rounded-t-2xl border border-slate-200 bg-white p-6 text-slate-950 shadow-2xl outline-none dark:border-white/10 dark:bg-slate-900 dark:text-slate-100 sm:rounded-2xl ${wide ? "max-w-3xl" : "max-w-xl"}`}
            onMouseDown={(e) => e.stopPropagation()}
          >
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function App() {
  const [databaseStatus, setDatabaseStatus] = useState("checking");
  const [databaseMessage, setDatabaseMessage] = useState(
    "Verifica del database in corso",
  );
  const [refreshing, setRefreshing] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [savingMovement, setSavingMovement] = useState(false);
  const [confirmDialog, setConfirmDialog] = useState(null);
  const [toast, setToast] = useState(null);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState(null);
  const hasLoadedOnce = useRef(false);
  const [transactions, setTransactions] = useState([]);
  const [installmentPlans, setInstallmentPlans] = useState([]);
  const [rules, setRules] = useState([]);
  const [accounts, setAccounts] = useState([]);
  const [showAllRules, setShowAllRules] = useState(false);
  const [editingRule, setEditingRule] = useState(null);
  const [savingRule, setSavingRule] = useState(false);
  const [ruleTaxonomy, setRuleTaxonomy] = useState({
    categories: [],
    subcategories: [],
    microcategories: [],
  });
  const [budgets, setBudgets] = useState({});
  const [month, setMonth] = useState(currentMonth);
  const [tab, setTab] = useState("dashboard");
  const [txModal, setTxModal] = useState(false);
  const [bankModal, setBankModal] = useState(false);
  const [csvModal, setCsvModal] = useState(false);
  const [reviewItem, setReviewItem] = useState(null);
  const [selectedPendingIds, setSelectedPendingIds] = useState([]);
  const [bulkClassification, setBulkClassification] = useState(null);
  const [savingBulk, setSavingBulk] = useState(false);
  const [search, setSearch] = useState("");
  const [form, setForm] = useState({
    type: "expense",
    amount: "",
    date: today(),
    description: "",
    category: "Alimentari",
    recurring: false,
  });
  const [syncing, setSyncing] = useState(false);

  async function refreshCloudData(showFeedback = false) {
    setRefreshing(true);
    try {
      const cloudData = await loadFinanceData();
      setTransactions(cloudData.transactions);
      setRules(cloudData.rules);
      setBudgets(cloudData.budgets);
      setInstallmentPlans(cloudData.installmentPlans || []);
      if (cloudData.accounts.length > 0) setAccounts(cloudData.accounts);
      hasLoadedOnce.current = true;
      setLoadError(null);
      setDatabaseStatus("connected");
      setDatabaseMessage(
        `Database collegato. Transazioni cloud trovate: ${cloudData.transactions.length}`,
      );
      if (showFeedback)
        setToast({ type: "success", message: "Dati aggiornati dal cloud" });
    } catch (error) {
      console.error("Errore durante il caricamento cloud:", error);
      setDatabaseStatus("error");
      setDatabaseMessage(error.message || "Errore di connessione");
      // Al primo caricamento non mostriamo un'app vuota/finta: schermata di errore con "Riprova".
      if (!hasLoadedOnce.current) {
        setLoadError(error.message || "Errore di connessione");
      }
      setToast({
        type: "error",
        message: error.message || "Caricamento non riuscito",
      });
    } finally {
      setRefreshing(false);
      setReady(true);
    }
  }

  useEffect(() => {
    refreshCloudData();
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    setSelectedPendingIds([]);
  }, [month, tab]);

  const monthTx = useMemo(
    () => transactions.filter((t) => monthKey(t.date) === month),
    [transactions, month],
  );
  const pending = transactions.filter(needsClassification);
  const filtered = monthTx
    .filter((t) =>
      `${t.description} ${t.raw_description || ""} ${t.category || ""}`
        .toLowerCase()
        .includes(search.toLowerCase()),
    )
    .sort((a, b) => b.date.localeCompare(a.date));

  function openNewMovement() {
    setEditingId(null);
    setForm({
      type: "expense",
      amount: "",
      date: today(),
      description: "",
      category: "Alimentari",
      recurring: false,
    });
    setTxModal(true);
  }

  function openEditMovement(transaction) {
    setEditingId(transaction.id);
    setForm({
      type: transaction.type,
      amount: String(transaction.amount),
      date: transaction.date,
      description: transaction.description,
      category:
        transaction.category ||
        (transaction.type === "income" ? "Stipendio" : "Altro"),
      recurring: Boolean(transaction.recurring),
    });
    setTxModal(true);
  }

  async function syncDemo() {
    setSyncing(true);
    try {
      const ids = new Set(
        transactions.map((item) => item.external_id).filter(Boolean),
      );
      const createdItems = [];
      for (const raw of demoImports.filter(
        (item) => !ids.has(item.external_id),
      )) {
        createdItems.push(
          await createTransaction({
            recurring: false,
            source: "bank",
            ...raw,
            ...classify(raw, rules),
          }),
        );
      }
      setTransactions((previous) => [...createdItems, ...previous]);
      setBankModal(false);
      setTab("inbox");
      setToast({
        type: "success",
        message: `${createdItems.length} movimenti demo importati`,
      });
    } catch (error) {
      setToast({
        type: "error",
        message: error.message || "Sincronizzazione non riuscita",
      });
    } finally {
      setSyncing(false);
    }
  }

  async function handleUpdateInstallmentPlan(planId, changes) {
    const updated = await updateInstallmentPlan(planId, changes);
    setInstallmentPlans((current) => current.map((item) => item.id === updated.id ? updated : item));
    setToast({ type: "success", message: "Piano rateale aggiornato" });
    return updated;
  }

  async function handleLinkInstallmentTransaction(transactionId, planId, installmentNumber) {
    const updated = await linkTransactionToInstallment(transactionId, planId, installmentNumber);
    setTransactions((current) => current.map((item) => item.id === updated.id ? updated : item));
    setToast({ type: "success", message: "Movimento collegato alla rata" });
    return updated;
  }

  async function handleUnlinkInstallmentTransaction(transactionId) {
    const updated = await unlinkTransactionFromInstallment(transactionId);
    setTransactions((current) => current.map((item) => item.id === updated.id ? updated : item));
    setToast({ type: "success", message: "Movimento scollegato dal piano" });
    return updated;
  }

  function requestDeleteInstallmentPlan(plan) {
    const linkedTransactions = transactions.filter(
      (item) => item.installment_plan_id === plan.id,
    );

    setConfirmDialog({
      title: "Eliminare il piano rateale?",
      message: plan.name,
      detail: `Il piano verrà eliminato. ${linkedTransactions.length} ${linkedTransactions.length === 1 ? "movimento sarà conservato e rimandato" : "movimenti saranno conservati e rimandati"} nel limbo, mantenendo importo, data, categoria, note e tag.`,
      confirmLabel: "Elimina piano",
      danger: true,
      action: async () => {
        const affectedCount = await deleteInstallmentPlan(plan.id);

        setInstallmentPlans((current) =>
          current.filter((item) => item.id !== plan.id),
        );
        setTransactions((current) =>
          current.map((item) =>
            item.installment_plan_id === plan.id
              ? {
                  ...item,
                  installment_plan_id: null,
                  installment_number: null,
                  review_status: "needs_review",
                }
              : item,
          ),
        );

        setToast({
          type: "success",
          message: `${plan.name} eliminato. ${affectedCount} ${affectedCount === 1 ? "movimento spostato" : "movimenti spostati"} nel limbo.`,
        });
      },
    });
  }

  function requestDelete(transaction) {
    setConfirmDialog({
      title: "Eliminare il movimento?",
      message: `${transaction.description} · ${euro.format(transaction.amount)}`,
      detail:
        "Il movimento verrà eliminato anche da Supabase e dagli altri dispositivi.",
      confirmLabel: "Elimina movimento",
      danger: true,
      action: async () => {
        await deleteTransaction(transaction.id);
        setTransactions((previous) =>
          previous.filter((item) => item.id !== transaction.id),
        );
        setToast({ type: "success", message: "Movimento eliminato" });
      },
    });
  }

  async function runConfirmedAction() {
    if (!confirmDialog?.action) return;
    const action = confirmDialog.action;
    setConfirmDialog((current) => ({ ...current, loading: true }));
    try {
      await action();
      setConfirmDialog(null);
    } catch (error) {
      setConfirmDialog(null);
      setToast({
        type: "error",
        message: error.message || "Operazione non riuscita",
      });
    }
  }

  async function openBulkClassification() {
    if (selectedPendingIds.length < 2) return;
    try {
      const taxonomy = await loadTaxonomy({ includeHidden: false });
      setRuleTaxonomy(taxonomy);
      setBulkClassification({
        categoryId: "",
        subcategoryId: "",
        microcategoryId: "",
      });
    } catch (error) {
      setToast({
        type: "error",
        message: error.message || "Impossibile caricare le categorie",
      });
    }
  }

  async function saveBulkClassification() {
    if (!bulkClassification?.categoryId) return;
    const category = ruleTaxonomy.categories.find(
      (item) => item.id === bulkClassification.categoryId,
    );
    if (!category) return;
    setSavingBulk(true);
    try {
      const selectedSet = new Set(selectedPendingIds);
      const rows = transactions.filter((item) => selectedSet.has(item.id));
      const results = await Promise.all(
        rows.map((item) =>
          updateTransaction(item.id, {
            category: category.name,
            categoryId: category.id,
            subcategoryId: bulkClassification.subcategoryId || null,
            microcategoryId: bulkClassification.microcategoryId || null,
            suggested_category: null,
            confidence: 1,
            review_status: "verified",
          }),
        ),
      );
      const updated = new Map(results.map((item) => [item.id, item]));
      setTransactions((current) =>
        current.map((item) => updated.get(item.id) || item),
      );
      setSelectedPendingIds([]);
      setBulkClassification(null);
      setToast({
        type: "success",
        message: `${results.length} movimenti classificati insieme`,
      });
    } catch (error) {
      setToast({
        type: "error",
        message: error.message || "Classificazione multipla non riuscita",
      });
    } finally {
      setSavingBulk(false);
    }
  }

  async function saveDetailedMovement(details) {
    setSavingMovement(true);
    try {
      const baseChanges = {
        type: details.type,
        amount: details.amount,
        date: details.date,
        description: details.description,
        normalized_merchant: details.description,
        category: details.category,
        categoryId: details.categoryId,
        subcategoryId: details.subcategoryId || null,
        microcategoryId: details.microcategoryId || null,
        notes: details.notes || null,
        recurring: details.recurring,
        suggested_category: null,
        confidence: 1,
        review_status: "verified",
        installmentPlanId:
          details.installment?.mode === "existing"
            ? details.installment.planId
            : null,
        installmentNumber:
          details.installment?.mode === "existing"
            ? details.installment.installmentNumber
            : null,
      };
      if (details.installment?.mode === "new") {
        const plan = await createInstallmentPlan({
          ...details.installment,
          expectedInstallmentAmount:
            details.installment.expectedInstallmentAmount || details.amount,
        });
        baseChanges.installmentPlanId = plan.id;
        baseChanges.installmentNumber = 1;
        setInstallmentPlans((current) => [...current, plan]);
      }

      if (editingId) {
        const updated = await updateTransaction(editingId, baseChanges);
        const tagIds = await setTransactionTags(editingId, details.tagIds);
        setTransactions((previous) =>
          previous.map((item) =>
            item.id === updated.id ? { ...updated, tag_ids: tagIds } : item,
          ),
        );
        setToast({
          type: "success",
          message: "Movimento aggiornato con tutti i dettagli",
        });
      } else {
        const created = await createTransaction({
          ...baseChanges,
          raw_description: details.description,
          review_status: "verified",
          confidence: 1,
          source: "manual",
          bank_status: "booked",
        });
        const tagIds = await setTransactionTags(created.id, details.tagIds);
        setTransactions((previous) => [
          { ...created, tag_ids: tagIds },
          ...previous,
        ]);
        setToast({ type: "success", message: "Movimento aggiunto" });
      }

      setTxModal(false);
      setEditingId(null);
    } catch (error) {
      setToast({
        type: "error",
        message: error.message || "Salvataggio non riuscito",
      });
    } finally {
      setSavingMovement(false);
    }
  }

  async function saveDetailedReview(details) {
    if (!reviewItem) return;
    setSavingMovement(true);
    try {
      const changes = {
        type: details.type,
        amount: details.amount,
        date: details.date,
        description: details.description,
        normalized_merchant: details.description,
        category: details.category,
        categoryId: details.categoryId,
        subcategoryId: details.subcategoryId || null,
        microcategoryId: details.microcategoryId || null,
        notes: details.notes || null,
        recurring: details.recurring,
        suggested_category: null,
        confidence: 1,
        review_status: "verified",
        installmentPlanId:
          details.installment?.mode === "existing"
            ? details.installment.planId
            : null,
        installmentNumber:
          details.installment?.mode === "existing"
            ? details.installment.installmentNumber
            : null,
      };

      let createdPlan = null;
      if (details.installment?.mode === "new") {
        createdPlan = await createInstallmentPlan({
          ...details.installment,
          expectedInstallmentAmount:
            details.installment.expectedInstallmentAmount || details.amount,
        });
        changes.installmentPlanId = createdPlan.id;
        changes.installmentNumber = 1;
      }

      const updated = await updateTransaction(reviewItem.id, changes);
      const tagIds = await setTransactionTags(reviewItem.id, details.tagIds);
      const complete = { ...updated, tag_ids: tagIds };

      if (createdPlan) {
        setInstallmentPlans((current) => [...current, createdPlan]);
      }
      setTransactions((previous) =>
        previous.map((item) => (item.id === complete.id ? complete : item)),
      );

      const pattern = extractMerchantPattern(
        reviewItem.raw_description || reviewItem.description,
      );
      if (
        details.remember &&
        pattern.length >= 3 &&
        details.description.length >= 3
      ) {
        const savedRule = await upsertMerchantRule({
          pattern,
          normalized_merchant: details.description,
          category: details.category,
          categoryId: details.categoryId,
          subcategoryId: details.subcategoryId || null,
          microcategoryId: details.microcategoryId || null,
          rememberMicrocategory: details.rememberMicrocategory,
          active: true,
        });
        setRules((previous) => {
          const found = previous.some(
            (rule) => rule.pattern.toUpperCase() === pattern,
          );
          return found
            ? previous.map((rule) =>
                rule.pattern.toUpperCase() === pattern ? savedRule : rule,
              )
            : [...previous, savedRule];
        });
      }

      setReviewItem(null);
      setToast({
        type: "success",
        message: details.installment
          ? "Rata classificata e piano aggiornato"
          : "Transazione classificata in dettaglio",
      });
    } catch (error) {
      setToast({
        type: "error",
        message: error.message || "Classificazione non riuscita",
      });
    } finally {
      setSavingMovement(false);
    }
  }

  async function handleCsvImport(csvTransactions) {
    const result = await importCsvTransactions(csvTransactions);

    if (result.inserted.length > 0) {
      setTransactions((previousTransactions) => {
        const combined = [...result.inserted, ...previousTransactions];

        return combined.sort((first, second) => {
          return second.date.localeCompare(first.date);
        });
      });
    }

    setCsvModal(false);

    if (result.insertedCount === 0) {
      setToast({
        type: "success",
        message: `Nessun nuovo movimento. ${result.duplicateCount} duplicati ignorati.`,
      });

      return;
    }

    const message =
      result.duplicateCount > 0
        ? `${result.insertedCount} movimenti importati. ${result.duplicateCount} duplicati ignorati.`
        : `${result.insertedCount} movimenti importati correttamente.`;

    setToast({
      type: "success",
      message,
    });

    setDatabaseMessage(
      `Database collegato. Transazioni cloud trovate: ${
        transactions.length + result.insertedCount
      }`,
    );
  }

  useEffect(() => {
    if (tab !== "settings") return;
    let cancelled = false;
    loadTaxonomy({ includeHidden: false })
      .then((data) => {
        if (!cancelled) setRuleTaxonomy(data);
      })
      .catch((error) => {
        if (!cancelled) {
          setToast({
            type: "error",
            message:
              error.message || "Impossibile caricare categorie e dettagli",
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [tab]);

  async function saveEditedRule() {
    if (!editingRule) return;
    setSavingRule(true);
    try {
      const saved = await updateMerchantRule(editingRule.id, {
        pattern: editingRule.pattern,
        normalized_merchant: editingRule.normalized_merchant,
        category: editingRule.category,
        category_id: editingRule.category_id,
        subcategory_id: editingRule.subcategory_id,
        microcategory_id:
          editingRule.microcategoryChoice === "__omit__"
            ? null
            : editingRule.microcategory_id,
        remember_microcategory:
          editingRule.microcategoryChoice !== "__omit__" &&
          Boolean(editingRule.microcategory_id),
        active: editingRule.active,
      });
      setRules((current) =>
        current.map((item) => (item.id === saved.id ? saved : item)),
      );
      setEditingRule(null);
      setToast({ type: "success", message: "Regola aggiornata" });
    } catch (error) {
      setToast({
        type: "error",
        message: error.message || "Aggiornamento non riuscito",
      });
    } finally {
      setSavingRule(false);
    }
  }

  function removeRule(rule) {
    setConfirmDialog({
      title: "Elimina regola di classificazione",
      message: `Vuoi eliminare la regola per “${rule.normalized_merchant || rule.pattern}”?`,
      detail:
        "I movimenti già classificati resteranno invariati. La regola non verrà più applicata ai nuovi import.",
      confirmLabel: "Elimina regola",
      danger: true,
      action: async () => {
        await deleteMerchantRule(rule.id);
        setRules((current) => current.filter((item) => item.id !== rule.id));
        if (editingRule?.id === rule.id) setEditingRule(null);
        setToast({ type: "success", message: "Regola eliminata" });
      },
    });
  }

  async function toggleRule(rule) {
    try {
      const saved = await updateMerchantRule(rule.id, {
        ...rule,
        active: !rule.active,
      });
      setRules((current) =>
        current.map((item) => (item.id === saved.id ? saved : item)),
      );
    } catch (error) {
      setToast({
        type: "error",
        message: error.message || "Modifica non riuscita",
      });
    }
  }

  function exportBackup() {
    const blob = new Blob(
      [
        JSON.stringify(
          { version: 2, transactions, rules, accounts, budgets },
          null,
          2,
        ),
      ],
      { type: "application/json" },
    );
    const u = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = u;
    a.download = `finanze-v2-${today()}.json`;
    a.click();
    URL.revokeObjectURL(u);
  }

  if (!ready)
    return (
      <div className="grid min-h-screen place-items-center bg-slate-950 text-white">
        <RefreshCw className="animate-spin" />
      </div>
    );
  if (loadError)
    return (
      <div className="grid min-h-screen place-items-center bg-slate-950 p-6 text-white">
        <div className="max-w-md text-center">
          <h1 className="text-xl font-semibold">Non riesco a caricare i tuoi dati</h1>
          <p className="mt-3 text-sm text-slate-300">
            I dati non sono stati toccati: è solo il caricamento che non è riuscito.
          </p>
          <p className="mt-2 break-words text-xs text-slate-500">{loadError}</p>
          <Button
            className="mt-6 h-11 rounded-xl"
            disabled={refreshing}
            onClick={() => {
              setReady(false);
              refreshCloudData();
            }}
          >
            {refreshing ? "Riprovo..." : "Riprova"}
          </Button>
        </div>
      </div>
    );
  return (
    <div className="app-shell h-[100dvh] w-full max-w-full overflow-hidden bg-[var(--page)] text-slate-950 transition-colors duration-300  dark:text-slate-100">
      <div className="mx-auto h-full w-full min-w-0 max-w-[1520px] overflow-x-hidden overflow-y-auto px-3 pb-28 [overscroll-behavior-y:contain] sm:px-6 sm:pb-8">
        <header className="app-header sticky top-0 z-40 -mx-3 mb-4 flex h-14 items-center gap-3 border-b border-black/[0.06] bg-[var(--page)]/90 px-3 backdrop-blur-md dark:border-white/[0.07] sm:-mx-6 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="brand-logo grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-indigo-600 text-white dark:bg-emerald-300 dark:text-slate-950">
              <Landmark size={17} />
            </div>
            <h1 className="hidden truncate text-sm font-semibold tracking-tight text-slate-950 dark:text-white lg:block">
              Il mio patrimonio
            </h1>
          </div>

          <nav
            className="ml-2 hidden items-center gap-0.5 sm:flex"
            aria-label="Sezioni"
          >
            {[
              ["dashboard", "Panoramica", Wallet],
              [
                "inbox",
                `Da classificare${pending.length ? ` · ${pending.length}` : ""}`,
                Inbox,
              ],
              ["movements", "Movimenti", BarChart3],
              ["settings", "Sistema", Settings2],
            ].map(([id, label, Icon]) => (
              <button
                key={id}
                onClick={() => setTab(id)}
                aria-current={tab === id ? "page" : undefined}
                className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[0.82rem] font-medium transition ${
                  tab === id
                    ? "bg-slate-950/[0.06] text-slate-950 dark:bg-white/10 dark:text-white"
                    : "text-slate-500 hover:bg-slate-950/[0.04] hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/5 dark:hover:text-white"
                }`}
              >
                <Icon size={15} />
                {label}
              </button>
            ))}
          </nav>

          <div className="ml-auto flex items-center gap-2">
            <div className="flex items-center rounded-lg border border-black/[0.08] bg-white/60 dark:border-white/10 dark:bg-white/5">
              <button
                className="p-1.5 text-slate-500 hover:text-slate-950 dark:hover:text-white"
                onClick={() => setMonth(shiftMonth(month, -1))}
                aria-label="Mese precedente"
              >
                <ChevronLeft size={16} />
              </button>
              <b className="min-w-28 px-1 text-center text-[0.82rem] font-semibold capitalize">
                {labelMonth(month)}
              </b>
              <button
                className="p-1.5 text-slate-500 hover:text-slate-950 dark:hover:text-white"
                onClick={() => setMonth(shiftMonth(month, 1))}
                aria-label="Mese successivo"
              >
                <ChevronRight size={16} />
              </button>
            </div>
            <div className="hidden items-center gap-1 sm:flex">
              <button
                className="grid h-8 w-8 place-items-center rounded-lg text-slate-500 hover:bg-slate-950/[0.05] hover:text-slate-950 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-white"
                onClick={() => refreshCloudData(true)}
                disabled={refreshing}
                title="Aggiorna dati"
                aria-label="Aggiorna dati"
              >
                <RefreshCw
                  size={15}
                  className={refreshing ? "animate-spin" : ""}
                />
              </button>
              <button
                className="grid h-8 w-8 place-items-center rounded-lg text-slate-500 hover:bg-slate-950/[0.05] hover:text-slate-950 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-white"
                onClick={() => setBankModal(true)}
                title="Conti"
                aria-label="Conti"
              >
                <Link2 size={15} />
              </button>
              <button
                className="grid h-8 w-8 place-items-center rounded-lg text-slate-500 hover:bg-slate-950/[0.05] hover:text-slate-950 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-white"
                onClick={() => setCsvModal(true)}
                title="Importa CSV"
                aria-label="Importa CSV"
              >
                <Upload size={15} />
              </button>
              <button
                className="cta-button ml-1 flex h-8 items-center gap-1.5 rounded-lg bg-indigo-600 px-3 text-[0.82rem] font-semibold text-white hover:bg-indigo-500 dark:bg-emerald-300 dark:text-slate-950 dark:hover:bg-emerald-200"
                onClick={openNewMovement}
              >
                <Plus size={15} />
                Movimento
              </button>
            </div>
          </div>
        </header>

        {tab === "dashboard" && (
          <Suspense fallback={<LazyFallback />}>
          <OverviewDashboard
            transactions={transactions}
            budgets={budgets}
            month={month}
            onOpenInbox={() => setTab("inbox")}
            onEditTransaction={openEditMovement}
            installmentPlans={installmentPlans}
            onDeleteInstallmentPlan={requestDeleteInstallmentPlan}
            onUpdateInstallmentPlan={handleUpdateInstallmentPlan}
            onLinkInstallmentTransaction={handleLinkInstallmentTransaction}
            onUnlinkInstallmentTransaction={handleUnlinkInstallmentTransaction}
          />
          </Suspense>
        )}
        {tab === "inbox" && (
          <motion.main
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
          >
            <Panel
              title="Da classificare"
              subtitle="Nessuna categoria viene assegnata senza sufficiente certezza"
            >
              <div className="mb-5 rounded-2xl bg-orange-50 p-4 text-sm text-orange-900">
                <b>Come funziona:</b> entrate e spese non ancora classificate
                restano nel limbo finché non assegni una categoria completa.
              </div>
              {pending.length ? (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800/45">
                    <label className="flex cursor-pointer items-center gap-2 text-sm font-bold">
                      <input
                        type="checkbox"
                        checked={
                          pending.length > 0 &&
                          selectedPendingIds.length === pending.length
                        }
                        onChange={(event) =>
                          setSelectedPendingIds(
                            event.target.checked
                              ? pending.map((item) => item.id)
                              : [],
                          )
                        }
                        className="h-4 w-4 accent-blue-600"
                      />
                      Seleziona tutti, entrate e spese
                    </label>
                    <div className="flex items-center gap-2">
                      {selectedPendingIds.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setSelectedPendingIds([])}
                          className="rounded-xl px-3 py-2 text-xs font-bold text-slate-500 hover:bg-white dark:hover:bg-slate-700"
                        >
                          Deseleziona
                        </button>
                      )}
                      <Button
                        type="button"
                        onClick={openBulkClassification}
                        disabled={selectedPendingIds.length < 2}
                        className="rounded-xl"
                      >
                        Classifica insieme ({selectedPendingIds.length})
                      </Button>
                    </div>
                  </div>
                  {pending.map((t) => {
                    const selected = selectedPendingIds.includes(t.id);
                    return (
                      <div
                        key={t.id}
                        className={`flex w-full items-center gap-3 rounded-2xl border bg-white p-4 text-left shadow-sm transition dark:bg-slate-900 ${selected ? "border-blue-500 ring-2 ring-blue-500/15" : "border-orange-100 hover:border-orange-300 dark:border-orange-500/20"}`}
                      >
                        <input
                          type="checkbox"
                          checked={selected}
                          onChange={(event) =>
                            setSelectedPendingIds((current) =>
                              event.target.checked
                                ? [...new Set([...current, t.id])]
                                : current.filter((id) => id !== t.id),
                            )
                          }
                          className="h-5 w-5 shrink-0 accent-blue-600"
                          aria-label={`Seleziona ${t.description}`}
                        />
                        <button
                          type="button"
                          onClick={() => setReviewItem(t)}
                          className="flex min-w-0 flex-1 items-center gap-3 text-left"
                        >
                          <div className="grid h-11 w-11 place-items-center rounded-2xl bg-orange-100 text-xl">
                            ❓
                          </div>
                          <div className="min-w-0 flex-1">
                            <b className="block truncate">{t.description}</b>
                            <span className="text-xs text-slate-400">
                              {new Date(
                                `${t.date}T12:00:00`,
                              ).toLocaleDateString("it-IT")}{" "}
                              ·{" "}
                              {t.source === "bank"
                                ? "Importata dalla banca"
                                : "Manuale"}
                            </span>
                            {t.suggested_category && (
                              <span className="mt-1 block text-xs font-bold text-orange-600">
                                Suggerimento: {t.suggested_category} ·
                                confidenza {Math.round(t.confidence * 100)}%
                              </span>
                            )}
                          </div>
                          <b
                            className={
                              t.type === "income"
                                ? "text-emerald-600"
                                : "text-rose-600"
                            }
                          >
                            {t.type === "income" ? "+" : "−"}
                            {euro.format(t.amount)}
                          </b>
                          <ChevronRight size={18} className="text-slate-300" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="py-16 text-center">
                  <div className="mx-auto mb-4 grid h-16 w-16 place-items-center rounded-full bg-emerald-100 text-emerald-600">
                    <Check size={30} />
                  </div>
                  <h3 className="text-xl font-bold">Tutto in ordine</h3>
                  <p className="text-slate-400">
                    Non ci sono transazioni in attesa.
                  </p>
                </div>
              )}
            </Panel>
          </motion.main>
        )}

        {tab === "movements" && (
          <motion.main
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
          >
            <Panel title="Movimenti" subtitle="Manuali e importati">
              <div className="relative mb-4">
                <Search className="absolute left-3 top-3 h-4 w-4 text-slate-400" />
                <Input
                  className="rounded-xl pl-10"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Cerca..."
                />
              </div>
              <div className="space-y-2">
                {filtered.map((t) => (
                  <TxRow
                    key={t.id}
                    t={t}
                    onReview={() => setReviewItem(t)}
                    onEdit={() => openEditMovement(t)}
                    onDelete={() => requestDelete(t)}
                  />
                ))}
              </div>
            </Panel>
          </motion.main>
        )}

        {tab === "settings" && (
          <motion.main
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            className="grid items-start gap-4 lg:grid-cols-3"
          >
            <div className="lg:col-span-3">
              <Suspense fallback={<LazyFallback />}>
              <TaxonomyManager
                onChanged={() => {
                  setToast({
                    type: "success",
                    message: "Organizzazione aggiornata",
                  });
                }}
              />
              </Suspense>
            </div>
            <div className="lg:col-span-3">
              <Panel
                title="Budget mensili"
                subtitle="Limite di spesa per categoria: lo vedi nella dashboard"
              >
                <BudgetEditor
                  key={JSON.stringify(budgets)}
                  categories={ruleTaxonomy.categories}
                  budgets={budgets}
                  onSave={async (next) => {
                    const saved = await saveBudgets(next);
                    setBudgets(saved);
                    setToast({ type: "success", message: "Budget salvati" });
                  }}
                />
              </Panel>
            </div>
            <SystemCard
              icon={Database}
              title="Supabase"
              status={
                databaseStatus === "checking"
                  ? "Verifica in corso"
                  : databaseStatus === "connected"
                    ? "Collegato"
                    : "Errore"
              }
              text={databaseMessage}
            />

            <SystemCard
              icon={Building2}
              title="Open Banking"
              status="Modalità demo"
              text="Il pulsante di sincronizzazione simula l'importazione senza accedere a dati reali."
            />
            <SystemCard
              icon={ShieldCheck}
              title="Regole personali"
              status={`${rules.length} attive`}
              text="Gli esercenti già confermati vengono classificati automaticamente."
            />
            <div className="self-start">
              <Panel
                title="Regole di classificazione"
                subtitle="Create dalle tue conferme"
              >
                <div className="space-y-2">
                  {(showAllRules ? rules : rules.slice(0, 6)).map((r) => (
                    <div
                      key={r.id}
                      className={`rounded-xl border p-3 ${r.active ? "border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800/55" : "border-dashed border-slate-300 bg-slate-50/40 opacity-65 dark:border-slate-700 dark:bg-slate-800/25"}`}
                    >
                      <div className="flex items-start gap-3">
                        <span className="min-w-0 flex-1">
                          <b className="block truncate">
                            {r.normalized_merchant || r.pattern}
                          </b>
                          <small className="block truncate text-slate-400">
                            contiene “{r.pattern}”
                          </small>
                          <small className="mt-1 block font-bold text-slate-500 dark:text-slate-300">
                            {cat(r.category).icon}{" "}
                            {r.category || "Nessuna categoria"} ·{" "}
                            {r.active ? "Attiva" : "Disattivata"}
                          </small>
                        </span>
                        <div className="flex shrink-0 gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              setEditingRule({
                                ...r,
                                microcategoryChoice:
                                  r.remember_microcategory && r.microcategory_id
                                    ? r.microcategory_id
                                    : "__omit__",
                              })
                            }
                            className="grid h-9 w-9 place-items-center rounded-lg bg-white text-slate-500 hover:text-blue-600 dark:bg-slate-950 dark:text-slate-300"
                            aria-label="Modifica regola"
                          >
                            <Edit3 className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleRule(r)}
                            className="rounded-lg bg-white px-2.5 text-xs font-bold text-slate-500 hover:text-emerald-600 dark:bg-slate-950 dark:text-slate-300"
                          >
                            {r.active ? "OFF" : "ON"}
                          </button>
                          <button
                            type="button"
                            onClick={() => removeRule(r)}
                            className="grid h-9 w-9 place-items-center rounded-lg bg-white text-slate-500 hover:text-rose-600 dark:bg-slate-950 dark:text-slate-300"
                            aria-label="Elimina regola"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                  {rules.length > 6 && (
                    <button
                      type="button"
                      onClick={() => setShowAllRules((current) => !current)}
                      className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-600 transition hover:border-blue-300 hover:text-blue-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:border-cyan-400/50 dark:hover:text-cyan-300"
                      aria-expanded={showAllRules}
                    >
                      {showAllRules ? (
                        <>
                          <ChevronUp className="h-4 w-4" />
                          Mostra meno
                        </>
                      ) : (
                        <>
                          <ChevronDown className="h-4 w-4" />
                          Espandi tutte le regole ({rules.length})
                        </>
                      )}
                    </button>
                  )}
                </div>
              </Panel>
            </div>
            <div className="self-start">
              <Panel
                title="Backup"
                subtitle="Continua a proteggere i dati locali"
              >
                <Button
                  variant="outline"
                  className="w-full rounded-xl"
                  onClick={exportBackup}
                >
                  <Download className="mr-2 h-4 w-4" />
                  Scarica backup JSON
                </Button>
              </Panel>
            </div>
            <Panel
              title="Stato connessione"
              subtitle="Nessun dato bancario reale"
            >
              <div className="space-y-3 text-sm">
                <p>
                  Account demo: <b>{accounts[0]?.name}</b>
                </p>
                <p>
                  Ultima sincronizzazione:{" "}
                  <b>
                    {accounts[0]?.last_sync_at
                      ? new Date(accounts[0].last_sync_at).toLocaleString(
                          "it-IT",
                        )
                      : "Mai"}
                  </b>
                </p>
                <Button
                  className="w-full rounded-xl bg-slate-950"
                  onClick={() => setBankModal(true)}
                >
                  <RefreshCw className="mr-2 h-4 w-4" />
                  Apri connessione demo
                </Button>
              </div>
            </Panel>
          </motion.main>
        )}
      </div>

      <nav
        className="fixed inset-x-0 bottom-0 z-50 border-t border-slate-200/80 bg-white/95 px-2 pt-2 shadow-[0_-8px_30px_rgba(15,23,42,0.12)] dark:border-slate-700 dark:bg-slate-950/95 sm:hidden"
        style={{ paddingBottom: "max(0.5rem, env(safe-area-inset-bottom))" }}
        aria-label="Navigazione mobile"
      >
        <div className="mx-auto grid max-w-md grid-cols-5 items-end gap-1">
          <MobileNavButton
            active={tab === "dashboard"}
            icon={Wallet}
            label="Home"
            onClick={() => setTab("dashboard")}
          />
          <MobileNavButton
            active={tab === "movements"}
            icon={BarChart3}
            label="Movimenti"
            onClick={() => setTab("movements")}
          />
          <button
            type="button"
            onClick={openNewMovement}
            className="-mt-7 flex flex-col items-center gap-1"
            aria-label="Aggiungi movimento"
          >
            <span className="grid h-14 w-14 place-items-center rounded-2xl bg-slate-950 text-white shadow-lg dark:bg-emerald-400 dark:text-slate-950">
              <Plus size={25} />
            </span>
            <span className="text-[10px] font-bold text-slate-600 dark:text-slate-300">
              Aggiungi
            </span>
          </button>
          <MobileNavButton
            active={tab === "inbox"}
            icon={Inbox}
            label={pending.length ? `Limbo ${pending.length}` : "Limbo"}
            onClick={() => setTab("inbox")}
          />
          <MobileNavButton
            active={tab === "settings"}
            icon={Settings2}
            label="Altro"
            onClick={() => setTab("settings")}
          />
        </div>
      </nav>

      <Modal
        open={txModal}
        onClose={() => {
          setTxModal(false);
          setEditingId(null);
        }}
        wide
      >
        <Suspense fallback={<LazyFallback />}>
        <TransactionDetailsEditor
          key={editingId || "new-movement"}
          transaction={
            editingId
              ? transactions.find((item) => item.id === editingId)
              : { type: "expense", date: today(), recurring: false }
          }
          mode="edit"
          transactions={transactions}
          installmentPlans={installmentPlans}
          saving={savingMovement}
          onCancel={() => {
            setTxModal(false);
            setEditingId(null);
          }}
          onSave={saveDetailedMovement}
        />
        </Suspense>
      </Modal>
      <Modal open={csvModal} onClose={() => setCsvModal(false)} wide>
        <Suspense fallback={<LazyFallback />}>
        <CsvImporter
          rules={rules}
          onImport={handleCsvImport}
          onClose={() => setCsvModal(false)}
        />
        </Suspense>
      </Modal>

      <Modal open={bankModal} onClose={() => setBankModal(false)}>
        <ModalHead
          title="Collegamento conto"
          close={() => setBankModal(false)}
        />
        <div className="rounded-2xl border border-blue-200 bg-blue-50 p-4 text-sm text-blue-900">
          <ShieldCheck className="mb-2" />
          <b>Questa è una simulazione.</b>
          <p className="mt-1">
            Non vengono richiesti dati bancari e non viene effettuato alcun
            collegamento reale. Serve per provare importazione, limbo,
            suggerimenti e regole personali.
          </p>
        </div>
        <div className="my-5 rounded-2xl border p-4">
          <div className="flex items-center gap-3">
            <div className="grid h-11 w-11 place-items-center rounded-xl bg-slate-100">
              <Building2 />
            </div>
            <div>
              <b>Conto principale · Demo</b>
              <p className="text-xs text-slate-400">
                3 nuovi movimenti simulati
              </p>
            </div>
          </div>
        </div>
        <Button
          disabled={syncing}
          className="h-12 w-full rounded-xl bg-slate-950"
          onClick={syncDemo}
        >
          {syncing ? (
            <RefreshCw className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <Cloud className="mr-2 h-4 w-4" />
          )}
          {syncing ? "Sincronizzazione..." : "Simula sincronizzazione"}
        </Button>
        <p className="mt-3 text-center text-xs text-slate-400">
          Il collegamento reale verrà attivato solo dopo Supabase e backend
          sicuro.
        </p>
      </Modal>

      <Modal
        open={Boolean(bulkClassification)}
        onClose={() => !savingBulk && setBulkClassification(null)}
      >
        {bulkClassification && (
          <div>
            <ModalHead
              title={`Classifica ${selectedPendingIds.length} movimenti`}
              close={() => !savingBulk && setBulkClassification(null)}
            />
            <p className="rounded-xl bg-blue-50 p-3 text-sm text-blue-900 dark:bg-blue-500/10 dark:text-blue-100">
              La stessa categoria, sottocategoria e microcategoria verranno
              applicate a tutte le entrate e spese selezionate. Nessuna regola
              automatica verrà creata.
            </p>
            <div className="mt-5 space-y-4">
              <label className="block">
                <span className="mb-1.5 block text-sm font-bold">
                  Categoria
                </span>
                <select
                  value={bulkClassification.categoryId}
                  onChange={(event) =>
                    setBulkClassification({
                      categoryId: event.target.value,
                      subcategoryId: "",
                      microcategoryId: "",
                    })
                  }
                  className="h-12 w-full rounded-xl border border-slate-200 bg-white px-3 dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="">Seleziona categoria</option>
                  {ruleTaxonomy.categories.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.icon || "•"} {item.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="mb-1.5 block text-sm font-bold">
                  Sottocategoria
                </span>
                <select
                  value={bulkClassification.subcategoryId}
                  disabled={!bulkClassification.categoryId}
                  onChange={(event) =>
                    setBulkClassification((current) => ({
                      ...current,
                      subcategoryId: event.target.value,
                      microcategoryId: "",
                    }))
                  }
                  className="h-12 w-full rounded-xl border border-slate-200 bg-white px-3 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="">Nessuna sottocategoria</option>
                  {ruleTaxonomy.subcategories
                    .filter(
                      (item) =>
                        item.category_id === bulkClassification.categoryId,
                    )
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.icon || "•"} {item.name}
                      </option>
                    ))}
                </select>
              </label>
              <label className="block">
                <span className="mb-1.5 block text-sm font-bold">
                  Microcategoria
                </span>
                <select
                  value={bulkClassification.microcategoryId}
                  disabled={!bulkClassification.subcategoryId}
                  onChange={(event) =>
                    setBulkClassification((current) => ({
                      ...current,
                      microcategoryId: event.target.value,
                    }))
                  }
                  className="h-12 w-full rounded-xl border border-slate-200 bg-white px-3 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="">Non inserire</option>
                  {ruleTaxonomy.microcategories
                    .filter(
                      (item) =>
                        !item.subcategory_id ||
                        item.subcategory_id ===
                          bulkClassification.subcategoryId,
                    )
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.icon || "•"} {item.name}
                      </option>
                    ))}
                </select>
              </label>
            </div>
            <div className="mt-6 grid grid-cols-2 gap-3">
              <Button
                variant="outline"
                className="h-11 rounded-xl"
                onClick={() => setBulkClassification(null)}
                disabled={savingBulk}
              >
                Annulla
              </Button>
              <Button
                className="h-11 rounded-xl"
                onClick={saveBulkClassification}
                disabled={savingBulk || !bulkClassification.categoryId}
              >
                {savingBulk ? (
                  <RefreshCw className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Check className="mr-2 h-4 w-4" />
                )}
                {savingBulk ? "Salvataggio" : "Conferma per tutti"}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {editingRule && (
        <div
          className="fixed inset-0 z-[110] flex items-end justify-center bg-slate-950/70 p-0 backdrop-blur-sm sm:items-center sm:p-4"
          onMouseDown={() => setEditingRule(null)}
        >
          <section
            className="w-full max-w-lg rounded-t-2xl bg-white p-5 shadow-2xl dark:bg-slate-900 sm:rounded-2xl sm:p-6"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-bold uppercase tracking-[.15em] text-blue-600 dark:text-cyan-400">
                  Regola personale
                </p>
                <h2 className="mt-2 text-2xl font-bold">
                  Modifica classificazione automatica
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setEditingRule(null)}
                className="grid h-10 w-10 place-items-center rounded-xl bg-slate-100 dark:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-3 rounded-xl bg-amber-50 p-3 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
              La modifica vale per i movimenti importati in futuro. Quelli già
              classificati non vengono riscritti.
            </p>
            <div className="mt-5 space-y-4">
              <label className="block">
                <span className="mb-1.5 block text-sm font-bold">
                  Testo da riconoscere
                </span>
                <Input
                  value={editingRule.pattern}
                  onChange={(event) =>
                    setEditingRule({
                      ...editingRule,
                      pattern: event.target.value,
                    })
                  }
                  className="rounded-xl"
                />
              </label>
              <label className="block">
                <span className="mb-1.5 block text-sm font-bold">
                  Nome esercente
                </span>
                <Input
                  value={editingRule.normalized_merchant || ""}
                  onChange={(event) =>
                    setEditingRule({
                      ...editingRule,
                      normalized_merchant: event.target.value,
                    })
                  }
                  className="rounded-xl"
                />
              </label>
              <label className="block">
                <span className="mb-1.5 block text-sm font-bold">
                  Categoria
                </span>
                <select
                  value={editingRule.category_id || ""}
                  onChange={(event) => {
                    const category = ruleTaxonomy.categories.find(
                      (item) => item.id === event.target.value,
                    );
                    setEditingRule({
                      ...editingRule,
                      category: category?.name || "",
                      category_id: category?.id || null,
                      subcategory_id: null,
                      microcategory_id: null,
                      microcategoryChoice: "__omit__",
                      remember_microcategory: false,
                    });
                  }}
                  className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="">Nessuna categoria</option>
                  {ruleTaxonomy.categories.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.icon || "•"} {item.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="mb-1.5 block text-sm font-bold">
                  Sottocategoria
                </span>
                <select
                  value={editingRule.subcategory_id || ""}
                  disabled={!editingRule.category_id}
                  onChange={(event) =>
                    setEditingRule({
                      ...editingRule,
                      subcategory_id: event.target.value || null,
                      microcategory_id: null,
                      microcategoryChoice: "__omit__",
                      remember_microcategory: false,
                    })
                  }
                  className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="">Nessuna sottocategoria</option>
                  {ruleTaxonomy.subcategories
                    .filter(
                      (item) => item.category_id === editingRule.category_id,
                    )
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.icon || "•"} {item.name}
                      </option>
                    ))}
                </select>
              </label>

              <label className="block">
                <span className="mb-1.5 block text-sm font-bold">
                  Microcategoria
                </span>
                <select
                  value={editingRule.microcategoryChoice || "__omit__"}
                  disabled={!editingRule.subcategory_id}
                  onChange={(event) => {
                    const value = event.target.value;
                    setEditingRule({
                      ...editingRule,
                      microcategoryChoice: value,
                      microcategory_id: value === "__omit__" ? null : value,
                      remember_microcategory: value !== "__omit__",
                    });
                  }}
                  className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="__omit__">Non inserire</option>
                  {ruleTaxonomy.microcategories
                    .filter(
                      (item) =>
                        !item.subcategory_id ||
                        item.subcategory_id === editingRule.subcategory_id,
                    )
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.icon || "•"} {item.name}
                      </option>
                    ))}
                </select>
                <small className="mt-1.5 block text-slate-400">
                  “Non inserire” applica categoria e sottocategoria ma lascia la
                  microcategoria vuota, quindi non viene conteggiata nei
                  relativi grafici.
                </small>
              </label>
              <label className="flex items-center gap-3 rounded-xl bg-slate-50 p-3 dark:bg-slate-800/55">
                <input
                  type="checkbox"
                  checked={editingRule.active}
                  onChange={(event) =>
                    setEditingRule({
                      ...editingRule,
                      active: event.target.checked,
                    })
                  }
                />
                <span>
                  <b className="block text-sm">Regola attiva</b>
                  <small className="text-slate-400">
                    Se disattivata, i nuovi movimenti non vengono classificati
                    automaticamente.
                  </small>
                </span>
              </label>
            </div>
            <div className="mt-6 grid grid-cols-2 gap-2">
              <Button
                variant="outline"
                onClick={() => setEditingRule(null)}
                className="h-11 rounded-xl"
              >
                Annulla
              </Button>
              <Button
                onClick={saveEditedRule}
                disabled={savingRule}
                className="h-11 rounded-xl"
              >
                {savingRule ? "Salvataggio..." : "Salva regola"}
              </Button>
            </div>
          </section>
        </div>
      )}

      <Modal open={!!reviewItem} onClose={() => setReviewItem(null)} wide>
        {reviewItem && (
          <Suspense fallback={<LazyFallback />}>
          <TransactionDetailsEditor
            key={reviewItem.id}
            transaction={reviewItem}
            mode="review"
            transactions={transactions}
            installmentPlans={installmentPlans}
            saving={savingMovement}
            onCancel={() => setReviewItem(null)}
            onSave={saveDetailedReview}
          />
          </Suspense>
        )}
      </Modal>
      <Modal
        open={!!confirmDialog}
        onClose={() => !confirmDialog?.loading && setConfirmDialog(null)}
      >
        {confirmDialog && (
          <div>
            <div
              className={`mb-5 inline-flex rounded-2xl p-3 ${confirmDialog.danger ? "bg-rose-100 text-rose-700" : "bg-blue-100 text-blue-700"}`}
            >
              <Trash2 />
            </div>
            <h2 className="text-2xl font-bold">{confirmDialog.title}</h2>
            <p className="mt-3 font-bold text-slate-700">
              {confirmDialog.message}
            </p>
            <p className="mt-2 text-sm text-slate-500">
              {confirmDialog.detail}
            </p>
            <div className="mt-6 grid grid-cols-2 gap-3">
              <Button
                variant="outline"
                className="h-11 rounded-xl"
                onClick={() => setConfirmDialog(null)}
                disabled={confirmDialog.loading}
              >
                Annulla
              </Button>
              <Button
                className={`h-11 rounded-xl ${confirmDialog.danger ? "bg-rose-600 hover:bg-rose-700" : "bg-slate-950"}`}
                onClick={runConfirmedAction}
                disabled={confirmDialog.loading}
              >
                {confirmDialog.loading ? (
                  <RefreshCw className="mr-2 h-4 w-4 animate-spin" />
                ) : null}
                {confirmDialog.confirmLabel}
              </Button>
            </div>
          </div>
        )}
      </Modal>
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            className={`fixed bottom-6 left-1/2 z-[70] -translate-x-1/2 rounded-2xl px-5 py-3 text-sm font-bold text-white shadow-2xl ${toast.type === "error" ? "bg-rose-600" : "bg-emerald-600"}`}
          >
            {toast.message}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function Panel({ title, subtitle, children }) {
  return (
    <Card className="rounded-2xl border border-black/[0.06] bg-white shadow-sm shadow-slate-900/5 dark:border-white/10 dark:bg-[var(--surface)] dark:shadow-black/20">
      <CardContent className="p-5 sm:p-6">
        <h2 className="text-lg font-bold">{title}</h2>
        <p className="mb-5 text-sm text-slate-400">{subtitle}</p>
        {children}
      </CardContent>
    </Card>
  );
}
function TxRow({ t, onReview, onEdit, onDelete }) {
  const c = t.category ? cat(t.category) : { icon: "❓", color: "#f97316" };
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-transparent bg-slate-50/80 p-3 transition hover:border-slate-200 hover:bg-white dark:bg-slate-800/55 dark:hover:border-slate-700 dark:hover:bg-slate-800">
      <div
        className="grid h-11 w-11 place-items-center rounded-xl text-xl"
        style={{ background: `${c.color}18` }}
      >
        {c.icon}
      </div>
      <div className="min-w-0 flex-1">
        <b className="block truncate">{t.description}</b>
        <span className="text-xs text-slate-400">
          {t.category || "Da classificare"}
          {t.subcategory_id ? " · Dettaglio assegnato" : ""}
          {t.microcategory_id ? " · Microcategoria assegnata" : ""} ·{" "}
          {t.source === "csv"
            ? "CSV"
            : t.source === "bank"
              ? "Banca"
              : "Manuale"}{" "}
          · {t.bank_status === "pending" ? "In sospeso" : "Contabilizzata"}
        </span>
      </div>
      <b className={t.type === "income" ? "text-emerald-600" : "text-rose-600"}>
        {t.type === "income" ? "+" : "−"}
        {euro.format(t.amount)}
      </b>
      <button
        onClick={onEdit}
        className="rounded-lg p-2 text-slate-400 hover:bg-blue-50 hover:text-blue-600"
        title="Modifica"
      >
        <Edit3 size={16} />
      </button>
      {needsClassification(t) && (
        <button
          onClick={onReview}
          className="rounded-lg bg-orange-100 p-2 text-orange-700"
        >
          <CircleHelp size={16} />
        </button>
      )}
      <button
        onClick={onDelete}
        className="rounded-lg p-2 text-slate-300 hover:text-rose-600"
      >
        <Trash2 size={16} />
      </button>
    </div>
  );
}
function SystemCard({ icon: Icon, title, status, text }) {
  return (
    <Card className="rounded-3xl border-black/[0.06] bg-white shadow-sm">
      <CardContent className="p-6">
        <div className="mb-4 inline-flex rounded-2xl bg-blue-100 p-3 text-blue-700">
          <Icon />
        </div>
        <h3 className="font-bold">{title}</h3>
        <span className="mt-2 inline-block rounded-full bg-slate-100 px-3 py-1 text-xs font-bold">
          {status}
        </span>
        <p className="mt-3 text-sm leading-relaxed text-slate-500">{text}</p>
      </CardContent>
    </Card>
  );
}
function MobileNavButton({ active, icon: Icon, label, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex min-w-0 flex-col items-center gap-1 rounded-xl px-1 py-2 text-[10px] font-bold ${active ? "bg-slate-100 text-slate-950 dark:bg-slate-800 dark:text-white" : "text-slate-400"}`}
    >
      <Icon size={20} />
      <span className="max-w-full truncate">{label}</span>
    </button>
  );
}

function ModalHead({ title, close }) {
  return (
    <div className="mb-5 flex items-center justify-between">
      <h2 className="text-2xl font-bold">{title}</h2>
      <button className="rounded-xl bg-slate-100 p-2" onClick={close}>
        <X size={18} />
      </button>
    </div>
  );
}
export default App;
