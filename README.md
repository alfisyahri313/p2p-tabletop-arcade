# P2P Tabletop Arcade

Serverless WebRTC peer-to-peer tabletop card arcade playable right in the browser — no backend or build step required.

**Live Demo:** https://alfisyahri313.github.io/p2p-tabletop-arcade/

## Games Included
- **Exploding Kittens** — Draw cards without exploding, Defuse kittens, See the Future (3D card flips), Attack stacking, Cat pair steals, and live NOPE! interrupts.
- **UNO Classic** — Full 108-card deck with House Rules `+2` / `+4` penalty stacking, Skip, Reverse, animated direction orbit ring, active-color ambient felt glow, and live UNO call/catch penalties.
- **Solo vs Bots** — Instantly test both games without setting up a room.

## Visual & Tabletop Features
- Layered overhead spotlight felt tables (`Exploding Kittens` crimson & `UNO` emerald) with stitched play mats.
- Tactile laminated 3D cardstock cards with linen texture, pointer-driven tilt + specular glare (desktop), corner badges, and underlined `6` / `9` numerals.
- Physical stacked draw decks whose thickness shrinks as cards are drawn, plus split-and-riffle shuffle animations.
- Messy layered discard piles with deterministic scatter angles, 3D mid-air flip flights, ground shadows, and a `3D On / 2D Flat` toggle.
- Synthesized paper-on-felt Web Audio sound effects (snap, slide, flip, riffle shuffle, rumble).

## How to Play Multiplayer (2–4 Players)
1. **Host:** Enter your name and click **Host Arcade Room** (1-tap Google Sign-In) to get a 6-character **Room Code** (e.g., `K7M-9P2`), a **1-Click Invite Link**, and a scannable **QR Code**.
2. **Guests:** Scan the QR code, open the invite link (`?room=CODE`), or enter the 6-character Room Code and tap **Join Party Room** — connects reliably over **Firebase Firestore real-time sync** across Wi-Fi, 4G, and 5G (no NAT/ICE timeouts).
3. **Play:** Launch Exploding Kittens or UNO Classic in the same persistent room. An offline **Manual WebRTC Fallback** is also available for direct copy-paste SDP connections.

## Project Structure
```text
├── index.html                      # Semantic views, modals, and module entry point
├── css/
│   └── styles.css                  # Felt tables, 3D cards, decks, discard stacks, animations
├── js/
│   ├── main.js                     # Entry point wiring modules and callbacks
│   ├── core/
│   │   ├── utils.js                # Shuffle, toasts, clipboard, signaling codecs
│   │   ├── audio.js                # Web Audio noise-burst tabletop SFX synthesizer
│   │   ├── fx.js                   # 3D tilt, fan layout, decks, discard sync, flight engine
│   │   └── network.js              # Serverless WebRTC star-topology manager
│   ├── games/
│   │   ├── exploding-kittens.js    # Exploding Kittens engine + 3D UI
│   │   └── uno.js                  # UNO Classic (House Rules) engine + 3D UI
│   └── ui/
│       ├── lobby.js                # Persistent room roster & hub transitions
│       └── showcase.js             # Showcase cards, rules modal, solo quick launch
└── .nojekyll
```

## Local Development
Because this app uses native ES modules, serve it over HTTP rather than opening `index.html` directly via `file://`:

```bash
python3 -m http.server 8080
```

Then open `http://localhost:8080/`.

## Roadmap (Coming Soon)
- Coup
- Love Letter
- Ludo
