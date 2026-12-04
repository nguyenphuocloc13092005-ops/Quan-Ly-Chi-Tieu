import { Store } from './db.js';
import { renderIcon, FUND_ICON_OPTIONS, PALETTE_COLORS } from './icons.js';
import { escapeHtml, parseSmartAmount, fmt, fmtShort, formatVN, todayISO, monthsUntil } from './utils.js';

let editingFundId = null;
let selectedFundIcon = 'piggy';
let selectedFundColor = '#0284C7';
let activeLogFundId = null;
let activeLogType = 'deposit';
let logFilterFundId = 'all';

// Distribution / Pool modal state
let distMode = 'deposit'; // 'deposit' | 'allocate' | 'pool_withdraw'
let distStrategy = 'pool'; // 'pool' | 'equal_all' | 'equal_selected' | 'custom'
let distSelectedIds = new Set();
let distCustomValues = {};

function computeEqualShares(total, fundIds) {
  const n = fundIds.length;
  if (n === 0 || total <= 0) return [];
  const base = Math.floor(total / n);
  const rem = total - base * n;
  return fundIds.map((fundId, i) => ({ fundId, amount: base + (i < rem ? 1 : 0) }));
}

export function initSavingsUI({ showToast }) {
  document.getElementById('openCreateFundBtn')?.addEventListener('click', () => openFundModal(null));
  document.getElementById('openBulkDepositBtn')?.addEventListener('click', () => openDistModal('deposit'));
  document.getElementById('poolBannerDepositBtn')?.addEventListener('click', () => openDistModal('deposit'));
  document.getElementById('poolBannerAllocateBtn')?.addEventListener('click', () => {
    if (Store.savingsPool <= 0) return showToast('Quỹ Tổng đang trống, hãy nạp tiền trước!', 'warn');
    if (!Store.savingsFunds.length) return showToast('Hãy tạo ít nhất 1 quỹ mục tiêu trước khi phân bổ!', 'warn');
    openDistModal('allocate');
  });
  document.getElementById('poolBannerWithdrawBtn')?.addEventListener('click', () => {
    if (Store.savingsPool <= 0) return showToast('Quỹ Tổng đang trống!', 'warn');
    openDistModal('pool_withdraw');
  });

  document.getElementById('fundIconPicker')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pick-icon]');
    if (!btn) return;
    selectedFundIcon = btn.dataset.pickIcon;
    renderFundModalPickers();
  });

  document.getElementById('fundColorPicker')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pick-color]');
    if (!btn) return;
    selectedFundColor = btn.dataset.pickColor;
    renderFundModalPickers();
  });

  document.getElementById('fundForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('fundNameInput').value.trim();
    const target = parseSmartAmount(document.getElementById('fundTargetInput').value);
    const initialRaw = document.getElementById('fundInitialInput').value.trim();
    const initial = initialRaw ? parseSmartAmount(initialRaw) : 0;
    const deadline = document.getElementById('fundDeadlineInput').value;

    if (!name) return showToast('Nhập tên quỹ tiết kiệm!', 'error');
    if (!Number.isFinite(target) || target <= 0) return showToast('Số tiền mục tiêu không hợp lệ!', 'error');
    if (!editingFundId && initialRaw && (!Number.isFinite(initial) || initial < 0)) {
      return showToast('Số dư ban đầu không hợp lệ!', 'error');
    }

    try {
      await Store.saveSavingsFund({
        id: editingFundId,
        name,
        target,
        current: initial || 0,
        icon: selectedFundIcon,
        color: selectedFundColor,
        deadline
      });
      document.getElementById('fundModal').classList.remove('show');
      showToast(editingFundId ? 'Đã cập nhật quỹ tiết kiệm' : 'Đã tạo quỹ tiết kiệm mới', 'success');
    } catch (err) {
      showToast(err.message || 'Lỗi lưu quỹ tiết kiệm!', 'error');
    }
  });

  // Fund card actions
  document.getElementById('savingsFundsGrid')?.addEventListener('click', async (e) => {
    const depBtn = e.target.closest('[data-fund-deposit]');
    if (depBtn) return openSavingsLogModal(depBtn.dataset.fundDeposit, 'deposit');

    const wdrBtn = e.target.closest('[data-fund-withdraw]');
    if (wdrBtn) return openSavingsLogModal(wdrBtn.dataset.fundWithdraw, 'withdraw');

    const editBtn = e.target.closest('[data-fund-edit]');
    if (editBtn) return openFundModal(editBtn.dataset.fundEdit);

    const delBtn = e.target.closest('[data-fund-delete]');
    if (delBtn) {
      const f = Store.savingsFunds.find((x) => x.id === delBtn.dataset.fundDelete);
      if (!f) return;
      if (!confirm(`Xóa quỹ "${f.name}" và toàn bộ lịch sử nạp/rút của quỹ này?`)) return;
      try {
        await Store.deleteSavingsFund(f.id);
        showToast(`Đã xóa quỹ "${f.name}"`, 'warn');
      } catch (err) {
        showToast(err.message || 'Lỗi xóa quỹ!', 'error');
      }
    }
  });

  // Single-fund deposit/withdraw modal
  document.getElementById('slogFromPool')?.addEventListener('change', (e) => {
    const fromPool = e.target.checked;
    const syncCb = document.getElementById('slogSyncTx');
    const syncWrap = document.getElementById('slogSyncTxWrap');
    if (syncCb) {
      if (fromPool) syncCb.checked = false;
      syncCb.disabled = fromPool;
    }
    if (syncWrap) syncWrap.style.opacity = fromPool ? '0.5' : '1';
  });

  document.getElementById('savingsLogForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const amount = parseSmartAmount(document.getElementById('slogAmount').value);
    const date = document.getElementById('slogDate').value || todayISO();
    const note = document.getElementById('slogNote').value.trim();
    const fromPool = activeLogType === 'deposit' && Boolean(document.getElementById('slogFromPool')?.checked);
    const syncToMonthTx = !fromPool && document.getElementById('slogSyncTx').checked;

    if (!Number.isFinite(amount) || amount <= 0) {
      return showToast('Số tiền không hợp lệ!', 'error');
    }

    try {
      await Store.addSavingsLog({
        fundId: activeLogFundId,
        amount,
        type: activeLogType,
        date,
        note,
        syncToMonthTx,
        fromPool
      });
      document.getElementById('savingsLogModal').classList.remove('show');
      const msg = fromPool
        ? `Đã phân bổ ${fmtShort(amount)} từ Quỹ Tổng vào quỹ`
        : activeLogType === 'deposit'
          ? `Đã nạp ${fmtShort(amount)} vào quỹ`
          : `Đã rút ${fmtShort(amount)} từ quỹ`;
      showToast(msg, 'success');
    } catch (err) {
      showToast(err.message || 'Không thể thực hiện giao dịch quỹ!', 'error');
    }
  });

  // Bulk Deposit / Allocate / Pool Withdraw Modal events
  document.getElementById('distUseFullPoolBtn')?.addEventListener('click', () => {
    const amtInput = document.getElementById('distAmount');
    if (amtInput) {
      amtInput.value = String(Store.savingsPool || 0);
      if (distMode !== 'pool_withdraw') {
        if (distStrategy === 'custom') updateDistSummaryOnly();
        else renderDistPanel();
      }
    }
  });

  document.getElementById('distAmount')?.addEventListener('input', () => {
    if (distMode === 'pool_withdraw') return;
    if (distStrategy === 'custom') updateDistSummaryOnly();
    else renderDistPanel();
  });

  document.getElementById('distStrategyWrap')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-dist-strategy]');
    if (!btn || btn.disabled) return;
    distStrategy = btn.dataset.distStrategy;
    syncDistStrategyButtons();
    renderDistPanel();
  });

  document.getElementById('distFundsPanel')?.addEventListener('change', (e) => {
    const chk = e.target.closest('[data-dist-check]');
    if (!chk) return;
    const fId = chk.dataset.distCheck;
    if (chk.checked) distSelectedIds.add(fId);
    else distSelectedIds.delete(fId);
    renderDistPanel();
  });

  document.getElementById('distFundsPanel')?.addEventListener('click', (e) => {
    if (e.target.closest('[data-dist-select-all]')) {
      Store.savingsFunds.forEach((f) => distSelectedIds.add(f.id));
      renderDistPanel();
      return;
    }
    if (e.target.closest('[data-dist-clear-all]')) {
      distSelectedIds.clear();
      renderDistPanel();
      return;
    }
    if (e.target.closest('[data-dist-fill-rest]')) {
      fillRemainingCustom(showToast);
    }
  });

  document.getElementById('distFundsPanel')?.addEventListener('input', (e) => {
    const inp = e.target.closest('[data-dist-custom-input]');
    if (!inp) return;
    distCustomValues[inp.dataset.distCustomInput] = inp.value;
    updateDistSummaryOnly();
  });

  document.getElementById('savingsDistForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const rawTotal = parseSmartAmount(document.getElementById('distAmount').value);
    const totalAmount = Math.round(rawTotal);
    const date = document.getElementById('distDate').value || todayISO();
    const note = document.getElementById('distNote').value.trim();
    const syncToMonthTx = document.getElementById('distSyncTx').checked;

    if (!Number.isFinite(totalAmount) || totalAmount <= 0) {
      return showToast('Số tiền không hợp lệ!', 'error');
    }

    try {
      if (distMode === 'pool_withdraw') {
        if (totalAmount > Store.savingsPool) {
          return showToast('Số tiền rút vượt quá số dư Quỹ Tổng hiện có!', 'error');
        }
        await Store.withdrawFromPool({ amount: totalAmount, date, note, syncToMonthTx });
        document.getElementById('savingsDistModal').classList.remove('show');
        showToast(`Đã rút ${fmtShort(totalAmount)} từ Quỹ Tổng`, 'success');
        return;
      }

      const funds = Store.savingsFunds;

      if (distMode === 'deposit') {
        if (distStrategy === 'pool') {
          await Store.depositSavingsBulk({
            totalAmount,
            allocations: [],
            keepInPool: totalAmount,
            date,
            note,
            syncToMonthTx
          });
          document.getElementById('savingsDistModal').classList.remove('show');
          showToast(`Đã nạp ${fmtShort(totalAmount)} vào Quỹ Tổng chờ phân bổ`, 'success');
          return;
        }

        if (distStrategy === 'equal_all') {
          if (!funds.length) return showToast('Chưa có quỹ mục tiêu nào để chia!', 'error');
          const allocations = computeEqualShares(totalAmount, funds.map((f) => f.id));
          await Store.depositSavingsBulk({
            totalAmount,
            allocations,
            keepInPool: 0,
            date,
            note: note || 'Chia đều tất cả quỹ',
            syncToMonthTx
          });
          document.getElementById('savingsDistModal').classList.remove('show');
          showToast(`Đã chia đều ${fmtShort(totalAmount)} cho ${funds.length} quỹ`, 'success');
          return;
        }

        if (distStrategy === 'equal_selected') {
          const picked = funds.filter((f) => distSelectedIds.has(f.id)).map((f) => f.id);
          if (!picked.length) return showToast('Chọn ít nhất 1 quỹ để chia tiền!', 'error');
          const allocations = computeEqualShares(totalAmount, picked);
          await Store.depositSavingsBulk({
            totalAmount,
            allocations,
            keepInPool: 0,
            date,
            note: note || `Chia đều (${picked.length} quỹ)`,
            syncToMonthTx
          });
          document.getElementById('savingsDistModal').classList.remove('show');
          showToast(`Đã chia đều ${fmtShort(totalAmount)} cho ${picked.length} quỹ đã chọn`, 'success');
          return;
        }

        // custom
        const parsed = parseCustomAllocations(funds);
        if (parsed.error) return showToast(parsed.error, 'error');
        if (parsed.sum > totalAmount) {
          return showToast('Tổng tiền chia cho các quỹ vượt quá số tiền nạp!', 'error');
        }
        const keepInPool = totalAmount - parsed.sum;
        await Store.depositSavingsBulk({
          totalAmount,
          allocations: parsed.allocations,
          keepInPool,
          date,
          note,
          syncToMonthTx
        });
        document.getElementById('savingsDistModal').classList.remove('show');
        const msg = keepInPool > 0 && parsed.allocations.length > 0
          ? `Đã chia ${fmtShort(parsed.sum)} vào quỹ và giữ ${fmtShort(keepInPool)} ở Quỹ Tổng`
          : keepInPool === totalAmount
            ? `Đã nạp ${fmtShort(totalAmount)} vào Quỹ Tổng`
            : `Đã nạp & phân bổ ${fmtShort(totalAmount)} vào ${parsed.allocations.length} quỹ`;
        showToast(msg, 'success');
        return;
      }

      // distMode === 'allocate'
      if (totalAmount > Store.savingsPool) {
        return showToast('Số tiền phân bổ vượt quá số dư Quỹ Tổng hiện có!', 'error');
      }

      let allocations = [];
      let defaultNote = 'Phân bổ từ Quỹ Tổng';
      if (distStrategy === 'equal_all') {
        if (!funds.length) return showToast('Chưa có quỹ mục tiêu nào để phân bổ!', 'error');
        allocations = computeEqualShares(totalAmount, funds.map((f) => f.id));
        defaultNote = 'Phân bổ đều từ Quỹ Tổng';
      } else if (distStrategy === 'equal_selected') {
        const picked = funds.filter((f) => distSelectedIds.has(f.id)).map((f) => f.id);
        if (!picked.length) return showToast('Chọn ít nhất 1 quỹ để phân bổ!', 'error');
        allocations = computeEqualShares(totalAmount, picked);
        defaultNote = `Phân bổ đều (${picked.length} quỹ) từ Quỹ Tổng`;
      } else {
        const parsed = parseCustomAllocations(funds);
        if (parsed.error) return showToast(parsed.error, 'error');
        if (parsed.sum <= 0) return showToast('Nhập số tiền phân bổ cho ít nhất 1 quỹ!', 'error');
        if (parsed.sum > totalAmount) {
          return showToast('Tổng phân bổ vượt quá số tiền đã chọn từ Quỹ Tổng!', 'error');
        }
        allocations = parsed.allocations;
      }

      const allocatedTotal = allocations.reduce((s, a) => s + a.amount, 0);
      await Store.allocateFromPool({
        allocations,
        date,
        note: note || defaultNote
      });
      document.getElementById('savingsDistModal').classList.remove('show');
      showToast(`Đã phân bổ ${fmtShort(allocatedTotal)} từ Quỹ Tổng vào ${allocations.length} quỹ`, 'success');
    } catch (err) {
      showToast(err.message || 'Không thể thực hiện thao tác quỹ!', 'error');
    }
  });

  document.getElementById('savingsLogFilter')?.addEventListener('change', (e) => {
    logFilterFundId = e.target.value;
    renderSavingsLogs();
  });

  document.getElementById('savingsLogsList')?.addEventListener('click', async (e) => {
    const delBtn = e.target.closest('[data-del-slog]');
    if (!delBtn) return;
    if (!confirm('Xóa dòng lịch sử này và hoàn lại số dư quỹ tương ứng?')) return;
    try {
      await Store.deleteSavingsLog(delBtn.dataset.delSlog);
      showToast('Đã xóa lịch sử và cập nhật lại số dư quỹ', 'success');
    } catch (err) {
      showToast(err.message || 'Lỗi xóa lịch sử quỹ!', 'error');
    }
  });
}

