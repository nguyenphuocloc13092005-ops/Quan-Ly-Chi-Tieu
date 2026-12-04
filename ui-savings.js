import { Store } from './db.js';
import { renderIcon, FUND_ICON_OPTIONS, PALETTE_COLORS } from './icons.js';
import { escapeHtml, parseSmartAmount, fmt, fmtShort, formatVN, todayISO, monthsUntil } from './utils.js';

let editingFundId = null;
let selectedFundIcon = 'piggy';
let selectedFundColor = '#0284C7';
let activeLogFundId = null;
let activeLogType = 'deposit';
let logFilterFundId = 'all';

export function initSavingsUI({ showToast }) {
  document.getElementById('openCreateFundBtn')?.addEventListener('click', () => openFundModal(null));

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

  // Savings deposit/withdraw modal
  document.getElementById('savingsLogForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const amount = parseSmartAmount(document.getElementById('slogAmount').value);
    const date = document.getElementById('slogDate').value || todayISO();
    const note = document.getElementById('slogNote').value.trim();
    const syncToMonthTx = document.getElementById('slogSyncTx').checked;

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
        syncToMonthTx
      });
      document.getElementById('savingsLogModal').classList.remove('show');
      showToast(activeLogType === 'deposit' ? `Đã nạp ${fmtShort(amount)} vào quỹ` : `Đã rút ${fmtShort(amount)} từ quỹ`, 'success');
    } catch (err) {
      showToast(err.message || 'Không thể thực hiện giao dịch quỹ!', 'error');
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
  document.getElementById('slogSyncTx').checked = false;
  document.getElementById('slogSubmitBtn').textContent = type === 'deposit' ? 'Xác nhận Nạp' : 'Xác nhận Rút';
  document.getElementById('slogSubmitBtn').className = `btn ${type === 'deposit' ? 'btn-success' : 'btn-danger'}`;
  document.getElementById('savingsLogModal').classList.add('show');
}

export function renderSavings() {
  const funds = Store.savingsFunds;
  const totalCurrent = funds.reduce((s, f) => s + Number(f.current || 0), 0);
  const totalTarget = funds.reduce((s, f) => s + Number(f.target || 0), 0);
  const overallPct = totalTarget > 0 ? Math.min(100, Math.round((totalCurrent / totalTarget) * 100)) : 0;

  document.getElementById('savTotalCurrent').textContent = fmt(totalCurrent);
  document.getElementById('savTotalTarget').textContent = fmt(totalTarget);
  document.getElementById('savOverallPct').textContent = `${overallPct}%`;
  document.getElementById('savFundCount').textContent = `${funds.length} quỹ`;

  const grid = document.getElementById('savingsFundsGrid');
  if (!funds.length) {
    grid.innerHTML = `
      <div class="panel" style="grid-column:1 / -1">
        <div class="empty-state">
          <div class="empty-state-icon">${renderIcon('piggy', 22)}</div>
          <p>Bạn chưa có quỹ tiết kiệm nào.<br>Nhấn <strong>+ Tạo quỹ mới</strong> để đặt mục tiêu (Quỹ dự phòng, Mua thiết bị, Du lịch...).</p>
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
    filterSel.innerHTML = `<option value="all">Tất cả các quỹ</option>` + funds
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
  if (logFilterFundId !== 'all') {
    logs = logs.filter((l) => l.fundId === logFilterFundId);
  }

  if (!logs.length) {
    listEl.innerHTML = `<div class="empty-state"><p>Chưa có giao dịch nạp/rút quỹ nào.</p></div>`;
    return;
  }

  listEl.innerHTML = logs.map((l) => {
    const fund = Store.savingsFunds.find((f) => f.id === l.fundId);
    const isWdr = l.type === 'withdraw';
    return `
      <div class="tx-item">
        <div class="tx-icon" style="background:${isWdr ? 'var(--red-bg)' : 'var(--green-bg)'};color:${isWdr ? 'var(--red)' : 'var(--green)'}">
          ${renderIcon(isWdr ? 'minus' : 'plus', 16)}
        </div>
        <div class="tx-info">
          <div class="tx-name">${escapeHtml(fund ? fund.name : 'Quỹ đã xóa')}</div>
          <div class="tx-meta">
            <span>${isWdr ? 'Rút quỹ' : 'Nạp quỹ'}</span>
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
