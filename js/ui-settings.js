import { Store } from './db.js';
import { renderIcon, CATEGORY_ICON_OPTIONS, PALETTE_COLORS } from './icons.js';
import { escapeHtml, parseSmartAmount, fmt, fmtShort, formatMonthLabel } from './utils.js';

let editingCatId = null;
let selectedCatIcon = 'tag';
let selectedCatColor = '#2563EB';

export function initSettingsUI({ showToast }) {
  // Month budget form
  document.getElementById('monthBudgetForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const income = parseSmartAmount(document.getElementById('setMonthIncome').value);
    const budget = parseSmartAmount(document.getElementById('setMonthBudget').value);
    const saveAsDefault = document.getElementById('setSaveAsDefault').checked;

    if (!Number.isFinite(income) || income < 0) return showToast('Thu nhập cố định không hợp lệ!', 'error');
    if (!Number.isFinite(budget) || budget < 0) return showToast('Ngân sách tháng không hợp lệ!', 'error');

    const cur = Store.getMonthSettings(Store.currentMonth);
    try {
      await Store.saveMonthSettings(Store.currentMonth, {
        income,
        budget,
        limits: cur.limits || {}
      }, saveAsDefault);
      showToast(`Đã lưu ngân sách ${formatMonthLabel(Store.currentMonth)}`, 'success');
    } catch (err) {
      showToast(err.message || 'Lỗi lưu ngân sách!', 'error');
    }
  });

  // Add/update category limit
  document.getElementById('catLimitForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const catId = document.getElementById('limitCatSelect').value;
    const limitVal = parseSmartAmount(document.getElementById('limitAmountInput').value);
    if (!catId) return;
    if (!Number.isFinite(limitVal) || limitVal <= 0) return showToast('Hạn mức phải lớn hơn 0!', 'error');

    const cur = Store.getMonthSettings(Store.currentMonth);
    const nextLimits = { ...(cur.limits || {}), [catId]: limitVal };
    try {
      await Store.saveMonthSettings(Store.currentMonth, { ...cur, limits: nextLimits }, false);
      document.getElementById('limitAmountInput').value = '';
      showToast('Đã cập nhật hạn mức danh mục', 'success');
    } catch (err) {
      showToast(err.message || 'Lỗi lưu hạn mức!', 'error');
    }
  });

  // Remove category limit
  document.getElementById('settingsLimitsList')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-del-limit]');
    if (!btn) return;
    const catId = btn.dataset.delLimit;
    const cur = Store.getMonthSettings(Store.currentMonth);
    const nextLimits = { ...(cur.limits || {}) };
    delete nextLimits[catId];
    try {
      await Store.saveMonthSettings(Store.currentMonth, { ...cur, limits: nextLimits }, false);
      showToast('Đã gỡ hạn mức danh mục', 'success');
    } catch (err) {
      showToast(err.message || 'Lỗi gỡ hạn mức!', 'error');
    }
  });

  // Open Category modal
  document.getElementById('openAddCatBtn')?.addEventListener('click', () => openCategoryModal(null));

  document.getElementById('catIconPicker')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cat-icon]');
    if (!btn) return;
    selectedCatIcon = btn.dataset.catIcon;
    renderCategoryModalPickers();
  });

  document.getElementById('catColorPicker')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cat-color]');
    if (!btn) return;
    selectedCatColor = btn.dataset.catColor;
    renderCategoryModalPickers();
  });

  document.getElementById('categoryForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('catNameInput').value.trim();
    const type = document.getElementById('catTypeInput').value;
    if (!name) return showToast('Nhập tên danh mục!', 'error');

    try {
      await Store.saveCategory({
        id: editingCatId,
        name,
        type,
        icon: selectedCatIcon,
        color: selectedCatColor
      });
      document.getElementById('categoryModal').classList.remove('show');
      showToast(editingCatId ? 'Đã cập nhật danh mục' : 'Đã thêm danh mục mới', 'success');
    } catch (err) {
      showToast(err.message || 'Lỗi lưu danh mục!', 'error');
    }
  });

  // Edit / Delete categories
  document.getElementById('categoriesManageList')?.addEventListener('click', async (e) => {
    const editBtn = e.target.closest('[data-edit-cat]');
    if (editBtn) return openCategoryModal(editBtn.dataset.editCat);

    const delBtn = e.target.closest('[data-del-cat]');
    if (delBtn) {
      const cat = Store.categories.find((c) => c.id === delBtn.dataset.delCat);
      if (!cat) return;
      if (Store.categories.length <= 1) return showToast('Phải giữ lại ít nhất 1 danh mục!', 'error');
      if (!confirm(`Xóa danh mục "${cat.name}"? Các giao dịch cũ vẫn giữ nguyên tên hoặc ID.`)) return;
      try {
        await Store.deleteCategory(cat.id);
        showToast(`Đã xóa danh mục "${cat.name}"`, 'warn');
      } catch (err) {
        showToast(err.message || 'Lỗi xóa danh mục!', 'error');
      }
    }
  });

  // Quick Templates add / delete
  document.getElementById('tplAddForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('tplNameInput').value.trim();
    const amount = parseSmartAmount(document.getElementById('tplAmountInput').value);
    const catId = document.getElementById('tplCatSelect').value;
    const type = document.getElementById('tplTypeSelect').value;

    if (!name) return showToast('Nhập tên mẫu nhanh!', 'error');
    if (!Number.isFinite(amount) || amount <= 0) return showToast('Số tiền mẫu không hợp lệ!', 'error');

    try {
      await Store.saveQuickTemplate({ name, amount, catId, type });
      document.getElementById('tplNameInput').value = '';
      document.getElementById('tplAmountInput').value = '';
      showToast(`Đã thêm mẫu "${name}"`, 'success');
    } catch (err) {
      showToast(err.message || 'Lỗi thêm mẫu nhanh!', 'error');
    }
  });

  document.getElementById('templatesManageList')?.addEventListener('click', async (e) => {
    const delBtn = e.target.closest('[data-del-tpl]');
    if (!delBtn) return;
    try {
      await Store.deleteQuickTemplate(delBtn.dataset.delTpl);
      showToast('Đã xóa mẫu nhập nhanh', 'success');
    } catch (err) {
      showToast(err.message || 'Lỗi xóa mẫu!', 'error');
    }
  });
}

