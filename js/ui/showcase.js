/**
 * Home showcase game cards, rules preview modal, and solo quick-launch triggers.
 */
import { getActiveParticipants, netState } from '../core/network.js';

export const SHOWCASE_GAME_INFO = {
  ek: {
    title: '💣 Exploding Kittens',
    badge: 'Playable Now • 2–4 Players',
    playable: true,
    html: `
      <p><strong class="text-white">Goal:</strong> Be the last player standing! Avoid drawing an <em>Exploding Kitten</em>—or survive it with a <em>Defuse</em> card.</p>
      <div class="bg-slate-950 border border-slate-800 rounded-xl p-3 space-y-1.5">
        <div class="font-bold text-amber-300 text-xs uppercase">Turn Structure</div>
        <p class="text-xs">Play as many Action cards or Cat Combos as you want, then <strong>Draw 1 card</strong> from the Draw Pile to end your turn.</p>
      </div>
      <div class="space-y-1.5 text-xs">
        <div><strong class="text-emerald-300">🔧 Defuse:</strong> Automatically saves you from an Exploding Kitten and lets you secretly choose where to reinsert the bomb into the deck.</div>
        <div><strong class="text-rose-300">🛑 Nope! (Live 4s Interrupt):</strong> Play at <em>any time</em>—even on an opponent's turn—to cancel an Action card or Cat Combo.</div>
        <div><strong class="text-amber-300">⚔️ Attack / ⏭️ Skip:</strong> End your turn without drawing. Attack forces the next player to take +2 stacked turns!</div>
        <div><strong class="text-fuchsia-300">🔮 See the Future / 🔀 Shuffle / 🤝 Favor:</strong> Privately view the top 3 cards, shuffle the deck, or force an opponent to donate 1 card.</div>
        <div><strong class="text-yellow-300">🌮 Cat Combos:</strong> Select 2 matching Cat cards to steal 1 random card, or 3 matching Cat cards to demand a specific card type.</div>
      </div>
    `
  },
  uno: {
    title: '🃏 UNO Classic (House Rules)',
    badge: 'Playable Now • House Rules Stacking',
    playable: true,
    html: `
      <p><strong class="text-white">Goal:</strong> Be the first player to play all cards from your hand and score points from opponents' remaining cards.</p>
      <div class="bg-slate-950 border border-rose-500/40 rounded-xl p-3 space-y-1.5">
        <div class="font-bold text-rose-300 text-xs uppercase">⚡ House Rules: +2 &amp; +4 Penalty Stacking</div>
        <p class="text-xs">Draw penalties do <strong>not</strong> force an immediate draw! Instead, the penalty passes to the next player:</p>
        <ul class="list-disc list-inside text-xs space-y-1 text-slate-300">
          <li>On an active <strong class="text-amber-300">+2</strong>, you can stack <strong>any +2</strong> or escalate with a <strong>Wild +4</strong>.</li>
          <li>On an active <strong class="text-purple-300">Wild +4</strong>, you can stack another <strong>Wild +4</strong> (cannot downgrade to +2).</li>
          <li>If you cannot or choose not to stack, tap <strong>Accept &amp; Draw</strong> to take the entire accumulated stack!</li>
        </ul>
      </div>
      <div class="space-y-1.5 text-xs">
        <div><strong class="text-amber-300">🔥 Call UNO!:</strong> When you drop down to 1 card, hit <em>CALL UNO!</em> before another player catches you for a +2 card penalty.</div>
        <div><strong class="text-sky-300">⊘ Skip / ⇄ Reverse:</strong> Skip the next player or flip turn direction.</div>
      </div>
    `
  },
  coup: {
    title: '🎭 Coup: Bluff & Influence',
    badge: 'Upcoming Expansion • 2–4 Players',
    playable: false,
    html: `
      <p><strong class="text-white">Planned P2P Mechanics:</strong> Each player holds 2 face-down Influence cards (Duke, Assassin, Captain, Ambassador, Contessa).</p>
      <p class="text-xs text-slate-400">Claim any character ability—even if you don't hold that card! Opponents can call your bluff in real time over WebRTC, forcing the loser of the challenge to reveal an Influence card.</p>
    `
  },
  loveletter: {
    title: '💌 Love Letter: Royal Court',
    badge: 'Upcoming Expansion • 2–4 Players',
    playable: false,
    html: `
      <p><strong class="text-white">Planned P2P Mechanics:</strong> Fast 5-minute deduction rounds with a 16-card royal deck.</p>
      <p class="text-xs text-slate-400">Hold 1 secret card, draw 1 card on your turn, and play 1 to deduce opponents' hands using Guards, Priests, Barons, and the Princess.</p>
    `
  },
  ludo: {
    title: '🎲 Ludo Arena Board',
    badge: 'Upcoming Expansion • 2–4 Players',
    playable: false,
    html: `
      <p><strong class="text-white">Planned P2P Mechanics:</strong> Classic 4-corner board race with synchronized dice rolls and animated token hops.</p>
      <p class="text-xs text-slate-400">Roll a 6 to deploy tokens from your yard, land on safe star tiles, and send rivals back to base.</p>
    `
  }
};

export function initShowcaseUI({ getSanitizedName, onLaunchGame }) {
  let activeRulesModalGameKey = 'ek';

  const launchSoloFromShowcase = (gameKey) => {
    netState.mode = 'solo';
    netState.localPlayerId = 'p1';
    netState.localName = getSanitizedName('You');
    const participants = getActiveParticipants();
    onLaunchGame(gameKey, participants);
  };

  document.querySelectorAll('[data-showcase-rules]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.showcaseRules;
      const info = SHOWCASE_GAME_INFO[key];
      if (!info) return;
      activeRulesModalGameKey = key;

      document.getElementById('rules-modal-title').textContent = info.title;
      document.getElementById('rules-modal-badge').textContent = info.badge;
      document.getElementById('rules-modal-badge').className = info.playable
        ? 'px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-[10px] font-black uppercase'
        : 'px-2.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 text-[10px] font-black uppercase';
      document.getElementById('rules-modal-body').innerHTML = info.html;

      const quickBtn = document.getElementById('btn-rules-quick-play');
      if (info.playable) {
        quickBtn.classList.remove('hidden');
        quickBtn.textContent = `▶ Play ${info.title.replace(/^[^\w]+/, '')} Solo vs Bots`;
      } else {
        quickBtn.classList.add('hidden');
      }

      document.getElementById('showcase-rules-modal').classList.remove('hidden');
    });
  });

  document.getElementById('btn-close-rules-modal').addEventListener('click', () => {
    document.getElementById('showcase-rules-modal').classList.add('hidden');
  });

  document.querySelectorAll('[data-showcase-solo]').forEach((btn) => {
    btn.addEventListener('click', () => {
      launchSoloFromShowcase(btn.dataset.showcaseSolo);
    });
  });

  document.getElementById('btn-rules-quick-play').addEventListener('click', () => {
    document.getElementById('showcase-rules-modal').classList.add('hidden');
    launchSoloFromShowcase(activeRulesModalGameKey);
  });
}
