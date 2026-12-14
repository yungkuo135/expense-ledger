/* ---------- export / clear ---------- */

const MAX_BACKUP_BYTES = 20 * 1024 * 1024;
const MAX_BACKUP_ENTRIES = 100000;

function isValidDateKey(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const date = new Date(value + "T00:00:00");
  return !Number.isNaN(date.getTime()) && toKey(date) === value;
}

function validateBackupData(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("備份內容不是有效物件");
  }
  if (data.format !== undefined && data.format !== "expense-ledger-backup") {
    throw new Error("不是 Expense Ledger 備份檔");
  }
  if (
    data.version !== undefined &&
    (!Number.isInteger(data.version) || data.version < 1 || data.version > 2)
  ) {
    throw new Error("備份版本不受支援");
  }
  if (!Array.isArray(data.entries)) throw new Error("找不到記帳資料");
  if (data.entries.length > MAX_BACKUP_ENTRIES) {
    throw new Error(`記帳資料超過 ${MAX_BACKUP_ENTRIES} 筆上限`);
  }

  const ids = new Set();
  const optionalStrings = [
    "note",
    "originalNote",
    "vendor",
    "originalVendor",
    "bank",
    "originalBank",
    "invoiceNo",
    "matchedId",
    "suggestedInvoiceNo",
    "importBatchId",
  ];
  const optionalBooleans = [
    "reviewed",
    "categoryManual",
    "categoryReviewed",
    "categoryLearned",
    "edited",
    "diningOut",
  ];
  data.entries.forEach((entry, index) => {
    const label = `第 ${index + 1} 筆記錄`;
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Error(`${label}不是有效物件`);
    }
    if (
      typeof entry.id !== "string" || !entry.id.trim() || entry.id.length > 200
    ) throw new Error(`${label}的 ID 無效`);
    if (ids.has(entry.id)) throw new Error(`${label}使用了重複 ID`);
    ids.add(entry.id);
    if (!["cash", "invoice", "creditcard"].includes(entry.source)) {
      throw new Error(`${label}的資料來源無效`);
    }
    if (!Number.isFinite(entry.amount)) throw new Error(`${label}的金額無效`);
    if (!isValidDateKey(entry.date)) throw new Error(`${label}的日期無效`);
    if (!Number.isFinite(entry.ts)) throw new Error(`${label}的時間戳記無效`);
    if (
      typeof entry.category !== "string" || !entry.category.trim() ||
      entry.category.length > 50
    ) {
      throw new Error(`${label}的分類無效`);
    }
    optionalStrings.forEach((field) => {
      if (
        entry[field] !== undefined && entry[field] !== null &&
        (typeof entry[field] !== "string" || entry[field].length > 2000)
      ) {
        throw new Error(`${label}的 ${field} 欄位無效`);
      }
    });
    optionalBooleans.forEach((field) => {
      if (entry[field] !== undefined && typeof entry[field] !== "boolean") {
        throw new Error(`${label}的 ${field} 欄位無效`);
      }
    });
    if (
      entry.originalAmount !== undefined &&
      !Number.isFinite(entry.originalAmount)
    ) {
      throw new Error(`${label}的原始金額無效`);
    }
    if (
      entry.rejectedInvoiceNos !== undefined &&
      (!Array.isArray(entry.rejectedInvoiceNos) ||
        entry.rejectedInvoiceNos.some((value) => typeof value !== "string"))
    ) {
      throw new Error(`${label}的排除配對資料無效`);
    }
  });

  if (data.cashTemplates !== undefined) {
    validateCashTemplates(data.cashTemplates);
  }

  if (data.vendorAliases !== undefined) {
    if (
      !Array.isArray(data.vendorAliases) || data.vendorAliases.length > 10000 ||
      data.vendorAliases.some((value) =>
        typeof value !== "string" || value.length > 1000
      )
    ) {
      throw new Error("店家對應資料無效");
    }
  }
  if (data.importBatches !== undefined) {
    if (
      !Array.isArray(data.importBatches) || data.importBatches.length > 1000
    ) throw new Error("匯入批次資料無效");
    data.importBatches.forEach((batch, index) => {
      const invalid = !batch || typeof batch !== "object" ||
        Array.isArray(batch) ||
        typeof batch.id !== "string" || !batch.id || batch.id.length > 200 ||
        !["invoice", "creditcard"].includes(batch.type) ||
        typeof batch.createdAt !== "string" ||
        Number.isNaN(Date.parse(batch.createdAt)) ||
        !Array.isArray(batch.files) || batch.files.some((value) =>
          typeof value !== "string" || value.length > 1000
        ) ||
        !Array.isArray(batch.addedIds) || batch.addedIds.some((value) =>
          typeof value !== "string" || value.length > 200
        ) ||
        (batch.summary !== undefined &&
          (typeof batch.summary !== "string" ||
            batch.summary.length > 10000)) ||
        (batch.undone !== undefined && typeof batch.undone !== "boolean") ||
        (batch.linkSnapshot !== undefined &&
          (!batch.linkSnapshot || typeof batch.linkSnapshot !== "object" ||
            Array.isArray(batch.linkSnapshot)));
      if (invalid) {
        throw new Error(`第 ${index + 1} 筆匯入批次資料無效`);
      }
    });
  }
  if (data.creditCardImportPlan !== undefined) {
    const plan = data.creditCardImportPlan;
    const monthEntries = plan && plan.months && typeof plan.months === "object"
      ? Object.entries(plan.months)
      : [];
    const invalid = !plan || typeof plan !== "object" || Array.isArray(plan) ||
      !Number.isInteger(plan.reminderDay) || plan.reminderDay < 1 ||
      plan.reminderDay > 31 || !Array.isArray(plan.cards) ||
      plan.cards.length > 100 || plan.cards.some((card) =>
        !card || typeof card !== "object" || Array.isArray(card) ||
        typeof card.id !== "string" || !card.id || card.id.length > 100 ||
        typeof card.name !== "string" || !card.name || card.name.length > 100
      ) || !plan.months || typeof plan.months !== "object" ||
      Array.isArray(plan.months) || monthEntries.length > 120 ||
      monthEntries.some(([month, states]) =>
        !/^\d{4}-\d{2}$/.test(month) || !states ||
        typeof states !== "object" || Array.isArray(states) ||
        Object.entries(states).some(([cardId, state]) =>
          typeof cardId !== "string" || cardId.length > 100 || !state ||
          typeof state !== "object" || Array.isArray(state) ||
          !["imported", "skipped"].includes(state.status) ||
          (state.files !== undefined &&
            (!Array.isArray(state.files) || state.files.length > 100 ||
              state.files.some((file) =>
                typeof file !== "string" || file.length > 1000
              )))
        )
      );
    if (invalid) {
      throw new Error("信用卡帳單清單資料無效");
    }
  }
  return data;
}

