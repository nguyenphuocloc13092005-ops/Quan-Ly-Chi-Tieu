import { Store } from './db.js';
import { renderIcon } from './icons.js';
import {
  escapeHtml,
  parseSmartAmount,
  fmt,
  fmtShort,
  formatVN,
  todayISO,
  calcDailyBurnRate,
  shiftMonth,
  formatMonthLabel
} from './utils.js';

let currentType = 'expense';
let currentMethod = 'bank';
let listTypeFilter = 'all';
let listCategoryFilter = 'all';
let listMethodFilter = 'all';
let searchQuery = '';
let editingTxId = null;
let activeCashMode = 'withdraw';

export function initTransactionsUI({ showToast, switchTab, onMonthChange }) {
  const txDate = document.getElementById('txDate');
  if (txDate && !txDate.value) txDate.value = todayISO();

  document.getElementById('typeExpenseBtn')?.addEventListener('click', () => setTxFormType('expense'));
  document.getElementById('typeIncomeBtn')?.addEventListener('click', () => setTxFormType('income'));
  document.getElementById('txMethodToggle')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-tx-method]');
    if (!btn) return;
    setTxFormMethod(btn.dataset.txMethod);
  });

  const amountInput = document.getElementById('txAmount');
  amountInput?.addEventListener('input', () => {
    const val = parseSmartAmount(amountInput.value);
    const hint = document.getElementById('txAmountHint');
    if (hint) {
      hint.textContent = Number.isFinite(val) ? `= ${fmt(val)}` : '';
    }
  });

  const addForm = document.getElementById('txAddForm');
  addForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    await submitNewTransaction(showToast, onMonthChange);
  });

  // Quick template clicks (delegated)
  document.getElementById('quickTemplatesBar')?.addEventListener('click', async (e) => {
    const quickBtn = e.target.closest('[data-tpl-quick]');
    const fillBtn = e.target.closest('[data-tpl-fill]');
    const tplId = quickBtn?.dataset.tplQuick || fillBtn?.dataset.tplFill;
    if (!tplId) return;

    const tpl = Store.quickTemplates.find((t) => t.id === tplId);
    if (!tpl) return;

    if (quickBtn) {
      try {
        await Store.addTransaction({
          name: tpl.name,
          amount: tpl.amount,
          catId: tpl.catId,
          type: tpl.type,
          method: currentMethod,
          date: todayISO(),
          note: 'Nhập nhanh'
        });
        if (todayISO().slice(0, 7) !== Store.currentMonth) {
          onMonthChange(todayISO().slice(0, 7));
        }
        showToast(`Đã ghi nhanh: ${tpl.name} (${fmtShort(tpl.amount)})`, 'success');
      } catch (err) {
        showToast(err.message || 'Không thể ghi giao dịch!', 'error');
      }
      return;
    }

    // Fill form
    setTxFormType(tpl.type);
    document.getElementById('txName').value = tpl.name;
    document.getElementById('txAmount').value = String(tpl.amount);
    document.getElementById('txAmount').dispatchEvent(new Event('input'));
    const catSelect = document.getElementById('txCategory');
    if (catSelect && [...catSelect.options].some((o) => o.value === tpl.catId)) {
      catSelect.value = tpl.catId;
    }
    document.getElementById('txName').focus();
  });

  // Segmented filters
  document.getElementById('txTypeFilters')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-filter-type]');
    if (!btn) return;
    listTypeFilter = btn.dataset.filterType;
    document.querySelectorAll('#txTypeFilters .seg-tab').forEach((el) => {
      el.classList.toggle('active', el === btn);
    });
    renderTxList();
  });

  document.getElementById('txSearchInput')?.addEventListener('input', (e) => {
    searchQuery = e.target.value.trim().toLowerCase();
    renderTxList();
  });

  document.getElementById('txCatFilter')?.addEventListener('change', (e) => {
    listCategoryFilter = e.target.value;
    renderTxList();
  });

  document.getElementById('txMethodFilter')?.addEventListener('change', (e) => {
    listMethodFilter = e.target.value;
    renderTxList();
  });

  // List actions (Edit / Delete)
  document.getElementById('txList')?.addEventListener('click', async (e) => {
    const editBtn = e.target.closest('[data-edit-tx]');
    if (editBtn) {
      openEditTxModal(editBtn.dataset.editTx);
      return;
    }
    const delBtn = e.target.closest('[data-del-tx]');
    if (delBtn) {
      const id = delBtn.dataset.delTx;
      try {
        const removed = await Store.deleteTransaction(id);
        if (removed) {
          showToast(`Đã xóa "${removed.name}"`, 'warn', {
            label: 'Hoàn tác',
            onUndo: async () => {
              await Store.restoreTransaction(removed);
              showToast('Đã khôi phục giao dịch', 'success');
            }
          });
        }
      } catch (err) {
        showToast(err.message || 'Lỗi khi xóa giao dịch!', 'error');
      }
    }
  });

  // Edit modal events
  document.getElementById('editTxForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    await submitEditTx(showToast, onMonthChange);
  });

  document.getElementById('editTxType')?.addEventListener('change', () => {
    populateCategorySelect('editTxCategory', document.getElementById('editTxType').value);
  });

  // Savings KPI shortcut
  document.getElementById('kpiSavingsCard')?.addEventListener('click', () => {
    switchTab('savings');
  });

  // Cash Wallet actions & modals
  document.getElementById('openCashWithdrawBtn')?.addEventListener('click', () => openCashTransferModal('withdraw'));
  document.getElementById('openCashDepositBackBtn')?.addEventListener('click', () => openCashTransferModal('deposit_back'));
  document.getElementById('openCashManageBtn')?.addEventListener('click', () => openCashHistoryModal());

  document.getElementById('cashTransferModal')?.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-cash-quick]');
    if (!chip) return;
    const amtEl = document.getElementById('cashTransferAmount');
    if (amtEl) {
      amtEl.value = chip.dataset.cashQuick;
      updateCashTransferPreview();
    }
  });

  document.getElementById('cashTransferAmount')?.addEventListener('input', () => {
    updateCashTransferPreview();
  });

  document.getElementById('cashTransferForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const amount = parseSmartAmount(document.getElementById('cashTransferAmount').value);
    const date = document.getElementById('cashTransferDate').value || todayISO();
    const note = document.getElementById('cashTransferNote').value.trim();

    if (!Number.isFinite(amount) || amount <= 0) {
      return showToast('Số tiền không hợp lệ (vd: 500k, 1tr)!', 'error');
    }

    try {
      await Store.addCashLog({ type: activeCashMode, amount, date, note });
      document.getElementById('cashTransferModal').classList.remove('show');
      const targetMonth = date.slice(0, 7);
      if (targetMonth !== Store.currentMonth) {
        onMonthChange(targetMonth);
      }
      showToast(
        activeCashMode === 'withdraw'
          ? `Đã rút ${fmtShort(amount)} tiền mặt từ tài khoản lương`
          : `Đã nạp lại ${fmtShort(amount)} từ ví tiền mặt vào tài khoản`,
        'success'
      );
    } catch (err) {
      showToast(err.message || 'Không thể lưu giao dịch tiền mặt!', 'error');
    }
  });

  document.getElementById('cashCarryInForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const raw = document.getElementById('cashCarryInInput').value.trim();
    let val = 0;
    if (raw && raw !== '0') {
      const parsed = parseSmartAmount(raw);
      if (!Number.isFinite(parsed) || parsed < 0) {
        return showToast('Số tiền đầu tháng không hợp lệ!', 'error');
      }
      val = parsed;
    }
    try {
      await Store.setMonthCashCarryIn(Store.currentMonth, val);
      document.getElementById('cashCarryInInput').value = '';
      showToast(`Đã cập nhật tiền mặt đầu tháng: ${fmt(val)}`, 'success');
      renderCashHistoryModalContent();
    } catch (err) {
      showToast(err.message || 'Lỗi lưu số dư đầu tháng!', 'error');
    }
  });

  document.getElementById('carryForwardCashBtn')?.addEventListener('click', async () => {
    const summary = Store.getCashSummary();
    if (summary.cashBalance <= 0) {
      return showToast('Tháng này không còn tiền mặt dư để kết chuyển!', 'warn');
    }
    const nextYm = shiftMonth(Store.currentMonth, 1);
    const nextLabel = formatMonthLabel(nextYm);
    if (!confirm(`Kết chuyển ${fmt(summary.cashBalance)} tiền mặt còn dư sang ${nextLabel}?`)) return;
    try {
      await Store.setMonthCashCarryIn(nextYm, summary.cashBalance);
      showToast(`Đã kết chuyển ${fmt(summary.cashBalance)} tiền mặt sang ${nextLabel}`, 'success');
    } catch (err) {
      showToast(err.message || 'Lỗi kết chuyển tiền mặt!', 'error');
    }
  });

  document.getElementById('cashLogsList')?.addEventListener('click', async (e) => {
    const delBtn = e.target.closest('[data-del-cash]');
    if (!delBtn) return;
    const id = delBtn.dataset.delCash;
    try {
      const removed = await Store.deleteCashLog(id);
      if (removed) {
        renderCashHistoryModalContent();
        showToast('Đã xóa dòng rút/nạp tiền mặt', 'warn', {
          label: 'Hoàn tác',
          onUndo: async () => {
            await Store.restoreCashLog(removed);
            showToast('Đã khôi phục dòng tiền mặt', 'success');
          }
        });
      }
    } catch (err) {
      showToast(err.message || 'Lỗi khi xóa dòng tiền mặt!', 'error');
    }
  });

  setTxFormType('expense');
  setTxFormMethod('bank');
}

