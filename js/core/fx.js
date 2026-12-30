/**
 * 3D tabletop visuals, card physics, deck stacks, discard tracking, and flying flip actors.
 */
import { soundFX } from './audio.js';

export const visualFX = {
  reduced3D: typeof window !== 'undefined' && window.matchMedia
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false
};

const finePointerQuery = typeof window !== 'undefined' && window.matchMedia
  ? window.matchMedia('(hover: hover) and (pointer: fine)')
  : { matches: false };

export const inFlightDiscardIds = new Set();

function syncReduced3DUI() {
  document.body.classList.toggle('reduced-3d', visualFX.reduced3D);
  const toggleBtn = document.getElementById('btn-3d-toggle');
  const label = document.getElementById('fx3d-label');
  if (toggleBtn) {
    toggleBtn.classList.toggle('is-flat-mode', visualFX.reduced3D);
    toggleBtn.title = visualFX.reduced3D
      ? '3D Card Effects: Off (Flat 2D mode)'
      : '3D Card Effects: On (tap for Flat 2D)';
  }
  if (label) label.textContent = visualFX.reduced3D ? '2D Flat' : '3D On';
}

export function initVisualFX() {
  syncReduced3DUI();

  const toggleBtn = document.getElementById('btn-3d-toggle');
  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => {
      visualFX.reduced3D = !visualFX.reduced3D;
      syncReduced3DUI();
      ['ek-local-hand', 'local-hand-container', 'unm-local-hand'].forEach((id) => {
        const el = document.getElementById(id);
        if (el) applyHandFanLayout(el, el.children.length);
      });
    });
  }

  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      ['ek-local-hand', 'local-hand-container', 'unm-local-hand'].forEach((id) => {
        const el = document.getElementById(id);
        if (el) applyHandFanLayout(el, el.children.length);
      });
    }, 100);
  });
}

/**
 * Deterministic resting scatter pose for discard pile cards.
 */
export function hashCardPose(cardId, isTop = false) {
  const str = String(cardId || 'card');
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const n1 = ((h >>> 0) % 1000) / 1000;
  const n2 = (((h >>> 8) ^ h) >>> 0) % 1000 / 1000;
  const n3 = (((h >>> 16) ^ h) >>> 0) % 1000 / 1000;

  if (isTop) {
    return {
      rot: Number(((n1 * 2 - 1) * 5.2).toFixed(2)),
      tx: Number(((n2 * 2 - 1) * 2).toFixed(1)),
      ty: Number(((n3 * 2 - 1) * 2).toFixed(1))
    };
  }
  return {
    rot: Number(((n1 * 2 - 1) * 11.5).toFixed(2)),
    tx: Number(((n2 * 2 - 1) * 4).toFixed(1)),
    ty: Number(((n3 * 2 - 1) * 3.5).toFixed(1))
  };
}

/**
 * Binds pointer-driven 3D tilt + specular sheen to the outer stable wrapper,
 * applying transforms strictly to the inner `.game-card` so hover never flickers.
 */
export function attachCard3DTilt(wrapEl, cardEl) {
  if (!wrapEl || !cardEl) return;

  const reset = () => {
    cardEl.style.setProperty('--tilt-x', '0deg');
    cardEl.style.setProperty('--tilt-y', '0deg');
    cardEl.style.setProperty('--glare-opacity', '0');
  };

  wrapEl.addEventListener('pointermove', (e) => {
    if (visualFX.reduced3D || !finePointerQuery.matches) return;
    const rect = wrapEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const px = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const py = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    const tiltY = (px - 0.5) * 18;
    const tiltX = (0.5 - py) * 16;
    cardEl.style.setProperty('--tilt-x', `${tiltX.toFixed(2)}deg`);
    cardEl.style.setProperty('--tilt-y', `${tiltY.toFixed(2)}deg`);
    cardEl.style.setProperty('--glare-x', `${(px * 100).toFixed(1)}%`);
    cardEl.style.setProperty('--glare-y', `${(py * 100).toFixed(1)}%`);
    cardEl.style.setProperty('--glare-opacity', '0.52');
  });

  wrapEl.addEventListener('pointerleave', reset);
  wrapEl.addEventListener('pointercancel', reset);
}

/**
 * Applies a gentle curved tabletop hand fan with adaptive overlap for desktop & mobile.
 */
