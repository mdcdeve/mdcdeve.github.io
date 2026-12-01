# SkyTower Architect — Modular GitHub Source + 8 Fast Food Eateries

Clean, compartmentalized multi-file structure ready for `https://github.com/mdcdeve/mdcdeve.github.io` (inside `skytower/`):

## File Map (Easy Editing)
- `skytower.html` — Lightweight HTML shell & HUD markup
- `css/styles.css` — Glass HUD styles, buttons, and animations
- `js/01_config.js` — Grid dimensions, `ROOM_DEFS`, `FAST_FOOD_VARIANTS` (8 sequential eateries), `TRANSIT_DEFS`, `STAR_TIERS`
- `js/02_assets.js` — Sprite atlas & `AssetManager` (loads live from `mdcdeve.github.io/skytower/assets/`)
- `js/03_audio.js` — 90s Web Audio SFX synthesizer, GitHub `.wav` loader, and Smooth Jazz BGM sequencer
- `js/04_transit_pathfinding.js` — `ElevatorCar`, `ElevatorShaft`, and Dijkstra `PathfindingGraph`
- `js/05_simulation.js` — `SimulationEngine` (15 Hz tick, economy, loans, agents, events, JSON save/load)
- `js/06_renderer.js` — `TowerRenderer` (60 FPS Canvas, Day/Night skyline, room/deluxe/fast-food art, directional agents, radar)
- `js/07_ui.js` — `UIController` (toolbar, inspector, analytics, finance chart, soundboard, modals)
- `js/08_main.js` — Game loop bootstrap
- `assets/fastfood_sheet.png` (+ `assets/fastfood/01..08_*.png`) — 8 sequential Fast Food pixel-art eateries
- `assets/atlas.json` — Updated sprite atlas
