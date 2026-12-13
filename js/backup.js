import { Store } from './db.js';
import {
  getActiveFirebaseConfig,
  hasRuntimeFirebaseConfig,
  saveRuntimeFirebaseConfig,
  clearRuntimeFirebaseConfig,
  isFirebaseConfigured
} from './firebase-config.js';
import { downloadFile, escapeHtml, fmt, todayISO } from './utils.js';

let pendingImportPayload = null;

export function initBackupUI({ showToast }) {
  document.getElementById('exportJsonBtn')?.addEventListener('click', async () => {
    try {
      const payload = await Store.exportAllData();
      const filename = `chi-tieu-backup-${todayISO()}.json`;
      downloadFile(filename, JSON.stringify(payload, null, 2), 'application/json;charset=utf-8');
      showToast(`Đã xuất file ${filename}`, 'success');
    } catch (err) {
      showToast(err.message || 'Lỗi xuất JSON!', 'error');
    }
  });

  document.getElementById('exportMonthCsvBtn')?.addEventListener('click', () => {
    const txs = Store.transactions;
    if (!txs.length) return showToast('Tháng này chưa có giao dịch để xuất CSV!', 'warn');
    const csv = buildCsvFromTxs(txs);
    const filename = `chi-tieu-${Store.currentMonth}.csv`;
    downloadFile(filename, '\uFEFF' + csv, 'text/csv;charset=utf-8');
    showToast(`Đã xuất ${filename}`, 'success');
  });

  document.getElementById('exportAllCsvBtn')?.addEventListener('click', async () => {
    try {
      const payload = await Store.exportAllData();
      const txs = payload?.data?.transactions || [];
      if (!txs.length) return showToast('Chưa có giao dịch nào để xuất CSV!', 'warn');
      const csv = buildCsvFromTxs(txs);
      const filename = `chi-tieu-tat-ca-${todayISO()}.csv`;
      downloadFile(filename, '\uFEFF' + csv, 'text/csv;charset=utf-8');
      showToast(`Đã xuất ${filename} (${txs.length} giao dịch)`, 'success');
    } catch (err) {
      showToast(err.message || 'Lỗi xuất CSV!', 'error');
    }
  });

  const fileInput = document.getElementById('importJsonInput');
  document.getElementById('triggerImportBtn')?.addEventListener('click', () => fileInput?.click());

  fileInput?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    fileInput.value = '';
    if (!file) return;

    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!parsed?.data) throw new Error('File không đúng định dạng backup v5.0.');

      pendingImportPayload = parsed;
      const d = parsed.data;
      const summary = [
        `• Giao dịch: ${(d.transactions || []).length}`,
        `• Cài đặt tháng: ${Object.keys(d.months || {}).length}`,
        `• Danh mục: ${(d.categories || []).length}`,
        `• Quỹ tiết kiệm: ${(d.savingsFunds || []).length}`,
        ...(Number(d.savingsPool || 0) > 0 ? [`• Quỹ Tổng chờ phân bổ: ${fmt(d.savingsPool || 0)}`] : []),
        `• Lịch sử quỹ: ${(d.savingsLogs || []).length}`,
        ...(Array.isArray(d.cashLogs) && d.cashLogs.length ? [`• Lịch sử rút tiền mặt: ${d.cashLogs.length}`] : [])
      ].join('\n');

      document.getElementById('importPreviewText').textContent = summary;
      document.getElementById('importConfirmModal').classList.add('show');
    } catch (err) {
      showToast(err.message || 'Không đọc được file JSON!', 'error');
    }
  });

  document.getElementById('confirmImportBtn')?.addEventListener('click', async () => {
    if (!pendingImportPayload) return;
    try {
      await Store.importAllData(pendingImportPayload);
      pendingImportPayload = null;
      document.getElementById('importConfirmModal').classList.remove('show');
      showToast('Đã khôi phục dữ liệu thành công!', 'success');
    } catch (err) {
      showToast(err.message || 'Lỗi khôi phục dữ liệu!', 'error');
    }
  });

  // Firebase runtime config editor
  document.getElementById('saveFbConfigBtn')?.addEventListener('click', () => {
    const raw = document.getElementById('fbConfigInput').value.trim();
    if (!raw) return showToast('Vui lòng dán JSON cấu hình Firebase!', 'error');
    try {
      const cfg = parseFlexibleFirebaseConfig(raw);
      saveRuntimeFirebaseConfig(cfg);
      showToast('Đã lưu cấu hình Firebase. Đang tải lại...', 'success');
      setTimeout(() => window.location.reload(), 700);
    } catch (err) {
      showToast(err.message || 'Cấu hình Firebase không hợp lệ!', 'error');
    }
  });

  document.getElementById('clearFbConfigBtn')?.addEventListener('click', () => {
    clearRuntimeFirebaseConfig();
    showToast('Đã xóa cấu hình lưu tạm. Đang tải lại...', 'warn');
    setTimeout(() => window.location.reload(), 700);
  });

  document.getElementById('dataSignInBtn')?.addEventListener('click', async () => {
    try {
      await Store.signInWithGoogle();
    } catch (err) {
      showToast(err.message || 'Đăng nhập Google thất bại!', 'error');
    }
  });

  document.getElementById('dataSignOutBtn')?.addEventListener('click', async () => {
    await Store.signOutUser();
    showToast('Đã đăng xuất Google', 'success');
  });

  document.getElementById('dataLocalModeBtn')?.addEventListener('click', () => {
    Store.activateLocalMode();
    showToast('Đã chuyển sang chế độ lưu cục bộ trên máy này', 'success');
  });
}

