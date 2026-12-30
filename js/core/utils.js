/**
 * Shared pure utilities for shuffling, toasts, clipboard, and WebRTC signaling tokens.
 */

export function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const el = document.createElement('div');
  const colors = {
    info: 'bg-slate-900/95 border-slate-600 text-white',
    success: 'bg-emerald-950/95 border-emerald-500 text-emerald-200',
    warn: 'bg-amber-950/95 border-amber-500 text-amber-200',
    error: 'bg-rose-950/95 border-rose-500 text-rose-200'
  };
  el.className = `px-4 py-2.5 rounded-xl border text-xs sm:text-sm font-bold shadow-xl backdrop-blur-md transition-all duration-300 ${colors[type] || colors.info}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(-8px)';
    setTimeout(() => el.remove(), 300);
  }, 3200);
}

export function copyTextToClipboard(text, successMsg = 'Copied to clipboard!') {
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  try {
    document.execCommand('copy');
    showToast(successMsg, 'success');
  } catch (err) {
    showToast('Could not auto-copy. Please copy manually.', 'warn');
  }
  document.body.removeChild(textarea);
}

export function encodeSignalToken(obj) {
  return btoa(unescape(encodeURIComponent(JSON.stringify(obj))));
}

export function decodeSignalToken(token) {
  const clean = token.trim().replace(/\s+/g, '');
  return JSON.parse(decodeURIComponent(escape(atob(clean))));
}
