/**
 * CẤU HÌNH FIREBASE PROJECT MỚI CỦA BẠN
 * 1. Tạo project mới trên https://console.firebase.google.com/
 * 2. Thêm Web App -> copy firebaseConfig dán vào DEFAULT_FIREBASE_CONFIG bên dưới.
 * 3. Hoặc dán trực tiếp trong Tab "Dữ liệu & Hệ thống" của ứng dụng để thử nhanh.
 */
export const DEFAULT_FIREBASE_CONFIG = {
  apiKey: "AIzaSyARuJhPsS8CAiHhj1QgXzhf96IIlYaDZXY",
  authDomain: "chi-tieu-c5ca5.firebaseapp.com",
  projectId: "chi-tieu-c5ca5",
  storageBucket: "chi-tieu-c5ca5.firebasestorage.app",
  messagingSenderId: "9028870860",
  appId: "1:9028870860:web:b72854253139c62e8a9869",
  measurementId: "G-8381871G2D"
};

const RUNTIME_CONFIG_KEY = 'chitieu_v5_fb_config';

export function isFirebaseConfigured(cfg) {
  if (!cfg || typeof cfg !== 'object') return false;
  const required = ['apiKey', 'authDomain', 'projectId', 'appId'];
  return required.every((k) => {
    const val = String(cfg[k] || '').trim();
    return val.length > 0 && !val.startsWith('YOUR_');
  });
}

export function getActiveFirebaseConfig() {
  try {
    const raw = localStorage.getItem(RUNTIME_CONFIG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (isFirebaseConfigured(parsed)) return parsed;
    }
  } catch {
    // ignore malformed storage
  }
  return DEFAULT_FIREBASE_CONFIG;
}

export function hasRuntimeFirebaseConfig() {
  try {
    const raw = localStorage.getItem(RUNTIME_CONFIG_KEY);
    if (!raw) return false;
    return isFirebaseConfigured(JSON.parse(raw));
  } catch {
    return false;
  }
}

export function saveRuntimeFirebaseConfig(cfg) {
  if (!isFirebaseConfigured(cfg)) {
    throw new Error('Cấu hình Firebase thiếu apiKey, authDomain, projectId hoặc appId.');
  }
  localStorage.setItem(RUNTIME_CONFIG_KEY, JSON.stringify(cfg));
}

export function clearRuntimeFirebaseConfig() {
  localStorage.removeItem(RUNTIME_CONFIG_KEY);
}
