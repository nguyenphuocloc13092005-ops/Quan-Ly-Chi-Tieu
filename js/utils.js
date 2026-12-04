export function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function parseSingleAmountToken(rawToken) {
  const s = rawToken.trim().toLowerCase().replace(/\s+/g, '');
  if (!s) return NaN;

  // Match suffix: tr, m (trieu/million) or k (nghin)
  const suffixMatch = s.match(/^([0-9.,]+)(tr|m|k)?$/i);
  if (!suffixMatch) return NaN;

  let numPart = suffixMatch[1];
  const suffix = (suffixMatch[2] || '').toLowerCase();

  if (suffix === 'tr' || suffix === 'm') {
    numPart = numPart.replace(',', '.');
    const val = parseFloat(numPart);
    return Number.isFinite(val) ? Math.round(val * 1000000) : NaN;
  }

  if (suffix === 'k') {
    numPart = numPart.replace(',', '.');
    const val = parseFloat(numPart);
    return Number.isFinite(val) ? Math.round(val * 1000) : NaN;
  }

  // No suffix: strip Vietnamese/English thousands separators like 150.000 or 150,000
  if (/^\d{1,3}([.,]\d{3})+$/.test(numPart)) {
    const clean = numPart.replace(/[.,]/g, '');
    const val = parseInt(clean, 10);
    return Number.isFinite(val) ? val : NaN;
  }

  // Plain digits or decimal
  const clean = numPart.replace(/,/g, '');
  const val = parseFloat(clean);
  return Number.isFinite(val) ? Math.round(val) : NaN;
}

/**
 * Parse Vietnamese shorthand & formatted amounts:
 * "50k" -> 50000, "1.5tr" -> 1500000, "150.000" -> 150000, "35k+15k" -> 50000
 */
export function parseSmartAmount(input) {
  if (typeof input === 'number') {
    return Number.isFinite(input) && input > 0 ? Math.round(input) : NaN;
  }
  const str = String(input || '').trim();
  if (!str) return NaN;

  const parts = str.split('+');
  let total = 0;
  for (const part of parts) {
    const val = parseSingleAmountToken(part);
    if (!Number.isFinite(val) || val <= 0) return NaN;
    total += val;
  }
  return total > 0 ? Math.round(total) : NaN;
}

export function fmt(n) {
  const num = Number(n) || 0;
  return new Intl.NumberFormat('vi-VN').format(Math.round(num)) + ' ₫';
}

export function fmtInput(n) {
  const num = Number(n);
  if (!Number.isFinite(num) || num <= 0) return '';
  return new Intl.NumberFormat('vi-VN').format(Math.round(num));
}

export function fmtShort(n) {
  const num = Number(n) || 0;
  const abs = Math.abs(num);
  const sign = num < 0 ? '-' : '';
  if (abs >= 1000000) {
    return sign + (abs / 1000000).toFixed(1).replace(/\.0$/, '') + 'tr';
  }
  if (abs >= 1000) {
    return sign + Math.round(abs / 1000) + 'k';
  }
  return String(Math.round(num));
}

export function formatVN(dateStr) {
  if (!dateStr) return '';
  const parts = String(dateStr).split('-');
  if (parts.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`;
  return dateStr;
}

export function todayISO() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getCurrentMonth() {
  return todayISO().slice(0, 7);
}

export function shiftMonth(ym, delta) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function formatMonthLabel(ym) {
  const [y, m] = ym.split('-');
  return `Tháng ${m}/${y}`;
}

export function daysInMonth(ym) {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m, 0).getDate();
}

export function calcDailyBurnRate(ym, budget, expense) {
  const totalDays = daysInMonth(ym);
  const nowMonth = getCurrentMonth();

  if (ym === nowMonth) {
    const todayDay = new Date().getDate();
    const daysLeft = Math.max(1, totalDays - todayDay + 1);
    const avgSpentPerDay = expense / Math.max(1, todayDay);
    if (budget <= 0) {
      return {
        mode: 'current-no-budget',
        daysLeft,
        avgSpentPerDay
      };
    }
    const remaining = budget - expense;
    return {
      mode: 'current',
      daysLeft,
      avgSpentPerDay,
      overBudget: remaining < 0,
      overAmount: Math.abs(remaining),
      remainingPerDay: remaining >= 0 ? remaining / daysLeft : 0
    };
  }

  if (ym < nowMonth) {
    return {
      mode: 'past',
      totalDays,
      avgSpentPerDay: expense / totalDays
    };
  }

  return {
    mode: 'future',
    totalDays,
    plannedPerDay: budget > 0 ? budget / totalDays : 0
  };
}

export function downloadFile(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function monthsUntil(dateStr) {
  if (!dateStr) return null;
  const target = new Date(dateStr + 'T00:00:00');
  if (Number.isNaN(target.getTime())) return null;
  const now = new Date();
  const diffMonths = (target.getFullYear() - now.getFullYear()) * 12 + (target.getMonth() - now.getMonth());
  return Math.max(1, diffMonths);
}
