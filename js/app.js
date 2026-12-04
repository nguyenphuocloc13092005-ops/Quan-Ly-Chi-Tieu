import { Store } from './db.js';
import { renderIcon } from './icons.js';
import { escapeHtml, getCurrentMonth, shiftMonth } from './utils.js';
import { initTransactionsUI, renderDashboard } from './ui-transactions.js';
import { initSavingsUI, renderSavings } from './ui-savings.js';
import { initSettingsUI, renderSettings } from './ui-settings.js';
import { initBackupUI, renderBackupView } from './backup.js';

let activeTab = 'dashboard';
let deferredInstallPrompt = null;
let toastTimer = null;
let pendingUndoAction = null;

function showToast(message, type = 'success', undoConfig = null) {
  const toast = document.getElementById('toast');
  const msgEl = document.getElementById('toastMsg');
  const undoBtn = document.getElementById('toastUndoBtn');
  if (!toast || !msgEl || !undoBtn) return;

  if (toastTimer) clearTimeout(toastTimer);
  msgEl.textContent = message;
  toast.className = `toast ${type} show`;

  if (undoConfig && typeof undoConfig.onUndo === 'function') {
    pendingUndoAction = undoConfig.onUndo;
    undoBtn.textContent = undoConfig.label || 'Hoàn tác';
    undoBtn.classList.remove('hidden');
  } else {
    pendingUndoAction = null;
    undoBtn.classList.add('hidden');
  }

  toastTimer = setTimeout(() => {
    toast.classList.remove('show');
    pendingUndoAction = null;
  }, undoConfig ? 5000 : 2800);
}

function switchTab(tabName) {
  activeTab = tabName;
  document.querySelectorAll('.tab-panel').forEach((el) => {
    el.classList.toggle('hidden', el.id !== `panel-${tabName}`);
  });
  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });
  renderAll();
}

function handleMonthChange(nextMonth) {
  if (!nextMonth) return;
  const input = document.getElementById('monthPicker');
  if (input && input.value !== nextMonth) input.value = nextMonth;
  Store.setMonth(nextMonth);
}

function renderSyncBadge(state) {
  const badge = document.getElementById('syncBadge');
  const text = document.getElementById('syncBadgeText');
  if (!badge || !text) return;

  const map = {
    online: { cls: 'online', label: 'Đã đồng bộ' },
    syncing: { cls: 'syncing', label: 'Đang đồng bộ...' },
    'offline-cache': { cls: 'offline-cache', label: 'Ngoại tuyến (Cache)' },
    'local-only': { cls: 'local-only', label: 'Lưu cục bộ' },
    unauthenticated: { cls: 'unauthenticated', label: 'Chưa đăng nhập' }
  };
  const info = map[state] || map['local-only'];
  badge.className = `sync-badge ${info.cls}`;
  text.textContent = info.label;
}

function renderAuthUI({ mode, user, firebaseReady }) {
  const banner = document.getElementById('authBanner');
  const title = document.getElementById('authBannerTitle');
  const desc = document.getElementById('authBannerDesc');
  const googleBtn = document.getElementById('bannerGoogleBtn');
  const localBtn = document.getElementById('bannerLocalBtn');
  const setupBtn = document.getElementById('bannerSetupBtn');
  const accBtn = document.getElementById('accountBtn');

  if (accBtn) {
    if (user) {
      const initial = (user.displayName || user.email || 'U').charAt(0).toUpperCase();
      const avatarHtml = user.photoURL
        ? `<img class="account-avatar" src="${escapeHtml(user.photoURL)}" alt="">`
        : `<span class="account-avatar">${escapeHtml(initial)}</span>`;
      accBtn.innerHTML = `${avatarHtml}<span class="account-name">${escapeHtml(user.displayName || user.email || 'Tài khoản')}</span>`;
      accBtn.title = `Đăng xuất (${user.email || ''})`;
    } else if (firebaseReady) {
      accBtn.innerHTML = `<span class="account-avatar">${renderIcon('user', 13)}</span><span class="account-name">Đăng nhập Google</span>`;
      accBtn.title = 'Đăng nhập Google để đồng bộ Cloud';
    } else {
      accBtn.innerHTML = `<span class="account-avatar">${renderIcon('database', 13)}</span><span class="account-name">Cục bộ</span>`;
      accBtn.title = 'Cấu hình Firebase Cloud';
    }
  }

  if (!banner) return;

  if (!firebaseReady) {
    banner.classList.remove('hidden');
    banner.classList.add('warn');
    title.textContent = 'Đang chạy ở chế độ Cục bộ (Chưa gắn cấu hình Firebase mới)';
    desc.textContent = 'Bạn có thể dùng ngay mọi tính năng trên máy này. Để đồng bộ PC ↔ Điện thoại qua Google, hãy gắn Firebase Config ở Tab Dữ liệu & Hệ thống.';
    googleBtn.classList.add('hidden');
    localBtn.classList.add('hidden');
    setupBtn.classList.remove('hidden');
    return;
  }

  if (firebaseReady && !user && mode === 'cloud') {
    banner.classList.remove('hidden', 'warn');
    title.textContent = 'Đăng nhập Google để đồng bộ dữ liệu riêng tư';
    desc.textContent = 'Dữ liệu được lưu riêng theo tài khoản Google của bạn và hoạt động cả khi ngoại tuyến.';
    googleBtn.classList.remove('hidden');
    localBtn.classList.remove('hidden');
    setupBtn.classList.add('hidden');
    return;
  }

  banner.classList.add('hidden');
}

