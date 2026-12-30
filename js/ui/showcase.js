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
  unonomercy: {
    title: "UNO Show 'Em No Mercy",
    badge: 'Playable Now · +10 Stacks & 25-KO',
    playable: true,
    html: `
      <p><strong>Goal:</strong> Empty your hand first—or survive as the last player standing under the ruthless <strong>25-Card Mercy Rule</strong>!</p>
      <div class="parch-subcard p-3 space-y-1 border-[#b96245]">
        <div class="font-display font-bold text-[#a5241d] text-xs uppercase tracking-wider">Brutal House Rules</div>
        <ul class="list-disc list-inside text-xs space-y-1 text-[#57341b]">
          <li><strong>Escalating Stacking:</strong> Stack equal or higher Draw cards (+2, +4, +6, Wild +10) to pass the doom down the table.</li>
          <li><strong>Mercy KO:</strong> Hit <strong>25 or more cards</strong> in hand and you are knocked out immediately!</li>
          <li><strong>0 &amp; 7 Swaps:</strong> Playing a <strong>0</strong> rotates all hands in turn direction; playing a <strong>7</strong> swaps hands with a rival.</li>
          <li><strong>Special Action Cards:</strong> <em>Skip Everyone</em>, <em>Discard All</em> (color flush), <em>Wild Reverse +4</em>, and <em>Wild Color Roulette</em>!</li>
        </ul>
      </div>
    `
  },
  coup: {
    title: 'Coup: Bluff & Influence',
    badge: 'Playable Now · 2–4 Players',
    playable: true,
    html: `
      <p><strong>Goal:</strong> Be the last noble with at least 1 face-down Influence card left.</p>
      <div class="parch-subcard p-3 space-y-1">
        <div class="font-display font-bold text-[#7c3f14] text-xs uppercase tracking-wider">Bluffing &amp; Challenges</div>
        <p class="text-xs text-[#4a2511]">Claim any character ability—even if you don't hold that card! Rivals get a live <strong>7-second window</strong> to Challenge your claim or Block with a counter-role.</p>
      </div>
      <div class="space-y-1.5 text-xs text-[#4a2511]">
        <div><strong class="text-[#8a5710]">Duke (Tax):</strong> Take +3 coins; blocks Foreign Aid.</div>
        <div><strong class="text-[#a5241d]">Assassin:</strong> Pay 3 coins to eliminate an opponent's influence (blocked by Contessa).</div>
        <div><strong class="text-[#1d57c2]">Captain (Steal):</strong> Take 2 coins from a rival (blocked by Captain/Ambassador).</div>
        <div><strong class="text-[#14745e]">Ambassador (Exchange):</strong> Draw 2 court cards and pick which influence to keep.</div>
        <div><strong class="text-[#6b1510]">Coup (7 coins):</strong> Unblockable strike. Mandatory when holding 10+ coins!</div>
      </div>
    `
  },
  loveletter: {
    title: 'Love Letter: Royal Court',
    badge: 'Playable Now · 2–4 Players',
    playable: true,
    html: `
      <p><strong>Goal:</strong> Collect Wax Seals by knocking out rivals or holding the highest-value card when the 16-card deck runs out (first to <strong>5</strong> in 2P, <strong>4</strong> in 3–4P).</p>
      <div class="space-y-1 text-xs text-[#4a2511]">
        <div><strong>1 · Guard (×5):</strong> Guess a rival's non-Guard card to knock them out.</div>
        <div><strong>2 · Priest (×2):</strong> Secretly peek at a rival's card.</div>
        <div><strong>3 · Baron (×2):</strong> Compare hands; lower card is eliminated!</div>
        <div><strong>4 · Handmaid (×2):</strong> Immune to rivals until your next turn.</div>
        <div><strong>5 · Prince (×2):</strong> Force any player (even yourself) to discard &amp; redraw.</div>
        <div><strong>6 · King (×1):</strong> Swap hands with another player.</div>
        <div><strong>7 · Countess (×1):</strong> Must be played if held with King or Prince.</div>
        <div><strong>8 · Princess (×1):</strong> Highest card—but if discarded, you lose the round!</div>
      </div>
    `
  },
  ludo: {
    title: 'Ludo Arena Board',
    badge: 'Playable Now · 2–4 Players',
    playable: true,
    html: `
      <p><strong>Goal:</strong> Race all <strong>4 wooden pawns</strong> from your yard around the 52-tile track and into the center finish pinwheel first!</p>
      <div class="space-y-1.5 text-xs text-[#4a2511]">
        <div><strong class="text-[#14745e]">Rolling a 6:</strong> Needed to leave the corner yard; also grants a bonus roll (but rolling three 6s in a row forfeits your turn).</div>
        <div><strong class="text-[#b46d12]">Safe Stars (★):</strong> Pawns resting on star tiles or their own colored lane cannot be captured.</div>
        <div><strong class="text-[#a5241d]">Captures &amp; Bonus Rolls:</strong> Landing on a lone rival sends them back to the yard and earns you another roll.</div>
        <div><strong class="text-[#1d57c2]">Exact Finish:</strong> You must roll the exact number needed to enter the center triangle.</div>
      </div>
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
