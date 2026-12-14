const pendingDiningOutIds = new Set();
const diningOutControlItems = new WeakMap();
let diningOutWrites = Promise.resolve();

function updateDiningOutControl(button, items) {
  const markedCount = items.filter(isDiningOut).length;
  const marked = markedCount > 0 && markedCount === items.length;
  const partial = markedCount > 0 && !marked;
  button.setAttribute(
    "aria-disabled",
    String(
      items.some((item) => pendingDiningOutIds.has(item.id)),
    ),
  );
  button.setAttribute("aria-pressed", partial ? "mixed" : String(marked));
  const badge = button.querySelector("span");
  if (badge) {
    badge.textContent = marked ? "✓ 外食" : partial ? "部分外食" : "＋ 外食";
  } else button.textContent = marked ? "✓ 外食" : "外食";
}

function bindDiningOutToggle(button, items) {
  const { id, invoiceNo } = button.dataset;
  items ??= entries.filter((entry) => entry.id === id);
  diningOutControlItems.set(button, items);
  updateDiningOutControl(button, items);
  button.onclick = (event) => {
    event.stopPropagation();
    const targets = invoiceNo
      ? entries.filter((entry) =>
        entry.source === "invoice" && entry.invoiceNo === invoiceNo
      )
      : entries.filter((entry) => entry.id === id);
    if (
      !targets.length ||
      targets.some((entry) =>
        entry.category !== "餐飲" || pendingDiningOutIds.has(entry.id)
      )
    ) return;

    const targetIds = new Set(targets.map((entry) => entry.id));
    const relatedControls = () =>
      [...document.querySelectorAll(".dining-out-toggle")]
        .filter((control) =>
          diningOutControlItems.get(control)?.some((item) =>
            targetIds.has(item.id)
          )
        );
    targetIds.forEach((targetId) => pendingDiningOutIds.add(targetId));
    relatedControls().forEach((control) =>
      updateDiningOutControl(control, diningOutControlItems.get(control))
    );

    diningOutWrites = diningOutWrites.then(async () => {
      const current = entries.filter((entry) => targetIds.has(entry.id));
      if (
        current.length === targets.length &&
        current.every((entry) => entry.category === "餐飲")
      ) {
        const previous = current.map((entry) => entry.diningOut);
        const marked = !current.every(isDiningOut);
        current.forEach((entry) => entry.diningOut = marked);
        try {
          await saveEntries(
            new Set(current.map((entry) => monthKeyOf(entry.date))),
          );
        } catch {
          current.forEach((entry, index) => {
            if (previous[index] === undefined) delete entry.diningOut;
            else entry.diningOut = previous[index];
          });
        }
      }
      targetIds.forEach((targetId) => pendingDiningOutIds.delete(targetId));
      const quick = button.classList.contains("transaction-dining-toggle");
      if (quick && ledgerFilters.category !== "dining-out") {
        relatedControls().forEach((control) =>
          updateDiningOutControl(control, diningOutControlItems.get(control))
        );
        if (!monthPreview) renderStats();
        return;
      }
      const restoreFocus = document.activeElement === button;
      render();
      if (restoreFocus) {
        const selector = quick
          ? ".transaction-dining-toggle"
          : ".dining-out-toggle:not(.transaction-dining-toggle)";
        [...document.querySelectorAll(selector)]
          .find((control) =>
            invoiceNo
              ? control.dataset.invoiceNo === invoiceNo
              : control.dataset.id === id
          )
          ?.focus({ preventScroll: true });
      }
    });
  };
}

