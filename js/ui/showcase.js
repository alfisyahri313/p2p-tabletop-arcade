/**
 * Game Shelf cards, warm parchment Rules tab viewer, and quick-launch triggers.
 */
import { getActiveParticipants, netState } from '../core/network.js';
import { closeParchmentHub, openParchmentHub, setFeaturedGame } from './lobby.js';

export const SHOWCASE_GAME_INFO = {
  ek: {
    title: 'Exploding Kittens',
    badge: 'Playable Now · 2–4 Players',
    playable: true,
    html: `
      <p><strong>Goal:</strong> Be the last player standing! Avoid drawing an <em>Exploding Kitten</em>—or survive it with a <em>Defuse</em> card.</p>
      <div class="parch-subcard p-3 space-y-1">
        <div class="font-display font-bold text-[#7c3f14] text-xs uppercase tracking-wider">Turn Structure</div>
        <p class="text-xs text-[#4a2511]">Play as many Action cards or Cat Combos as you want, then <strong>draw 1 card</strong> from the stack to end your turn.</p>
      </div>
      <div class="space-y-1.5 text-xs text-[#4a2511]">
        <div><strong class="text-[#14745e]">Defuse:</strong> Automatically saves you from an Exploding Kitten and lets you secretly re-hide it anywhere in the deck.</div>
        <div><strong class="text-[#a5241d]">Nope! (Live 4s Interrupt):</strong> Slam the crimson dome button at <em>any time</em>—even on a rival's turn—to cancel an Action card or Cat Combo.</div>
        <div><strong class="text-[#b46d12]">Attack / Skip:</strong> End your turn without drawing. Attack forces the next player to take +2 stacked turns!</div>
        <div><strong class="text-[#6d46a8]">See Future / Shuffle / Favor:</strong> Peek at the top 3 cards, riffle the deck, or request 1 card from a rival.</div>
        <div><strong class="text-[#8a5710]">Cat Combos:</strong> Select 2 matching Cat cards to steal 1 random card, or 3 matching Cat cards to demand a specific card type.</div>
      </div>
    `
  },
  uno: {
    title: 'UNO Classic (House Rules)',
    badge: 'Playable Now · +2 / +4 Stacking',
    playable: true,
    html: `
      <p><strong>Goal:</strong> Empty your hand first and score points from opponents' leftover cards.</p>
      <div class="parch-subcard p-3 space-y-1.5 border-[#b96245]">
        <div class="font-display font-bold text-[#a5241d] text-xs uppercase tracking-wider">House Rules: Penalty Stacking</div>
        <p class="text-xs text-[#4a2511]">Draw penalties pass down the table instead of forcing an immediate draw:</p>
        <ul class="list-disc list-inside text-xs space-y-1 text-[#57341b]">
          <li>On an active <strong>+2</strong>, stack <strong>any +2</strong> or escalate with a <strong>Wild +4</strong>.</li>
          <li>On an active <strong>Wild +4</strong>, only another <strong>Wild +4</strong> can stack.</li>
          <li>If you cannot stack, tap <strong>Accept &amp; Draw</strong> to take the whole accumulated stack!</li>
        </ul>
      </div>
      <div class="space-y-1.5 text-xs text-[#4a2511]">
        <div><strong class="text-[#a5241d]">UNO! Bell:</strong> When you drop to 1 card, hit the round crimson <em>UNO!</em> button before rivals catch you (+2 penalty).</div>
        <div><strong class="text-[#14745e]">Skip / Reverse:</strong> Skip the next player or reverse turn direction around the table.</div>
      </div>
    `
  },
  coup: {
    title: 'Coup: Bluff & Influence',
    badge: 'Coming Soon · 2–4 Players',
    playable: false,
    html: `
      <p><strong>Planned Tabletop Mechanics:</strong> Each player holds 2 face-down Influence cards (Duke, Assassin, Captain, Ambassador, Contessa).</p>
      <p class="text-xs text-[#724b2e]">Claim any character ability—even if you are bluffing! Rivals can challenge you in real time over the same connected party room.</p>
    `
  },
  loveletter: {
    title: 'Love Letter: Royal Court',
    badge: 'Coming Soon · 2–4 Players',
    playable: false,
    html: `
      <p><strong>Planned Tabletop Mechanics:</strong> Fast 5-minute deduction rounds with a 16-card royal deck.</p>
      <p class="text-xs text-[#724b2e]">Hold 1 secret card, draw 1 on your turn, and play 1 to deduce opponents' hands with Guards, Priests, Barons, and the Princess.</p>
    `
  },
  ludo: {
    title: 'Ludo Arena Board',
    badge: 'Coming Soon · 2–4 Players',
    playable: false,
    html: `
      <p><strong>Planned Tabletop Mechanics:</strong> Classic 4-corner dice race with animated wooden token hops.</p>
      <p class="text-xs text-[#724b2e]">Roll a 6 to leave base, rest on safe star tiles, and knock rival pawns back to the yard.</p>
    `
  }
};

