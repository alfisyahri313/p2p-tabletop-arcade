/**
 * Shared pure utilities for shuffling, parchment toasts, clipboard, and WebRTC signaling tokens.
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
  const styles = {
    info: 'bg-[#fff9e8] border-[#6b411f] text-[#3b1e0d]',
    success: 'bg-[#e3f5ee] border-[#14745e] text-[#0c4a3c]',
    warn: 'bg-[#fff1cc] border-[#b57a17] text-[#593405]',
    error: 'bg-[#ffe6e1] border-[#a5241d] text-[#69130f]'
  };
  el.className = `px-4 py-2 rounded-full border-2 text-xs sm:text-sm font-bold shadow-[0_3px_0_rgba(59,30,13,0.28),0_8px_18px_rgba(24,9,2,0.3)] transition-all duration-300 ${styles[type] || styles.info}`;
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