function attachLedgerHandlers(rootEl) {
  const handlerRoot = rootEl || ledgerEl;
  handlerRoot.querySelectorAll(".bank-tag[data-id]").forEach((tag) => {
    tag.onclick = (ev) => {
      ev.stopPropagation();
      const e = entries.find((x) => x.id === tag.getAttribute("data-id"));
      if (!e) return;
      const oldBank = e.bank || "";
      const input = document.createElement("input");
      input.type = "text";
      input.className = "bank-edit-input";
      input.value = e.bank || "";
      input.placeholder = "銀行";
      tag.replaceWith(input);
      input.focus();
      let cancelled = false;
      input.addEventListener("keydown", (ev2) => {
        // Enter confirms a candidate in Chinese/Japanese/Korean IMEs. Do not
        // blur (and therefore re-render) until the composition has finished.
        if (ev2.isComposing || ev2.keyCode === 229) return;
        if (ev2.key === "Enter") input.blur();
        else if (ev2.key === "Escape") {
          cancelled = true;
          input.blur();
        }
      });
      input.addEventListener("blur", async () => {
        if (!cancelled) {
          const newBank = input.value.trim();
          if (newBank !== oldBank) {
            ensureOriginalFields(e);
            e.bank = newBank;
            e.edited = true;
            await saveEntries([monthKeyOf(e.date)]);
          }
        }
        render();
      });
    };
  });
  handlerRoot.querySelectorAll(".del").forEach((btn) => {
    btn.onclick = async () => {
      const id = btn.getAttribute("data-id");
      const idx = entries.findIndex((e) => e.id === id);
      if (idx === -1) return;
      const removed = entries[idx];
      const relatedSnapshot = {};
      entries.forEach((x) => {
        if (x.id === removed.id) return;
        const linkedToRemoved = x.matchedId === removed.id ||
          (removed.source === "invoice" && removed.invoiceNo &&
            x.source === "creditcard" && x.matchedId === removed.invoiceNo);
        if (linkedToRemoved) {
          relatedSnapshot[x.id] = {
            matchedId: x.matchedId ?? null,
            reviewed: !!x.reviewed,
            suggestedInvoiceNo: x.suggestedInvoiceNo ?? null,
          };
        }
      });
      entries.splice(idx, 1);
      const affectedMonths = new Set([monthKeyOf(removed.date)]);
      // Credit-card deletion unlinks all invoice items that pointed to it.
      if (removed.source === "creditcard") {
        entries.forEach((x) => {
          if (x.source === "invoice" && x.matchedId === removed.id) {
            x.matchedId = null;
            affectedMonths.add(monthKeyOf(x.date));
          }
        });
      }
      // Invoice deletion only unlinks the card when no other item from that invoice remains.
      if (
        removed.source === "invoice" && removed.invoiceNo && removed.matchedId
      ) {
        const stillHasMatchedSibling = entries.some((x) =>
          x.source === "invoice" && x.invoiceNo === removed.invoiceNo &&
          x.matchedId === removed.matchedId
        );
        if (!stillHasMatchedSibling) {
          const cc = entries.find((x) => x.id === removed.matchedId);
          if (cc) {
            cc.matchedId = null;
            cc.reviewed = false;
            cc.suggestedInvoiceNo = null;
            affectedMonths.add(monthKeyOf(cc.date));
          }
        }
      }
      await saveEntries(affectedMonths);
      render();
      showUndoToast("已刪除並同步解除相關配對", async () => {
        entries.push(removed);
        Object.entries(relatedSnapshot).forEach(([rid, state]) => {
          const x = entries.find((e) => e.id === rid);
          if (x) {
            x.matchedId = state.matchedId;
            x.reviewed = state.reviewed;
            x.suggestedInvoiceNo = state.suggestedInvoiceNo;
          }
        });
        await saveEntries();
        render();
        showToast("已復原");
      });
    };
  });
  handlerRoot.querySelectorAll(".dining-out-toggle").forEach(
    (button) => bindDiningOutToggle(button),
  );
  handlerRoot.querySelectorAll(".cat-tag").forEach((tag) => {
    tag.onclick = (ev) => {
      ev.stopPropagation();
      const e = entries.find((x) => x.id === tag.getAttribute("data-id"));
      if (!e) return;
      // a plain <select> instead of click-to-cycle — with 11 categories now,
      // cycling one at a time could take up to 10 taps to reach the one you
      // want. A dropdown lets you jump straight to it.
      const select = document.createElement("select");
      select.className = "cat-select";
      CATEGORIES.forEach((cat) => {
        const opt = document.createElement("option");
        opt.value = cat;
        opt.textContent = cat;
        if (cat === e.category) opt.selected = true;
        select.appendChild(opt);
      });
      tag.replaceWith(select);
      select.focus();
      if (typeof select.showPicker === "function") {
        try {
          select.showPicker();
        } catch (err) {
          /* not supported in every browser — focus() above still lets the person open it manually */
        }
      }
      let committed = false;
      select.addEventListener("change", async () => {
        committed = true;
        e.category = select.value;
        if (e.category !== "餐飲") delete e.diningOut;
        e.categoryManual = true;
        e.categoryReviewed = true;
        await saveEntries([monthKeyOf(e.date)]);
        render();
      });
      select.addEventListener("blur", () => {
        if (!committed) render();
      });
    };
  });
  handlerRoot.querySelectorAll(".confirm-btn").forEach((btn) => {
    btn.onclick = async (ev) => {
      ev.stopPropagation();
      const e = entries.find((x) => x.id === btn.getAttribute("data-id"));
      if (!e) return;
      e.reviewed = true;
      await saveEntries([monthKeyOf(e.date)]);
      render();
      showToast("已確認");
    };
  });
  handlerRoot.querySelectorAll(".merge-btn").forEach((btn) => {
    btn.onclick = async (ev) => {
      ev.stopPropagation();
      const cc = entries.find((x) => x.id === btn.getAttribute("data-id"));
      const no = btn.getAttribute("data-no");
      if (!cc || !no) return;
      const items = entries.filter((e) =>
        e.source === "invoice" && e.invoiceNo === no && !e.matchedId
      );
      if (items.length === 0) {
        showToast("這張發票已經被其他項目比對走了");
        return;
      }
      items.forEach((item) => item.matchedId = cc.id);
      cc.matchedId = no;
      cc.reviewed = true;
      cc.suggestedInvoiceNo = null;
      // remember this vendor pairing so future exact-amount matches for the
      // same store auto-merge instead of asking again every time
      learnVendorAlias(cc.vendor || cc.note, items[0].vendor);
      await saveVendorAliases();
      // cc's date and the invoice items' dates can differ (matches are
      // allowed up to ±6 days apart, which can cross a month boundary), so
      // the affected set is the union of both sides, not just cc's month.
      const affectedMonths = new Set([
        monthKeyOf(cc.date),
        ...items.map((i) => monthKeyOf(i.date)),
      ]);
      await saveEntries(affectedMonths);
      render();
      showToast("已合併");
    };
  });
  handlerRoot.querySelectorAll(".reject-btn").forEach((btn) => {
    btn.onclick = async (ev) => {
      ev.stopPropagation();
      const cc = entries.find((x) => x.id === btn.getAttribute("data-id"));
      if (!cc) return;
      const rejectedNo = cc.suggestedInvoiceNo;
      if (rejectedNo) {
        if (!Array.isArray(cc.rejectedInvoiceNos)) cc.rejectedInvoiceNos = [];
        if (!cc.rejectedInvoiceNos.includes(rejectedNo)) {
          cc.rejectedInvoiceNos.push(rejectedNo);
        }
      }
      cc.suggestedInvoiceNo = null;
      cc.reviewed = true;
      await saveEntries([monthKeyOf(cc.date)]);
      render();
    };
  });
  handlerRoot.querySelectorAll(".unmatch-btn").forEach((btn) => {
    btn.onclick = async (ev) => {
      ev.stopPropagation();
      const ccId = btn.getAttribute("data-id");
      const invoiceNo = btn.getAttribute("data-no");
      if (!window.confirm("確定要解除這筆信用卡與發票的配對嗎？")) return;
      const result = unmatchReconciliation(ccId, invoiceNo);
      if (!result) {
        showToast("找不到可解除的配對");
        return;
      }
      await saveEntries(result.affectedMonths);
      if (result.aliasRemoved) await saveVendorAliases();
      render();
      showToast("已解除配對，並記住不再建議此組合");
    };
  });

  const batchBtn = handlerRoot.querySelector(".batch-confirm-btn");
  if (batchBtn) {
    batchBtn.onclick = async (ev) => {
      ev.stopPropagation();
      let n = 0;
      const affectedMonths = new Set();
      entries.forEach((e) => {
        if (
          e.source === "creditcard" && !e.matchedId && !e.reviewed &&
          !e.suggestedInvoiceNo
        ) {
          e.reviewed = true;
          n++;
          affectedMonths.add(monthKeyOf(e.date));
        }
      });
      await saveEntries(affectedMonths);
      render();
      showToast(`已批次確認 ${n} 筆`);
    };
  }

  handlerRoot.querySelectorAll(".month-head").forEach((head) => {
    head.onclick = () => {
      const mk = head.getAttribute("data-month");
      if (expandedMonths.has(mk)) expandedMonths.delete(mk);
      else expandedMonths.add(mk);
      render();
    };
  });

  // click-to-edit: amount. Swaps the static span for a number input; commits
  // on blur/Enter, discards on Escape. Amount edits can shift totals (e.g.
  // splitting a shared bill down to just the user's share), so a full
  // render() follows every commit to keep day/month totals in sync.
  handlerRoot.querySelectorAll(".amt").forEach((span) => {
    span.onclick = (ev) => {
      ev.stopPropagation();
      const e = entries.find((x) => x.id === span.getAttribute("data-id"));
      if (!e) return;
      const oldAmount = e.amount;
      const input = document.createElement("input");
      input.type = "number";
      input.step = "any";
      input.className = "amt-edit-input";
      input.value = e.amount;
      span.replaceWith(input);
      input.focus();
      input.select();
      let cancelled = false;
      input.addEventListener("keydown", (ev2) => {
        if (ev2.isComposing || ev2.keyCode === 229) return;
        if (ev2.key === "Enter") input.blur();
        else if (ev2.key === "Escape") {
          cancelled = true;
          input.blur();
        }
      });
      input.addEventListener("blur", async () => {
        if (!cancelled) {
          const val = parseFloat(input.value);
          // 允許改成 0——用於「這張發票是代付，其中某幾項其實是別人的」
          // 這種情境：金額歸零但保留這筆項目本身，不用整筆刪除，也不會
          // 被算進總額（fmt(0) 顯示 $0，isCounted 邏輯不受影響，加總自然
          // 是 0）。唯一要擋的是「不是數字」（NaN，代表輸入框裡打的不是
          // 有效數字）。
          if (!isNaN(val) && val !== oldAmount) {
            ensureOriginalFields(e);
            e.amount = val;
            e.edited = true;
            await saveEntries([monthKeyOf(e.date)]);
            render();
            showUndoToast(
              val === 0
                ? "金額已改為 $0(代付/非本人項目)"
                : `金額已改為 ${fmt(val)}`,
              async () => {
                e.amount = oldAmount;
                await saveEntries([monthKeyOf(e.date)]);
                render();
                showToast("已復原");
              },
            );
            return;
          }
        }
        render();
      });
    };
  });

  // click-to-edit: note. Lets the user record why an amount was adjusted
  // (e.g. "扣掉室友那份" for a shared bill split down to their own share).
  handlerRoot.querySelectorAll(".note").forEach((span) => {
    span.onclick = (ev) => {
      ev.stopPropagation();
      const e = entries.find((x) => x.id === span.getAttribute("data-id"));
      if (!e) return;
      const oldNote = e.note || "";
      const input = document.createElement("input");
      input.type = "text";
      input.className = "note-edit-input";
      input.value = e.note || "";
      input.placeholder = "新增備註";
      span.replaceWith(input);
      input.focus();
      let cancelled = false;
      input.addEventListener("keydown", (ev2) => {
        if (ev2.isComposing || ev2.keyCode === 229) return;
        if (ev2.key === "Enter") input.blur();
        else if (ev2.key === "Escape") {
          cancelled = true;
          input.blur();
        }
      });
      input.addEventListener("blur", async () => {
        if (!cancelled) {
          const newNote = input.value.trim();
          if (newNote !== oldNote) {
            ensureOriginalFields(e);
            e.note = newNote;
            e.edited = true;
            await saveEntries([monthKeyOf(e.date)]);
            render();
            showUndoToast(newNote ? "備註已更新" : "備註已清空", async () => {
              e.note = oldNote;
              await saveEntries([monthKeyOf(e.date)]);
              render();
              showToast("已復原");
            });
            return;
          }
        }
        render();
      });
    };
  });
}