function setTxFormType(type) {
  currentType = type === 'income' ? 'income' : 'expense';
  document.getElementById('typeExpenseBtn')?.classList.toggle('active-expense', currentType === 'expense');
  document.getElementById('typeIncomeBtn')?.classList.toggle('active-income', currentType === 'income');
  populateCategorySelect('txCategory', currentType);
}

function setTxFormMethod(method) {
  currentMethod = method === 'cash' ? 'cash' : 'bank';
  document.querySelectorAll('#txMethodToggle [data-tx-method]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.txMethod === currentMethod);
  });
}

function populateCategorySelect(selectId, typeFilter = 'both') {
  const sel = document.getElementById(selectId);
  if (!sel) return;
  const prev = sel.value;
  const cats = Store.categories.filter((c) => {
    if (typeFilter === 'all' || typeFilter === 'both') return true;
    return c.type === typeFilter || c.type === 'both';
  });

  sel.innerHTML = cats
    .map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`)
    .join('');

  if (prev && cats.some((c) => c.id === prev)) {
    sel.value = prev;
  } else if (cats.length) {
    sel.value = cats[0].id;
  }
}

async function submitNewTransaction(showToast, onMonthChange) {
  const nameEl = document.getElementById('txName');
  const amountEl = document.getElementById('txAmount');
  const catEl = document.getElementById('txCategory');
  const dateEl = document.getElementById('txDate');
  const noteEl = document.getElementById('txNote');

  const name = nameEl.value.trim();
  const amount = parseSmartAmount(amountEl.value);
  const date = dateEl.value || todayISO();

  if (!name) {
    nameEl.focus();
    return showToast('Vui lòng nhập tên giao dịch!', 'error');
  }
  if (!Number.isFinite(amount) || amount <= 0) {
    amountEl.focus();
    return showToast('Số tiền không hợp lệ (vd: 50k, 1.2tr, 150000)!', 'error');
  }

  try {
    await Store.addTransaction({
      name,
      amount,
      catId: catEl.value,
      type: currentType,
      method: currentMethod,
      date,
      note: noteEl ? noteEl.value.trim() : ''
    });

    nameEl.value = '';
    amountEl.value = '';
    if (noteEl) noteEl.value = '';
    const hint = document.getElementById('txAmountHint');
    if (hint) hint.textContent = '';

    const txMonth = date.slice(0, 7);
    if (txMonth !== Store.currentMonth) {
      onMonthChange(txMonth);
    }
    showToast(`Đã ghi nhận: ${name} (${fmtShort(amount)})`, 'success');
    nameEl.focus();
  } catch (err) {
    showToast(err.message || 'Lỗi lưu giao dịch!', 'error');
  }
}

function openEditTxModal(txId) {
  const tx = Store.transactions.find((t) => t.id === txId);
  if (!tx) return;
  editingTxId = txId;

  document.getElementById('editTxType').value = tx.type || 'expense';
  populateCategorySelect('editTxCategory', tx.type || 'expense');
  document.getElementById('editTxName').value = tx.name || '';
  document.getElementById('editTxAmount').value = String(tx.amount || '');
  document.getElementById('editTxCategory').value = tx.catId || 'cat_other';
  document.getElementById('editTxDate').value = tx.date || todayISO();
  document.getElementById('editTxMethod').value = tx.method === 'cash' ? 'cash' : 'bank';
  document.getElementById('editTxNote').value = tx.note || '';

  document.getElementById('editTxModal').classList.add('show');
}

async function submitEditTx(showToast, onMonthChange) {
  if (!editingTxId) return;
  const name = document.getElementById('editTxName').value.trim();
  const amount = parseSmartAmount(document.getElementById('editTxAmount').value);
  const type = document.getElementById('editTxType').value;
  const catId = document.getElementById('editTxCategory').value;
  const date = document.getElementById('editTxDate').value || todayISO();
  const method = document.getElementById('editTxMethod').value === 'cash' ? 'cash' : 'bank';
  const note = document.getElementById('editTxNote').value.trim();

  if (!name) return showToast('Tên giao dịch không được trống!', 'error');
  if (!Number.isFinite(amount) || amount <= 0) return showToast('Số tiền không hợp lệ!', 'error');

  try {
    await Store.updateTransaction(editingTxId, { name, amount, type, catId, date, method, note });
    document.getElementById('editTxModal').classList.remove('show');
    editingTxId = null;
    if (date.slice(0, 7) !== Store.currentMonth) {
      onMonthChange(date.slice(0, 7));
    }
    showToast('Đã cập nhật giao dịch', 'success');
  } catch (err) {
    showToast(err.message || 'Lỗi cập nhật!', 'error');
  }
}

export function renderDashboard() {
  populateCategorySelect('txCategory', currentType);
  renderCategoryFilterDropdown();
  renderQuickTemplates();
  renderKpis();
  renderCashWalletBar();
  renderTxList();
  renderAnalytics();
}

function renderCategoryFilterDropdown() {
  const sel = document.getElementById('txCatFilter');
  if (!sel) return;
  const prev = listCategoryFilter;
  sel.innerHTML = `<option value="all">Tất cả danh mục</option>` + Store.categories
    .map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`)
    .join('');
  if ([...sel.options].some((o) => o.value === prev)) {
    sel.value = prev;
  } else {
    listCategoryFilter = 'all';
    sel.value = 'all';
  }
}