function openCategoryModal(catId) {
  editingCatId = catId;
  const cat = catId ? Store.categories.find((c) => c.id === catId) : null;
  document.getElementById('categoryModalTitle').textContent = cat ? 'Chỉnh sửa Danh mục' : 'Thêm Danh mục mới';
  document.getElementById('catNameInput').value = cat ? cat.name : '';
  document.getElementById('catTypeInput').value = cat ? cat.type : 'expense';
  selectedCatIcon = cat?.icon || 'tag';
  selectedCatColor = cat?.color || '#2563EB';
  renderCategoryModalPickers();
  document.getElementById('categoryModal').classList.add('show');
}

function renderCategoryModalPickers() {
  const iconWrap = document.getElementById('catIconPicker');
  if (iconWrap) {
    iconWrap.innerHTML = CATEGORY_ICON_OPTIONS.map((ic) => `
      <button type="button" class="icon-pick-btn ${selectedCatIcon === ic ? 'selected' : ''}" data-cat-icon="${ic}">
        ${renderIcon(ic, 16)}
      </button>
    `).join('');
  }
  const colorWrap = document.getElementById('catColorPicker');
  if (colorWrap) {
    colorWrap.innerHTML = PALETTE_COLORS.map((col) => `
      <button type="button" class="color-swatch ${selectedCatColor === col ? 'selected' : ''}" data-cat-color="${col}" style="background:${col}"></button>
    `).join('');
  }
}