async function exportCSV() {
  if (monthPreview && !await requireHistory()) return;
  if (entries.length === 0) {
    showToast("沒有資料可匯出");
    return;
  }
  const rows = [[
    "日期",
    "來源",
    "銀行/卡片",
    "分類",
    "金額",
    "店家/備註",
    "發票號碼",
    "狀態",
  ]];
  entries.slice().sort((a, b) => a.ts - b.ts).forEach((e) => {
    const srcLabel =
      { cash: "現金", invoice: "發票", creditcard: "信用卡" }[e.source];
    const status = (e.source === "creditcard" && e.matchedId)
      ? "已與發票合併(不重複計入)"
      : (e.source === "invoice" && e.matchedId)
      ? "已與信用卡合併"
      : isPlatformFeeOnlyInvoice(e)
      ? "已含於信用卡消費(不重複計入)"
      : "計入總額";
    rows.push([
      e.date,
      srcLabel,
      e.bank || "",
      e.category,
      e.amount,
      (e.note || e.vendor || "").replace(/,/g, "、"),
      e.invoiceNo || "",
      status,
    ]);
  });
  const csv = rows.map((r) => r.join(",")).join("\n");
  const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "記帳紀錄_" + toKey(new Date()) + ".csv";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

async function exportVendorAliases() {
  if (monthPreview) {
    try { await loadVendorAliases(); } catch { showToast("店家別名載入失敗"); return; }
  }
  if (vendorAliases.length === 0) {
    showToast("目前還沒有學到任何店家對應");
    return;
  }
  const rows = [["信用卡店名(標準化後)", "發票公司名稱(標準化後)"]];
  vendorAliases.forEach((key) => {
    const [ccPart, invPart] = key.split("␟");
    rows.push([ccPart, invPart]);
  });
  const csv = rows.map((r) => r.join(",")).join("\n");
  const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "已學習店家對應_" + toKey(new Date()) + ".csv";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  showToast(`已匯出 ${vendorAliases.length} 組店家對應`);
}

// full backup: every raw entry + the learned vendor-alias list, as JSON —
// this is the ledger's actual storage model, not a display-formatted export
// like exportCSV.
// Meant as a downloadable file the user can hold onto themselves, and as
// the source for importBackup() below to restore from.
async function exportBackup() {
  if (monthPreview && !await requireHistory()) return;
  if (
    entries.length === 0 && vendorAliases.length === 0 &&
    cashTemplates.length === 0
  ) {
    showToast("沒有資料可備份");
    return;
  }
  const backup = {
    format: "expense-ledger-backup",
    version: 2,
    exportedAt: new Date().toISOString(),
    entries,
    vendorAliases,
    importBatches,
    creditCardImportPlan,
    cashTemplates,
  };
  const blob = new Blob([JSON.stringify(backup, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "記帳本備份_" + toKey(new Date()) + ".json";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  showToast(
    `已匯出備份:${entries.length} 筆紀錄、${vendorAliases.length} 組店家對應`,
  );
}

// restore merges rather than replaces: any entry whose id already exists in
// the current ledger is skipped (already have it), anything new gets added.
// This is deliberately non-destructive — restoring an older backup on top
// of a ledger that already has newer data won't wipe the newer data, so it
// doesn't need a "are you sure" gate the way 清空全部 does.
async function importBackup(file) {
  if (monthPreview && !await requireHistory()) return;
  if (!file) return;
  if (!dataLoaded) {
    showToast("資料載入中,請稍等一下再試");
    return;
  }
  if (Number.isFinite(file.size) && file.size > MAX_BACKUP_BYTES) {
    showToast("備份檔案過大，為避免瀏覽器無法回應已停止匯入");
    return;
  }
  let data;
  try {
    data = validateBackupData(JSON.parse(await file.text()));
  } catch (error) {
    showToast(`備份檔案格式錯誤：${error.message}`);
    return;
  }

  const existingIds = new Set(entries.map((e) => e.id));
  let added = 0;
  data.entries.forEach((e) => {
    if (e && e.id && !existingIds.has(e.id)) {
      ensureOriginalFields(e);
      entries.push(e);
      existingIds.add(e.id);
      added++;
    }
  });

  let aliasAdded = 0;
  if (Array.isArray(data.vendorAliases)) {
    data.vendorAliases.forEach((key) => {
      if (typeof key === "string" && !vendorAliases.includes(key)) {
        vendorAliases.push(key);
        vendorAliasGraphCache = null;
        aliasAdded++;
      }
    });
  }

  if (Array.isArray(data.importBatches)) {
    const known = new Set(importBatches.map((b) => b.id));
    data.importBatches.forEach((b) => {
      if (b && b.id && !known.has(b.id)) {
        importBatches.push(b);
        known.add(b.id);
      }
    });
    importBatches.sort((a, b) =>
      String(b.createdAt || "").localeCompare(String(a.createdAt || ""))
    );
    importBatches = importBatches.slice(0, 20);
    await saveImportBatches();
  }

  if (data.creditCardImportPlan) {
    const restored = normalizeCreditCardImportPlan(data.creditCardImportPlan);
    creditCardImportPlan.reminderDay = restored.reminderDay;
    restored.cards.forEach((card) => {
      if (
        !creditCardImportPlan.cards.some((current) => current.id === card.id)
      ) {
        creditCardImportPlan.cards.push(card);
      }
    });
    Object.entries(restored.months).forEach(([month, states]) => {
      creditCardImportPlan.months[month] = {
        ...(creditCardImportPlan.months[month] || {}),
        ...states,
      };
    });
    await saveCreditCardImportPlan();
  }

  await saveEntries();
  await saveVendorAliases();
  reconcile();
  await saveEntries();
  render();

  let templatesAdded = 0;
  if (data.cashTemplates?.length) {
    const saved = await updateCashTemplates((current) => {
      const known = new Set(current.map((template) => template.id));
      const additions = data.cashTemplates.filter((template) =>
        !known.has(template.id)
      );
      templatesAdded = additions.length;
      return additions.length ? [...current, ...additions] : current;
    });
    if (!saved) {
      showToast("帳務資料已還原，常用範本未還原，請重試");
      return;
    }
  }

  const additions = [
    added ? `${added} 筆紀錄` : "",
    aliasAdded ? `${aliasAdded} 組店家對應` : "",
    templatesAdded ? `${templatesAdded} 個常用範本` : "",
  ].filter(Boolean);
  if (!additions.length) {
    showToast("備份裡的資料都已經在目前的帳本裡了,沒有新增");
  } else {
    showToast(`已還原備份，新增 ${additions.join("、")}`);
  }
}

let clearArmed = false;
let clearArmTimeout = null;
const clearBtnEl = document.getElementById("clearBtn");

async function clearAll() {
  if (monthPreview && !await requireHistory()) return;
  if (!dataLoaded) {
    showToast("資料載入中,請稍等一下再試");
    return;
  }
  if (!clearArmed) {
    clearArmed = true;
    clearBtnEl.textContent = "再按一次清空全部";
    showToast("確定要清空嗎?再按一次「清空全部」執行,3秒內有效");
    clearTimeout(clearArmTimeout);
    clearArmTimeout = setTimeout(() => {
      clearArmed = false;
      clearBtnEl.textContent = "清空全部";
    }, 3000);
    return;
  }
  clearTimeout(clearArmTimeout);
  clearArmed = false;
  clearBtnEl.textContent = "清空全部";
  entries = [];
  importBatches = [];
  creditCardImportPlan = JSON.parse(
    JSON.stringify(DEFAULT_CREDIT_CARD_IMPORT_PLAN),
  );
  await saveEntries();
  await saveImportBatches();
  await saveCreditCardImportPlan();
  render();
  showToast("已清空");
}

saveBtn.addEventListener("click", addEntry);
amountInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") addEntry();
});
searchInput.addEventListener("input", () => {
  searchQuery = searchInput.value.trim().toLowerCase();
  render();
});
document.getElementById("exportBtn").addEventListener("click", exportCSV);
document.getElementById("exportAliasBtn").addEventListener(
  "click",
  exportVendorAliases,
);
document.getElementById("exportBackupBtn").addEventListener(
  "click",
  exportBackup,
);
document.getElementById("backupFile").addEventListener("change", (e) => {
  const f = e.target.files[0];
  importBackup(f);
  e.target.value = "";
});
document.getElementById("clearBtn").addEventListener("click", clearAll);
let historyRequest;
let monthRequest = 0;

async function readMonth(month) {
  const row = await storageAdapter.get(ledgerRepository.entriesKeyForMonth(month));
  const items = row ? JSON.parse(row.value) : [];
  if (!Array.isArray(items)) throw new Error("月份資料格式錯誤");
  items.forEach(ensureOriginalFields);
  return items;
}

async function selectHomeMonth(month) {
  const input = document.getElementById("monthFilter");
  const request = ++monthRequest;
  month ||= toKey(new Date()).slice(0, 7);
  try {
    if (historyRequest && !await historyRequest) throw new Error("帳本載入失敗");
    if (request !== monthRequest) return;
    if (monthPreview && month !== ledgerFilters.month) {
      const items = await readMonth(month);
      if (request !== monthRequest) return;
      entries = items;
    }
    ledgerFilters.month = input.value = month;
    selectedTransactionId = null;
    invoiceImportResult = null;
    expandedMonths = new Set([month]);
    render();
  } catch (error) {
    if (request !== monthRequest) return;
    input.value = ledgerFilters.month;
    console.error(error);
    showToast("月份載入失敗，請重新選擇");
  }
}

async function loadCompleteLedger() {
  await loadEntries();
  const needsOriginalMigration = entries.some((e) =>
    !Object.prototype.hasOwnProperty.call(e, "originalAmount") ||
    !Object.prototype.hasOwnProperty.call(e, "originalVendor") ||
    !Object.prototype.hasOwnProperty.call(e, "originalNote") ||
    !Object.prototype.hasOwnProperty.call(e, "originalBank")
  );
  entries.forEach(ensureOriginalFields);
  if (needsOriginalMigration) await saveEntries();
  await loadVendorAliases();
  await loadImportBatches();
  await loadCreditCardImportPlan();
  cashTemplates = await ledgerRepository.loadCashTemplates();
  renderCashTemplates();
  dataLoaded = true;
  monthPreview = false;

  render();
}

async function requireHistory() {
  if (!monthPreview) return dataLoaded;
  if (!historyRequest) {
    ++monthRequest;
    document.getElementById("monthFilter").value = ledgerFilters.month;
    historyRequest = loadCompleteLedger().then(() => true).catch((error) => {
      console.error(error);
      showToast("歷史資料載入失敗，請重試");
      return false;
    }).finally(() => {
      historyRequest = null;

    });
  }
  return await historyRequest;
}


(async function init() {
  renderChips();
  initializeUI();
  const modeBanner = document.getElementById("storageModeBanner");
  if (storageMode === "file") {
    modeBanner.style.display = "block";
    document.body.classList.remove("auth-locked");
  } else {
    if (!expenseLedgerSupabase) return;
    const { data, error } = await expenseLedgerSupabase.auth.getUser();
    if (error || !data.user) return;
    document.body.classList.remove("auth-locked");
  }
  try {
    const month = toKey(new Date()).slice(0, 7);
    ledgerFilters.month = document.getElementById("monthFilter").value = month;
    if (storageMode === "file" || await storageAdapter.get(STORAGE_KEYS.legacyEntries)) {
      await loadCompleteLedger();
    } else {
      entries = await readMonth(month);
      monthPreview = true;
      renderTransactionWorkspace();
    }
  } catch (error) {
    document.body.classList.remove("data-loading");
    modeBanner.style.display = "block";
    modeBanner.textContent = storageMode === "file"
      ? "本機測試資料載入失敗，已停止所有資料操作。請確認 deno task dev 仍在執行後重新整理。"
      : "雲端帳本載入失敗，已停止所有資料操作。請確認網路與 Supabase 狀態後重新整理。";
    showToast("資料載入失敗，未進行任何修改");
    console.error(error);
    return;
  }
  document.body.classList.remove("data-loading");
})();