export function applyHandFanLayout(handEl, count) {
  if (!handEl) return;
  const children = Array.from(handEl.children).filter((el) => el.classList.contains('card-3d-wrap'));
  const total = count || children.length;
  if (total === 0) return;

  const isMobile = window.innerWidth < 640;
  const mid = (total - 1) / 2;

  let overlapPx = 10;
  if (isMobile) {
    overlapPx = total >= 8 ? 42 : total === 7 ? 38 : total === 6 ? 30 : total === 5 ? 20 : total === 4 ? 12 : 4;
  } else {
    overlapPx = total >= 11 ? 26 : total >= 8 ? 18 : 10;
  }

  let maxAngle = 0;
  if (!visualFX.reduced3D && total > 1) {
    maxAngle = isMobile ? (total >= 8 ? 3.5 : 5.5) : (total >= 11 ? 6 : total >= 7 ? 8.5 : 6.5);
  }

  children.forEach((el, i) => {
    const norm = mid === 0 ? 0 : (i - mid) / mid;
    const rot = Number((norm * maxAngle).toFixed(2));
    const archY = visualFX.reduced3D ? 0 : Number((Math.abs(norm) * Math.abs(norm) * (isMobile ? 5 : 9)).toFixed(1));
    el.style.setProperty('--fan-rot', `${rot}deg`);
    el.style.setProperty('--fan-y', `${archY}px`);
    el.style.marginLeft = i === 0 ? '0px' : `${-overlapPx}px`;
    el.style.zIndex = String(i + 1);
  });

  // Center hand smoothly whenever fanned cards fit cleanly inside viewport
  const cardW = isMobile ? 82 : 104;
  const needed = total * cardW - Math.max(0, total - 1) * overlapPx + 32;
  const avail = handEl.clientWidth || window.innerWidth;
  handEl.style.justifyContent = needed <= avail ? 'center' : 'flex-start';
}

/**
 * Renders a realistic fanned stack of miniature card backs directly on the wooden table.
 */
export function renderMiniOpponentFan(cardCount, gameType = 'uno') {
  const safeCount = Math.max(0, Number(cardCount) || 0);
  const shown = Math.min(safeCount, 6);
  if (shown === 0) {
    return `<div class="opp-mini-fan opacity-40"><span class="text-[11px] font-bold text-[#fff6dc]">Empty</span></div>`;
  }
  let cardsHtml = '';
  const mid = (shown - 1) / 2;

  for (let i = 0; i < shown; i++) {
    const norm = mid === 0 ? 0 : (i - mid) / mid;
    const rot = (norm * Math.min(18, shown * 3.4)).toFixed(1);
    const ty = (Math.abs(norm) * 3.2).toFixed(1);
    const ml = i === 0 ? 0 : -15;
    cardsHtml += `<span class="opp-mini-card ${gameType}" style="margin-left:${ml}px; transform: translateY(${ty}px) rotate(${rot}deg); z-index:${i + 1};"></span>`;
  }

  return `<div class="opp-mini-fan">${cardsHtml}</div>`;
}

/**
 * Scales the physical cardstock deck thickness based on remaining card count.
 */
export function updateDeckThickness(deckWrapId, deckCount, maxCards = 52) {
  const wrap = document.getElementById(deckWrapId);
  if (!wrap) return;
  const count = Math.max(0, Number(deckCount) || 0);
  if (count === 0) {
    wrap.style.setProperty('--deck-depth', '0px');
    wrap.classList.add('is-empty');
    return;
  }
  wrap.classList.remove('is-empty');
  const ratio = Math.min(1, count / Math.max(1, maxCards));
  const depth = Math.round(3 + ratio * 11);
  wrap.style.setProperty('--deck-depth', `${depth}px`);
}

/**
 * Plays a physical split-and-riffle shuffle animation on a 3D draw deck.
 */
export function triggerDeckRiffle(deckWrapId) {
  const wrap = document.getElementById(deckWrapId);
  if (!wrap) return;
  wrap.classList.remove('deck-shuffling');
  void wrap.offsetWidth;
  wrap.classList.add('deck-shuffling');
  soundFX.cardShuffle();
  setTimeout(() => {
    wrap.classList.remove('deck-shuffling');
  }, 720);
}

/**
 * Spawns an expanding impact ring centered on the target discard slot.
 */
export function spawnFeltImpactRing(targetEl, color = '#f7c95c') {
  const layer = document.getElementById('flying-cards-layer');
  if (!layer || !targetEl) return;
  const rect = targetEl.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const ring = document.createElement('div');
  ring.className = 'pile-impact-ring';
  ring.style.left = `${rect.left + rect.width / 2}px`;
  ring.style.top = `${rect.top + rect.height / 2}px`;
  ring.style.borderColor = color;
  layer.appendChild(ring);
  setTimeout(() => ring.remove(), 460);
}

/**
 * Marks a newly played card ID as currently airborne so the discard pile hides it
 * until the flying card slaps down.
 */
