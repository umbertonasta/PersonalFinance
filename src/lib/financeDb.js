import { supabase } from "@/lib/supabase";

async function getCurrentUser() {
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  if (error) throw error;
  if (!user) throw new Error("Nessun utente autenticato.");
  return user;
}

const PAGE_SIZE = 1000;

// Supabase/PostgREST restituisce al massimo ~1000 righe per richiesta: scarichiamo
// a pagine finché ne arrivano meno di PAGE_SIZE, così nessun dato viene troncato.
async function fetchAllRows(buildQuery) {
  const rows = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await buildQuery().range(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < PAGE_SIZE) break;
  }
  return rows;
}

function fromTransactionRow(row) {
  return {
    id: row.id,
    account_id: row.account_id,
    type: row.transaction_type,
    amount: Number(row.amount),
    date: row.transaction_date,
    description: row.description,
    raw_description: row.raw_description || "",
    normalized_merchant: row.normalized_merchant || "",
    category: row.category,
    category_id: row.category_id,
    subcategory_id: row.subcategory_id,
    microcategory_id: row.microcategory_id,
    notes: row.notes || "",
    tag_ids: row.tag_ids || [],
    suggested_category: row.suggested_category,
    confidence: row.confidence === null ? null : Number(row.confidence),
    review_status:
      row.transaction_type === "expense" && !row.category_id
        ? "needs_review"
        : row.review_status,
    source: row.source,
    external_id: row.external_id,
    bank_status: row.bank_status,
    recurring: Boolean(row.recurring),
    installment_plan_id: row.installment_plan_id || null,
    installment_number: row.installment_number == null ? null : Number(row.installment_number),
  };
}

function toTransactionRow(transaction, userId) {
  const categoryId = transaction.categoryId || transaction.category_id || null;
  const requestedStatus = transaction.review_status || "verified";
  const reviewStatus =
    transaction.type === "expense" && !categoryId
      ? "needs_review"
      : requestedStatus;

  return {
    user_id: userId,
    account_id: transaction.account_id || null,
    transaction_type: transaction.type,
    amount: Number(transaction.amount),
    transaction_date: transaction.date,
    description: transaction.description || "Movimento",
    raw_description:
      transaction.raw_description || transaction.description || "",
    normalized_merchant: transaction.normalized_merchant || null,
    category: transaction.category || null,
    category_id: categoryId,
    subcategory_id:
      transaction.subcategoryId || transaction.subcategory_id || null,
    microcategory_id:
      transaction.microcategoryId || transaction.microcategory_id || null,
    notes: transaction.notes || null,
    suggested_category: transaction.suggested_category || null,
    confidence:
      transaction.confidence == null ? null : Number(transaction.confidence),
    review_status: reviewStatus,
    source: transaction.source || "manual",
    external_id: transaction.external_id || null,
    bank_status: transaction.bank_status || "booked",
    recurring: Boolean(transaction.recurring),
    installment_plan_id: transaction.installmentPlanId || transaction.installment_plan_id || null,
    installment_number: transaction.installmentNumber || transaction.installment_number || null,
  };
}

export async function checkAuthenticatedDatabase() {
  const user = await getCurrentUser();
  const { count, error } = await supabase
    .from("transactions")
    .select("id", { count: "exact", head: true });
  if (error) throw error;
  return { userId: user.id, transactionCount: count || 0 };
}