async function addEntry() {
  if (saveBtn.disabled) return;
  if (!dataLoaded && !monthPreview) {
    showToast("資料載入中,請稍等一下再試");
    return;
  }
  const amount = amountInput.valueAsNumber;
  if (!Number.isFinite(amount) || amount <= 0) {
    showToast("請輸入金額");
    amountInput.focus();
    return;
  }
  saveBtn.disabled = true;
  saveBtn.textContent = "儲存中…";
  const now = new Date();
  const todayKey = toKey(now);
  const pickedKey = dateInput.value || todayKey;
  // today: keep the real current time, so several cash entries logged
  // today still sort by actual time-of-day within the day. A backfilled
  // past date has no meaningful time-of-day to preserve, so noon is just a
  // stable, unambiguous point within that date.
  const entryDate = pickedKey === todayKey
    ? now
    : new Date(pickedKey + "T12:00:00");
  const newEntry = {
    id: "e" + now.getTime() + Math.random().toString(36).slice(2, 7),
    amount,
    originalAmount: amount,
    category: selectedCategory,
    ...(selectedCategory === "餐飲" && cashDiningOut.checked
      ? { diningOut: true }
      : {}),
    note: noteInput.value.trim(),
    originalNote: noteInput.value.trim(),
    originalVendor: "",
    originalBank: "",
    date: toKey(entryDate),
    ts: entryDate.getTime(),
    source: "cash",
    vendor: "",
    matchedId: null,
    reviewed: true,
    categoryManual: true,
    categoryReviewed: true,
  };
  const month = monthKeyOf(newEntry.date);
  try {
    if (monthPreview) {
      const items = await readMonth(month);
      items.push(newEntry);
      await ledgerRepository.saveEntries(items, new Set(), [month]);
      if (monthPreview && ledgerFilters.month === month) entries = items;
      if (!monthPreview && !entries.some((item) => item.id === newEntry.id)) {
        entries.push(newEntry);
        knownMonthKeys.add(month);
      }
    } else {
      entries.push(newEntry);
      await saveEntries([month]);
    }
    amountInput.value = "";
    noteInput.value = "";
    cashDiningOut.checked = false;
    if (expandedMonths) expandedMonths.add(monthKeyOf(newEntry.date));
    closeCashEntry();
    render();
    showToast(
      "已記錄 " + fmt(amount) +
        (pickedKey === todayKey ? "" : `(${dateLabel(pickedKey)})`),
    );
  } catch (error) {
    console.error(error);
    if (monthPreview) showToast("記帳失敗，請確認連線後再試");
    entries = entries.filter((entry) => entry.id !== newEntry.id);
    render();
  } finally {
    saveBtn.disabled = false;
    saveBtn.textContent = "記一筆現金";
  }
}