function renderQuickTemplates() {
  const wrap = document.getElementById('quickTemplatesBar');
  if (!wrap) return;
  if (!Store.quickTemplates.length) {
    wrap.innerHTML = `<span class="kpi-sub">Chưa có mẫu nhập nhanh (thêm tại Tab Danh mục & Ngân sách).</span>`;
    return;
  }

  wrap.innerHTML = Store.quickTemplates.map((tpl) => {
    const cat = Store.getCategoryById(tpl.catId);
    return `
      <div class="quick-chip" title="Bấm tên để điền vào form, bấm + để ghi ngay">
        <button type="button" class="quick-chip-fill" data-tpl-fill="${escapeHtml(tpl.id)}">
          <span style="color:${escapeHtml(cat.color)};display:inline-flex">${renderIcon(cat.icon, 13)}</span>
          <span>${escapeHtml(tpl.name)}</span>
          <span class="mono" style="color:var(--text-3)">${fmtShort(tpl.amount)}</span>
        </button>
        <button type="button" class="quick-chip-add" data-tpl-quick="${escapeHtml(tpl.id)}" title="Ghi ngay 1 chạm">+</button>
      </div>
    `;
  }).join('');
}

function renderKpis() {
  const settings = Store.getMonthSettings(Store.currentMonth);
  const summary = Store.getCashSummary();
  const fixedIncome = summary.fixedIncome;
  const budget = settings.budget;

  const extraIncome = summary.bankExtraIncome + summary.cashIncome;
  const totalIncome = summary.totalIncome;
  const totalExpense = summary.totalExpense;
  const balance = summary.totalBalance;

  document.getElementById('kpiIncomeVal').textContent = fmt(totalIncome);
  document.getElementById('kpiIncomeSub').textContent = extraIncome > 0
    ? `Cố định ${fmtShort(fixedIncome)} + Thêm ${fmtShort(extraIncome)}`
    : `Thu nhập cố định tháng`;

  document.getElementById('kpiExpenseVal').textContent = fmt(totalExpense);
  const expBar = document.getElementById('kpiExpenseBar');
  if (budget > 0) {
    const pct = Math.min(100, Math.round((totalExpense / budget) * 100));
    document.getElementById('kpiExpenseSub').textContent = `${pct}% / Ngân sách ${fmtShort(budget)}`;
    expBar.style.width = `${pct}%`;
    expBar.style.background = totalExpense > budget ? 'var(--red)' : (pct >= 80 ? 'var(--amber)' : 'var(--green)');
  } else {
    document.getElementById('kpiExpenseSub').textContent = 'Chưa đặt ngân sách tháng';
    expBar.style.width = '0%';
  }

  const balEl = document.getElementById('kpiBalanceVal');
  balEl.textContent = (balance < 0 ? '-' : '') + fmt(Math.abs(balance));
  balEl.className = `kpi-value ${balance >= 0 ? 'balance' : 'expense'}`;
  const hasCashActivity = summary.cashWithdrawn > 0
    || summary.cashDepositedBack > 0
    || summary.cashCarryIn > 0
    || summary.cashExpense > 0
    || summary.cashIncome > 0;
  document.getElementById('kpiBalanceSub').textContent = hasCashActivity
    ? `TK ${fmtShort(summary.bankBalance)} • TM ${fmtShort(summary.cashBalance)}`
    : (balance >= 0 ? 'Số dư khả dụng tháng' : 'Đang vượt thu nhập');

  // Daily Burn Rate KPI
  const burn = calcDailyBurnRate(Store.currentMonth, budget, totalExpense);
  const burnValEl = document.getElementById('kpiBurnVal');
  const burnSubEl = document.getElementById('kpiBurnSub');

  if (burn.mode === 'current') {
    if (burn.overBudget) {
      burnValEl.textContent = '0 ₫/ngày';
      burnValEl.className = 'kpi-value expense';
      burnSubEl.textContent = `Vượt ${fmtShort(burn.overAmount)} (còn ${burn.daysLeft} ngày)`;
    } else {
      burnValEl.textContent = `${fmtShort(burn.remainingPerDay)}/ngày`;
      burnValEl.className = 'kpi-value';
      burnSubEl.textContent = `Còn ${burn.daysLeft} ngày • TB đã chi ${fmtShort(burn.avgSpentPerDay)}/ng`;
    }
  } else if (burn.mode === 'current-no-budget') {
    burnValEl.textContent = `${fmtShort(burn.avgSpentPerDay)}/ngày`;
    burnValEl.className = 'kpi-value';
    burnSubEl.textContent = `TB chi tiêu (${burn.daysLeft} ngày còn lại)`;
  } else if (burn.mode === 'past') {
    burnValEl.textContent = `${fmtShort(burn.avgSpentPerDay)}/ngày`;
    burnValEl.className = 'kpi-value';
    burnSubEl.textContent = `TB thực tế ${burn.totalDays} ngày trong tháng`;
  } else {
    burnValEl.textContent = burn.plannedPerDay > 0 ? `${fmtShort(burn.plannedPerDay)}/ngày` : '—';
    burnValEl.className = 'kpi-value';
    burnSubEl.textContent = `Dự kiến ${burn.totalDays} ngày`;
  }

  // Savings KPI
  const poolBal = Number(Store.savingsPool || 0);
  const fundsSaved = Store.savingsFunds.reduce((s, f) => s + Number(f.current || 0), 0);
  const totalSaved = poolBal + fundsSaved;
  const totalTarget = Store.savingsFunds.reduce((s, f) => s + Number(f.target || 0), 0);
  document.getElementById('kpiSavingsVal').textContent = fmt(totalSaved);
  let savSub = 'Chưa có quỹ (bấm để tạo)';
  if (Store.savingsFunds.length || poolBal > 0) {
    const parts = [];
    if (Store.savingsFunds.length) parts.push(`${Store.savingsFunds.length} quỹ`);
    if (poolBal > 0) parts.push(`Chờ phân bổ ${fmtShort(poolBal)}`);
    else if (totalTarget > 0) parts.push(`Mục tiêu ${fmtShort(totalTarget)}`);
    savSub = parts.join(' • ');
  }
  document.getElementById('kpiSavingsSub').textContent = savSub;
}