export async function loadFinanceData() {
  await getCurrentUser();
  const [transactionRows, rulesRows, budgetsRows, accountsRows, installmentPlanRows] =
    await Promise.all([
      fetchAllRows(() =>
        supabase
          .from("transactions")
          .select("*")
          .order("transaction_date", { ascending: false })
          .order("created_at", { ascending: false })
          .order("id", { ascending: false }),
      ),
      fetchAllRows(() =>
        supabase.from("merchant_rules").select("*").order("created_at").order("id"),
      ),
      fetchAllRows(() =>
        supabase.from("budgets").select("*").order("category"),
      ),
      fetchAllRows(() =>
        supabase.from("accounts").select("*").order("created_at").order("id"),
      ),
      fetchAllRows(() =>
        supabase.from("installment_plans").select("*").order("created_at").order("id"),
      ),
    ]);

  const transactionIds = transactionRows.map((row) => row.id);
  const tagMap = new Map();

  if (transactionIds.length > 0) {
    // RLS limita già il risultato alle righe dell'utente. Non passiamo gli id
    // nella query (URL troppo lungo -> 400), ma paginiamo la lettura.
    const tagLinks = await fetchAllRows(() =>
      supabase
        .from("transaction_tags")
        .select("transaction_id, tag_id")
        .order("transaction_id")
        .order("tag_id"),
    );

    const knownTransactionIds = new Set(transactionIds);
    for (const link of tagLinks) {
      if (!knownTransactionIds.has(link.transaction_id)) continue;
      const current = tagMap.get(link.transaction_id) || [];
      current.push(link.tag_id);
      tagMap.set(link.transaction_id, current);
    }
  }

  return {
    transactions: transactionRows.map((row) =>
      fromTransactionRow({ ...row, tag_ids: tagMap.get(row.id) || [] }),
    ),
    rules: rulesRows.map((row) => ({
      id: row.id,
      pattern: row.pattern,
      normalized_merchant: row.normalized_merchant || "",
      category: row.category,
      category_id: row.category_id,
      subcategory_id: row.subcategory_id,
      microcategory_id: row.microcategory_id,
      remember_microcategory: row.remember_microcategory,
      active: row.active,
    })),
    budgets: Object.fromEntries(
      budgetsRows.map((row) => [
        row.category,
        Number(row.monthly_limit),
      ]),
    ),
    installmentPlans: installmentPlanRows.map(fromInstallmentPlanRow),
    accounts: accountsRows.map((row) => ({
      id: row.id,
      name: row.name,
      institution: row.institution,
      type: row.account_type,
      currency: row.currency,
      status: row.status,
      last_sync_at: row.last_sync_at,
    })),
  };
}

export async function createTransaction(transaction) {
  const user = await getCurrentUser();
  const { data, error } = await supabase
    .from("transactions")
    .insert(toTransactionRow(transaction, user.id))
    .select("*")
    .single();
  if (error) throw error;
  return fromTransactionRow(data);
}

export async function updateTransaction(transactionId, changes) {
  const map = {
    type: "transaction_type",
    amount: "amount",
    date: "transaction_date",
    description: "description",
    raw_description: "raw_description",
    normalized_merchant: "normalized_merchant",
    category: "category",
    categoryId: "category_id",
    category_id: "category_id",
    subcategoryId: "subcategory_id",
    subcategory_id: "subcategory_id",
    microcategoryId: "microcategory_id",
    microcategory_id: "microcategory_id",
    notes: "notes",
    suggested_category: "suggested_category",
    confidence: "confidence",
    review_status: "review_status",
    source: "source",
    bank_status: "bank_status",
    recurring: "recurring",
    installmentPlanId: "installment_plan_id",
    installment_plan_id: "installment_plan_id",
    installmentNumber: "installment_number",
    installment_number: "installment_number",
  };
  const databaseChanges = {};
  for (const [key, column] of Object.entries(map)) {
    if (key in changes)
      databaseChanges[column] = changes[key] === "" ? null : changes[key];
  }
  const nextType = changes.type || changes.transaction_type;
  const categoryWasExplicitlyCleared =
    ("categoryId" in changes && !changes.categoryId) ||
    ("category_id" in changes && !changes.category_id);
  if (nextType === "expense" && categoryWasExplicitlyCleared) {
    databaseChanges.review_status = "needs_review";
  }
  const { data, error } = await supabase
    .from("transactions")
    .update(databaseChanges)
    .eq("id", transactionId)
    .select("*")
    .single();
  if (error) throw error;
  return fromTransactionRow(data);
}

export async function deleteTransaction(transactionId) {
  const { error } = await supabase
    .from("transactions")
    .delete()
    .eq("id", transactionId);
  if (error) throw error;
}