let cashTemplateWrite = Promise.resolve();

function updateCashTemplates(change) {
  const write = cashTemplateWrite.then(async () => {
    try {
      const current = await ledgerRepository.loadCashTemplates();
      const next = change(current);
      if (next !== current) await ledgerRepository.saveCashTemplates(next);
      cashTemplates = next;
      renderCashTemplates();
      return true;
    } catch (error) {
      console.error("常用範本儲存失敗", error);
      showToast("常用範本儲存失敗，請再試一次");
      return false;
    }
  });
  cashTemplateWrite = write;
  return write;
}

const cashTemplateManage = document.getElementById("cashTemplateManage");
const cashTemplateTools = document.getElementById("cashTemplateTools");

function setCashTemplateTools(open) {
  cashTemplateTools.hidden = !open;
  cashTemplateManage.textContent = open ? "完成" : "管理";
  cashTemplateManage.setAttribute("aria-expanded", String(open));
}

cashTemplateManage.onclick = () =>
  setCashTemplateTools(cashTemplateTools.hidden);

function renderCashTemplates() {
  const shortcuts = document.getElementById("cashTemplateShortcuts");
  const list = document.getElementById("cashTemplateList");
  shortcuts.replaceChildren();
  list.replaceChildren();
  list.hidden = cashTemplates.length === 0;
  if (cashTemplates.length === 0) {
    const create = document.createElement("button");
    create.type = "button";
    create.className = "cash-template-create";
    create.textContent = "＋ 新增常用範本";
    create.onclick = () => {
      setCashTemplateTools(true);
      document.getElementById("cashTemplateName").focus();
    };
    shortcuts.appendChild(create);
  }
  for (const template of cashTemplates) {
    const apply = document.createElement("button");
    apply.type = "button";
    apply.className = "cash-template-card";
    const name = document.createElement("strong");
    name.textContent = template.name;
    const metadata = document.createElement("small");
    metadata.textContent = [
      isDiningOut(template) ? "餐飲・外食" : template.category,
      template.amount === null ? "" : fmt(template.amount),
    ].filter(Boolean).join(" · ");
    apply.append(name, metadata);
    apply.onclick = () => {
      selectedCategory = template.category;
      cashDiningOut.checked = isDiningOut(template);
      amountInput.value = template.amount ?? "";
      dateInput.value = toKey(new Date());
      noteInput.value = template.note;
      renderChips();
      setCashTemplateTools(false);
      if (template.amount === null) amountInput.focus();
      else showToast(`已套用「${template.name}」`);
    };
    shortcuts.appendChild(apply);

    const row = document.createElement("li");
    const label = document.createElement("span");
    label.textContent = template.name;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "移除";
    remove.setAttribute("aria-label", `移除 ${template.name}`);
    remove.onclick = async () => {
      remove.disabled = true;
      const saved = await updateCashTemplates((current) =>
        current.filter((item) => item.id !== template.id)
      );
      if (saved) {
        cashTemplateManage.focus();
        showToast("已移除常用範本");
      } else remove.disabled = false;
    };
    row.append(label, remove);
    list.appendChild(row);
  }
}