export function markDiscardInFlight(cardId, slotEl, duration = 420, accentColor = '#f7c95c') {
  if (!cardId) return () => {};
  inFlightDiscardIds.add(cardId);
  let settled = false;

  const reveal = () => {
    if (settled) return;
    settled = true;
    inFlightDiscardIds.delete(cardId);

    if (slotEl) {
      const cardEl = slotEl.querySelector(`[data-discard-card-id="${cardId}"]`);
      if (cardEl) {
        cardEl.classList.remove('card-awaiting-flight');
        cardEl.classList.remove('animate-pile-land');
        void cardEl.offsetWidth;
        cardEl.classList.add('animate-pile-land');
      }
      spawnFeltImpactRing(slotEl, accentColor);
    }
    soundFX.cardPlay();
  };

  setTimeout(reveal, duration + 140);
  return reveal;
}

/**
 * Creates a crisp ornate card back clone matching the deck piles.
 */
export function createBackCardClone(gameType) {
  const div = document.createElement('div');
  if (gameType === 'ek') {
    div.className = 'game-card ek-back card-size-pile flex items-center justify-center';
    div.innerHTML = `
      <div class="card-linen-grain"></div>
      <div class="ek-back-frame">
        <span class="ek-back-wordmark">Exploding<br />Kittens</span>
        <svg viewBox="0 0 36 22" class="w-6 h-4 mt-0.5 opacity-90" fill="#F7C95C" aria-hidden="true">
          <path d="M4 18c0-6 5-10 14-10s14 4 14 10H4z"></path>
          <path d="M9 11L7 3l7 5zM27 11l2-8-7 5z"></path>
        </svg>
      </div>
    `;
  } else if (gameType === 'unm') {
    div.className = 'game-card unm-back card-size-pile flex items-center justify-center';
    div.innerHTML = `
      <div class="card-linen-grain"></div>
      <div class="unm-back-frame">
        <div class="unm-back-oval"><span class="unm-back-logo">NO<br/>MERCY</span></div>
      </div>
    `;
  } else if (gameType === 'll') {
    div.className = 'game-card ll-back card-size-pile flex items-center justify-center';
    div.innerHTML = `
      <div class="card-linen-grain"></div>
      <div class="ll-back-frame">
        <span class="ll-wax-seal">♥</span>
      </div>
    `;
  } else {
    div.className = 'game-card uno-back card-size-pile flex items-center justify-center';
    div.innerHTML = `
      <div class="card-linen-grain"></div>
      <div class="uno-back-frame">
        <div class="uno-back-oval"><span class="uno-back-logo text-lg sm:text-xl">UNO</span></div>
      </div>
    `;
  }
  return div;
}

/**
 * True 3D card flight animation using Web Animations API with parabolic lift,
 * optional mid-air Y-axis flip, landing rotation, and synchronized ground shadow.
 */