function renderCashWalletBar() {
  const summary = Store.getCashSummary();
  const bankIcon = document.getElementById('walletBankIcon');
  const cashIcon = document.getElementById('walletCashIcon');
  if (bankIcon) bankIcon.innerHTML = renderIcon('wallet', 18);
  if (cashIcon) cashIcon.innerHTML = renderIcon('money', 18);

  const bankEl = document.getElementById('walletBankBalance');
  if (bankEl) {
    bankEl.textContent = (summary.bankBalance < 0 ? '-' : '') + fmt(Math.abs(summary.bankBalance));
    bankEl.className = `cash-wallet-val ${summary.bankBalance < 0 ? 'neg' : ''}`;
  }
  const bankSubEl = document.getElementById('walletBankSub');
  if (bankSubEl) {
    const parts = [`Chi CK ${fmtShort(summary.bankExpense)}`];
    if (summary.netCashTransfer > 0) parts.push(`Rút TM ${fmtShort(summary.netCashTransfer)}`);
    else if (summary.netCashTransfer < 0) parts.push(`Nạp từ TM ${fmtShort(Math.abs(summary.netCashTransfer))}`);
    bankSubEl.textContent = parts.join(' • ');
  }

  const cashEl = document.getElementById('walletCashBalance');
  if (cashEl) {
    cashEl.textContent = (summary.cashBalance < 0 ? '-' : '') + fmt(Math.abs(summary.cashBalance));
    cashEl.className = `cash-wallet-val ${summary.cashBalance < 0 ? 'neg' : ''}`;
  }
  const cashSubEl = document.getElementById('walletCashSub');
  if (cashSubEl) {
    const parts = [];
    if (summary.cashCarryIn > 0) parts.push(`Đầu kỳ ${fmtShort(summary.cashCarryIn)}`);
    if (summary.cashWithdrawn > 0) parts.push(`Rút ${fmtShort(summary.cashWithdrawn)}`);
    if (summary.cashIncome > 0) parts.push(`Thu TM ${fmtShort(summary.cashIncome)}`);
    if (summary.cashExpense > 0) parts.push(`Chi TM ${fmtShort(summary.cashExpense)}`);
    if (summary.cashDepositedBack > 0) parts.push(`Nạp lại ${fmtShort(summary.cashDepositedBack)}`);
    cashSubEl.textContent = parts.length ? parts.join(' • ') : 'Chưa rút tiền mặt tháng này';
  }

  if (document.getElementById('cashHistoryModal')?.classList.contains('show')) {
    renderCashHistoryModalContent();
  }
}