function openFundModal(fundId) {
  editingFundId = fundId;
  const fund = fundId ? Store.savingsFunds.find((f) => f.id === fundId) : null;
  document.getElementById('fundModalTitle').textContent = fund ? 'Chỉnh sửa Quỹ tiết kiệm' : 'Tạo Quỹ tiết kiệm mới';
  document.getElementById('fundNameInput').value = fund ? fund.name : '';
  document.getElementById('fundTargetInput').value = fund ? String(fund.target) : '';
  document.getElementById('fundInitialInput').value = fund ? String(fund.current) : '';
  document.getElementById('fundInitialGroup').classList.toggle('hidden', Boolean(fund));
  document.getElementById('fundDeadlineInput').value = fund?.deadline || '';
  selectedFundIcon = fund?.icon || 'piggy';
  selectedFundColor = fund?.color || '#0284C7';
  renderFundModalPickers();
  document.getElementById('fundModal').classList.add('show');
}

function renderFundModalPickers() {
  const iconWrap = document.getElementById('fundIconPicker');
  if (iconWrap) {
    iconWrap.innerHTML = FUND_ICON_OPTIONS.map((ic) => `
      <button type="button" class="icon-pick-btn ${selectedFundIcon === ic ? 'selected' : ''}" data-pick-icon="${ic}">
        ${renderIcon(ic, 16)}
      </button>
    `).join('');
  }
  const colorWrap = document.getElementById('fundColorPicker');
  if (colorWrap) {
    colorWrap.innerHTML = PALETTE_COLORS.map((col) => `
      <button type="button" class="color-swatch ${selectedFundColor === col ? 'selected' : ''}" data-pick-color="${col}" style="background:${col}"></button>
    `).join('');
  }
}

