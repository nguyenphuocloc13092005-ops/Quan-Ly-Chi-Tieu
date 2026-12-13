import { initializeApp, getApps } from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signOut,
  onAuthStateChanged
} from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js';
import {
  initializeFirestore,
  getFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  collection,
  doc,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  onSnapshot,
  getDocs,
  writeBatch
} from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js';

import { getActiveFirebaseConfig, isFirebaseConfigured } from './firebase-config.js';
import { getCurrentMonth, todayISO } from './utils.js';

const LOCAL_DATA_KEY = 'chitieu_v5_local_db';
const LOCAL_PREF_KEY = 'chitieu_v5_prefer_local';

const DEFAULT_CATEGORIES = [
  { id: 'cat_food', name: 'Ăn uống', color: '#DC2626', icon: 'food', type: 'expense', order: 1 },
  { id: 'cat_transport', name: 'Di chuyển', color: '#2563EB', icon: 'transport', type: 'expense', order: 2 },
  { id: 'cat_study', name: 'Học tập', color: '#D97706', icon: 'book', type: 'expense', order: 3 },
  { id: 'cat_shopping', name: 'Mua sắm', color: '#7C3AED', icon: 'bag', type: 'expense', order: 4 },
  { id: 'cat_bills', name: 'Điện nước', color: '#0284C7', icon: 'home', type: 'expense', order: 5 },
  { id: 'cat_entertain', name: 'Giải trí', color: '#EA580C', icon: 'game', type: 'expense', order: 6 },
  { id: 'cat_health', name: 'Sức khỏe', color: '#16A34A', icon: 'heart', type: 'expense', order: 7 },
  { id: 'cat_income', name: 'Thu nhập', color: '#16A34A', icon: 'money', type: 'income', order: 8 },
  { id: 'cat_other', name: 'Khác', color: '#475569', icon: 'tag', type: 'both', order: 9 }
];

const DEFAULT_TEMPLATES = [
  { id: 'tpl_coffee', name: 'Cà phê', amount: 30000, catId: 'cat_food', type: 'expense', order: 1 },
  { id: 'tpl_lunch', name: 'Ăn trưa', amount: 45000, catId: 'cat_food', type: 'expense', order: 2 },
  { id: 'tpl_gas', name: 'Đổ xăng', amount: 70000, catId: 'cat_transport', type: 'expense', order: 3 },
  { id: 'tpl_parking', name: 'Gửi xe', amount: 5000, catId: 'cat_transport', type: 'expense', order: 4 }
];

const DEFAULT_MONTH_CFG = {
  income: 6500000,
  budget: 4000000,
  limits: {}
};