function openCashTransferModal(mode) {
  activeCashMode = mode === 'deposit_back' ? 'deposit_back' : 'withdraw';
  const summary = Store.getCashSummary();

  document.getElementById('cashTransferTitle').textContent = activeCashMode === 'withdraw'
    ? 'Rút Tiền Mặt Từ Lương / Tài Khoản'
    : 'Nạp Tiền Mặt Lại Tài Khoản';
  document.getElementById('cashTransferInfo').innerHTML = `
    <span>TK hiện có: <strong class="mono">${fmt(summary.bankBalance)}</strong></span>
    <span>Tiền mặt hiện có: <strong class="mono">${fmt(summary.cashBalance)}</strong></span>
  `;
  document.getElementById('cashTransferAmount').value = '';
  document.getElementById('cashTransferDate').value = todayISO();
  document.getElementById('cashTransferNote').value = '';
  document.getElementById('cashTransferNote').placeholder = activeCashMode === 'withdraw'
    ? 'vd: Rút ATM chi tiêu tuần...'
    : 'vd: Nộp lại tiền mặt dư vào TK...';
  const submitBtn = document.getElementById('cashTransferSubmitBtn');
  if (submitBtn) {
    submitBtn.textContent = activeCashMode === 'withdraw' ? 'Xác nhận Rút Tiền Mặt' : 'Xác nhận Nạp Lại TK';
  }
  updateCashTransferPreview();
  document.getElementById('cashTransferModal').classList.add('show');
}