function openSavingsLogModal(fundId, type) {
  const fund = Store.savingsFunds.find((f) => f.id === fundId);
  if (!fund) return;
  activeLogFundId = fundId;
  activeLogType = type;

  document.getElementById('slogModalTitle').textContent = type === 'deposit'
    ? `Nạp tiền vào "${fund.name}"`
    : `Rút tiền từ "${fund.name}"`;
  document.getElementById('slogAmount').value = '';
  document.getElementById('slogDate').value = todayISO();
  document.getElementById('slogNote').value = '';

  const fromPoolWrap = document.getElementById('slogFromPoolWrap');
  const fromPoolCb = document.getElementById('slogFromPool');
  const fromPoolLabel = document.getElementById('slogFromPoolLabel');
  const syncCb = document.getElementById('slogSyncTx');
  const syncWrap = document.getElementById('slogSyncTxWrap');

  const canFromPool = type === 'deposit' && Number(Store.savingsPool || 0) > 0;
  if (fromPoolWrap && fromPoolCb) {
    fromPoolWrap.classList.toggle('hidden', !canFromPool);
    fromPoolCb.checked = false;
    if (canFromPool && fromPoolLabel) {
      fromPoolLabel.textContent = `Trích từ Quỹ Tổng chờ phân bổ (còn ${fmt(Store.savingsPool)})`;
    }
  }
  if (syncCb) {
    syncCb.checked = false;
    syncCb.disabled = false;
  }
  if (syncWrap) syncWrap.style.opacity = '1';

  document.getElementById('slogSubmitBtn').textContent = type === 'deposit' ? 'Xác nhận Nạp' : 'Xác nhận Rút';
  document.getElementById('slogSubmitBtn').className = `btn ${type === 'deposit' ? 'btn-success' : 'btn-danger'}`;
  document.getElementById('savingsLogModal').classList.add('show');
}