export function renderSettings() {
  const monthLabelEl = document.getElementById('settingsMonthLabel');
  if (monthLabelEl) monthLabelEl.textContent = formatMonthLabel(Store.currentMonth);

  const cur = Store.getMonthSettings(Store.currentMonth);
  const incEl = document.getElementById('setMonthIncome');
  const budEl = document.getElementById('setMonthBudget');
  if (incEl) incEl.value = String(cur.income);
  if (budEl) budEl.value = String(cur.budget);

  // Limit category dropdown (expense/both categories)
  const limitCatSel = document.getElementById('limitCatSelect');
  if (limitCatSel) {
    limitCatSel.innerHTML = Store.categories
      .filter((c) => c.type !== 'income')
      .map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`)
      .join('');
  }

  // Existing limits
  const limitsWrap = document.getElementById('settingsLimitsList');
  if (limitsWrap) {
    const entries = Object.entries(cur.limits || {}).filter(([, v]) => Number(v) > 0);
    if (!entries.length) {
      limitsWrap.innerHTML = `<p class="kpi-sub">Chưa đặt hạn mức danh mục nào cho tháng này.</p>`;
    } else {
      limitsWrap.innerHTML = entries.map(([catId, val]) => {
        const cat = Store.getCategoryById(catId);
        return `
          <div class="cat-row">
            <div style="display:flex;align-items:center;gap:8px">
              <span style="color:${escapeHtml(cat.color)};display:inline-flex">${renderIcon(cat.icon, 15)}</span>
              <span style="font-weight:500">${escapeHtml(cat.name)}</span>
            </div>
            <div style="display:flex;align-items:center;gap:8px">
              <span class="mono" style="font-weight:600">${fmt(val)}</span>
              <button type="button" class="tx-action-btn del" data-del-limit="${escapeHtml(catId)}" title="Gỡ hạn mức">${renderIcon('trash', 14)}</button>
            </div>
          </div>
        `;
      }).join('');
    }
  }

  // Categories list
  const catWrap = document.getElementById('categoriesManageList');
  if (catWrap) {
    const typeLabel = { expense: 'Chi tiêu', income: 'Thu nhập', both: 'Thu & Chi' };
    catWrap.innerHTML = Store.categories.map((c) => `
      <div class="cat-row">
        <div style="display:flex;align-items:center;gap:10px">
          <div class="tx-icon" style="width:30px;height:30px;background:${escapeHtml(c.color)}18;color:${escapeHtml(c.color)}">
            ${renderIcon(c.icon, 15)}
          </div>
          <div>
            <div style="font-weight:600;font-size:13px">${escapeHtml(c.name)}</div>
            <div style="font-size:11px;color:var(--text-3)">${escapeHtml(typeLabel[c.type] || 'Chi tiêu')}</div>
          </div>
        </div>
        <div class="tx-actions">
          <button type="button" class="tx-action-btn" data-edit-cat="${escapeHtml(c.id)}" title="Sửa danh mục">${renderIcon('edit', 14)}</button>
          <button type="button" class="tx-action-btn del" data-del-cat="${escapeHtml(c.id)}" title="Xóa danh mục">${renderIcon('trash', 14)}</button>
        </div>
      </div>
    `).join('');
  }

  // Quick template form dropdown & list
  const tplCatSel = document.getElementById('tplCatSelect');
  if (tplCatSel) {
    tplCatSel.innerHTML = Store.categories
      .map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`)
      .join('');
  }

  const tplWrap = document.getElementById('templatesManageList');
  if (tplWrap) {
    if (!Store.quickTemplates.length) {
      tplWrap.innerHTML = `<p class="kpi-sub">Chưa có mẫu nhập nhanh nào.</p>`;
    } else {
      tplWrap.innerHTML = Store.quickTemplates.map((t) => {
        const cat = Store.getCategoryById(t.catId);
        return `
          <div class="cat-row">
            <div style="display:flex;align-items:center;gap:8px">
              <span style="color:${escapeHtml(cat.color)};display:inline-flex">${renderIcon(cat.icon, 15)}</span>
              <div>
                <div style="font-weight:500">${escapeHtml(t.name)}</div>
                <div style="font-size:11px;color:var(--text-3)">${escapeHtml(cat.name)} • ${t.type === 'income' ? 'Thu' : 'Chi'}</div>
              </div>
            </div>
            <div style="display:flex;align-items:center;gap:8px">
              <span class="mono" style="font-weight:600">${fmtShort(t.amount)}</span>
              <button type="button" class="tx-action-btn del" data-del-tpl="${escapeHtml(t.id)}" title="Xóa mẫu">${renderIcon('trash', 14)}</button>
            </div>
          </div>
        `;
      }).join('');
    }
  }
}