function parseFlexibleFirebaseConfig(raw) {
  // Accept pure JSON or JS object snippet pasted from Firebase console
  try {
    return JSON.parse(raw);
  } catch {
    const cleaned = raw
      .replace(/^const\s+\w+\s*=\s*/i, '')
      .replace(/;+\s*$/, '')
      .replace(/(\w+)\s*:/g, '"$1":')
      .replace(/'/g, '"')
      .replace(/,\s*}/g, '}');
    return JSON.parse(cleaned);
  }
}

function buildCsvFromTxs(txs) {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const header = ['Ngày', 'Tháng', 'Loại', 'Nguồn tiền', 'Tên giao dịch', 'Danh mục', 'Số tiền (VND)', 'Ghi chú'];
  const rows = txs
    .slice()
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''))
    .map((t) => {
      const cat = Store.getCategoryById(t.catId);
      return [
        esc(t.date),
        esc(t.month),
        esc(t.type === 'income' ? 'Thu' : 'Chi'),
        esc(t.method === 'cash' ? 'Tiền mặt' : 'Chuyển khoản'),
        esc(t.name),
        esc(cat.name),
        Number(t.amount || 0),
        esc(t.note || '')
      ].join(',');
    });
  return [header.map(esc).join(','), ...rows].join('\n');
}

export function renderBackupView() {
  const cfg = getActiveFirebaseConfig();
  const configured = isFirebaseConfigured(cfg);
  const statusEl = document.getElementById('fbStatusText');
  if (statusEl) {
    if (!configured) {
      statusEl.innerHTML = `<span class="status-pill warn">Chưa cấu hình Firebase</span> Đang chạy dữ liệu cục bộ (LocalStorage).`;
    } else if (Store.user) {
      statusEl.innerHTML = `<span class="status-pill ok">Đã kết nối Cloud</span> Tài khoản: <strong>${escapeHtml(Store.user.email || Store.user.displayName || 'Google')}</strong>`;
    } else {
      statusEl.innerHTML = `<span class="status-pill warn">Sẵn sàng kết nối</span> Dự án: <code class="mono">${escapeHtml(cfg.projectId)}</code> (chưa đăng nhập Google).`;
    }
  }

  const ta = document.getElementById('fbConfigInput');
  if (ta && !ta.value.trim() && configured) {
    ta.value = JSON.stringify(cfg, null, 2);
  }

  document.getElementById('clearFbConfigBtn')?.classList.toggle('hidden', !hasRuntimeFirebaseConfig());
  document.getElementById('dataSignInBtn')?.classList.toggle('hidden', !configured || Boolean(Store.user));
  document.getElementById('dataSignOutBtn')?.classList.toggle('hidden', !Store.user);
}