function openDistModal(mode) {
  distMode = mode;
  const funds = Store.savingsFunds;
  distSelectedIds = new Set(funds.map((f) => f.id));
  distCustomValues = {};

  const infoBar = document.getElementById('distPoolInfoBar');
  const availText = document.getElementById('distPoolAvailText');
  const strategyWrap = document.getElementById('distStrategyWrap');
  const fundsPanel = document.getElementById('distFundsPanel');
  const syncWrap = document.getElementById('distSyncTxWrap');
  const syncCb = document.getElementById('distSyncTx');
  const syncLabel = document.getElementById('distSyncTxLabel');
  const amtInput = document.getElementById('distAmount');
  const amtLabel = document.getElementById('distAmountLabel');
  const noteInput = document.getElementById('distNote');
  const submitBtn = document.getElementById('distSubmitBtn');
  const titleEl = document.getElementById('distModalTitle');

  document.getElementById('distDate').value = todayISO();
  if (noteInput) noteInput.value = '';
  if (syncCb) syncCb.checked = false;
  if (availText) availText.textContent = fmt(Store.savingsPool || 0);

  if (mode === 'pool_withdraw') {
    if (titleEl) titleEl.textContent = 'Rút tiền từ Quỹ Tổng';
    if (amtLabel) amtLabel.textContent = 'Số tiền muốn rút (₫)';
    if (amtInput) amtInput.value = '';
    infoBar?.classList.remove('hidden');
    strategyWrap?.classList.add('hidden');
    fundsPanel?.classList.add('hidden');
    syncWrap?.classList.remove('hidden');
    if (syncLabel) syncLabel.textContent = 'Đồng thời ghi vào Sổ giao dịch tháng (Khoản Thu)';
    if (submitBtn) {
      submitBtn.textContent = 'Xác nhận Rút';
      submitBtn.className = 'btn btn-danger';
    }
  } else if (mode === 'allocate') {
    distStrategy = 'custom';
    if (titleEl) titleEl.textContent = 'Phân Bổ Từ Quỹ Tổng Vào Các Quỹ';
    if (amtLabel) amtLabel.textContent = 'Số tiền lấy từ Quỹ Tổng (₫)';
    if (amtInput) amtInput.value = Store.savingsPool > 0 ? String(Store.savingsPool) : '';
    infoBar?.classList.remove('hidden');
    strategyWrap?.classList.remove('hidden');
    fundsPanel?.classList.remove('hidden');
    syncWrap?.classList.add('hidden');
    if (submitBtn) {
      submitBtn.textContent = 'Xác nhận Phân Bổ';
      submitBtn.className = 'btn btn-primary';
    }
    syncDistStrategyButtons();
    renderDistPanel();
  } else {
    // 'deposit'
    distStrategy = 'pool';
    if (titleEl) titleEl.textContent = 'Nạp & Chia Tiền Tiết Kiệm';
    if (amtLabel) amtLabel.textContent = 'Số tiền nạp mới (₫)';
    if (amtInput) amtInput.value = '';
    infoBar?.classList.add('hidden');
    strategyWrap?.classList.remove('hidden');
    fundsPanel?.classList.remove('hidden');
    syncWrap?.classList.remove('hidden');
    if (syncLabel) syncLabel.textContent = 'Đồng thời ghi vào Sổ giao dịch tháng (Khoản Chi)';
    if (submitBtn) {
      submitBtn.textContent = 'Xác nhận Nạp';
      submitBtn.className = 'btn btn-success';
    }
    syncDistStrategyButtons();
    renderDistPanel();
  }

  document.getElementById('savingsDistModal').classList.add('show');
}