export function animateCardFlight({
  fromEl,
  toEl,
  frontEl = null,
  backEl = null,
  cardEl = null,
  flip = false,
  startFaceDown = false,
  duration = 430,
  arcHeight = 56,
  startRot = 0,
  endRot = 0,
  startScale = 1,
  endScale = 1,
  onArrive = null
}) {
  const layer = document.getElementById('flying-cards-layer');
  const faceNode = frontEl || cardEl;
  let called = false;
  const finishOnce = () => {
    if (called) return;
    called = true;
    if (onArrive) onArrive();
  };

  if (!layer || !fromEl || !toEl || !faceNode) {
    finishOnce();
    return;
  }

  const fromRect = fromEl.getBoundingClientRect();
  const toRect = toEl.getBoundingClientRect();

  if (!fromRect.width || !toRect.width) {
    finishOnce();
    return;
  }

  const cardW = Math.max(76, Math.min(112, toRect.width >= 90 ? toRect.width : fromRect.width));
  const cardH = Math.round(cardW * 1.44);
  const startX = fromRect.left + fromRect.width / 2 - cardW / 2;
  const startY = fromRect.top + fromRect.height / 2 - cardH / 2;
  const dx = (toRect.left + toRect.width / 2) - (fromRect.left + fromRect.width / 2);
  const dy = (toRect.top + toRect.height / 2) - (fromRect.top + fromRect.height / 2);

  if (visualFX.reduced3D || typeof Element.prototype.animate !== 'function') {
    const flatEl = (startFaceDown && !flip && backEl) ? backEl : faceNode;
    flatEl.classList.add('flying-card-actor');
    flatEl.style.left = `${startX}px`;
    flatEl.style.top = `${startY}px`;
    flatEl.style.width = `${cardW}px`;
    flatEl.style.height = `${cardH}px`;
    flatEl.style.opacity = '1';
    layer.appendChild(flatEl);

    const flatDur = 160;
    flatEl.getBoundingClientRect();
    requestAnimationFrame(() => {
      flatEl.style.transition = `transform ${flatDur}ms ease-out, opacity ${flatDur}ms ease-out`;
      flatEl.style.transform = `translate3d(${dx}px, ${dy}px, 0px) scale(${endScale}) rotate(${endRot}deg)`;
      flatEl.style.opacity = '0.6';
    });
    setTimeout(() => {
      flatEl.remove();
      finishOnce();
    }, flatDur + 20);
    return;
  }

  const shadow = document.createElement('div');
  shadow.className = 'flying-card-shadow';
  shadow.style.left = `${startX}px`;
  shadow.style.top = `${startY}px`;
  shadow.style.width = `${cardW}px`;
  shadow.style.height = `${cardH}px`;
  layer.appendChild(shadow);

  const root = document.createElement('div');
  root.className = 'flying-card-3d-root';
  root.style.left = `${startX}px`;
  root.style.top = `${startY}px`;
  root.style.width = `${cardW}px`;
  root.style.height = `${cardH}px`;

  const frontFace = document.createElement('div');
  frontFace.className = 'flying-card-face';
  frontFace.appendChild(faceNode);
  root.appendChild(frontFace);

  if (backEl) {
    const backFace = document.createElement('div');
    backFace.className = 'flying-card-face flying-card-face-back';
    backFace.appendChild(backEl);
    root.appendChild(backFace);
  }
  layer.appendChild(root);

  const hasBack = Boolean(backEl);
  const startYRot = startFaceDown && hasBack ? 180 : 0;
  const endYRot = flip ? (startYRot === 180 ? 0 : 180) : startYRot;
  const midYRot = (startYRot + endYRot) / 2;
  const midRot = (startRot + endRot) / 2 + (dx >= 0 ? 7 : -7);

  if (flip && startFaceDown) {
    setTimeout(() => soundFX.cardFlip(), Math.round(duration * 0.34));
  }

  const cardFrames = [
    { offset: 0, transform: `translate3d(0px, 0px, 0px) scale(${startScale}) rotateZ(${startRot}deg) rotateY(${startYRot}deg) rotateX(0deg)`, opacity: 1 },
    { offset: 0.24, transform: `translate3d(${(dx * 0.24).toFixed(1)}px, ${(dy * 0.22 - arcHeight * 0.72).toFixed(1)}px, 60px) scale(${(startScale + 0.08).toFixed(2)}) rotateZ(${(startRot + (midRot - startRot) * 0.5).toFixed(1)}deg) rotateY(${(startYRot + (midYRot - startYRot) * 0.45).toFixed(1)}deg) rotateX(12deg)`, opacity: 1 },
    { offset: 0.52, transform: `translate3d(${(dx * 0.52).toFixed(1)}px, ${(dy * 0.5 - arcHeight).toFixed(1)}px, 90px) scale(${Math.max(startScale, endScale) + 0.14}) rotateZ(${midRot.toFixed(1)}deg) rotateY(${midYRot.toFixed(1)}deg) rotateX(8deg)`, opacity: 1 },
    { offset: 0.82, transform: `translate3d(${(dx * 0.84).toFixed(1)}px, ${(dy * 0.84 - arcHeight * 0.26).toFixed(1)}px, 24px) scale(${(endScale + 0.05).toFixed(2)}) rotateZ(${(endRot + (midRot - endRot) * 0.2).toFixed(1)}deg) rotateY(${endYRot}deg) rotateX(-5deg)`, opacity: 1 },
    { offset: 1, transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0px) scale(${endScale}) rotateZ(${endRot}deg) rotateY(${endYRot}deg) rotateX(0deg)`, opacity: 1 }
  ];

  const shadowFrames = [
    { offset: 0, transform: `translate3d(4px, 6px, 0px) scale(${startScale * 0.96}) rotate(${startRot}deg)`, opacity: 0.42 },
    { offset: 0.52, transform: `translate3d(${(dx * 0.52 + 16).toFixed(1)}px, ${(dy * 0.5 + 28).toFixed(1)}px, 0px) scale(${Math.max(startScale, endScale) * 1.12}) rotate(${midRot.toFixed(1)}deg)`, opacity: 0.26 },
    { offset: 1, transform: `translate3d(${(dx + 2).toFixed(1)}px, ${(dy + 4).toFixed(1)}px, 0px) scale(${endScale}) rotate(${endRot}deg)`, opacity: 0.4 }
  ];

  const timing = { duration, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' };
  const anim = root.animate(cardFrames, timing);
  shadow.animate(shadowFrames, timing);

  const cleanup = () => {
    root.remove();
    shadow.remove();
    finishOnce();
  };

  anim.onfinish = cleanup;
  setTimeout(cleanup, duration + 90);
}