function updateCashTransferPreview() {
  const previewEl = document.getElementById('cashTransferPreview');
  if (!previewEl) return;
  const summary = Store.getCashSummary();
  const amt = parseSmartAmount(document.getElementById('cashTransferAmount')?.value || '');
  if (!Number.isFinite(amt) || amt <= 0) {
    previewEl.className = 'cash-preview-bar';
    previewEl.innerHTML = activeCashMode === 'withdraw'
      ? '<span>Rút tiền mặt chỉ chuyển từ Tài khoản sang Ví Tiền Mặt, <strong>chưa tính là đã chi</strong>.</span>'
      : '<span>Chuyển bớt tiền mặt dư trở lại vào Tài khoản.</span>';
    return;
  }

  const nextBank = activeCashMode === 'withdraw' ? summary.bankBalance - amt : summary.bankBalance + amt;
  const nextCash = activeCashMode === 'withdraw' ? summary.cashBalance + amt : summary.cashBalance - amt;
  const isWarn = activeCashMode === 'withdraw' ? nextBank < 0 : nextCash < 0;
  previewEl.className = `cash-preview-bar ${isWarn ? 'warn' : ''}`;
  previewEl.innerHTML = `
    <div>Sau khi thực hiện (${fmtShort(amt)}):</div>
    <div>Tài khoản: <strong class="mono">${fmt(nextBank)}</strong> • Tiền mặt: <strong class="mono">${fmt(nextCash)}</strong></div>
  `;
}

function openCashHistoryModal() {
  document.getElementById('cashCarryInInput').value = '';
  renderCashHistoryModalContent();
  document.getElementById('cashHistoryModal').classList.add('show');
}