function syncDistStrategyButtons() {
  const hasFunds = Store.savingsFunds.length > 0;
  document.querySelectorAll('[data-dist-strategy]').forEach((btn) => {
    const strat = btn.dataset.distStrategy;
    if (strat === 'pool') {
      btn.classList.toggle('hidden', distMode !== 'deposit');
      btn.disabled = false;
    } else {
      btn.classList.remove('hidden');
      btn.disabled = !hasFunds;
    }
    btn.classList.toggle('active', strat === distStrategy);
  });
}

function parseCustomAllocations(funds) {
  const allocations = [];
  let sum = 0;
  for (const f of funds) {
    const raw = String(distCustomValues[f.id] ?? '').trim();
    if (!raw) continue;
    const val = parseSmartAmount(raw);
    if (!Number.isFinite(val) || val < 0) {
      return { error: `Số tiền nhập cho quỹ "${f.name}" không hợp lệ!`, allocations: [], sum: 0 };
    }
    const clean = Math.round(val);
    if (clean > 0) {
      allocations.push({ fundId: f.id, amount: clean });
      sum += clean;
    }
  }
  return { error: null, allocations, sum };
}

function fillRemainingCustom(showToast) {
  const totalRaw = parseSmartAmount(document.getElementById('distAmount')?.value || '');
  const total = Math.round(totalRaw);
  if (!Number.isFinite(total) || total <= 0) {
    return showToast('Nhập tổng số tiền ở trên trước!', 'warn');
  }
  const funds = Store.savingsFunds;
  if (!funds.length) return;

  const parsed = parseCustomAllocations(funds);
  if (parsed.error) return showToast(parsed.error, 'error');
  const remaining = total - parsed.sum;
  if (remaining <= 0) {
    return showToast('Không còn tiền dư để chia thêm!', 'warn');
  }

  const emptyFunds = funds.filter((f) => !String(distCustomValues[f.id] ?? '').trim() || parseSmartAmount(distCustomValues[f.id]) <= 0);
  const targets = emptyFunds.length ? emptyFunds : funds;
  const shares = computeEqualShares(remaining, targets.map((f) => f.id));

  shares.forEach(({ fundId, amount }) => {
    const prevRaw = String(distCustomValues[fundId] ?? '').trim();
    const prevVal = prevRaw ? Math.max(0, Math.round(parseSmartAmount(prevRaw) || 0)) : 0;
    distCustomValues[fundId] = String(prevVal + amount);
  });
  renderDistPanel();
}

function getParsedTotalAmount() {
  const raw = parseSmartAmount(document.getElementById('distAmount')?.value || '');
  return Number.isFinite(raw) && raw > 0 ? Math.round(raw) : 0;
}