function genId(prefix = 'id') {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function emptyLocalStore() {
  return {
    transactions: [],
    months: { _default: { ...DEFAULT_MONTH_CFG } },
    categories: DEFAULT_CATEGORIES.map((c) => ({ ...c })),
    quickTemplates: DEFAULT_TEMPLATES.map((t) => ({ ...t })),
    savingsFunds: [],
    savingsLogs: [],
    savingsPool: 0,
    cashLogs: []
  };
}

function loadLocalStore() {
  try {
    const raw = localStorage.getItem(LOCAL_DATA_KEY);
    if (!raw) {
      const fresh = emptyLocalStore();
      localStorage.setItem(LOCAL_DATA_KEY, JSON.stringify(fresh));
      return fresh;
    }
    const parsed = JSON.parse(raw);
    return {
      transactions: Array.isArray(parsed.transactions) ? parsed.transactions : [],
      months: parsed.months && typeof parsed.months === 'object' ? parsed.months : { _default: { ...DEFAULT_MONTH_CFG } },
      categories: Array.isArray(parsed.categories) && parsed.categories.length ? parsed.categories : DEFAULT_CATEGORIES.map((c) => ({ ...c })),
      quickTemplates: Array.isArray(parsed.quickTemplates) ? parsed.quickTemplates : DEFAULT_TEMPLATES.map((t) => ({ ...t })),
      savingsFunds: Array.isArray(parsed.savingsFunds) ? parsed.savingsFunds : [],
      savingsLogs: Array.isArray(parsed.savingsLogs) ? parsed.savingsLogs : [],
      savingsPool: Math.max(0, Math.round(Number(parsed.savingsPool) || 0)),
      cashLogs: Array.isArray(parsed.cashLogs) ? parsed.cashLogs : []
    };
  } catch {
    return emptyLocalStore();
  }
}

function saveLocalStore(data) {
  localStorage.setItem(LOCAL_DATA_KEY, JSON.stringify(data));
}

export const Store = {
  mode: 'local', // 'cloud' | 'local'
  firebaseReady: false,
  syncState: 'local-only', // 'online' | 'syncing' | 'offline-cache' | 'local-only' | 'unauthenticated'
  user: null,
  currentMonth: getCurrentMonth(),

  // Active reactive slices
  transactions: [], // currentMonth transactions
  months: {},       // map YYYY-MM -> settings, plus _default
  categories: [],
  quickTemplates: [],
  savingsFunds: [],
  savingsLogs: [],
  savingsPool: 0,
  cashLogs: [],

  _app: null,
  _auth: null,
  _db: null,
  _unsubAuth: null,
  _unsubMonthTx: null,
  _unsubMonthCash: null,
  _unsubsGlobal: [],
  _seedingDoneForUid: null,
  _onStateChange: null,
  _onAuthChange: null,
  _onSyncChange: null,

  init({ onStateChange, onAuthChange, onSyncChange }) {
    this._onStateChange = onStateChange;
    this._onAuthChange = onAuthChange;
    this._onSyncChange = onSyncChange;

    window.addEventListener('online', () => this._refreshOnlineState());
    window.addEventListener('offline', () => this._refreshOnlineState());

    const cfg = getActiveFirebaseConfig();
    if (!isFirebaseConfigured(cfg)) {
      this.firebaseReady = false;
      this.activateLocalMode();
      return;
    }

    try {
      this._app = getApps().length ? getApps()[0] : initializeApp(cfg);
      this._auth = getAuth(this._app);
      try {
        this._db = initializeFirestore(this._app, {
          localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() })
        });
      } catch {
        this._db = getFirestore(this._app);
      }
      this.firebaseReady = true;

      getRedirectResult(this._auth).catch((err) => {
        console.warn('Redirect sign-in note:', err?.message || err);
      });

      this._unsubAuth = onAuthStateChanged(this._auth, async (user) => {
        this.user = user;
        this._notifyAuth();
        if (user) {
          localStorage.removeItem(LOCAL_PREF_KEY);
          this.mode = 'cloud';
          await this._attachCloudListeners(user.uid);
        } else {
          this._detachCloudListeners();
          if (localStorage.getItem(LOCAL_PREF_KEY) === '1') {
            this.activateLocalMode();
          } else {
            this.mode = 'cloud';
            this._clearSlices();
            this._setSyncState('unauthenticated');
            this._notifyState();
          }
        }
      });
    } catch (err) {
      console.error('Firebase init error:', err);
      this.firebaseReady = false;
      this.activateLocalMode();
    }
  },

  _clearSlices() {
    this.transactions = [];
    this.months = { _default: { ...DEFAULT_MONTH_CFG } };
    this.categories = DEFAULT_CATEGORIES.map((c) => ({ ...c }));
    this.quickTemplates = DEFAULT_TEMPLATES.map((t) => ({ ...t }));
    this.savingsFunds = [];
    this.savingsLogs = [];
    this.savingsPool = 0;
    this.cashLogs = [];
  },

  activateLocalMode() {
    this._detachCloudListeners();
    this.mode = 'local';
    if (this.firebaseReady && !this.user) {
      localStorage.setItem(LOCAL_PREF_KEY, '1');
    }
    this._reloadLocalSlices();
    this._setSyncState('local-only');
    this._notifyAuth();
    this._notifyState();
  },

  _reloadLocalSlices() {
    const db = loadLocalStore();
    this.transactions = db.transactions
      .filter((t) => t.month === this.currentMonth)
      .sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || 0) - (a.createdAt || 0));
    this.months = db.months;
    this.categories = [...db.categories].sort((a, b) => (a.order || 0) - (b.order || 0));
    this.quickTemplates = [...db.quickTemplates].sort((a, b) => (a.order || 0) - (b.order || 0));
    this.savingsFunds = [...db.savingsFunds].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    this.savingsLogs = [...db.savingsLogs].sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || 0) - (a.createdAt || 0));
    this.savingsPool = Math.max(0, Math.round(Number(db.savingsPool) || 0));
    this.cashLogs = db.cashLogs
      .filter((l) => l.month === this.currentMonth)
      .sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || 0) - (a.createdAt || 0));
  },

  async signInWithGoogle() {
    if (!this.firebaseReady || !this._auth) {
      throw new Error('Chưa cấu hình Firebase. Vào Tab "Dữ liệu & Hệ thống" để dán Firebase Config.');
    }
    localStorage.removeItem(LOCAL_PREF_KEY);
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    try {
      await signInWithPopup(this._auth, provider);
    } catch (err) {
      if (err?.code === 'auth/popup-blocked' || err?.code === 'auth/operation-not-supported-in-this-environment') {
        await signInWithRedirect(this._auth, provider);
      } else {
        throw err;
      }
    }
  },

  async signOutUser() {
    if (this._auth && this.user) {
      await signOut(this._auth);
    }
  },

  _userCol(name) {
    return collection(this._db, 'users', this.user.uid, name);
  },

  _userDoc(name, id) {
    return doc(this._db, 'users', this.user.uid, name, id);
  },

  async _attachCloudListeners(uid) {
    this._detachCloudListeners();
    this._setSyncState(navigator.onLine ? 'syncing' : 'offline-cache');

    // Categories
    const unsubCats = onSnapshot(this._userCol('categories'), { includeMetadataChanges: true }, async (snap) => {
      if (snap.empty && !snap.metadata.fromCache && this._seedingDoneForUid !== uid) {
        this._seedingDoneForUid = uid;
        await this._seedDefaultsCloud();
        return;
      }
      if (!snap.empty) {
        this.categories = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .sort((a, b) => (a.order || 0) - (b.order || 0));
      } else {
        this.categories = DEFAULT_CATEGORIES.map((c) => ({ ...c }));
      }
      this._updateSyncFromSnap(snap);
      this._notifyState();
    }, (err) => console.error('categories snapshot err:', err));

    // Quick Templates
    const unsubTpls = onSnapshot(this._userCol('quickTemplates'), { includeMetadataChanges: true }, (snap) => {
      this.quickTemplates = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (a.order || 0) - (b.order || 0));
      this._updateSyncFromSnap(snap);
      this._notifyState();
    }, (err) => console.error('templates snapshot err:', err));

    // Months
    const unsubMonths = onSnapshot(this._userCol('months'), { includeMetadataChanges: true }, (snap) => {
      const map = {};
      snap.docs.forEach((d) => { map[d.id] = d.data(); });
      if (!map._default) map._default = { ...DEFAULT_MONTH_CFG };
      this.months = map;
      this._updateSyncFromSnap(snap);
      this._notifyState();
    }, (err) => console.error('months snapshot err:', err));

    // Savings Funds
    const unsubFunds = onSnapshot(this._userCol('savingsFunds'), { includeMetadataChanges: true }, (snap) => {
      this.savingsFunds = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
      this._updateSyncFromSnap(snap);
      this._notifyState();
    }, (err) => console.error('funds snapshot err:', err));

    // Savings Logs
    const unsubLogs = onSnapshot(this._userCol('savingsLogs'), { includeMetadataChanges: true }, (snap) => {
      this.savingsLogs = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || 0) - (a.createdAt || 0));
      this._updateSyncFromSnap(snap);
      this._notifyState();
    }, (err) => console.error('savingsLogs snapshot err:', err));

    // Savings Pool (Unallocated total savings)
    const unsubPool = onSnapshot(this._userDoc('savingsMeta', 'pool'), { includeMetadataChanges: true }, (snap) => {
      this.savingsPool = snap.exists() ? Math.max(0, Math.round(Number(snap.data()?.balance) || 0)) : 0;
      this._updateSyncFromSnap(snap);
      this._notifyState();
    }, (err) => console.error('savingsPool snapshot err:', err));

    this._unsubsGlobal = [unsubCats, unsubTpls, unsubMonths, unsubFunds, unsubLogs, unsubPool];
    this._attachMonthTxListener();
    this._attachMonthCashListener();
  },

  _attachMonthTxListener() {
    if (this._unsubMonthTx) {
      this._unsubMonthTx();
      this._unsubMonthTx = null;
    }
    if (this.mode !== 'cloud' || !this.user) return;

    const q = query(this._userCol('transactions'), where('month', '==', this.currentMonth));
    this._unsubMonthTx = onSnapshot(q, { includeMetadataChanges: true }, (snap) => {
      this.transactions = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || 0) - (a.createdAt || 0));
      this._updateSyncFromSnap(snap);
      this._notifyState();
    }, (err) => console.error('tx snapshot err:', err));
  },

  _attachMonthCashListener() {
    if (this._unsubMonthCash) {
      this._unsubMonthCash();
      this._unsubMonthCash = null;
    }
    if (this.mode !== 'cloud' || !this.user) return;

    const q = query(this._userCol('cashLogs'), where('month', '==', this.currentMonth));
    this._unsubMonthCash = onSnapshot(q, { includeMetadataChanges: true }, (snap) => {
      this.cashLogs = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || 0) - (a.createdAt || 0));
      this._updateSyncFromSnap(snap);
      this._notifyState();
    }, (err) => console.error('cashLogs snapshot err:', err));
  },

  _detachCloudListeners() {
    if (this._unsubMonthTx) {
      this._unsubMonthTx();
      this._unsubMonthTx = null;
    }
    if (this._unsubMonthCash) {
      this._unsubMonthCash();
      this._unsubMonthCash = null;
    }
    this._unsubsGlobal.forEach((u) => { try { u(); } catch {} });
    this._unsubsGlobal = [];
  },

  async _seedDefaultsCloud() {
    const batch = writeBatch(this._db);
    for (const c of DEFAULT_CATEGORIES) {
      const { id, ...rest } = c;
      batch.set(this._userDoc('categories', id), rest);
    }
    for (const t of DEFAULT_TEMPLATES) {
      const { id, ...rest } = t;
      batch.set(this._userDoc('quickTemplates', id), rest);
    }
    batch.set(this._userDoc('months', '_default'), { ...DEFAULT_MONTH_CFG, updatedAt: Date.now() });
    await batch.commit();
  },

  _updateSyncFromSnap(snap) {
    if (this.mode !== 'cloud' || !this.user) return;
    if (!navigator.onLine) {
      this._setSyncState('offline-cache');
    } else if (snap.metadata.hasPendingWrites) {
      this._setSyncState('syncing');
    } else if (snap.metadata.fromCache) {
      this._setSyncState('offline-cache');
    } else {
      this._setSyncState('online');
    }
  },

  _refreshOnlineState() {
    if (this.mode === 'local') {
      this._setSyncState('local-only');
    } else if (!this.user) {
      this._setSyncState('unauthenticated');
    } else {
      this._setSyncState(navigator.onLine ? 'online' : 'offline-cache');
    }
  },

  _setSyncState(state) {
    this.syncState = state;
    if (this._onSyncChange) this._onSyncChange(state);
  },

  _notifyAuth() {
    if (this._onAuthChange) this._onAuthChange({ mode: this.mode, user: this.user, firebaseReady: this.firebaseReady });
  },

  _notifyState() {
    if (this._onStateChange) this._onStateChange();
  },

  setMonth(ym) {
    if (!ym || ym === this.currentMonth) return;
    this.currentMonth = ym;
    if (this.mode === 'local') {
      this._reloadLocalSlices();
      this._notifyState();
    } else if (this.user) {
      this._attachMonthTxListener();
      this._attachMonthCashListener();
    }
  },

  getMonthSettings(ym = this.currentMonth) {
    const def = this.months._default || DEFAULT_MONTH_CFG;
    const cur = this.months[ym] || {};
    return {
      income: cur.income !== undefined ? Number(cur.income) : Number(def.income ?? DEFAULT_MONTH_CFG.income),
      budget: cur.budget !== undefined ? Number(cur.budget) : Number(def.budget ?? DEFAULT_MONTH_CFG.budget),
      limits: { ...(cur.limits || {}) },
      cashCarryIn: Math.max(0, Math.round(Number(cur.cashCarryIn) || 0))
    };
  },

  getCashSummary() {
    const settings = this.getMonthSettings(this.currentMonth);
    const fixedIncome = settings.income;
    const cashCarryIn = settings.cashCarryIn;

    let bankExtraIncome = 0;
    let cashIncome = 0;
    let bankExpense = 0;
    let cashExpense = 0;

    for (const t of this.transactions) {
      const amt = Number(t.amount || 0);
      const isCash = t.method === 'cash';
      if (t.type === 'income') {
        if (isCash) cashIncome += amt;
        else bankExtraIncome += amt;
      } else {
        if (isCash) cashExpense += amt;
        else bankExpense += amt;
      }
    }

    let cashWithdrawn = 0;
    let cashDepositedBack = 0;
    for (const l of this.cashLogs) {
      const amt = Number(l.amount || 0);
      if (l.type === 'deposit_back') cashDepositedBack += amt;
      else cashWithdrawn += amt;
    }

    const bankIncome = fixedIncome + bankExtraIncome;
    const netCashTransfer = cashWithdrawn - cashDepositedBack;
    const bankBalance = bankIncome - bankExpense - netCashTransfer;
    const cashBalance = cashCarryIn + netCashTransfer + cashIncome - cashExpense;
    const totalIncome = fixedIncome + bankExtraIncome + cashIncome;
    const totalExpense = bankExpense + cashExpense;
    const totalBalance = bankBalance + cashBalance;

    return {
      fixedIncome,
      cashCarryIn,
      bankExtraIncome,
      cashIncome,
      bankIncome,
      bankExpense,
      cashExpense,
      cashWithdrawn,
      cashDepositedBack,
      netCashTransfer,
      bankBalance,
      cashBalance,
      totalIncome,
      totalExpense,
      totalBalance
    };
  },

  getCategoryById(catId) {
    return this.categories.find((c) => c.id === catId)
      || this.categories.find((c) => c.name === catId)
      || { id: catId || 'cat_other', name: catId || 'Khác', color: '#475569', icon: 'tag', type: 'both' };
  },

  // --- Transactions CRUD ---
  async addTransaction(txInput) {
    const now = Date.now();
    const date = txInput.date || todayISO();
    const month = date.slice(0, 7);
    const payload = {
      name: String(txInput.name || '').trim(),
      amount: Math.round(Number(txInput.amount)),
      catId: txInput.catId || 'cat_other',
      type: txInput.type === 'income' ? 'income' : 'expense',
      method: txInput.method === 'cash' ? 'cash' : 'bank',
      date,
      month,
      note: String(txInput.note || '').trim(),
      createdAt: now,
      updatedAt: now
    };

    if (this.mode === 'local') {
      const db = loadLocalStore();
      const id = genId('tx');
      db.transactions.push({ id, ...payload });
      saveLocalStore(db);
      this._reloadLocalSlices();
      this._notifyState();
      return id;
    }

    const ref = await addDoc(this._userCol('transactions'), payload);
    return ref.id;
  },

  async updateTransaction(id, patch) {
    const date = patch.date || todayISO();
    const cleanPatch = {
      name: String(patch.name || '').trim(),
      amount: Math.round(Number(patch.amount)),
      catId: patch.catId || 'cat_other',
      type: patch.type === 'income' ? 'income' : 'expense',
      method: patch.method === 'cash' ? 'cash' : 'bank',
      date,
      month: date.slice(0, 7),
      note: String(patch.note || '').trim(),
      updatedAt: Date.now()
    };

    if (this.mode === 'local') {
      const db = loadLocalStore();
      const idx = db.transactions.findIndex((t) => t.id === id);
      if (idx >= 0) {
        db.transactions[idx] = { ...db.transactions[idx], ...cleanPatch };
        saveLocalStore(db);
        this._reloadLocalSlices();
        this._notifyState();
      }
      return;
    }

    await updateDoc(this._userDoc('transactions', id), cleanPatch);
  },

  async deleteTransaction(id) {
    const existing = this.transactions.find((t) => t.id === id);
    if (this.mode === 'local') {
      const db = loadLocalStore();
      db.transactions = db.transactions.filter((t) => t.id !== id);
      saveLocalStore(db);
      this._reloadLocalSlices();
      this._notifyState();
      return existing || null;
    }

    await deleteDoc(this._userDoc('transactions', id));
    return existing || null;
  },

  async restoreTransaction(txObj) {
    if (!txObj) return;
    const { id, ...rest } = txObj;
    if (this.mode === 'local') {
      const db = loadLocalStore();
      db.transactions.push({ id: id || genId('tx'), ...rest });
      saveLocalStore(db);
      this._reloadLocalSlices();
      this._notifyState();
      return;
    }
    await setDoc(this._userDoc('transactions', id || genId('tx')), rest);
  },

  // --- Cash Wallet (Bank <-> Cash transfers) ---
  async addCashLog({ type, amount, date, note }) {
    const cleanAmt = Math.round(Number(amount));
    if (!Number.isFinite(cleanAmt) || cleanAmt <= 0) {
      throw new Error('Số tiền không hợp lệ.');
    }
    const cleanType = type === 'deposit_back' ? 'deposit_back' : 'withdraw';
    const logDate = date || todayISO();
    const payload = {
      type: cleanType,
      amount: cleanAmt,
      date: logDate,
      month: logDate.slice(0, 7),
      note: String(note || '').trim(),
      createdAt: Date.now()
    };

    if (this.mode === 'local') {
      const db = loadLocalStore();
      const id = genId('cash');
      db.cashLogs.push({ id, ...payload });
      saveLocalStore(db);
      this._reloadLocalSlices();
      this._notifyState();
      return id;
    }

    const ref = await addDoc(this._userCol('cashLogs'), payload);
    return ref.id;
  },

  async deleteCashLog(id) {
    const existing = this.cashLogs.find((l) => l.id === id);
    if (this.mode === 'local') {
      const db = loadLocalStore();
      db.cashLogs = db.cashLogs.filter((l) => l.id !== id);
      saveLocalStore(db);
      this._reloadLocalSlices();
      this._notifyState();
      return existing || null;
    }

    await deleteDoc(this._userDoc('cashLogs', id));
    return existing || null;
  },

  async restoreCashLog(logObj) {
    if (!logObj) return;
    const { id, ...rest } = logObj;
    if (this.mode === 'local') {
      const db = loadLocalStore();
      db.cashLogs.push({ id: id || genId('cash'), ...rest });
      saveLocalStore(db);
      this._reloadLocalSlices();
      this._notifyState();
      return;
    }
    await setDoc(this._userDoc('cashLogs', id || genId('cash')), rest);
  },

  async setMonthCashCarryIn(ym, amount) {
    const cleanAmt = Math.max(0, Math.round(Number(amount) || 0));
    if (this.mode === 'local') {
      const db = loadLocalStore();
      db.months[ym] = { ...(db.months[ym] || {}), cashCarryIn: cleanAmt, updatedAt: Date.now() };
      saveLocalStore(db);
      this._reloadLocalSlices();
      this._notifyState();
      return;
    }

    await setDoc(this._userDoc('months', ym), {
      cashCarryIn: cleanAmt,
      updatedAt: Date.now()
    }, { merge: true });
  },

  // --- Month Settings ---
  async saveMonthSettings(ym, settings, saveAsDefault = false) {
    const existingCarry = Math.max(0, Math.round(Number(this.months[ym]?.cashCarryIn) || 0));
    const payload = {
      income: Math.max(0, Math.round(Number(settings.income) || 0)),
      budget: Math.max(0, Math.round(Number(settings.budget) || 0)),
      limits: settings.limits || {},
      cashCarryIn: settings.cashCarryIn !== undefined
        ? Math.max(0, Math.round(Number(settings.cashCarryIn) || 0))
        : existingCarry,
      updatedAt: Date.now()
    };

    if (this.mode === 'local') {
      const db = loadLocalStore();
      db.months[ym] = payload;
      if (saveAsDefault) {
        db.months._default = { income: payload.income, budget: payload.budget, limits: {} };
      }
      saveLocalStore(db);
      this._reloadLocalSlices();
      this._notifyState();
      return;
    }

    await setDoc(this._userDoc('months', ym), payload, { merge: true });
    if (saveAsDefault) {
      await setDoc(this._userDoc('months', '_default'), {
        income: payload.income,
        budget: payload.budget,
        limits: {},
        updatedAt: Date.now()
      }, { merge: true });
    }
  },

  // --- Categories CRUD ---
  async saveCategory(cat) {
    const id = cat.id || genId('cat');
    const payload = {
      name: String(cat.name || '').trim(),
      color: cat.color || '#475569',
      icon: cat.icon || 'tag',
      type: ['expense', 'income', 'both'].includes(cat.type) ? cat.type : 'expense',
      order: Number.isFinite(Number(cat.order)) ? Number(cat.order) : (this.categories.length + 1)
    };

    if (this.mode === 'local') {
      const db = loadLocalStore();
      const idx = db.categories.findIndex((c) => c.id === id);
      if (idx >= 0) db.categories[idx] = { id, ...payload };
      else db.categories.push({ id, ...payload });
      saveLocalStore(db);
      this._reloadLocalSlices();
      this._notifyState();
      return id;
    }

    await setDoc(this._userDoc('categories', id), payload, { merge: true });
    return id;
  },

  async deleteCategory(id) {
    if (this.mode === 'local') {
      const db = loadLocalStore();
      db.categories = db.categories.filter((c) => c.id !== id);
      saveLocalStore(db);
      this._reloadLocalSlices();
      this._notifyState();
      return;
    }
    await deleteDoc(this._userDoc('categories', id));
  },

  // --- Quick Templates CRUD ---
  async saveQuickTemplate(tpl) {
    const id = tpl.id || genId('tpl');
    const payload = {
      name: String(tpl.name || '').trim(),
      amount: Math.round(Number(tpl.amount) || 0),
      catId: tpl.catId || 'cat_other',
      type: tpl.type === 'income' ? 'income' : 'expense',
      order: Number.isFinite(Number(tpl.order)) ? Number(tpl.order) : (this.quickTemplates.length + 1)
    };

    if (this.mode === 'local') {
      const db = loadLocalStore();
      const idx = db.quickTemplates.findIndex((t) => t.id === id);
      if (idx >= 0) db.quickTemplates[idx] = { id, ...payload };
      else db.quickTemplates.push({ id, ...payload });
      saveLocalStore(db);
      this._reloadLocalSlices();
      this._notifyState();
      return id;
    }

    await setDoc(this._userDoc('quickTemplates', id), payload, { merge: true });
    return id;
  },

  async deleteQuickTemplate(id) {
    if (this.mode === 'local') {
      const db = loadLocalStore();
      db.quickTemplates = db.quickTemplates.filter((t) => t.id !== id);
      saveLocalStore(db);
      this._reloadLocalSlices();
      this._notifyState();
      return;
    }
    await deleteDoc(this._userDoc('quickTemplates', id));
  },

  // --- Savings Funds & Logs ---
  async saveSavingsFund(fund) {
    const isNew = !fund.id;
    const id = fund.id || genId('fund');
    const now = Date.now();
    const existing = this.savingsFunds.find((f) => f.id === id);
    const payload = {
      name: String(fund.name || '').trim(),
      target: Math.max(0, Math.round(Number(fund.target) || 0)),
      current: isNew ? Math.max(0, Math.round(Number(fund.current) || 0)) : (existing ? Number(existing.current) : 0),
      color: fund.color || '#0284C7',
      icon: fund.icon || 'piggy',
      deadline: fund.deadline || '',
      createdAt: existing?.createdAt || now,
      updatedAt: now
    };

    if (this.mode === 'local') {
      const db = loadLocalStore();
      const idx = db.savingsFunds.findIndex((f) => f.id === id);
      if (idx >= 0) db.savingsFunds[idx] = { id, ...payload };
      else db.savingsFunds.push({ id, ...payload });
      saveLocalStore(db);
      this._reloadLocalSlices();
      this._notifyState();
      return id;
    }

    await setDoc(this._userDoc('savingsFunds', id), payload, { merge: true });
    return id;
  },

  async deleteSavingsFund(id) {
    if (this.mode === 'local') {
      const db = loadLocalStore();
      db.savingsFunds = db.savingsFunds.filter((f) => f.id !== id);
      db.savingsLogs = db.savingsLogs.filter((l) => l.fundId !== id);
      saveLocalStore(db);
      this._reloadLocalSlices();
      this._notifyState();
      return;
    }

    const batch = writeBatch(this._db);
    batch.delete(this._userDoc('savingsFunds', id));
    const relatedLogs = this.savingsLogs.filter((l) => l.fundId === id);
    relatedLogs.forEach((l) => batch.delete(this._userDoc('savingsLogs', l.id)));
    await batch.commit();
  },

  async addSavingsLog({ fundId, amount, type, date, note, syncToMonthTx, fromPool = false }) {
    const cleanAmt = Math.round(Number(amount));
    if (!Number.isFinite(cleanAmt) || cleanAmt <= 0) {
      throw new Error('Số tiền không hợp lệ.');
    }
    if (type !== 'withdraw' && fromPool) {
      return this.allocateFromPool({
        allocations: [{ fundId, amount: cleanAmt }],
        date,
        note
      });
    }
    const fund = this.savingsFunds.find((f) => f.id === fundId);
    if (!fund) throw new Error('Không tìm thấy quỹ tiết kiệm.');

    const isWithdraw = type === 'withdraw';
    if (isWithdraw && cleanAmt > Number(fund.current || 0)) {
      throw new Error('Số tiền rút vượt quá số dư hiện có trong quỹ.');
    }

    const nextCurrent = isWithdraw
      ? Math.max(0, Number(fund.current || 0) - cleanAmt)
      : Number(fund.current || 0) + cleanAmt;

    const now = Date.now();
    const logDate = date || todayISO();
    const logPayload = {
      fundId,
      amount: cleanAmt,
      type: isWithdraw ? 'withdraw' : 'deposit',
      date: logDate,
      note: String(note || '').trim(),
      createdAt: now
    };

    if (this.mode === 'local') {
      const db = loadLocalStore();
      const fundIdx = db.savingsFunds.findIndex((f) => f.id === fundId);
      if (fundIdx >= 0) {
        db.savingsFunds[fundIdx].current = nextCurrent;
        db.savingsFunds[fundIdx].updatedAt = now;
      }
      db.savingsLogs.push({ id: genId('slog'), ...logPayload });
      if (syncToMonthTx) {
        db.transactions.push({
          id: genId('tx'),
          name: `${isWithdraw ? 'Rút quỹ' : 'Nạp quỹ'}: ${fund.name}`,
          amount: cleanAmt,
          catId: isWithdraw ? 'cat_income' : 'cat_other',
          type: isWithdraw ? 'income' : 'expense',
          date: logDate,
          month: logDate.slice(0, 7),
          note: logPayload.note || 'Đồng bộ từ Quỹ tiết kiệm',
          createdAt: now,
          updatedAt: now
        });
      }
      saveLocalStore(db);
      this._reloadLocalSlices();
      this._notifyState();
      return;
    }

    const batch = writeBatch(this._db);
    batch.update(this._userDoc('savingsFunds', fundId), { current: nextCurrent, updatedAt: now });
    batch.set(this._userDoc('savingsLogs', genId('slog')), logPayload);
    if (syncToMonthTx) {
      batch.set(this._userDoc('transactions', genId('tx')), {
        name: `${isWithdraw ? 'Rút quỹ' : 'Nạp quỹ'}: ${fund.name}`,
        amount: cleanAmt,
        catId: isWithdraw ? 'cat_income' : 'cat_other',
        type: isWithdraw ? 'income' : 'expense',
        date: logDate,
        month: logDate.slice(0, 7),
        note: logPayload.note || 'Đồng bộ từ Quỹ tiết kiệm',
        createdAt: now,
        updatedAt: now
      });
    }
    await batch.commit();
  },

  async depositSavingsBulk({ totalAmount, allocations = [], keepInPool = 0, date, note, syncToMonthTx }) {
    const cleanTotal = Math.round(Number(totalAmount));
    if (!Number.isFinite(cleanTotal) || cleanTotal <= 0) {
      throw new Error('Tổng số tiền nạp không hợp lệ.');
    }
    const cleanKeep = Math.round(Number(keepInPool) || 0);
    if (!Number.isFinite(cleanKeep) || cleanKeep < 0) {
      throw new Error('Số tiền giữ lại ở Quỹ Tổng không hợp lệ.');
    }

    const cleanAllocs = [];
    let allocSum = 0;
    for (const item of allocations) {
      const amt = Math.round(Number(item?.amount));
      if (!Number.isFinite(amt) || amt <= 0) {
        throw new Error('Số tiền phân bổ cho quỹ không hợp lệ.');
      }
      const fund = this.savingsFunds.find((f) => f.id === item?.fundId);
      if (!fund) {
        throw new Error('Không tìm thấy quỹ tiết kiệm được chọn.');
      }
      cleanAllocs.push({ fund, amount: amt });
      allocSum += amt;
    }

    if (allocSum + cleanKeep !== cleanTotal) {
      throw new Error('Tổng tiền phân bổ và tiền giữ ở Quỹ Tổng không khớp.');
    }

    const now = Date.now();
    const logDate = date || todayISO();
    const cleanNote = String(note || '').trim();

    if (this.mode === 'local') {
      const db = loadLocalStore();
      if (cleanKeep > 0) {
        db.savingsPool = Math.max(0, Math.round(Number(db.savingsPool) || 0)) + cleanKeep;
        db.savingsLogs.push({
          id: genId('slog'),
          fundId: '__pool__',
          amount: cleanKeep,
          type: 'pool_deposit',
          date: logDate,
          note: cleanNote,
          createdAt: now
        });
      }
      for (const { fund, amount } of cleanAllocs) {
        const idx = db.savingsFunds.findIndex((f) => f.id === fund.id);
        if (idx >= 0) {
          db.savingsFunds[idx].current = Number(db.savingsFunds[idx].current || 0) + amount;
          db.savingsFunds[idx].updatedAt = now;
        }
        db.savingsLogs.push({
          id: genId('slog'),
          fundId: fund.id,
          amount,
          type: 'deposit',
          date: logDate,
          note: cleanNote,
          createdAt: now
        });
      }
      if (syncToMonthTx) {
        const txName = cleanKeep > 0 && cleanAllocs.length === 0
          ? 'Nạp Quỹ Tổng tiết kiệm'
          : cleanAllocs.length === 1 && cleanKeep === 0
            ? `Nạp quỹ: ${cleanAllocs[0].fund.name}`
            : `Nạp quỹ tiết kiệm (${cleanAllocs.length + (cleanKeep > 0 ? 1 : 0)} mục)`;
        db.transactions.push({
          id: genId('tx'),
          name: txName,
          amount: cleanTotal,
          catId: 'cat_other',
          type: 'expense',
          date: logDate,
          month: logDate.slice(0, 7),
          note: cleanNote || 'Đồng bộ từ Quỹ tiết kiệm',
          createdAt: now,
          updatedAt: now
        });
      }
      saveLocalStore(db);
      this._reloadLocalSlices();
      this._notifyState();
      return;
    }

    const batch = writeBatch(this._db);
    if (cleanKeep > 0) {
      batch.set(this._userDoc('savingsMeta', 'pool'), {
        balance: Number(this.savingsPool || 0) + cleanKeep,
        updatedAt: now
      }, { merge: true });
      batch.set(this._userDoc('savingsLogs', genId('slog')), {
        fundId: '__pool__',
        amount: cleanKeep,
        type: 'pool_deposit',
        date: logDate,
        note: cleanNote,
        createdAt: now
      });
    }
    for (const { fund, amount } of cleanAllocs) {
      batch.update(this._userDoc('savingsFunds', fund.id), {
        current: Number(fund.current || 0) + amount,
        updatedAt: now
      });
      batch.set(this._userDoc('savingsLogs', genId('slog')), {
        fundId: fund.id,
        amount,
        type: 'deposit',
        date: logDate,
        note: cleanNote,
        createdAt: now
      });
    }
    if (syncToMonthTx) {
      const txName = cleanKeep > 0 && cleanAllocs.length === 0
        ? 'Nạp Quỹ Tổng tiết kiệm'
        : cleanAllocs.length === 1 && cleanKeep === 0
          ? `Nạp quỹ: ${cleanAllocs[0].fund.name}`
          : `Nạp quỹ tiết kiệm (${cleanAllocs.length + (cleanKeep > 0 ? 1 : 0)} mục)`;
      batch.set(this._userDoc('transactions', genId('tx')), {
        name: txName,
        amount: cleanTotal,
        catId: 'cat_other',
        type: 'expense',
        date: logDate,
        month: logDate.slice(0, 7),
        note: cleanNote || 'Đồng bộ từ Quỹ tiết kiệm',
        createdAt: now,
        updatedAt: now
      });
    }
    await batch.commit();
  },

  async allocateFromPool({ allocations = [], date, note }) {
    if (!Array.isArray(allocations) || !allocations.length) {
      throw new Error('Chọn ít nhất 1 quỹ để phân bổ.');
    }
    const cleanAllocs = [];
    let totalAlloc = 0;
    for (const item of allocations) {
      const amt = Math.round(Number(item?.amount));
      if (!Number.isFinite(amt) || amt <= 0) {
        throw new Error('Số tiền phân bổ không hợp lệ.');
      }
      const fund = this.savingsFunds.find((f) => f.id === item?.fundId);
      if (!fund) {
        throw new Error('Không tìm thấy quỹ tiết kiệm được chọn.');
      }
      cleanAllocs.push({ fund, amount: amt });
      totalAlloc += amt;
    }

    if (totalAlloc <= 0) {
      throw new Error('Số tiền phân bổ không hợp lệ.');
    }
    if (totalAlloc > Number(this.savingsPool || 0)) {
      throw new Error('Số tiền phân bổ vượt quá số dư Quỹ Tổng hiện có.');
    }

    const now = Date.now();
    const logDate = date || todayISO();
    const cleanNote = String(note || '').trim() || 'Phân bổ từ Quỹ Tổng';
    const nextPool = Math.max(0, Number(this.savingsPool || 0) - totalAlloc);

    if (this.mode === 'local') {
      const db = loadLocalStore();
      db.savingsPool = Math.max(0, Math.round(Number(db.savingsPool) || 0) - totalAlloc);
      for (const { fund, amount } of cleanAllocs) {
        const idx = db.savingsFunds.findIndex((f) => f.id === fund.id);
        if (idx >= 0) {
          db.savingsFunds[idx].current = Number(db.savingsFunds[idx].current || 0) + amount;
          db.savingsFunds[idx].updatedAt = now;
        }
        db.savingsLogs.push({
          id: genId('slog'),
          fundId: fund.id,
          amount,
          type: 'allocate',
          date: logDate,
          note: cleanNote,
          createdAt: now
        });
      }
      saveLocalStore(db);
      this._reloadLocalSlices();
      this._notifyState();
      return;
    }

    const batch = writeBatch(this._db);
    batch.set(this._userDoc('savingsMeta', 'pool'), {
      balance: nextPool,
      updatedAt: now
    }, { merge: true });
    for (const { fund, amount } of cleanAllocs) {
      batch.update(this._userDoc('savingsFunds', fund.id), {
        current: Number(fund.current || 0) + amount,
        updatedAt: now
      });
      batch.set(this._userDoc('savingsLogs', genId('slog')), {
        fundId: fund.id,
        amount,
        type: 'allocate',
        date: logDate,
        note: cleanNote,
        createdAt: now
      });
    }
    await batch.commit();
  },

  async withdrawFromPool({ amount, date, note, syncToMonthTx }) {
    const cleanAmt = Math.round(Number(amount));
    if (!Number.isFinite(cleanAmt) || cleanAmt <= 0) {
      throw new Error('Số tiền rút không hợp lệ.');
    }
    if (cleanAmt > Number(this.savingsPool || 0)) {
      throw new Error('Số tiền rút vượt quá số dư Quỹ Tổng hiện có.');
    }

    const now = Date.now();
    const logDate = date || todayISO();
    const cleanNote = String(note || '').trim();
    const nextPool = Math.max(0, Number(this.savingsPool || 0) - cleanAmt);

    if (this.mode === 'local') {
      const db = loadLocalStore();
      db.savingsPool = Math.max(0, Math.round(Number(db.savingsPool) || 0) - cleanAmt);
      db.savingsLogs.push({
        id: genId('slog'),
        fundId: '__pool__',
        amount: cleanAmt,
        type: 'pool_withdraw',
        date: logDate,
        note: cleanNote,
        createdAt: now
      });
      if (syncToMonthTx) {
        db.transactions.push({
          id: genId('tx'),
          name: 'Rút từ Quỹ Tổng tiết kiệm',
          amount: cleanAmt,
          catId: 'cat_income',
          type: 'income',
          date: logDate,
          month: logDate.slice(0, 7),
          note: cleanNote || 'Đồng bộ từ Quỹ Tổng',
          createdAt: now,
          updatedAt: now
        });
      }
      saveLocalStore(db);
      this._reloadLocalSlices();
      this._notifyState();
      return;
    }

    const batch = writeBatch(this._db);
    batch.set(this._userDoc('savingsMeta', 'pool'), {
      balance: nextPool,
      updatedAt: now
    }, { merge: true });
    batch.set(this._userDoc('savingsLogs', genId('slog')), {
      fundId: '__pool__',
      amount: cleanAmt,
      type: 'pool_withdraw',
      date: logDate,
      note: cleanNote,
      createdAt: now
    });
    if (syncToMonthTx) {
      batch.set(this._userDoc('transactions', genId('tx')), {
        name: 'Rút từ Quỹ Tổng tiết kiệm',
        amount: cleanAmt,
        catId: 'cat_income',
        type: 'income',
        date: logDate,
        month: logDate.slice(0, 7),
        note: cleanNote || 'Đồng bộ từ Quỹ Tổng',
        createdAt: now,
        updatedAt: now
      });
    }
    await batch.commit();
  },

  async deleteSavingsLog(logId) {
    const log = this.savingsLogs.find((l) => l.id === logId);
    if (!log) return;
    const amt = Math.round(Number(log.amount || 0));
    const fund = log.fundId && log.fundId !== '__pool__'
      ? this.savingsFunds.find((f) => f.id === log.fundId)
      : null;

    let nextCurrent = fund ? Number(fund.current || 0) : 0;
    let fundChanged = false;
    let nextPool = Number(this.savingsPool || 0);
    let poolChanged = false;

    if (log.type === 'pool_deposit') {
      nextPool = Math.max(0, nextPool - amt);
      poolChanged = true;
    } else if (log.type === 'pool_withdraw') {
      nextPool += amt;
      poolChanged = true;
    } else if (log.type === 'allocate') {
      nextPool += amt;
      poolChanged = true;
      if (fund) {
        nextCurrent = Math.max(0, nextCurrent - amt);
        fundChanged = true;
      }
    } else if (log.type === 'withdraw') {
      if (fund) {
        nextCurrent += amt;
        fundChanged = true;
      }
    } else {
      // 'deposit'
      if (fund) {
        nextCurrent = Math.max(0, nextCurrent - amt);
        fundChanged = true;
      }
    }

    const now = Date.now();
    if (this.mode === 'local') {
      const db = loadLocalStore();
      db.savingsLogs = db.savingsLogs.filter((l) => l.id !== logId);
      if (poolChanged) {
        db.savingsPool = nextPool;
      }
      if (fund && fundChanged) {
        const fIdx = db.savingsFunds.findIndex((f) => f.id === fund.id);
        if (fIdx >= 0) {
          db.savingsFunds[fIdx].current = nextCurrent;
          db.savingsFunds[fIdx].updatedAt = now;
        }
      }
      saveLocalStore(db);
      this._reloadLocalSlices();
      this._notifyState();
      return;
    }

    const batch = writeBatch(this._db);
    batch.delete(this._userDoc('savingsLogs', logId));
    if (poolChanged) {
      batch.set(this._userDoc('savingsMeta', 'pool'), { balance: nextPool, updatedAt: now }, { merge: true });
    }
    if (fund && fundChanged) {
      batch.update(this._userDoc('savingsFunds', fund.id), { current: nextCurrent, updatedAt: now });
    }
    await batch.commit();
  },

  // --- Backup & Restore ---
  async exportAllData() {
    if (this.mode === 'local') {
      const db = loadLocalStore();
      return {
        app: 'QuanLyChiTieu',
        version: '5.0',
        exportedAt: new Date().toISOString(),
        data: db
      };
    }

    const cols = ['transactions', 'months', 'categories', 'quickTemplates', 'savingsFunds', 'savingsLogs', 'cashLogs'];
    const result = {};
    for (const colName of cols) {
      const snap = await getDocs(this._userCol(colName));
      if (colName === 'months') {
        const map = {};
        snap.docs.forEach((d) => { map[d.id] = d.data(); });
        result.months = map;
      } else {
        result[colName] = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      }
    }
    const metaSnap = await getDocs(this._userCol('savingsMeta'));
    const poolDoc = metaSnap.docs.find((d) => d.id === 'pool');
    result.savingsPool = poolDoc ? Math.max(0, Math.round(Number(poolDoc.data()?.balance) || 0)) : 0;

    return {
      app: 'QuanLyChiTieu',
      version: '5.0',
      exportedAt: new Date().toISOString(),
      data: result
    };
  },

  async importAllData(payload) {
    const data = payload?.data;
    if (!data || typeof data !== 'object') {
      throw new Error('File JSON không đúng định dạng sao lưu v5.0.');
    }

    const normalized = {
      transactions: Array.isArray(data.transactions) ? data.transactions : [],
      months: data.months && typeof data.months === 'object' ? data.months : { _default: { ...DEFAULT_MONTH_CFG } },
      categories: Array.isArray(data.categories) && data.categories.length ? data.categories : DEFAULT_CATEGORIES,
      quickTemplates: Array.isArray(data.quickTemplates) ? data.quickTemplates : DEFAULT_TEMPLATES,
      savingsFunds: Array.isArray(data.savingsFunds) ? data.savingsFunds : [],
      savingsLogs: Array.isArray(data.savingsLogs) ? data.savingsLogs : [],
      savingsPool: Math.max(0, Math.round(Number(data.savingsPool) || 0)),
      cashLogs: Array.isArray(data.cashLogs) ? data.cashLogs : []
    };

    if (this.mode === 'local') {
      saveLocalStore(normalized);
      this._reloadLocalSlices();
      this._notifyState();
      return;
    }

    // Build flat operations list and commit in chunks of 400
    const ops = [];
    const addArrayOps = (colName, items) => {
      for (const item of items) {
        const { id, ...rest } = item;
        const docId = id || genId(colName.slice(0, 3));
        ops.push({ ref: this._userDoc(colName, docId), data: rest });
      }
    };

    addArrayOps('transactions', normalized.transactions);
    addArrayOps('categories', normalized.categories);
    addArrayOps('quickTemplates', normalized.quickTemplates);
    addArrayOps('savingsFunds', normalized.savingsFunds);
    addArrayOps('savingsLogs', normalized.savingsLogs);
    addArrayOps('cashLogs', normalized.cashLogs);
    Object.entries(normalized.months).forEach(([monthKey, mVal]) => {
      ops.push({ ref: this._userDoc('months', monthKey), data: mVal });
    });
    ops.push({
      ref: this._userDoc('savingsMeta', 'pool'),
      data: { balance: normalized.savingsPool, updatedAt: Date.now() }
    });

    for (let i = 0; i < ops.length; i += 400) {
      const batch = writeBatch(this._db);
      ops.slice(i, i + 400).forEach((op) => batch.set(op.ref, op.data, { merge: true }));
      await batch.commit();
    }
  }
};