const cashTemplateForm = document.getElementById("cashTemplateForm");
cashTemplateForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = cashTemplateForm.querySelector('button[type="submit"]');
  if ((!dataLoaded && !monthPreview) || submit.disabled) return;
  const nameInput = document.getElementById("cashTemplateName");
  const name = nameInput.value.trim();
  if (!name) {
    showToast("請輸入範本名稱");
    nameInput.focus();
    return;
  }
  const includeAmount = document.getElementById("cashTemplateAmount").checked;
  const amount = includeAmount ? amountInput.valueAsNumber : null;
  if (includeAmount && (!Number.isFinite(amount) || amount <= 0)) {
    showToast("請輸入有效的預設金額");
    amountInput.focus();
    return;
  }
  const template = {
    id: crypto.randomUUID(),
    name,
    category: selectedCategory,
    note: noteInput.value.trim(),
    diningOut: selectedCategory === "餐飲" && cashDiningOut.checked,
    amount,
  };
  submit.disabled = true;
  try {
    const saved = await updateCashTemplates((current) => [
      ...current,
      template,
    ]);
    if (!saved) return;
    cashTemplateForm.reset();
    setCashTemplateTools(false);
    cashTemplateManage.focus();
    showToast("已儲存常用範本");
  } finally {
    submit.disabled = false;
  }
});