function buildDistSummaryHtml(totalAmount, allocSum, invalidMsg = '') {
  if (invalidMsg) {
    return `<span style="color:var(--red);font-weight:600">${escapeHtml(invalidMsg)}</span>`;
  }
  if (totalAmount <= 0) {
    return `<span>Nhập số tiền ở trên để xem dự kiến phân bổ.</span>`;
  }
  if (allocSum > totalAmount) {
    return `<span>Đã chia: <strong class="mono">${fmt(allocSum)}</strong></span><span style="font-weight:600">Vượt quá ${fmt(allocSum - totalAmount)}!</span>`;
  }
  const rem = totalAmount - allocSum;
  const remLabel = distMode === 'deposit' ? 'Giữ ở Quỹ Tổng' : 'Còn lại ở Quỹ Tổng';
  return `<span>Đã chia: <strong class="mono">${fmt(allocSum)}</strong></span><span>${remLabel}: <strong class="mono">${fmt(rem)}</strong></span>`;
}

function updateDistSummaryOnly() {
  const summaryEl = document.getElementById('distSummaryBar');
  if (!summaryEl) return;
  const totalAmount = getParsedTotalAmount();
  const parsed = parseCustomAllocations(Store.savingsFunds);
  summaryEl.className = 'dist-summary-bar';
  if (parsed.error) {
    summaryEl.classList.add('over');
    summaryEl.innerHTML = buildDistSummaryHtml(totalAmount, 0, parsed.error);
    return;
  }
  if (totalAmount > 0 && parsed.sum > totalAmount) {
    summaryEl.classList.add('over');
  } else if (totalAmount > 0 && parsed.sum > 0) {
    summaryEl.classList.add('ok');
  }
  summaryEl.innerHTML = buildDistSummaryHtml(totalAmount, parsed.sum);
}

function renderDistPanel() {
  const panel = document.getElementById('distFundsPanel');
  if (!panel || distMode === 'pool_withdraw') return;

  const funds = Store.savingsFunds;
  const totalAmount = getParsedTotalAmount();

  if (distStrategy === 'pool') {
    panel.innerHTML = `
      <div class="dist-empty-note">
        Toàn bộ ${totalAmount > 0 ? `<strong>${fmt(totalAmount)}</strong>` : 'số tiền nạp'} sẽ được cộng vào <strong>Quỹ Tổng (Chờ phân bổ)</strong>. Bạn có thể tự chia ra các quỹ bất cứ lúc nào sau đó.
      </div>
    `;
    return;
  }

  if (!funds.length) {
    panel.innerHTML = `<div class="dist-empty-note">Bạn chưa có quỹ mục tiêu nào. Hãy tạo quỹ trước hoặc chọn <strong>Giữ ở Quỹ Tổng</strong>.</div>`;
    return;
  }

  if (distStrategy === 'equal_all') {
    const shares = computeEqualShares(totalAmount, funds.map((f) => f.id));
    const shareMap = Object.fromEntries(shares.map((s) => [s.fundId, s.amount]));
    panel.innerHTML = `
      <div class="dist-select-tools">
        <span>Chia đều cho tất cả ${funds.length} quỹ</span>
      </div>
      <div class="dist-funds-list">
        ${funds.map((f) => {
          const addAmt = shareMap[f.id] || 0;
          return `
            <div class="dist-fund-row selected">
              <div class="dist-fund-meta">
                <div class="dist-fund-name">${escapeHtml(f.name)}</div>
                <div class="dist-fund-cur">Hiện có ${fmtShort(f.current)} / ${fmtShort(f.target)}</div>
              </div>
              <div class="dist-fund-share ${addAmt > 0 ? '' : 'muted'}">+${fmt(addAmt)}</div>
            </div>
          `;
        }).join('')}
      </div>
      <div class="dist-summary-bar ${totalAmount > 0 ? 'ok' : ''}" id="distSummaryBar">
        ${buildDistSummaryHtml(totalAmount, totalAmount)}
      </div>
    `;
    return;
  }

  if (distStrategy === 'equal_selected') {
    const pickedIds = funds.filter((f) => distSelectedIds.has(f.id)).map((f) => f.id);
    const shares = computeEqualShares(totalAmount, pickedIds);
    const shareMap = Object.fromEntries(shares.map((s) => [s.fundId, s.amount]));
    const allocSum = shares.reduce((s, x) => s + x.amount, 0);

    panel.innerHTML = `
      <div class="dist-select-tools">
        <span>Đã chọn <strong>${pickedIds.length}/${funds.length}</strong> quỹ</span>
        <div class="dist-select-links">
          <button type="button" class="dist-link-btn" data-dist-select-all="1">Chọn tất cả</button>
          <button type="button" class="dist-link-btn" data-dist-clear-all="1">Bỏ chọn</button>
        </div>
      </div>
      <div class="dist-funds-list">
        ${funds.map((f) => {
          const checked = distSelectedIds.has(f.id);
          const addAmt = shareMap[f.id] || 0;
          return `
            <div class="dist-fund-row ${checked ? 'selected' : ''}">
              <label class="dist-fund-check">
                <input type="checkbox" data-dist-check="${escapeHtml(f.id)}" ${checked ? 'checked' : ''}>
                <div class="dist-fund-meta">
                  <div class="dist-fund-name">${escapeHtml(f.name)}</div>
                  <div class="dist-fund-cur">Hiện có ${fmtShort(f.current)} / ${fmtShort(f.target)}</div>
                </div>
              </label>
              <div class="dist-fund-share ${checked && addAmt > 0 ? '' : 'muted'}">${checked ? `+${fmt(addAmt)}` : '—'}</div>
            </div>
          `;
        }).join('')}
      </div>
      <div class="dist-summary-bar ${totalAmount > 0 && pickedIds.length > 0 ? 'ok' : ''}" id="distSummaryBar">
        ${buildDistSummaryHtml(totalAmount, allocSum)}
      </div>
    `;
    return;
  }

  // 'custom'
  const parsed = parseCustomAllocations(funds);
  const statusCls = parsed.error || (totalAmount > 0 && parsed.sum > totalAmount)
    ? 'over'
    : (totalAmount > 0 && parsed.sum > 0 ? 'ok' : '');

  panel.innerHTML = `
    <div class="dist-select-tools">
      <span>Nhập số tiền muốn chia cho từng quỹ (hỗ trợ 300k, 1.5tr...)</span>
      <button type="button" class="dist-link-btn" data-dist-fill-rest="1">Chia đều phần dư</button>
    </div>
    <div class="dist-funds-list">
      ${funds.map((f) => `
        <div class="dist-fund-row">
          <div class="dist-fund-meta">
            <div class="dist-fund-name">${escapeHtml(f.name)}</div>
            <div class="dist-fund-cur">Hiện có ${fmtShort(f.current)} / ${fmtShort(f.target)}</div>
          </div>
          <input
            type="text"
            class="form-input mono dist-fund-input"
            data-dist-custom-input="${escapeHtml(f.id)}"
            placeholder="0"
            value="${escapeHtml(distCustomValues[f.id] ?? '')}">
        </div>
      `).join('')}
    </div>
    <div class="dist-summary-bar ${statusCls}" id="distSummaryBar">
      ${buildDistSummaryHtml(totalAmount, parsed.sum, parsed.error || '')}
    </div>
  `;
}