function renderCashHistoryModalContent() {
  const summary = Store.getCashSummary();
  const titleEl = document.getElementById('cashHistoryTitle');
  if (titleEl) titleEl.textContent = `Tiền Mặt ${formatMonthLabel(Store.currentMonth)}`;

  const carryEl = document.getElementById('cashCarryInDisplay');
  if (carryEl) carryEl.textContent = `Hiện đang mang sang: ${fmt(summary.cashCarryIn)}`;

  const forwardInfoEl = document.getElementById('carryForwardInfo');
  if (forwardInfoEl) {
    forwardInfoEl.innerHTML = `Tiền mặt còn dư tháng này: <strong class="mono">${fmt(summary.cashBalance)}</strong>`;
  }
  const forwardBtn = document.getElementById('carryForwardCashBtn');
  if (forwardBtn) forwardBtn.disabled = summary.cashBalance <= 0;

  const listEl = document.getElementById('cashLogsList');
  if (!listEl) return;
  if (!Store.cashLogs.length) {
    listEl.innerHTML = `<div class="empty-state"><p>Chưa có lần rút hoặc nạp lại tiền mặt nào trong tháng này.</p></div>`;
    return;
  }

  listEl.innerHTML = Store.cashLogs.map((l) => {
    const isBack = l.type === 'deposit_back';
    return `
      <div class="tx-item">
        <div class="tx-icon" style="background:${isBack ? 'var(--accent-bg)' : 'var(--amber-bg)'};color:${isBack ? 'var(--accent)' : 'var(--amber)'}">
          ${renderIcon(isBack ? 'upload' : 'money', 16)}
        </div>
        <div class="tx-info">
          <div class="tx-name">${isBack ? 'Nạp lại vào Tài khoản' : 'Rút tiền mặt từ Lương / TK'}</div>
          <div class="tx-meta">
            <span>${escapeHtml(formatVN(l.date))}</span>
            ${l.note ? `<span>• ${escapeHtml(l.note)}</span>` : ''}
          </div>
        </div>
        <div class="tx-right">
          <div class="tx-amount ${isBack ? 'income' : ''}" style="${isBack ? '' : 'color:var(--amber)'}">${isBack ? '→ TK ' : '+TM '}${fmt(l.amount)}</div>
        </div>
        <div class="tx-actions">
          <button type="button" class="tx-action-btn del" data-del-cash="${escapeHtml(l.id)}" title="Xóa dòng này">${renderIcon('trash', 14)}</button>
        </div>
      </div>
    `;
  }).join('');
}

function renderTxList() {
  const listEl = document.getElementById('txList');
  if (!listEl) return;

  let items = Store.transactions;
  if (listTypeFilter !== 'all') {
    items = items.filter((t) => t.type === listTypeFilter);
  }
  if (listCategoryFilter !== 'all') {
    items = items.filter((t) => t.catId === listCategoryFilter);
  }
  if (listMethodFilter !== 'all') {
    items = items.filter((t) => (t.method === 'cash' ? 'cash' : 'bank') === listMethodFilter);
  }
  if (searchQuery) {
    items = items.filter((t) => {
      const cat = Store.getCategoryById(t.catId);
      return (t.name || '').toLowerCase().includes(searchQuery)
        || (t.note || '').toLowerCase().includes(searchQuery)
        || (cat.name || '').toLowerCase().includes(searchQuery);
    });
  }

  const countBadge = document.getElementById('txCountBadge');
  if (countBadge) countBadge.textContent = `${items.length} GD`;

  if (!items.length) {
    listEl.innerHTML = `
      <div class="empty-state">
        <div class="empty-state-icon">${renderIcon('wallet', 20)}</div>
        <p>Chưa có giao dịch phù hợp trong tháng này.</p>
      </div>
    `;
    return;
  }

  listEl.innerHTML = items.map((t) => {
    const cat = Store.getCategoryById(t.catId);
    const isInc = t.type === 'income';
    const isCash = t.method === 'cash';
    return `
      <div class="tx-item">
        <div class="tx-icon" style="background:${escapeHtml(cat.color)}18;color:${escapeHtml(cat.color)}">
          ${renderIcon(cat.icon, 17)}
        </div>
        <div class="tx-info">
          <div class="tx-name">${escapeHtml(t.name)}</div>
          <div class="tx-meta">
            <span>${escapeHtml(cat.name)}</span>
            <span class="method-pill ${isCash ? 'cash' : 'bank'}">${isCash ? 'Tiền mặt' : 'CK'}</span>
            ${t.note ? `<span>• ${escapeHtml(t.note)}</span>` : ''}
          </div>
        </div>
        <div class="tx-right">
          <div class="tx-amount ${isInc ? 'income' : 'expense'}">${isInc ? '+' : '-'}${fmt(t.amount)}</div>
          <div class="tx-date">${escapeHtml(formatVN(t.date))}</div>
        </div>
        <div class="tx-actions">
          <button type="button" class="tx-action-btn" data-edit-tx="${escapeHtml(t.id)}" title="Sửa giao dịch">${renderIcon('edit', 14)}</button>
          <button type="button" class="tx-action-btn del" data-del-tx="${escapeHtml(t.id)}" title="Xóa giao dịch">${renderIcon('trash', 14)}</button>
        </div>
      </div>
    `;
  }).join('');
}