function renderAll() {
  renderDashboard();
  if (activeTab === 'savings') renderSavings();
  if (activeTab === 'settings') renderSettings();
  if (activeTab === 'data') renderBackupView();
}

function setupModals() {
  document.querySelectorAll('.modal-overlay').forEach((overlay) => {
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) overlay.classList.remove('show');
    });
  });

  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.closeModal;
      document.getElementById(target)?.classList.remove('show');
    });
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      document.querySelectorAll('.modal-overlay.show').forEach((m) => m.classList.remove('show'));
    }
  });
}

function setupPWA() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch((err) => {
      console.warn('SW registration skipped:', err?.message || err);
    });
  }

  const installBtn = document.getElementById('installAppBtn');
  const installCardBtn = document.getElementById('dataInstallBtn');

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    installBtn?.classList.remove('hidden');
    installCardBtn?.classList.remove('hidden');
  });

  const triggerInstall = async () => {
    if (!deferredInstallPrompt) {
      showToast('Hãy mở menu trình duyệt -> "Install App" / "Thêm vào màn hình chính".', 'warn');
      return;
    }
    deferredInstallPrompt.prompt();
    const choice = await deferredInstallPrompt.userChoice;
    if (choice.outcome === 'accepted') {
      showToast('Đang cài đặt ứng dụng lên thiết bị...', 'success');
    }
    deferredInstallPrompt = null;
    installBtn?.classList.add('hidden');
  };

  installBtn?.addEventListener('click', triggerInstall);
  installCardBtn?.addEventListener('click', triggerInstall);

  window.addEventListener('appinstalled', () => {
    installBtn?.classList.add('hidden');
    showToast('Đã cài đặt Quản Lý Chi Tiêu thành công!', 'success');
  });
}

function boot() {
  // Tab navigation
  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // Month picker & steppers
  const monthInput = document.getElementById('monthPicker');
  if (monthInput) {
    monthInput.value = Store.currentMonth;
    monthInput.addEventListener('change', (e) => handleMonthChange(e.target.value));
  }
  document.getElementById('prevMonthBtn')?.addEventListener('click', () => {
    handleMonthChange(shiftMonth(Store.currentMonth, -1));
  });
  document.getElementById('nextMonthBtn')?.addEventListener('click', () => {
    handleMonthChange(shiftMonth(Store.currentMonth, 1));
  });
  document.getElementById('todayMonthBtn')?.addEventListener('click', () => {
    handleMonthChange(getCurrentMonth());
  });

  // Toast Undo
  document.getElementById('toastUndoBtn')?.addEventListener('click', async () => {
    if (pendingUndoAction) {
      const fn = pendingUndoAction;
      pendingUndoAction = null;
      document.getElementById('toast')?.classList.remove('show');
      await fn();
    }
  });

  // Auth banner & account pill buttons
  const doGoogleLogin = async () => {
    try {
      await Store.signInWithGoogle();
    } catch (err) {
      showToast(err.message || 'Đăng nhập Google thất bại!', 'error');
    }
  };

  document.getElementById('bannerGoogleBtn')?.addEventListener('click', doGoogleLogin);
  document.getElementById('bannerLocalBtn')?.addEventListener('click', () => {
    Store.activateLocalMode();
    showToast('Đang dùng chế độ lưu cục bộ trên máy này', 'success');
  });
  document.getElementById('bannerSetupBtn')?.addEventListener('click', () => switchTab('data'));

  document.getElementById('accountBtn')?.addEventListener('click', async () => {
    if (!Store.firebaseReady) {
      switchTab('data');
      return;
    }
    if (Store.user) {
      if (confirm(`Đăng xuất khỏi tài khoản ${Store.user.email || ''}?`)) {
        await Store.signOutUser();
        showToast('Đã đăng xuất', 'success');
      }
    } else {
      await doGoogleLogin();
    }
  });

  setupModals();
  setupPWA();

  initTransactionsUI({ showToast, switchTab, onMonthChange: handleMonthChange });
  initSavingsUI({ showToast });
  initSettingsUI({ showToast });
  initBackupUI({ showToast });

  Store.init({
    onStateChange: renderAll,
    onAuthChange: renderAuthUI,
    onSyncChange: renderSyncBadge
  });

  renderAll();
}

document.addEventListener('DOMContentLoaded', boot);