export async function upsertMerchantRule(rule) {
  const user = await getCurrentUser();
  const { data, error } = await supabase
    .from("merchant_rules")
    .upsert(
      {
        user_id: user.id,
        pattern: rule.pattern,
        normalized_merchant: rule.normalized_merchant || null,
        category: rule.category,
        category_id: rule.categoryId || rule.category_id || null,
        subcategory_id: rule.subcategoryId || rule.subcategory_id || null,
        microcategory_id: rule.rememberMicrocategory
          ? rule.microcategoryId || rule.microcategory_id || null
          : null,
        remember_microcategory: Boolean(rule.rememberMicrocategory),
        active: rule.active !== false,
      },
      { onConflict: "user_id,pattern" },
    )
    .select("*")
    .single();
  if (error) throw error;
  return {
    id: data.id,
    pattern: data.pattern,
    normalized_merchant: data.normalized_merchant || "",
    category: data.category,
    category_id: data.category_id,
    subcategory_id: data.subcategory_id,
    microcategory_id: data.microcategory_id,
    remember_microcategory: data.remember_microcategory,
    active: data.active,
  };
}

export async function saveBudgets(budgets) {
  const user = await getCurrentUser();
  const rows = Object.entries(budgets)
    .filter(([, value]) => value !== "" && Number(value) >= 0)
    .map(([category, value]) => ({
      user_id: user.id,
      category,
      monthly_limit: Number(value),
    }));

  // Niente "cancella tutto e reinserisci": se qualcosa fallisce a metà i budget
  // esistenti restano intatti. Si cancella solo ciò che è stato tolto, si aggiorna
  // ciò che esiste e si inserisce solo ciò che è nuovo.
  const existing = await fetchAllRows(() =>
    supabase.from("budgets").select("category").eq("user_id", user.id).order("category"),
  );
  const existingCategories = new Set(existing.map((row) => row.category));
  const nextCategories = new Set(rows.map((row) => row.category));

  const removed = [...existingCategories].filter((name) => !nextCategories.has(name));
  if (removed.length) {
    const { error } = await supabase
      .from("budgets")
      .delete()
      .eq("user_id", user.id)
      .in("category", removed);
    if (error) throw error;
  }

  const toInsert = rows.filter((row) => !existingCategories.has(row.category));
  if (toInsert.length) {
    const { error } = await supabase.from("budgets").insert(toInsert);
    if (error) throw error;
  }

  for (const row of rows.filter((item) => existingCategories.has(item.category))) {
    const { error } = await supabase
      .from("budgets")
      .update({ monthly_limit: row.monthly_limit })
      .eq("user_id", user.id)
      .eq("category", row.category);
    if (error) throw error;
  }

  return Object.fromEntries(
    rows.map((row) => [row.category, row.monthly_limit]),
  );
}

export async function setTransactionTags(transactionId, tagIds = []) {
  const user = await getCurrentUser();
  const uniqueIds = [...new Set(tagIds.filter(Boolean))];

  // Differenza invece di "cancella tutto e reinserisci": si inseriscono prima i
  // tag nuovi e poi si rimuovono solo quelli tolti, così un errore non azzera i tag.
  const { data: currentLinks, error: loadError } = await supabase
    .from("transaction_tags")
    .select("tag_id")
    .eq("transaction_id", transactionId);
  if (loadError) throw loadError;

  const current = new Set((currentLinks || []).map((row) => String(row.tag_id)));
  const wanted = new Set(uniqueIds.map(String));
  const toAdd = uniqueIds.filter((id) => !current.has(String(id)));
  const toRemove = [...current].filter((id) => !wanted.has(id));

  if (toAdd.length > 0) {
    const { error: insertError } = await supabase
      .from("transaction_tags")
      .insert(
        toAdd.map((tagId) => ({
          transaction_id: transactionId,
          tag_id: tagId,
          user_id: user.id,
        })),
      );
    if (insertError) throw insertError;
  }

  if (toRemove.length > 0) {
    const { error: deleteError } = await supabase
      .from("transaction_tags")
      .delete()
      .eq("transaction_id", transactionId)
      .in("tag_id", toRemove);
    if (deleteError) throw deleteError;
  }
  return uniqueIds;
}