export function renderSavings() {
  const funds = Store.savingsFunds;
  const poolBal = Math.max(0, Math.round(Number(Store.savingsPool || 0)));
  const fundsTotal = funds.reduce((s, f) => s + Number(f.current || 0), 0);
  const totalCurrent = poolBal + fundsTotal;
  const totalTarget = funds.reduce((s, f) => s + Number(f.target || 0), 0);
  const overallPct = totalTarget > 0 ? Math.min(100, Math.round((fundsTotal / totalTarget) * 100)) : 0;

  document.getElementById('savTotalCurrent').textContent = fmt(totalCurrent);
  const totalSubEl = document.getElementById('savTotalSub');
  if (totalSubEl) {
    totalSubEl.textContent = poolBal > 0
      ? `Quỹ con ${fmtShort(fundsTotal)} + Chờ chia ${fmtShort(poolBal)}`
      : 'Gồm Quỹ Tổng + các quỹ con';
  }
  const poolCardEl = document.getElementById('savPoolBalance');
  if (poolCardEl) poolCardEl.textContent = fmt(poolBal);
  document.getElementById('savTotalTarget').textContent = fmt(totalTarget);
  document.getElementById('savOverallPct').textContent = `${overallPct}%`;
  document.getElementById('savFundCount').textContent = `${funds.length} quỹ`;

  const bannerIcon = document.getElementById('poolBannerIcon');
  if (bannerIcon) bannerIcon.innerHTML = renderIcon('wallet', 20);
  const bannerBal = document.getElementById('poolBannerBalance');
  if (bannerBal) bannerBal.textContent = fmt(poolBal);

  const allocBtn = document.getElementById('poolBannerAllocateBtn');
  if (allocBtn) allocBtn.disabled = poolBal <= 0 || !funds.length;
  const wdrBtn = document.getElementById('poolBannerWithdrawBtn');
  if (wdrBtn) wdrBtn.disabled = poolBal <= 0;

  const grid = document.getElementById('savingsFundsGrid');
  if (!funds.length) {
    grid.innerHTML = `
      <div class="panel" style="grid-column:1 / -1">
        <div class="empty-state">
          <div class="empty-state-icon">${renderIcon('piggy', 22)}</div>
          <p>Bạn chưa có quỹ mục tiêu con nào.<br>Có thể nạp vào <strong>Quỹ Tổng</strong> ở trên rồi nhấn <strong>+ Tạo quỹ mới</strong> để chia sau.</p>
        </div>
      </div>
    `;
  } else {
    grid.innerHTML = funds.map((f) => {
      const cur = Number(f.current || 0);
      const tgt = Math.max(1, Number(f.target || 0));
      const pct = Math.min(100, Math.round((cur / tgt) * 100));
      const remaining = Math.max(0, tgt - cur);
      const mLeft = monthsUntil(f.deadline);
      const perMonthHint = (mLeft && remaining > 0)
        ? `Cần ~${fmtShort(remaining / mLeft)}/tháng`
        : (remaining === 0 ? 'Đã đạt mục tiêu!' : 'Chưa đặt hạn');

      return `
        <div class="fund-card">
          <div class="fund-head">
            <div class="fund-title-wrap">
              <div class="fund-icon" style="background:${escapeHtml(f.color)}18;color:${escapeHtml(f.color)}">
                ${renderIcon(f.icon, 20)}
              </div>
              <div>
                <div class="fund-name">${escapeHtml(f.name)}</div>
                <div class="fund-deadline">${f.deadline ? `Hạn: ${escapeHtml(formatVN(f.deadline))} • ` : ''}${escapeHtml(perMonthHint)}</div>
              </div>
            </div>
            <div class="tx-actions">
              <button type="button" class="tx-action-btn" data-fund-edit="${escapeHtml(f.id)}" title="Sửa quỹ">${renderIcon('edit', 14)}</button>
              <button type="button" class="tx-action-btn del" data-fund-delete="${escapeHtml(f.id)}" title="Xóa quỹ">${renderIcon('trash', 14)}</button>
            </div>
          </div>

          <div class="fund-amounts">
            <span class="fund-current">${fmt(cur)}</span>
            <span class="fund-target">/ ${fmt(tgt)} (${pct}%)</span>
          </div>

          <div class="progress-track" style="height:7px">
            <div class="progress-fill" style="width:${pct}%;background:${pct >= 100 ? 'var(--green)' : escapeHtml(f.color)}"></div>
          </div>

          <div class="fund-actions">
            <button type="button" class="btn btn-sm btn-success" style="flex:1" data-fund-deposit="${escapeHtml(f.id)}">
              ${renderIcon('plus', 13)} Nạp quỹ
            </button>
            <button type="button" class="btn btn-sm btn-secondary" style="flex:1" data-fund-withdraw="${escapeHtml(f.id)}">
              ${renderIcon('minus', 13)} Rút quỹ
            </button>
          </div>
        </div>
      `;
    }).join('');
  }

  // Filter dropdown
  const filterSel = document.getElementById('savingsLogFilter');
  if (filterSel) {
    filterSel.innerHTML = `
      <option value="all">Tất cả các quỹ</option>
      <option value="__pool__">Quỹ Tổng (Chờ phân bổ)</option>
    ` + funds
      .map((f) => `<option value="${escapeHtml(f.id)}">${escapeHtml(f.name)}</option>`)
      .join('');
    if ([...filterSel.options].some((o) => o.value === logFilterFundId)) {
      filterSel.value = logFilterFundId;
    } else {
      logFilterFundId = 'all';
      filterSel.value = 'all';
    }
  }

  renderSavingsLogs();
}