export function initShowcaseUI({ getSanitizedName, onLaunchGame }) {
  let activeRulesKey = 'ek';

  const launchGameFromShelf = (gameKey) => {
    setFeaturedGame(gameKey);
    if (netState.mode === 'host') {
      const participants = getActiveParticipants();
      if (participants.length >= 2) {
        closeParchmentHub();
        onLaunchGame(gameKey, participants);
        return;
      }
      openParchmentHub('party');
      return;
    }
    netState.mode = 'solo';
    netState.localPlayerId = 'p1';
    netState.localName = getSanitizedName('You');
    closeParchmentHub();
    onLaunchGame(gameKey, getActiveParticipants());
  };

  const renderHubRules = (key) => {
    const info = SHOWCASE_GAME_INFO[key];
    if (!info) return;
    activeRulesKey = key;

    document.querySelectorAll('[data-rules-pick]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.rulesPick === key);
    });

    const badge = document.getElementById('hub-rules-badge');
    const title = document.getElementById('hub-rules-title');
    const body = document.getElementById('hub-rules-body');
    const playBtn = document.getElementById('btn-hub-rules-play');
    if (badge) {
      badge.textContent = info.badge;
      badge.className = info.playable
        ? 'inline-block px-2.5 py-0.5 rounded-full bg-[#e0f2ec] border border-[#14745e]/40 text-[#0e5242] text-[10px] font-extrabold uppercase'
        : 'inline-block px-2.5 py-0.5 rounded-full bg-[#fff1cc] border border-[#b57a17]/40 text-[#7c4d08] text-[10px] font-extrabold uppercase';
    }
    if (title) title.textContent = info.title;
    if (body) body.innerHTML = info.html;
    if (playBtn) {
      playBtn.classList.toggle('hidden', !info.playable);
      playBtn.textContent = `▶ Play ${info.title.replace(/\s*\(.*\)$/, '')}`;
    }
  };

  // Initialize default Rules tab content
  renderHubRules('ek');

  document.querySelectorAll('[data-rules-pick]').forEach((btn) => {
    btn.addEventListener('click', () => renderHubRules(btn.dataset.rulesPick));
  });

  const hubPlayBtn = document.getElementById('btn-hub-rules-play');
  if (hubPlayBtn) {
    hubPlayBtn.addEventListener('click', () => launchGameFromShelf(activeRulesKey));
  }

  // Shelf card clicks: playable games launch, coming-soon cards open Rules tab
  document.querySelectorAll('[data-showcase-solo]').forEach((card) => {
    card.addEventListener('click', () => launchGameFromShelf(card.dataset.showcaseSolo));
  });

  document.querySelectorAll('[data-showcase-rules]').forEach((el) => {
    el.addEventListener('click', () => {
      const key = el.dataset.showcaseRules;
      renderHubRules(key);
      openParchmentHub('rules');
    });
  });

  // Standalone legacy rules modal listeners preserved
  const closeRulesBtn = document.getElementById('btn-close-rules-modal');
  if (closeRulesBtn) {
    closeRulesBtn.addEventListener('click', () => {
      document.getElementById('showcase-rules-modal').classList.add('hidden');
    });
  }
  const quickPlayBtn = document.getElementById('btn-rules-quick-play');
  if (quickPlayBtn) {
    quickPlayBtn.addEventListener('click', () => {
      document.getElementById('showcase-rules-modal').classList.add('hidden');
      launchGameFromShelf(activeRulesKey);
    });
  }
}