function renderAnalytics() {
  const expenses = Store.transactions.filter((t) => t.type === 'expense');
  const totalExp = expenses.reduce((s, t) => s + Number(t.amount || 0), 0);

  const byCat = {};
  expenses.forEach((t) => {
    const key = t.catId || 'cat_other';
    byCat[key] = (byCat[key] || 0) + Number(t.amount || 0);
  });

  const sorted = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
  const chartEl = document.getElementById('catAnalyticsChart');
  if (chartEl) {
    if (!sorted.length) {
      chartEl.innerHTML = `<div class="empty-state"><p>Chưa có khoản chi nào trong tháng.</p></div>`;
    } else {
      const maxVal = sorted[0][1];
      chartEl.innerHTML = sorted.map(([catId, val]) => {
        const cat = Store.getCategoryById(catId);
        const wPct = maxVal > 0 ? Math.round((val / maxVal) * 100) : 0;
        const sharePct = totalExp > 0 ? Math.round((val / totalExp) * 100) : 0;
        return `
          <div class="bar-row">
            <div class="bar-label" title="${escapeHtml(cat.name)}">
              <span style="color:${escapeHtml(cat.color)};display:inline-flex">${renderIcon(cat.icon, 13)}</span>
              <span>${escapeHtml(cat.name)}</span>
            </div>
            <div class="bar-track">
              <div class="bar-fill" style="width:${wPct}%;background:${escapeHtml(cat.color)}"></div>
            </div>
            <div class="bar-val">${fmtShort(val)} (${sharePct}%)</div>
          </div>
        `;
      }).join('');
    }
  }

  // Category limits
  const limitsEl = document.getElementById('catLimitsList');
  if (!limitsEl) return;
  const settings = Store.getMonthSettings(Store.currentMonth);
  const limitEntries = Object.entries(settings.limits || {}).filter(([, v]) => Number(v) > 0);

  if (!limitEntries.length) {
    limitsEl.innerHTML = `
      <div class="empty-state">
        <p>Chưa đặt hạn mức danh mục.<br>Vào Tab <strong>Danh mục & Ngân sách</strong> để thiết lập.</p>
      </div>
    `;
    return;
  }

  limitsEl.innerHTML = limitEntries.map(([catId, limitVal]) => {
    const cat = Store.getCategoryById(catId);
    const spent = byCat[catId] || 0;
    const limit = Number(limitVal);
    const pct = Math.min(100, Math.round((spent / limit) * 100));
    const over = spent > limit;
    const warn = !over && pct >= 80;
    const stateCls = over ? 'over' : (warn ? 'warn' : 'ok');
    const stateText = over ? 'Vượt hạn mức' : (warn ? 'Gần chạm mức' : 'Trong hạn mức');
    const barColor = over ? 'var(--red)' : (warn ? 'var(--amber)' : 'var(--green)');

    return `
      <div class="limit-card">
        <div class="limit-head">
          <div class="limit-title">
            <span style="color:${escapeHtml(cat.color)};display:inline-flex">${renderIcon(cat.icon, 15)}</span>
            <span>${escapeHtml(cat.name)}</span>
          </div>
          <span class="status-pill ${stateCls}">${stateText}</span>
        </div>
        <div class="progress-track">
          <div class="progress-fill" style="width:${pct}%;background:${barColor}"></div>
        </div>
        <div class="limit-meta mono">
          <span>Đã chi: ${fmt(spent)}</span>
          <span>${over ? 'Vượt' : 'Còn'}: ${fmt(Math.abs(limit - spent))} / ${fmtShort(limit)}</span>
        </div>
      </div>
    `;
  }).join('');
}