function renderSavingsLogs() {
  const listEl = document.getElementById('savingsLogsList');
  if (!listEl) return;

  let logs = Store.savingsLogs;
  if (logFilterFundId === '__pool__') {
    logs = logs.filter((l) => l.fundId === '__pool__' || l.type === 'allocate');
  } else if (logFilterFundId !== 'all') {
    logs = logs.filter((l) => l.fundId === logFilterFundId);
  }

  if (!logs.length) {
    listEl.innerHTML = `<div class="empty-state"><p>Chưa có giao dịch nạp/rút quỹ nào.</p></div>`;
    return;
  }

  listEl.innerHTML = logs.map((l) => {
    const isPoolLog = l.fundId === '__pool__' || l.type === 'pool_deposit' || l.type === 'pool_withdraw';
    const fund = isPoolLog ? null : Store.savingsFunds.find((f) => f.id === l.fundId);
    const isWdr = l.type === 'withdraw' || l.type === 'pool_withdraw';
    const isAlloc = l.type === 'allocate';

    const title = isPoolLog
      ? 'Quỹ Tổng (Chờ phân bổ)'
      : (fund ? fund.name : 'Quỹ đã xóa');

    const typeLabel = l.type === 'pool_deposit'
      ? 'Nạp vào Quỹ Tổng'
      : l.type === 'pool_withdraw'
        ? 'Rút từ Quỹ Tổng'
        : isAlloc
          ? 'Phân bổ từ Quỹ Tổng'
          : isWdr
            ? 'Rút quỹ'
            : 'Nạp quỹ';

    const iconBg = isWdr ? 'var(--red-bg)' : (isAlloc ? 'var(--cyan-bg)' : 'var(--green-bg)');
    const iconColor = isWdr ? 'var(--red)' : (isAlloc ? 'var(--cyan)' : 'var(--green)');

    return `
      <div class="tx-item">
        <div class="tx-icon" style="background:${iconBg};color:${iconColor}">
          ${renderIcon(isWdr ? 'minus' : 'plus', 16)}
        </div>
        <div class="tx-info">
          <div class="tx-name">${escapeHtml(title)}</div>
          <div class="tx-meta">
            <span>${typeLabel}</span>
            ${l.note ? `<span>• ${escapeHtml(l.note)}</span>` : ''}
          </div>
        </div>
        <div class="tx-right">
          <div class="tx-amount ${isWdr ? 'expense' : 'income'}">${isWdr ? '-' : '+'}${fmt(l.amount)}</div>
          <div class="tx-date">${escapeHtml(formatVN(l.date))}</div>
        </div>
        <div class="tx-actions">
          <button type="button" class="tx-action-btn del" data-del-slog="${escapeHtml(l.id)}" title="Xóa lịch sử">${renderIcon('trash', 14)}</button>
        </div>
      </div>
    `;
  }).join('');
}