export async function updateMerchantRule(ruleId, changes) {
  const databaseChanges = {};
  if ("pattern" in changes)
    databaseChanges.pattern = String(changes.pattern || "").trim();
  if ("normalized_merchant" in changes)
    databaseChanges.normalized_merchant =
      String(changes.normalized_merchant || "").trim() || null;
  if ("category" in changes)
    databaseChanges.category = changes.category || null;
  if ("category_id" in changes)
    databaseChanges.category_id = changes.category_id || null;
  if ("subcategory_id" in changes)
    databaseChanges.subcategory_id = changes.subcategory_id || null;
  if ("microcategory_id" in changes)
    databaseChanges.microcategory_id = changes.microcategory_id || null;
  if ("remember_microcategory" in changes)
    databaseChanges.remember_microcategory = Boolean(
      changes.remember_microcategory,
    );
  if ("active" in changes) databaseChanges.active = Boolean(changes.active);

  if (!databaseChanges.pattern) {
    throw new Error("Il testo da riconoscere non può essere vuoto.");
  }

  const { data, error } = await supabase
    .from("merchant_rules")
    .update(databaseChanges)
    .eq("id", ruleId)
    .select("*")
    .single();

  if (error) throw error;
  return {
    id: data.id,
    pattern: data.pattern,
    normalized_merchant: data.normalized_merchant || "",
    category: data.category,
    category_id: data.category_id,
    subcategory_id: data.subcategory_id,
    microcategory_id: data.microcategory_id,
    remember_microcategory: data.remember_microcategory,
    active: data.active,
  };
}

export async function deleteMerchantRule(ruleId) {
  const { error } = await supabase
    .from("merchant_rules")
    .delete()
    .eq("id", ruleId);
  if (error) throw error;
}


function fromInstallmentPlanRow(row) {
  return { id: row.id, name: row.name, totalAmount: Number(row.total_amount), totalInstallments: Number(row.total_installments), frequencyMonths: Number(row.frequency_months || 1), firstDueDate: row.first_due_date, expectedInstallmentAmount: row.expected_installment_amount == null ? null : Number(row.expected_installment_amount), createdAt: row.created_at };
}

export async function createInstallmentPlan(plan) {
  const user = await getCurrentUser();
  const { data, error } = await supabase.from("installment_plans").insert({ user_id: user.id, name: String(plan.name || "").trim(), total_amount: Number(plan.totalAmount), total_installments: Number(plan.totalInstallments), frequency_months: Number(plan.frequencyMonths || 1), first_due_date: plan.firstDueDate, expected_installment_amount: plan.expectedInstallmentAmount ? Number(plan.expectedInstallmentAmount) : null }).select("*").single();
  if (error) throw error;
  return fromInstallmentPlanRow(data);
}


export async function deleteInstallmentPlan(planId) {
  await getCurrentUser();

  const { data: linkedRows, error: loadError } = await supabase
    .from("transactions")
    .select("id")
    .eq("installment_plan_id", planId);
  if (loadError) throw loadError;

  const { error: updateError } = await supabase
    .from("transactions")
    .update({
      installment_plan_id: null,
      installment_number: null,
      review_status: "needs_review",
    })
    .eq("installment_plan_id", planId);
  if (updateError) throw updateError;

  const { error: deleteError } = await supabase
    .from("installment_plans")
    .delete()
    .eq("id", planId);
  if (deleteError) throw deleteError;

  return (linkedRows || []).length;
}


export async function updateInstallmentPlan(planId, changes) {
  await getCurrentUser();
  const row = {
    name: String(changes.name || "").trim(),
    total_amount: Number(changes.totalAmount),
    total_installments: Number(changes.totalInstallments),
    frequency_months: Number(changes.frequencyMonths || 1),
    first_due_date: changes.firstDueDate,
    expected_installment_amount: changes.expectedInstallmentAmount == null || changes.expectedInstallmentAmount === "" ? null : Number(changes.expectedInstallmentAmount),
  };
  const { data, error } = await supabase.from("installment_plans").update(row).eq("id", planId).select("*").single();
  if (error) throw error;
  return fromInstallmentPlanRow(data);
}

export async function linkTransactionToInstallment(transactionId, planId, installmentNumber) {
  return updateTransaction(transactionId, {
    installmentPlanId: planId,
    installmentNumber: Number(installmentNumber),
    review_status: "verified",
  });
}

export async function unlinkTransactionFromInstallment(transactionId) {
  return updateTransaction(transactionId, {
    installmentPlanId: null,
    installmentNumber: null,
    review_status: "verified",
  });
}
