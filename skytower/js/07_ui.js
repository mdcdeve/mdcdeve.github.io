'use strict';

// =========================================================================
  // 6. UI CONTROLLER (HUD, BUILD MENU, INSPECTOR, MODALS, INPUTS)
  // =========================================================================
  class UIController {
    constructor(sim, renderer, audio) {
      this.sim = sim;
      this.renderer = renderer;
      this.audio = audio;
      this.activeCategory = 'inspect';
      this.keysDown = new Set();
      this.panning = false;
      this.lastMouse = { x: 0, y: 0 };

      this.hudDom = {
        cash: document.getElementById('hud-cash'),
        net: document.getElementById('hud-netflow'),
        pop: document.getElementById('hud-pop'),
        agents: document.getElementById('hud-agents'),
        stars: document.getElementById('hud-stars'),
        tier: document.getElementById('hud-tier-label'),
        time: document.getElementById('hud-time'),
        day: document.getElementById('hud-daytype'),
        wIcon: document.getElementById('hud-weather-icon'),
        cal: document.getElementById('hud-calendar'),
        news: document.getElementById('news-ticker-text'),
        towerName: document.getElementById('hud-tower-name'),
        demWork: document.getElementById('dem-work'),
        demLive: document.getElementById('dem-live'),
        demFood: document.getElementById('dem-food'),
        demFun: document.getElementById('dem-fun')
      };
      this.newsTickCount = 0;
      this.selectedDifficulty = 'normal';
      this.selectedMap = 'downtown';
      this.bindDOM();
      this.initTitleScreen();
      this.renderBuildItems();
      this.updateHUD();

      this.sim.onNotify = (msg, level) => this.showToast(msg, level);
      this.sim.onStarChange = () => {
        this.renderBuildItems();
        this.updateHUD();
      };
      this.sim.onEventUpdate = (ev) => this.renderEventBanner(ev);
    }

    bindDOM() {
      const canvas = this.renderer.canvas;

      // Unlock Web Audio on first user gesture
      const unlockAudio = () => this.audio.init();
      window.addEventListener('pointerdown', unlockAudio, { once: true });
      window.addEventListener('keydown', unlockAudio, { once: true });

      // Click Clock to preview Dawn / Noon / Sunset / Night (requires Cheat Mode!)
      document.getElementById('btn-cycle-time').addEventListener('click', () => {
        if (!this.sim.cheatsEnabled) {
          this.showToast('🔒 Time-skip requires Cheat Mode (enable in ⚡ Events & Cheats).', 'warn');
          return;
        }
        this.audio.playClick();
        const stops = [
          { min: 6 * 60, label: 'Dawn (06:00)' },
          { min: 12 * 60, label: 'Midday (12:00)' },
          { min: 18 * 60 + 20, label: 'Sunset (18:20)' },
          { min: 22 * 60 + 30, label: 'Night (22:30)' }
        ];
        const next = stops.find(s => s.min > this.sim.timeMin + 20) || stops[0];
        this.sim.timeMin = next.min;
        this.updateHUD();
        this.showToast(`Time set to ${next.label}`, 'info');
      });

      // Speed controls
      document.querySelectorAll('.speed-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          this.sim.speed = Number(btn.dataset.speed);
          document.querySelectorAll('.speed-btn').forEach(b => b.classList.toggle('active', b === btn));
        });
      });

      // Overlay selector
      document.getElementById('overlay-select').addEventListener('change', (e) => {
        this.renderer.overlay = e.target.value;
      });

      // Graphics Mode toggle (GitHub Pages Live <-> Vector)
      document.getElementById('btn-gfx-mode').addEventListener('click', (e) => {
        const next = this.renderer.assets.mode === 'github' ? 'vector' : 'github';
        this.renderer.assets.loadMode(next);
        e.currentTarget.textContent = next === 'github' ? 'GitHub Art' : 'Vector';
        e.currentTarget.classList.toggle('active', next === 'github');
        const msg = next === 'github'
          ? `Loading live sprites from ${this.renderer.assets.githubBase}`
          : 'Clean Vector Blueprint mode enabled.';
        this.showToast(msg, 'info');
      });

      // Audio toggle
      document.getElementById('btn-audio').addEventListener('click', (e) => {
        this.audio.init();
        const muted = this.audio.toggleMute();
        e.currentTarget.textContent = muted ? '🔇' : '🔊';
      });
      document.getElementById('btn-sfx-board').addEventListener('click', () => {
        this.audio.init();
        this.audio.playClick();
        this.openSoundboardModal();
      });

      // Category Tabs
      document.querySelectorAll('.cat-tab').forEach(tab => {
        tab.addEventListener('click', () => {
          this.audio.playClick();
          this.activeCategory = tab.dataset.cat;
          document.querySelectorAll('.cat-tab').forEach(t => t.classList.toggle('active', t === tab));
          if (this.activeCategory === 'inspect') {
            this.setTool('inspect', null);
          } else if (this.activeCategory === 'demolish') {
            this.setTool('demolish', null);
          }
          this.renderBuildItems();
        });
      });

      // Camera Zoom & Jump Buttons
      document.getElementById('cam-zoom-in').addEventListener('click', () => this.adjustZoom(1.2));
      document.getElementById('cam-zoom-out').addEventListener('click', () => this.adjustZoom(0.83));
      document.querySelectorAll('.cam-jump').forEach(btn => {
        btn.addEventListener('click', () => {
          const target = btn.dataset.jump;
          if (target === 'lobby') this.renderer.camY = 2.5;
          else if (target === 'sky') this.renderer.camY = 14.5;
          else if (target === 'base') this.renderer.camY = -4.5;
          else if (target === 'top') {
            const maxF = Math.max(5, ...Array.from(this.sim.floorsBuilt));
            this.renderer.camY = floorToWorldIndex(maxF);
          }
        });
      });

      // Minimap toggle & click/drag navigation
      const toggleMini = () => {
        const p = document.getElementById('minimap-panel');
        const btn = document.getElementById('btn-minimap');
        p.classList.toggle('hidden');
        btn.classList.toggle('active', !p.classList.contains('hidden'));
      };
      document.getElementById('btn-minimap').addEventListener('click', toggleMini);
      document.getElementById('btn-toggle-minimap').addEventListener('click', toggleMini);
      const miniCanvas = document.getElementById('minimap-canvas');
      let miniDragging = false;
      const jumpFromMini = (e) => {
        const rect = miniCanvas.getBoundingClientRect();
        const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
        const totalFloors = CONFIG.MAX_FLOOR - CONFIG.MIN_FLOOR;
        this.renderer.camX = nx * CONFIG.GRID_WIDTH;
        this.renderer.camY = CONFIG.MIN_FLOOR + (1 - ny) * totalFloors;
        this.clampCamera();
      };
      miniCanvas.addEventListener('pointerdown', (e) => { miniDragging = true; jumpFromMini(e); });
      window.addEventListener('pointermove', (e) => { if (miniDragging) jumpFromMini(e); });
      window.addEventListener('pointerup', () => { miniDragging = false; });

      // Modals
      document.getElementById('btn-open-analytics').addEventListener('click', () => this.openAnalyticsModal());
      const demBtn = document.getElementById('btn-open-demand');
      if (demBtn) demBtn.addEventListener('click', () => this.openAnalyticsModal());
      document.getElementById('btn-open-finance').addEventListener('click', () => this.openFinanceModal());
      document.getElementById('btn-open-stars').addEventListener('click', () => this.openStarsModal());
      document.getElementById('btn-rename-tower').addEventListener('click', () => this.openBookmarksModal());
      document.getElementById('btn-bookmarks').addEventListener('click', () => this.openBookmarksModal());
      document.getElementById('btn-directory').addEventListener('click', () => this.openDirectoryModal(''));
      document.getElementById('btn-photo').addEventListener('click', () => this.openPhotoExportModal());
      document.getElementById('btn-achievements').addEventListener('click', () => this.openAchievementsModal());
      document.getElementById('btn-events').addEventListener('click', () => this.openEventsModal());
      document.getElementById('btn-undo-build').addEventListener('click', () => {
        const res = this.sim.undoLastBuild();
        this.showToast(res.ok ? res.msg : res.reason, res.ok ? 'info' : 'warn');
        this.updateHUD();
      });
      document.getElementById('btn-saveload').addEventListener('click', () => this.openSaveLoadModal());
      document.getElementById('btn-help').addEventListener('click', () => this.openHelpModal());
      document.getElementById('btn-close-modal').addEventListener('click', () => this.closeModal());
      document.getElementById('modal-backdrop').addEventListener('click', (e) => {
        if (e.target.id === 'modal-backdrop') this.closeModal();
      });
      document.getElementById('btn-close-inspector').addEventListener('click', () => {
        this.renderer.selectedEntity = null;
        document.getElementById('inspector-panel').classList.add('hidden');
      });

      // Canvas Mouse & Touch Controls (Unified Gesture State Machine: Tap vs Drag vs 2-Finger Pinch-Zoom!)
      canvas.addEventListener('contextmenu', e => e.preventDefault());
      canvas.addEventListener('wheel', (e) => {
        e.preventDefault();
        this.adjustZoom(e.deltaY < 0 ? 1.12 : 0.89);
      }, { passive: false });

      const activePointers = new Map(); // pointerId -> { x, y }
      let gestureMode = 'none'; // 'none' | 'pending_tap_or_pan' | 'panning' | 'pinching' | 'elevator_drag' | 'room_paint'
      let downPos = { x: 0, y: 0 };
      let downWorld = null;
      let pinchLastDist = null;
      let pinchLastMid = null;
      const DRAG_THRESHOLD_PX = 10;

      const getPinchMetrics = () => {
        const pts = Array.from(activePointers.values());
        if (pts.length < 2) return null;
        const dx = pts[0].x - pts[1].x;
        const dy = pts[0].y - pts[1].y;
        return {
          dist: Math.hypot(dx, dy),
          midX: (pts[0].x + pts[1].x) / 2,
          midY: (pts[0].y + pts[1].y) / 2
        };
      };

      canvas.addEventListener('pointerdown', (e) => {
        try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
        activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

        // Second finger landed -> immediately switch to 2-finger Pinch-Zoom + Pan (cancels tap/build!)
        if (activePointers.size >= 2) {
          gestureMode = 'pinching';
          this.renderer.elevatorDrag = null;
          this.roomPaint = null;
          this.rightClickPending = false;
          const pm = getPinchMetrics();
          pinchLastDist = pm ? pm.dist : null;
          pinchLastMid = pm ? { x: pm.midX, y: pm.midY } : null;
          canvas.classList.remove('dragging');
          return;
        }

        const rect = canvas.getBoundingClientRect();
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        const world = this.renderer.screenToWorld(sx, sy);
        this.renderer.hoverTile = { x: world.x, floor: world.floor };
        downPos = { x: e.clientX, y: e.clientY };
        downWorld = world;
        this.lastMouse = { x: e.clientX, y: e.clientY };

        // Middle button -> Pan; Right button -> Quick-click Escape or Drag Pan
        if (e.button === 1 || e.button === 2) {
          gestureMode = 'panning';
          this.rightClickPending = (e.button === 2);
          this.rightDownPos = { x: e.clientX, y: e.clientY };
          canvas.classList.add('dragging');
          return;
        }

        const { mode, itemId } = this.renderer.activeTool;
        if (mode === 'inspect') {
          // NEVER select on pointerdown! Wait to see if user drags (>10px) or taps!
          gestureMode = 'pending_tap_or_pan';
          return;
        }

        if (mode === 'demolish') {
          gestureMode = 'demolish_drag';
          const res = this.sim.demolishAt(world.x, world.floor);
          if (res.ok) this.showToast(res.msg, 'info');
          else this.showToast(res.reason, 'error');
          this.lastDemolishTile = `${world.x}_${world.floor}`;
          this.updateHUD();
          return;
        }

        if (mode === 'relocate') {
          const res = this.sim.relocateRoom(itemId, world.x, world.floor);
          if (!res.ok) this.showToast(res.reason, 'error');
          else {
            this.showToast(`📦 Relocated ${getRoomDisplayName(res.room)} to ${formatFloor(res.room.floor)} (-$5,000)!`, 'success');
            this.setTool('inspect', null);
            this.renderer.selectedEntity = { kind: 'room', id: res.room.id };
            this.renderInspector();
            this.updateHUD();
          }
          return;
        }

        if (mode === 'build') {
          if (ROOM_DEFS[itemId]) {
            const res = this.sim.placeRoomInternal(itemId, world.x, world.floor);
            if (!res.ok) this.showToast(res.reason, 'error');
            else {
              if (itemId === 'fastfood' && res.room) {
                this.showToast(`Opened ${getRoomDisplayIcon(res.room)} ${getRoomDisplayName(res.room)}!`, 'success');
                this.setTool('build', 'fastfood');
              }
              if (ROOM_DEFS[itemId].height === 1) {
                gestureMode = 'room_paint';
                this.roomPaint = { itemId, floor: world.floor, lastX: world.x };
              }
            }
            this.updateHUD();
          } else if (itemId === 'stairs' || itemId === 'escalator') {
            const res = this.sim.placeConnectorInternal(itemId, world.x, world.floor);
            if (!res.ok) this.showToast(res.reason, 'error');
            this.updateHUD();
          } else if (TRANSIT_DEFS[itemId]) {
            gestureMode = 'elevator_drag';
            this.renderer.elevatorDrag = { x: world.x, startFloor: world.floor, curFloor: world.floor };
          }
        }
      });

      window.addEventListener('pointermove', (e) => {
        if (activePointers.has(e.pointerId)) {
          activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        }

        // 2-Finger Pinch-to-Zoom & 2-Finger Pan
        if (gestureMode === 'pinching' && activePointers.size >= 2) {
          const pm = getPinchMetrics();
          if (pm && pinchLastDist && pinchLastDist > 10) {
            const scale = pm.dist / pinchLastDist;
            if (Math.abs(scale - 1) > 0.008) {
              this.adjustZoom(Math.max(0.85, Math.min(1.18, scale)));
            }
          }
          if (pm && pinchLastMid) {
            const dx = pm.midX - pinchLastMid.x;
            const dy = pm.midY - pinchLastMid.y;
            this.renderer.camX -= dx / (CONFIG.TILE_W * this.renderer.zoom);
            this.renderer.camY += dy / (CONFIG.FLOOR_H * this.renderer.zoom);
            this.clampCamera();
          }
          pinchLastDist = pm ? pm.dist : pinchLastDist;
          pinchLastMid = pm ? { x: pm.midX, y: pm.midY } : pinchLastMid;
          return;
        }

        const rect = canvas.getBoundingClientRect();
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        const world = this.renderer.screenToWorld(sx, sy);
        this.renderer.hoverTile = { x: world.x, floor: world.floor };

        // Promote pending tap into smooth camera pan once finger/mouse moves past 10px!
        if (gestureMode === 'pending_tap_or_pan' && activePointers.has(e.pointerId)) {
          const moved = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
          if (moved > DRAG_THRESHOLD_PX) {
            gestureMode = 'panning';
            this.lastMouse = { x: e.clientX, y: e.clientY };
            canvas.classList.add('dragging');
          }
          return;
        }

        if (gestureMode === 'panning' && activePointers.has(e.pointerId)) {
          const dx = e.clientX - this.lastMouse.x;
          const dy = e.clientY - this.lastMouse.y;
          this.lastMouse = { x: e.clientX, y: e.clientY };
          this.renderer.camX -= dx / (CONFIG.TILE_W * this.renderer.zoom);
          this.renderer.camY += dy / (CONFIG.FLOOR_H * this.renderer.zoom);
          this.clampCamera();
        } else if (gestureMode === 'demolish_drag' && activePointers.has(e.pointerId)) {
          const key = `${world.x}_${world.floor}`;
          if (key !== this.lastDemolishTile) {
            this.lastDemolishTile = key;
            const res = this.sim.demolishAt(world.x, world.floor);
            if (res.ok) this.updateHUD();
          }
        } else if (gestureMode === 'elevator_drag' && this.renderer.elevatorDrag) {
          this.renderer.elevatorDrag.curFloor = world.floor;
        } else if (gestureMode === 'room_paint' && this.roomPaint) {
          const def = ROOM_DEFS[this.roomPaint.itemId];
          if (Math.abs(world.x - this.roomPaint.lastX) >= def.width) {
            const stepX = this.roomPaint.lastX + Math.sign(world.x - this.roomPaint.lastX) * def.width;
            const res = this.sim.placeRoomInternal(this.roomPaint.itemId, stepX, this.roomPaint.floor);
            if (res.ok) {
              this.roomPaint.lastX = stepX;
              this.updateHUD();
            }
          }
        }
      });

      // Right-click on any open modal or inspector closes it immediately (just like Escape!)
      const handleGlobalRightClick = (e) => {
        e.preventDefault();
        this.exitAllModesAndMenus();
      };
      document.getElementById('modal-backdrop').addEventListener('contextmenu', handleGlobalRightClick);
      document.getElementById('inspector-panel').addEventListener('contextmenu', handleGlobalRightClick);

      const finishPointer = (e, cancelled = false) => {
        activePointers.delete(e.pointerId);

        if (gestureMode === 'pinching') {
          if (activePointers.size < 2) {
            pinchLastDist = null;
            pinchLastMid = null;
            if (activePointers.size === 0) gestureMode = 'none';
          }
          return;
        }

        if (!cancelled && gestureMode === 'pending_tap_or_pan' && downWorld) {
          // Clean tap/click (<10px movement) -> inspect entity (or close inspector if tapping empty sky)
          const hit = this.pickEntityAt(downWorld.tileX, downWorld.floor);
          if (hit) {
            this.renderer.selectedEntity = hit;
            this.renderInspector();
          } else {
            this.renderer.selectedEntity = null;
            document.getElementById('inspector-panel').classList.add('hidden');
          }
        }

        if (gestureMode === 'panning') {
          canvas.classList.remove('dragging');
          if (!cancelled && this.rightClickPending && this.rightDownPos) {
            const dist = Math.hypot(e.clientX - this.rightDownPos.x, e.clientY - this.rightDownPos.y);
            if (dist <= 8) this.exitAllModesAndMenus();
          }
          this.rightClickPending = false;
        }

        if (!cancelled && gestureMode === 'elevator_drag' && this.renderer.elevatorDrag) {
          const d = this.renderer.elevatorDrag;
          this.renderer.elevatorDrag = null;
          const itemId = this.renderer.activeTool.itemId;
          const res = this.sim.placeElevatorInternal(itemId, d.x, d.startFloor, d.curFloor);
          if (!res.ok) this.showToast(res.reason, 'error');
          this.updateHUD();
        }

        this.roomPaint = null;
        if (activePointers.size === 0) gestureMode = 'none';
      };

      window.addEventListener('pointerup', (e) => finishPointer(e, false));
      window.addEventListener('pointercancel', (e) => finishPointer(e, true));

      // Keyboard shortcuts
      window.addEventListener('keydown', (e) => {
        if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') return;
        this.keysDown.add(e.key.toLowerCase());
        if (e.key === ' ') {
          e.preventDefault();
          this.sim.speed = this.sim.speed === 0 ? 1 : 0;
          document.querySelectorAll('.speed-btn').forEach(b => b.classList.toggle('active', Number(b.dataset.speed) === this.sim.speed));
        } else if (e.key === 'Escape') {
          this.exitAllModesAndMenus();
        } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
          e.preventDefault();
          const res = this.sim.undoLastBuild();
          this.showToast(res.ok ? res.msg : res.reason, res.ok ? 'info' : 'warn');
          this.updateHUD();
        } else if (e.key === '1' || e.key === '2' || e.key === '3' || e.key === '4') {
          const sp = [0, 1, 2, 4][Number(e.key) - 1];
          this.sim.speed = sp;
          document.querySelectorAll('.speed-btn').forEach(b => b.classList.toggle('active', Number(b.dataset.speed) === sp));
        } else if (e.key.toLowerCase() === 'm') {
          document.getElementById('btn-minimap').click();
        } else if (e.key.toLowerCase() === 'h') {
          const sel = document.getElementById('overlay-select');
          const opts = ['none', 'eval', 'traffic', 'noise', 'service', 'food_reach', 'fun_reach', 'amenity_reach'];
          sel.value = opts[(opts.indexOf(sel.value) + 1) % opts.length];
          this.renderer.overlay = sel.value;
        }
      });
      window.addEventListener('keyup', (e) => this.keysDown.delete(e.key.toLowerCase()));
      window.addEventListener('resize', () => this.renderer.resize());
    }

    adjustZoom(factor) {
      this.renderer.zoom = Math.max(0.28, Math.min(2.2, this.renderer.zoom * factor));
      this.audio.setZoom(this.renderer.zoom);
    }

    clampCamera() {
      this.renderer.camX = Math.max(5, Math.min(CONFIG.GRID_WIDTH - 5, this.renderer.camX));
      this.renderer.camY = Math.max(CONFIG.MIN_FLOOR - 1, Math.min(CONFIG.MAX_FLOOR + 2, this.renderer.camY));
    }

    updateCameraKeyboard(dt) {
      const spd = 28 / this.renderer.zoom;
      const vSpd = 12 / this.renderer.zoom;
      if (this.keysDown.has('a') || this.keysDown.has('arrowleft')) this.renderer.camX -= spd * dt;
      if (this.keysDown.has('d') || this.keysDown.has('arrowright')) this.renderer.camX += spd * dt;
      if (this.keysDown.has('w') || this.keysDown.has('arrowup')) this.renderer.camY += vSpd * dt;
      if (this.keysDown.has('s') || this.keysDown.has('arrowdown')) this.renderer.camY -= vSpd * dt;
      this.clampCamera();
    }

    setTool(mode, itemId) {
      this.renderer.activeTool = { mode, itemId };
      const canvas = this.renderer.canvas;
      canvas.classList.toggle('tool-build', mode === 'build');
      canvas.classList.toggle('tool-demolish', mode === 'demolish');

      const hintBar = document.getElementById('tool-hint-bar');
      const hintTxt = document.getElementById('tool-hint-text');
      const costBadge = document.getElementById('tool-cost-badge');

      if (mode === 'build' && (ROOM_DEFS[itemId] || TRANSIT_DEFS[itemId])) {
        const def = ROOM_DEFS[itemId] || TRANSIT_DEFS[itemId];
        hintBar.classList.remove('hidden');
        hintBar.classList.add('flex');
        if (itemId === 'fastfood') {
          const nextV = FAST_FOOD_VARIANTS[this.sim.fastFoodSeq % FAST_FOOD_VARIANTS.length];
          hintTxt.textContent = `Fast Food (Next: ${nextV.icon} ${nextV.name}) — cycles through 8 unique eateries!`;
        } else {
          hintTxt.textContent = `${def.name}: ${def.desc}`;
        }
        costBadge.textContent = `$${def.cost.toLocaleString()}`;
      } else if (mode === 'relocate') {
        hintBar.classList.remove('hidden');
        hintBar.classList.add('flex');
        hintTxt.textContent = 'Relocate Mode: Click a valid floor spot to move this room (keeps Deluxe tier, name & citizens). Right-click/Esc to cancel.';
        costBadge.textContent = '$5,000';
      } else if (mode === 'demolish') {
        hintBar.classList.remove('hidden');
        hintBar.classList.add('flex');
        hintTxt.textContent = 'Demolish Mode: Click or drag across a floor to sweep-demolish rooms & transit (25% room refund).';
        costBadge.textContent = '';
      } else {
        hintBar.classList.add('hidden');
        hintBar.classList.remove('flex');
      }
    }

    renderBuildItems() {
      const row = document.getElementById('build-items-row');
      row.innerHTML = '';

      if (this.activeCategory === 'inspect') {
        row.innerHTML = '<div class="text-[11px] text-slate-300 px-2 py-1">Click any <b>Room</b>, <b>Elevator Shaft</b>, or <b>Person</b> to inspect &amp; configure. Drag canvas or use WASD to pan; scroll to zoom.</div>';
        return;
      }
      if (this.activeCategory === 'demolish') {
        row.innerHTML = '<div class="text-[11px] text-red-200 px-2 py-1">Click any structure on the grid to demolish it. Press <b>Esc</b> to return to Inspect mode.</div>';
        return;
      }

      const items = [];
      if (this.activeCategory === 'transit') {
        Object.values(TRANSIT_DEFS).forEach(d => items.push(d));
      } else {
        Object.values(ROOM_DEFS).filter(d => d.cat === this.activeCategory).forEach(d => items.push(d));
      }

      for (const item of items) {
        const unlocked = this.sim.isUnlocked(item.minStar);
        const btn = document.createElement('button');
        const isActive = this.renderer.activeTool.mode === 'build' && this.renderer.activeTool.itemId === item.id;
        btn.className = `btn-hud ${isActive ? 'active' : ''} flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-800/85 text-left whitespace-nowrap`;
        btn.disabled = !unlocked;
        btn.innerHTML = `
          <span class="text-base leading-none">${item.icon}</span>
          <div class="leading-tight">
            <div class="text-[11px] font-semibold text-white">${item.name}</div>
            <div class="mono text-[10px] ${unlocked ? 'text-emerald-300' : 'text-amber-300'}">${unlocked ? '$' + item.cost.toLocaleString() : '🔒 ' + item.minStar + '★'}</div>
          </div>
        `;
        btn.addEventListener('click', () => {
          this.setTool('build', item.id);
          this.renderBuildItems();
        });
        row.appendChild(btn);
      }

      // Add Lobby Height Upgrade button in Lobby tab
      if (this.activeCategory === 'lobby') {
        const upBtn = document.createElement('button');
        const nextH = this.sim.lobbyHeight + 1;
        const cost = nextH === 2 ? 150000 : 400000;
        upBtn.className = 'btn-hud flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-amber-500/15 border-amber-400/40 text-left whitespace-nowrap';
        const reqStar = nextH === 2 ? 2 : 4;
        const canUp = this.sim.lobbyHeight < 3 && this.sim.isUnlocked(reqStar);
        upBtn.disabled = !canUp;
        upBtn.innerHTML = `
          <span class="text-base">🏛️</span>
          <div class="leading-tight">
            <div class="text-[11px] font-semibold text-amber-200">${this.sim.lobbyHeight >= 3 ? 'Grand Lobby Max (3x)' : `Fancy ${nextH}-Story Lobby`}</div>
            <div class="mono text-[10px] text-amber-300">${this.sim.lobbyHeight >= 3 ? 'Prestige Max' : (canUp ? '$' + cost.toLocaleString() : '🔒 ' + reqStar + '★')}</div>
          </div>
        `;
        upBtn.addEventListener('click', () => {
          const res = this.sim.upgradeLobbyHeight();
          if (!res.ok) this.showToast(res.reason, 'error');
          this.renderBuildItems();
          this.updateHUD();
        });
        row.appendChild(upBtn);
      }
    }

    pickEntityAt(tileX, floor) {
      // 1. Check agents nearby
      for (const ag of this.sim.agents) {
        if (ag.state === 'inside_room' || ag.state === 'riding_elevator') continue;
        if (ag.floor === floor && Math.abs(ag.x - tileX) < 1.2) {
          return { kind: 'agent', id: ag.id };
        }
      }
      // 1b. Check Stairs & Escalators (selectable for upgrading to Escalator!)
      for (const c of this.sim.connectors) {
        const fMatch = floorToWorldIndex(floor) >= floorToWorldIndex(c.lowFloor) && floorToWorldIndex(floor) < floorToWorldIndex(c.highFloor);
        if (fMatch && tileX >= c.x - 0.5 && tileX <= c.x + c.width + 0.5) {
          return { kind: 'connector', id: c.id };
        }
      }
      // 2. Check elevators
      for (const el of this.sim.elevators) {
        const fMatch = floorToWorldIndex(floor) >= floorToWorldIndex(el.lowFloor) && floorToWorldIndex(floor) <= floorToWorldIndex(el.highFloor);
        if (fMatch && tileX >= el.x && tileX <= el.x + el.width) {
          return { kind: 'elevator', id: el.id };
        }
      }
      // 3. Check rooms
      for (const r of this.sim.rooms) {
        const h = r.type === 'lobby' ? this.sim.lobbyHeight : r.height;
        const fMatch = floorToWorldIndex(floor) >= floorToWorldIndex(r.floor) && floorToWorldIndex(floor) < floorToWorldIndex(r.floor) + h;
        if (fMatch && tileX >= r.x && tileX <= r.x + r.width) {
          return { kind: 'room', id: r.id };
        }
      }
      return null;
    }

    renderInspector() {
      const panel = document.getElementById('inspector-panel');
      const sel = this.renderer.selectedEntity;
      if (!sel) { panel.classList.add('hidden'); return; }

      const title = document.getElementById('insp-title');
      const sub = document.getElementById('insp-subtitle');
      const body = document.getElementById('insp-body');
      panel.classList.remove('hidden');

      if (sel.kind === 'room') {
        const r = this.sim.rooms.find(rm => rm.id === sel.id);
        if (!r) { panel.classList.add('hidden'); return; }
        const def = ROOM_DEFS[r.type];
        title.textContent = `${getRoomDisplayIcon(r)} ${getRoomDisplayName(r)}`;
        sub.textContent = `Floor ${formatFloor(r.floor)} • Width ${r.width} tiles • Open ${def.openH}:00–${def.closeH}:00`;

        const satColor = r.satisfaction >= 75 ? 'text-emerald-400' : (r.satisfaction >= 50 ? 'text-amber-400' : 'text-red-400');
        body.innerHTML = `
          <div class="grid grid-cols-2 gap-2">
            <div class="bg-slate-800/70 rounded-lg p-2">
              <div class="text-[10px] text-slate-400">Evaluation</div>
              <div class="mono text-sm font-bold ${satColor}">${r.satisfaction}%</div>
            </div>
            <div class="bg-slate-800/70 rounded-lg p-2">
              <div class="text-[10px] text-slate-400">Occupancy</div>
              <div class="mono text-sm font-bold text-white">${r.occupants} / ${def.maxOcc}</div>
            </div>
            <div class="bg-slate-800/70 rounded-lg p-2">
              <div class="text-[10px] text-slate-400">Noise / Tol.</div>
              <div class="mono text-xs font-bold ${r.noiseLevel > ((r.type==='condo'&&r.deluxe)?24:def.noiseTol) ? 'text-red-400' : 'text-sky-300'}">${r.noiseLevel} / ${(r.type==='condo'&&r.deluxe)?24:def.noiseTol} dB</div>
            </div>
            <div class="bg-slate-800/70 rounded-lg p-2">
              <div class="text-[10px] text-slate-400">Maintenance</div>
              <div class="mono text-xs font-bold text-rose-300">$${def.maint.toLocaleString()}/d</div>
            </div>
          </div>
          ${def.baseRent > 0 && !def.isOneTimeSale ? `
            <div class="bg-slate-800/70 rounded-lg p-2.5">
              <div class="flex justify-between items-center mb-1">
                <span class="text-slate-300 font-medium">Unit Price / Rent Rate</span>
                <span id="insp-rent-val" class="mono font-bold text-emerald-300">${Math.round(r.rentMult * 100)}% ($${Math.round(def.baseRent * r.rentMult).toLocaleString()})</span>
              </div>
              <input id="insp-rent-slider" type="range" min="60" max="150" step="5" value="${Math.round(r.rentMult * 100)}" class="w-full accent-sky-400">
            </div>
          ` : ''}
          <div class="flex items-center gap-1.5">
            <input id="insp-custom-name" type="text" maxlength="28" value="${(r.customName || '').replace(/"/g, '&quot;')}" placeholder="Custom room name..." class="flex-1 bg-slate-900 border border-slate-700 rounded-lg px-2 py-1 text-[11px] text-white focus:outline-none focus:border-sky-400">
            <button id="insp-save-name" class="px-2 py-1 rounded-lg bg-slate-700 hover:bg-slate-600 text-[10px] font-semibold text-white">Rename</button>
          </div>
          ${!r.deluxe && def.baseRent > 0 ? `<button id="insp-renovate" class="w-full py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/50 text-amber-200 font-semibold">★ Renovate to Deluxe (+25% Income • $${Math.round(def.cost * 0.45).toLocaleString()})</button>` : (r.deluxe ? `<div class="text-amber-300 font-semibold text-[11px]">★ Deluxe Tier Active (+25% Income, +8 Satisfaction)</div>` : '')}
          ${r.type !== 'lobby' && r.type !== 'skylobby' ? `<button id="insp-relocate" class="w-full py-1.5 rounded-lg bg-indigo-600/30 hover:bg-indigo-600/50 border border-indigo-400/40 text-indigo-200 font-semibold">📦 Relocate Room ($5,000)</button>` : ''}
          ${r.floor >= 2 && r.height === 1 ? `<button id="insp-clone-floor" class="w-full py-1.5 rounded-lg bg-sky-600/25 hover:bg-sky-600/40 border border-sky-400/40 text-sky-200 font-semibold">📋 Clone Entire ${formatFloor(r.floor)} Layout → ${formatFloor(r.floor + 1)}</button>` : ''}
          ${r.infested ? `<button id="insp-exterm" class="w-full py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-semibold">Exterminate Roaches ($5,000)</button>` : ''}
          ${r.trash > 0 ? `
            <div class="bg-slate-800/70 rounded-lg p-2">
              <div class="flex justify-between text-[10px] mb-1"><span class="text-slate-400">Trash Accumulation</span><span class="mono ${r.trash > 65 ? 'text-red-400' : 'text-slate-300'}">${r.trash}%</span></div>
              <div class="w-full h-1.5 bg-slate-900 rounded-full overflow-hidden"><div class="h-full ${r.trash > 65 ? 'bg-red-500' : 'bg-amber-400'}" style="width:${r.trash}%"></div></div>
            </div>
          ` : ''}
          <div class="grid grid-cols-3 gap-1.5 text-center">
            <div class="bg-slate-800/70 rounded-lg p-1.5"><div class="text-[9px] text-slate-400">Food Reach</div><div class="mono text-[11px] font-bold ${(r.foodReach??50)>=68?'text-emerald-400':((r.foodReach??50)>=35?'text-amber-300':'text-rose-400')}">${r.foodReach ?? 0}%</div></div>
            <div class="bg-slate-800/70 rounded-lg p-1.5"><div class="text-[9px] text-slate-400">Fun Reach</div><div class="mono text-[11px] font-bold ${(r.funReach??50)>=68?'text-emerald-400':((r.funReach??50)>=35?'text-amber-300':'text-rose-400')}">${r.funReach ?? 0}%</div></div>
            <div class="bg-slate-800/70 rounded-lg p-1.5"><div class="text-[9px] text-slate-400">Amenities</div><div class="mono text-[11px] font-bold ${(r.amenityReach??50)>=68?'text-emerald-400':((r.amenityReach??50)>=35?'text-amber-300':'text-rose-400')}">${r.amenityReach ?? 0}%</div></div>
          </div>
          ${r.vacant && r.leaseProgress < 100 && !r.sold ? `<div class="text-[11px] text-sky-300 bg-sky-500/10 rounded-lg px-2 py-1">🏷️ ${r.type === 'condo' ? 'Buyer Interest' : 'Lease Interest'}: <b>${r.leaseProgress || 0}%</b></div>` : ''}
          ${r.noiseSources && r.noiseSources.length ? `<div class="text-[11px] text-amber-300 bg-amber-500/10 rounded-lg px-2 py-1">🔊 Nearby Noise: ${r.noiseSources.join(', ')}</div>` : ''}
          ${r.missingAmenities && r.missingAmenities.length ? `<div class="text-[11px] text-rose-300 bg-rose-500/10 rounded-lg px-2 py-1">✕ Missing Amenities: ${r.missingAmenities.join(', ')}</div>` : ''}
          ${r.type === 'condo' ? `<div class="bg-slate-800/70 rounded-lg p-2 flex items-center justify-between text-[11px]"><span class="text-slate-300">Market Resale Value</span><span class="mono font-bold text-emerald-300">$${(r.marketValue || def.baseRent).toLocaleString()}</span></div>` : ''}
          ${r.type === 'condo' && r.vacant ? `<button id="insp-resell-condo" class="w-full py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold">🏠 Resell Vacant Condo ($${(r.marketValue || def.baseRent).toLocaleString()})</button>` : ''}
          ${r.vacant && r.type !== 'condo' ? `<div class="text-rose-300 font-semibold text-[11px]">📦 Vacant! Lower rent, reduce noise, or add amenities to attract tenants.</div>` : ''}
          ${r.dirty && !r.infested ? `<div class="text-amber-300 text-[11px]">🧹 Awaiting Housekeeping via Service Elevator.</div>` : ''}
        `;
        const slider = document.getElementById('insp-rent-slider');
        if (slider) {
          slider.addEventListener('input', (e) => {
            r.rentMult = Number(e.target.value) / 100;
            document.getElementById('insp-rent-val').textContent = `${e.target.value}% ($${Math.round(def.baseRent * r.rentMult).toLocaleString()})`;
          });
        }
        const saveNameBtn = document.getElementById('insp-save-name');
        if (saveNameBtn) {
          saveNameBtn.addEventListener('click', () => {
            const val = (document.getElementById('insp-custom-name').value || '').trim();
            r.customName = val;
            this.showToast(val ? `Renamed to "${val}"` : 'Reset to default name', 'info');
            this.renderInspector();
          });
        }
        const relocBtn = document.getElementById('insp-relocate');
        if (relocBtn) {
          relocBtn.addEventListener('click', () => {
            this.setTool('relocate', r.id);
            document.getElementById('inspector-panel').classList.add('hidden');
            this.showToast(`Click a valid spot to relocate ${getRoomDisplayName(r)} ($5,000).`, 'info');
          });
        }
        const cloneBtn = document.getElementById('insp-clone-floor');
        if (cloneBtn) {
          cloneBtn.addEventListener('click', () => {
            const res = this.sim.cloneFloorUp(r.floor);
            if (!res.ok) this.showToast(res.reason, 'error');
            this.updateHUD();
          });
        }
        const renBtn = document.getElementById('insp-renovate');
        if (renBtn) {
          renBtn.addEventListener('click', () => {
            const res = this.sim.renovateRoom(r);
            if (!res.ok) this.showToast(res.reason, 'error');
            else this.showToast(`${def.name} renovated to Deluxe Tier!`, 'success');
            this.renderInspector();
            this.updateHUD();
          });
        }
        const resellBtn = document.getElementById('insp-resell-condo');
        if (resellBtn) {
          resellBtn.addEventListener('click', () => {
            const res = this.sim.resellCondo(r);
            if (!res.ok) this.showToast(res.reason, 'error');
            else this.showToast(`Condo resold for $${res.val.toLocaleString()}!`, 'success');
            this.renderInspector();
            this.updateHUD();
          });
        }
        const exBtn = document.getElementById('insp-exterm');
        if (exBtn) {
          exBtn.addEventListener('click', () => {
            if (this.sim.cash < 5000) { this.showToast('Need $5,000', 'error'); return; }
            this.sim.cash -= 5000;
            r.infested = false;
            r.dirty = false;
            r.trash = 0;
            this.showToast('Room exterminated & reopened!', 'success');
            this.renderInspector();
          });
        }
      } else if (sel.kind === 'elevator') {
        const sh = this.sim.elevators.find(e => e.id === sel.id);
        if (!sh) { panel.classList.add('hidden'); return; }
        const def = TRANSIT_DEFS[sh.type];
        title.textContent = `${def.icon} ${def.name} #${sh.id}`;
        sub.textContent = `Span: ${formatFloor(sh.lowFloor)} – ${formatFloor(sh.highFloor)} • ${sh.cars.length}/${def.maxCars} Cars`;

        const floors = getFloorsBetween(sh.lowFloor, sh.highFloor).filter(f => sh.canServeFloor(f, this.sim.lobbyHeight)).reverse();
        const floorBtnsHtml = floors.map(f => {
          const active = sh.servedFloors.has(f);
          return `<button data-floor="${f}" class="el-floor-btn px-1.5 py-0.5 rounded text-[10px] mono font-bold ${active ? 'bg-sky-600 text-white' : 'bg-slate-800 text-slate-400'}">${formatFloor(f)}</button>`;
        }).join('');

        body.innerHTML = `
          <div class="grid grid-cols-2 gap-2">
            <div class="bg-slate-800/70 rounded-lg p-2">
              <div class="text-[10px] text-slate-400">Avg Wait / Queue</div>
              <div class="mono text-xs font-bold ${sh.avgWaitSec > 14 ? 'text-red-400' : 'text-emerald-300'}">${sh.avgWaitSec.toFixed(1)}s • ${Object.values(sh.waitQueues).reduce((a, q) => a + q.length, 0)} waiting</div>
            </div>
            <div class="bg-slate-800/70 rounded-lg p-2">
              <div class="text-[10px] text-slate-400">Served / Maint.</div>
              <div class="mono text-xs font-bold text-sky-300">${sh.totalServed} pax • $${(def.maint * sh.cars.length).toLocaleString()}/d</div>
            </div>
          </div>

          <div class="flex items-center gap-1.5">
            <button id="el-add-car" class="flex-1 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold disabled:opacity-40" ${sh.cars.length >= def.maxCars ? 'disabled' : ''}>+ Car ($${(def.carCost/1000).toFixed(0)}k)</button>
            <button id="el-rem-car" class="px-2 py-1.5 rounded-lg bg-rose-700/80 hover:bg-rose-600 text-white font-semibold disabled:opacity-40" ${sh.cars.length <= 1 ? 'disabled' : ''} title="Remove 1 Car (50% refund)">- Car</button>
            <button id="el-ext-up" class="px-2 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-semibold" title="Extend Shaft Up 1 Floor">+1F▲</button>
            <button id="el-ext-dn" class="px-2 py-1.5 rounded-lg bg-slate-700 hover:bg-slate-600 text-white font-semibold" title="Extend Shaft Down 1 Floor">-1F▼</button>
          </div>

          <div class="bg-slate-800/70 rounded-lg p-2 space-y-1.5">
            <div class="flex items-center justify-between">
              <span class="text-[10px] font-semibold text-slate-300">24-Hour Dispatch Grid (click hour to cycle)</span>
              <div class="flex gap-1">
                <button data-pre="office" class="el-pre-btn px-1.5 py-0.5 rounded bg-slate-700 hover:bg-slate-600 text-[9px] text-sky-200">Office</button>
                <button data-pre="hotel" class="el-pre-btn px-1.5 py-0.5 rounded bg-slate-700 hover:bg-slate-600 text-[9px] text-amber-200">Hotel</button>
                <button data-pre="even" class="el-pre-btn px-1.5 py-0.5 rounded bg-slate-700 hover:bg-slate-600 text-[9px] text-slate-200">Even</button>
              </div>
            </div>
            <div class="grid grid-cols-12 gap-0.5">
              ${(sh.hourlySchedule || []).map((code, h) => {
                const bg = code === 'U' ? 'bg-emerald-600 text-white' : (code === 'D' ? 'bg-amber-600 text-white' : (code === 'X' ? 'bg-sky-600 text-white' : 'bg-slate-700 text-slate-300'));
                const curH = Math.floor(this.sim.timeMin / 60) === h ? 'ring-1 ring-white' : '';
                return `<button data-hr="${h}" class="el-hr-btn ${bg} ${curH} rounded py-0.5 text-[9px] mono font-bold" title="${String(h).padStart(2,'0')}:00 — ${code==='U'?'Up-Peak':code==='D'?'Down-Peak':code==='X'?'Fast-Turn':'Standard'}">${h}<br>${code}</button>`;
              }).join('')}
            </div>
            <div class="flex justify-between text-[9px] text-slate-400 pt-0.5">
              <span><b class="text-emerald-400">U</b>=Up-Peak</span>
              <span><b class="text-amber-400">D</b>=Down-Peak</span>
              <span><b class="text-sky-400">X</b>=Fast-Turn</span>
              <span><b class="text-slate-300">S</b>=Std</span>
            </div>
            <div class="flex items-center justify-between pt-1 border-t border-slate-700/60">
              <span class="text-[10px] text-slate-400">Door Dwell</span>
              <input id="el-dwell-slider" type="range" min="40" max="160" step="10" value="${Math.round((sh.doorDwellSec || 0.85) * 100)}" class="w-24 accent-sky-400">
              <span id="el-dwell-lbl" class="mono text-[10px] text-sky-300">${(sh.doorDwellSec || 0.85).toFixed(2)}s</span>
            </div>
          </div>

          <div class="bg-slate-800/70 rounded-lg p-2">
            <div class="text-[10px] text-slate-400 mb-1.5">Served Floors (click to toggle stops)</div>
            <div class="flex flex-wrap gap-1 max-h-28 overflow-y-auto scrollbar-thin">${floorBtnsHtml}</div>
          </div>
        `;

        document.getElementById('el-add-car').addEventListener('click', () => {
          if (sh.cars.length >= def.maxCars) return;
          if (this.sim.cash < def.carCost) { this.showToast(`Need $${def.carCost.toLocaleString()}`, 'error'); return; }
          this.sim.cash -= def.carCost;
          this.sim.dayExpense += def.carCost;
          sh.cars.push(new ElevatorCar(sh.cars.length + 1, sh.id, sh.lowFloor));
          this.audio.playBuild();
          this.renderInspector();
          this.updateHUD();
        });
        document.getElementById('el-rem-car').addEventListener('click', () => {
          const res = this.sim.removeElevatorCar(sh);
          if (!res.ok) this.showToast(res.reason, 'error');
          else this.showToast(`Removed car (+$${res.refund.toLocaleString()})`, 'info');
          this.renderInspector();
          this.updateHUD();
        });
        document.getElementById('el-ext-up').addEventListener('click', () => {
          const res = this.sim.extendElevatorShaft(sh, sh.lowFloor, nextFloorUp(sh.highFloor));
          if (!res.ok) this.showToast(res.reason, 'error');
          this.renderInspector();
          this.updateHUD();
        });
        document.getElementById('el-ext-dn').addEventListener('click', () => {
          const res = this.sim.extendElevatorShaft(sh, nextFloorDown(sh.lowFloor), sh.highFloor);
          if (!res.ok) this.showToast(res.reason, 'error');
          this.renderInspector();
          this.updateHUD();
        });
        body.querySelectorAll('.el-hr-btn').forEach(b => {
          b.addEventListener('click', () => {
            const h = Number(b.dataset.hr);
            const cycle = ['S', 'U', 'D', 'X'];
            sh.profile = 'custom';
            sh.hourlySchedule[h] = cycle[(cycle.indexOf(sh.hourlySchedule[h] || 'S') + 1) % cycle.length];
            this.renderInspector();
          });
        });
        body.querySelectorAll('.el-pre-btn').forEach(b => {
          b.addEventListener('click', () => {
            sh.applySchedulePreset(b.dataset.pre);
            this.renderInspector();
          });
        });
        const dwellSl = document.getElementById('el-dwell-slider');
        if (dwellSl) {
          dwellSl.addEventListener('input', (e) => {
            sh.doorDwellSec = Number(e.target.value) / 100;
            document.getElementById('el-dwell-lbl').textContent = `${sh.doorDwellSec.toFixed(2)}s`;
          });
        }
        body.querySelectorAll('.el-floor-btn').forEach(b => {
          b.addEventListener('click', () => {
            const f = Number(b.dataset.floor);
            if (sh.servedFloors.has(f) && sh.servedFloors.size > 2) sh.servedFloors.delete(f);
            else sh.servedFloors.add(f);
            this.sim.graph.invalidate();
            this.renderInspector();
          });
        });
      } else if (sel.kind === 'connector') {
        const c = this.sim.connectors.find(x => x.id === sel.id);
        if (!c) { panel.classList.add('hidden'); return; }
        const def = TRANSIT_DEFS[c.type];
        const span = floorToWorldIndex(c.highFloor) - floorToWorldIndex(c.lowFloor);
        const upCost = Math.max(0, TRANSIT_DEFS.escalator.cost - TRANSIT_DEFS.stairs.cost);
        const canUp = c.type === 'stairs' && this.sim.isUnlocked(TRANSIT_DEFS.escalator.minStar);
        title.textContent = `${def.icon} ${def.name}`;
        sub.textContent = `Connects ${formatFloor(c.lowFloor)} ↔ ${formatFloor(c.highFloor)} (${span}-floor span)`;
        body.innerHTML = `
          <div class="grid grid-cols-2 gap-2">
            <div class="bg-slate-800/70 rounded-lg p-2"><div class="text-[10px] text-slate-400">Throughput</div><div class="mono text-xs font-bold text-sky-300">${def.capacity} pax</div></div>
            <div class="bg-slate-800/70 rounded-lg p-2"><div class="text-[10px] text-slate-400">Daily Maint.</div><div class="mono text-xs font-bold text-rose-300">$${def.maint}/d</div></div>
          </div>
          ${c.type === 'stairs' ? `
            <button id="conn-upgrade-esc" class="w-full py-2 rounded-lg ${canUp ? 'bg-sky-600 hover:bg-sky-500 text-white' : 'bg-slate-800 text-amber-300 opacity-60 cursor-not-allowed'} font-semibold" ${canUp ? '' : 'disabled'}>
              ↗️ Upgrade to Escalator (${canUp ? '$' + upCost.toLocaleString() : '🔒 2★ Required'})
            </button>
          ` : `<div class="text-sky-300 text-[11px] bg-sky-500/10 rounded-lg px-2 py-1.5">↗️ High-throughput continuous Escalator active!</div>`}
          <button id="conn-demolish" class="w-full py-1.5 rounded-lg bg-rose-700/80 hover:bg-rose-600 text-white font-semibold">💥 Demolish ${def.name}</button>
        `;
        const upBtn = document.getElementById('conn-upgrade-esc');
        if (upBtn) {
          upBtn.addEventListener('click', () => {
            const res = this.sim.upgradeConnectorToEscalator(c);
            if (!res.ok) this.showToast(res.reason, 'error');
            else this.showToast(`Upgraded Stairs → Escalator (-$${res.cost.toLocaleString()})!`, 'success');
            this.renderInspector();
            this.updateHUD();
          });
        }
        document.getElementById('conn-demolish').addEventListener('click', () => {
          const idx = this.sim.connectors.indexOf(c);
          if (idx !== -1) this.sim.connectors.splice(idx, 1);
          this.sim.graph.invalidate();
          this.sim.audio.playDemolish();
          this.renderer.selectedEntity = null;
          panel.classList.add('hidden');
          this.showToast(`Demolished ${def.name}`, 'info');
        });
      } else if (sel.kind === 'agent') {
        const ag = this.sim.agents.find(a => a.id === sel.id);
        if (!ag) { panel.classList.add('hidden'); return; }
        const stressLabel = ag.stress > 75 ? 'Furious (Red)' : (ag.stress > 40 ? 'Annoyed (Pink)' : 'Calm (Neutral)');
        const stressCol = ag.stress > 75 ? 'text-red-400' : (ag.stress > 40 ? 'text-pink-400' : 'text-emerald-300');
        const rInfo = AGENT_ROLES[ag.role];
        title.textContent = ag.citizenName
          ? `${ag.citizenName} (${rInfo ? rInfo.label : ag.role})`
          : `${rInfo ? rInfo.label : ('👤 ' + ag.role.toUpperCase())} #${ag.id}`;
        sub.textContent = `Currently on ${formatFloor(ag.floor)} • State: ${ag.state.replace('_', ' ')}`;
        body.innerHTML = `
          <div class="bg-slate-800/70 rounded-lg p-2.5 space-y-1.5">
            <div class="flex justify-between"><span>Stress Level</span><span class="mono font-bold ${stressCol}">${Math.round(ag.stress)}/100 (${stressLabel})</span></div>
            <div class="w-full h-2 bg-slate-900 rounded-full overflow-hidden">
              <div class="h-full ${ag.stress > 75 ? 'bg-red-500' : (ag.stress > 40 ? 'bg-pink-500' : 'bg-emerald-400')}" style="width:${Math.round(ag.stress)}%"></div>
            </div>
            <div class="text-[11px] text-sky-300 bg-sky-500/10 rounded px-2 py-1">🎯 ${ag.purpose || 'In Transit'}</div>
            <div class="text-[11px] italic text-amber-200 bg-amber-500/10 border border-amber-400/25 rounded px-2 py-1.5">💬 "${this.getAgentThought(ag)}"</div>
            <div class="flex justify-between text-slate-300 pt-1"><span>Queue Wait</span><span class="mono">${ag.waitSec.toFixed(1)}s</span></div>
            <div class="flex justify-between text-slate-300"><span>Route Legs Remaining</span><span class="mono">${Math.max(0, ag.route.length - ag.stepIdx)}</span></div>
          </div>
        `;
      }
    }

    renderEventBanner(ev) {
      const banner = document.getElementById('event-banner');
      if (!ev) { banner.classList.add('hidden'); return; }
      banner.classList.remove('hidden');
      document.getElementById('event-banner-icon').textContent = ev.type === 'fire' ? '🔥' : (ev.type === 'bomb' ? '💣' : '⭐');
      document.getElementById('event-banner-title').textContent = `${ev.title} (${Math.ceil(ev.timer)}s)`;
      document.getElementById('event-banner-desc').textContent = ev.type === 'vip' ? `${ev.desc} Current Score: ${ev.vipScore}/100` : ev.desc;
      const act = document.getElementById('event-banner-actions');
      act.innerHTML = '';

      const jumpBtn = document.createElement('button');
      jumpBtn.className = 'px-2.5 py-1 rounded-lg bg-slate-700 hover:bg-slate-600 text-[11px] font-semibold text-white';
      jumpBtn.textContent = 'View';
      jumpBtn.addEventListener('click', () => {
        this.renderer.camY = floorToWorldIndex(ev.floor);
        this.renderer.camX = ev.x + 5;
      });
      act.appendChild(jumpBtn);

      if (ev.type === 'fire') {
        const b = document.createElement('button');
        b.className = 'px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-500 text-[11px] font-semibold text-white';
        b.textContent = 'Fire Brigade ($15k)';
        b.addEventListener('click', () => this.sim.resolveEventAction('extinguish'));
        act.appendChild(b);
      } else if (ev.type === 'bomb') {
        const b = document.createElement('button');
        b.className = 'px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-[11px] font-semibold text-white';
        b.textContent = 'Pay Ransom ($40k)';
        b.addEventListener('click', () => this.sim.resolveEventAction('ransom'));
        act.appendChild(b);
      } else if (ev.type === 'vip' && ev.vipAgentId) {
        const b = document.createElement('button');
        b.className = 'px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-[11px] font-bold text-slate-950';
        b.textContent = 'Follow VIP';
        b.addEventListener('click', () => {
          const vip = this.sim.agents.find(a => a.id === ev.vipAgentId);
          if (vip) {
            this.renderer.camX = vip.x;
            this.renderer.camY = floorToWorldIndex(vip.floor);
            this.renderer.selectedEntity = { kind: 'agent', id: vip.id };
            this.renderInspector();
          }
        });
        act.appendChild(b);
      }
    }

    updateHUD() {
      const d = this.hudDom;
      if (d.towerName) d.towerName.textContent = this.sim.towerName || 'SkyTower';
      if (d.demWork && this.sim.demand) {
        d.demWork.style.height = `${this.sim.demand.work}%`;
        d.demLive.style.height = `${this.sim.demand.live}%`;
        d.demFood.style.height = `${this.sim.demand.food}%`;
        d.demFun.style.height  = `${this.sim.demand.fun}%`;
      }
      d.cash.textContent = `$${Math.round(this.sim.cash).toLocaleString()}`;
      const net = this.sim.lastDayNet;
      d.net.textContent = `${net >= 0 ? '+' : ''}$${Math.round(net).toLocaleString()}/day`;
      d.net.className = `mono text-[10px] ${net >= 0 ? 'text-emerald-400' : 'text-rose-400'}`;

      d.pop.textContent = this.sim.population.toLocaleString();
      d.agents.textContent = `${this.sim.agents.length} active`;

      const stars = this.sim.starRating >= 6 ? '🏆 TOWER' : ('★'.repeat(this.sim.starRating) + '☆'.repeat(5 - this.sim.starRating));
      d.stars.textContent = stars;
      d.tier.textContent = STAR_TIERS[this.sim.starRating - 1].label;

      const hh = String(Math.floor(this.sim.timeMin / 60)).padStart(2, '0');
      const mm = String(Math.floor(this.sim.timeMin % 60)).padStart(2, '0');
      d.time.textContent = `${hh}:${mm}`;
      const dayLabels = ['', 'WD 1', 'WD 2', 'WKND'];
      d.day.textContent = dayLabels[this.sim.dayInQuarter];
      const wMap = { sunny: ['☀️', 'Sunny'], overcast: ['☁️', 'Overcast'], rainy: ['🌧️', 'Rainy'] };
      d.wIcon.textContent = wMap[this.sim.weather][0];
      const seasons = ['', 'Spring', 'Summer', 'Autumn', 'Winter'];
      d.cal.textContent = `Y${this.sim.year} ${seasons[this.sim.quarter]} • ${this.sim.quarter === 4 ? '❄️ Snowy' : wMap[this.sim.weather][1]}`;
      this.newsTickCount++;
      if (d.news && this.sim.newsFeed.length && this.newsTickCount % 15 === 1) {
        d.news.textContent = this.sim.newsFeed[this.sim.newsIdx % this.sim.newsFeed.length];
        this.sim.newsIdx = (this.sim.newsIdx + 1) % this.sim.newsFeed.length;
      }

      if (this.renderer.selectedEntity && this.renderer.selectedEntity.kind === 'agent') {
        this.renderInspector();
      }
    }

    openModal(title, html) {
      document.getElementById('modal-title').textContent = title;
      document.getElementById('modal-content').innerHTML = html;
      document.getElementById('modal-backdrop').classList.remove('hidden');
    }

    exitAllModesAndMenus() {
      this.setTool('inspect', null);
      this.activeCategory = 'inspect';
      document.querySelectorAll('.cat-tab').forEach(t => t.classList.toggle('active', t.dataset.cat === 'inspect'));
      this.renderBuildItems();
      this.renderer.selectedEntity = null;
      document.getElementById('inspector-panel').classList.add('hidden');
      this.closeModal();
    }

    closeModal() {
      document.getElementById('modal-backdrop').classList.add('hidden');
    }

    openAnalyticsModal() {
      const totalAg = Math.max(1, this.sim.agents.length);
      const calm = this.sim.agents.filter(a => a.stress <= 40).length;
      const annoyed = this.sim.agents.filter(a => a.stress > 40 && a.stress <= 75).length;
      const furious = this.sim.agents.filter(a => a.stress > 75).length;

      // Group rooms by type
      const byType = {};
      for (const r of this.sim.rooms) {
        if (!byType[r.type]) byType[r.type] = { count: 0, satSum: 0, occ: 0 };
        byType[r.type].count++;
        byType[r.type].satSum += r.satisfaction;
        byType[r.type].occ += r.occupants;
      }
      const roomRows = Object.entries(byType).map(([type, info]) => {
        const def = ROOM_DEFS[type];
        const avgSat = Math.round(info.satSum / info.count);
        return `<tr class="border-t border-slate-700/60">
          <td class="py-1">${def.icon} ${def.name}</td>
          <td class="py-1 mono text-right">${info.count}</td>
          <td class="py-1 mono text-right ${avgSat >= 75 ? 'text-emerald-400' : (avgSat >= 50 ? 'text-amber-300' : 'text-red-400')}">${avgSat}%</td>
        </tr>`;
      }).join('');

      // Transit bottlenecks sorted by wait time
      const shaftRows = [...this.sim.elevators].sort((a, b) => b.avgWaitSec - a.avgWaitSec).map(sh => {
        const q = Object.values(sh.waitQueues).reduce((s, arr) => s + arr.length, 0);
        return `<div class="flex items-center justify-between bg-slate-900/70 rounded-lg px-2.5 py-1.5">
          <div>
            <span class="font-semibold text-white">${TRANSIT_DEFS[sh.type].icon} Shaft #${sh.id}</span>
            <span class="text-slate-400 ml-1">(${formatFloor(sh.lowFloor)}–${formatFloor(sh.highFloor)}, ${sh.cars.length} cars)</span>
          </div>
          <div class="flex items-center gap-2">
            <span class="mono ${sh.avgWaitSec > 12 ? 'text-red-400' : 'text-emerald-300'}">${sh.avgWaitSec.toFixed(1)}s • Q:${q}</span>
            <button data-shid="${sh.id}" class="jump-shaft px-2 py-0.5 rounded bg-sky-600 hover:bg-sky-500 text-white text-[10px] font-semibold">Inspect</button>
          </div>
        </div>`;
      }).join('') || '<div class="text-slate-400">No elevator shafts built yet.</div>';

      const svcCheck = (type, label) => {
        const has = this.sim.rooms.some(r => r.type === type);
        return `<span class="px-2 py-0.5 rounded-md text-[10px] font-semibold ${has ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40' : 'bg-slate-800 text-slate-400'}">${has ? '✓' : '✕'} ${label}</span>`;
      };

      this.openModal('📊 Tower Analytics & Bottleneck Monitor', `
        <div class="bg-slate-800/80 rounded-xl p-3 space-y-2">
          <div class="flex justify-between text-[10px] text-sky-300 mono pb-1 border-b border-slate-700/60">
            <span>ECS 5k: ${Math.round(this.sim.perf.fps)} FPS • ${this.sim.perf.simMs.toFixed(2)} ms • ${this.sim.perf.visibleAgents} drawn</span>
            <span>Route Cache: ${this.sim.graph.cacheLookups ? Math.round((this.sim.graph.cacheHits / this.sim.graph.cacheLookups) * 100) : 100}% hit</span>
          </div>
          <div class="flex justify-between text-[11px]">
            <span class="font-semibold">Live Agent Stress (${this.sim.agents.length} active)</span>
            <span class="mono text-slate-300">Calm ${calm} • Annoyed ${annoyed} • Furious ${furious}</span>
          </div>
          <div class="w-full h-3 rounded-full overflow-hidden flex bg-slate-900">
            <div class="bg-emerald-500 h-full" style="width:${(calm / totalAg) * 100}%"></div>
            <div class="bg-pink-500 h-full" style="width:${(annoyed / totalAg) * 100}%"></div>
            <div class="bg-red-500 h-full" style="width:${(furious / totalAg) * 100}%"></div>
          </div>
          <div class="grid grid-cols-4 gap-1.5 pt-1 text-center">
            <div class="bg-slate-900/70 rounded-lg p-1.5"><div class="text-[9px] text-slate-400">💼 Work</div><div class="mono text-xs font-bold text-blue-300">${this.sim.demand.work}%</div></div>
            <div class="bg-slate-900/70 rounded-lg p-1.5"><div class="text-[9px] text-slate-400">🏠 Living</div><div class="mono text-xs font-bold text-emerald-300">${this.sim.demand.live}%</div></div>
            <div class="bg-slate-900/70 rounded-lg p-1.5"><div class="text-[9px] text-slate-400">🍔 Food</div><div class="mono text-xs font-bold text-orange-300">${this.sim.demand.food}%</div></div>
            <div class="bg-slate-900/70 rounded-lg p-1.5"><div class="text-[9px] text-slate-400">🎉 Fun</div><div class="mono text-xs font-bold text-fuchsia-300">${this.sim.demand.fun}%</div></div>
          </div>
          <div class="flex flex-wrap gap-1.5 pt-1">
            ${svcCheck('security', 'Security')}
            ${svcCheck('housekeeping', 'Housekeeping')}
            ${svcCheck('medical', 'Medical')}
            ${svcCheck('recycling', 'Recycling')}
            ${svcCheck('parking_space', 'Parking')}
            ${svcCheck('metro', 'Metro')}
          </div>
        </div>
        <div class="bg-slate-800/80 rounded-xl p-3 space-y-1.5">
          <div class="font-semibold text-white">Elevator Bottlenecks (Sorted by Avg Wait)</div>
          ${shaftRows}
        </div>
        <div class="bg-slate-800/80 rounded-xl p-3">
          <div class="font-semibold text-white mb-1.5">Room Portfolio (${this.sim.rooms.length} total)</div>
          <table class="w-full text-[11px]">
            <thead><tr class="text-slate-400"><th class="text-left pb-1">Type</th><th class="text-right pb-1">Count</th><th class="text-right pb-1">Avg Eval</th></tr></thead>
            <tbody>${roomRows}</tbody>
          </table>
        </div>
      `);

      document.querySelectorAll('.jump-shaft').forEach(b => {
        b.addEventListener('click', () => {
          const sh = this.sim.elevators.find(e => e.id === Number(b.dataset.shid));
          if (sh) {
            this.renderer.camX = sh.x + sh.width / 2;
            this.renderer.camY = (floorToWorldIndex(sh.lowFloor) + floorToWorldIndex(sh.highFloor)) / 2;
            this.renderer.selectedEntity = { kind: 'elevator', id: sh.id };
            this.renderInspector();
            this.closeModal();
          }
        });
      });
    }

    openFinanceModal() {
      const hist = this.sim.ledgerHistory.map(h => `
        <tr class="border-t border-slate-700/60">
          <td class="py-1 mono">${h.label}</td>
          <td class="py-1 mono text-right text-emerald-300">+$${h.rev.toLocaleString()}</td>
          <td class="py-1 mono text-right text-rose-300">-$${h.exp.toLocaleString()}</td>
          <td class="py-1 mono text-right font-bold ${h.net >= 0 ? 'text-emerald-400' : 'text-rose-400'}">${h.net >= 0 ? '+' : ''}$${h.net.toLocaleString()}</td>
        </tr>
      `).join('') || '<tr><td colspan="4" class="py-2 text-center text-slate-400">Daily settlements appear after Day 1 completes.</td></tr>';

      this.openModal('💰 Financial Ledger & Global Pricing', `
        <div class="grid grid-cols-3 gap-2">
          <div class="bg-slate-800/80 rounded-xl p-2.5"><div class="text-[10px] text-slate-400">Cash Balance</div><div class="mono text-sm font-bold text-emerald-300">$${Math.round(this.sim.cash).toLocaleString()}</div></div>
          <div class="bg-slate-800/80 rounded-xl p-2.5"><div class="text-[10px] text-slate-400">Avg Tenant Rating</div><div class="mono text-sm font-bold text-sky-300">${this.sim.avgRating}%</div></div>
          <div class="bg-slate-800/80 rounded-xl p-2.5"><div class="text-[10px] text-slate-400">Today Net</div><div class="mono text-sm font-bold text-white">$${Math.round(this.sim.dayRevenue - this.sim.dayExpense).toLocaleString()}</div></div>
        </div>
        <div class="bg-slate-800/80 rounded-xl p-3">
          <div class="flex justify-between mb-1">
            <span class="font-semibold">Global Rent &amp; Price Multiplier</span>
            <span id="mod-rent-val" class="mono font-bold text-emerald-300">${Math.round(this.sim.globalRentMult * 100)}%</span>
          </div>
          <input id="mod-rent-slider" type="range" min="70" max="140" step="5" value="${Math.round(this.sim.globalRentMult * 100)}" class="w-full accent-sky-400">
          <div class="text-[10px] text-slate-400 mt-1">Higher rates increase revenue but reduce tenant satisfaction and occupancy.</div>
        </div>
        <div class="bg-slate-800/80 rounded-xl p-3 flex items-center justify-between gap-2">
          <div>
            <div class="font-semibold text-white">Bank Financing (1.5%/day)</div>
            <div class="mono text-[11px] text-amber-300">Active Debt: $${this.sim.loanBalance.toLocaleString()}</div>
          </div>
          <div class="flex gap-1.5">
            <button id="btn-borrow-loan" class="px-2.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-semibold">Borrow $500k</button>
            <button id="btn-repay-loan" class="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold disabled:opacity-40" ${this.sim.loanBalance <= 0 ? 'disabled' : ''}>Repay $500k</button>
          </div>
        </div>
        <div class="bg-slate-800/80 rounded-xl p-3">
          <div class="font-semibold mb-1.5">Daily Cash Flow Trend &amp; Ledger</div>
          <canvas id="finance-chart" width="440" height="80" class="w-full h-20 rounded-lg bg-slate-900/80 mb-2 block"></canvas>
          <table class="w-full text-[11px]">
            <thead><tr class="text-slate-400"><th class="text-left pb-1">Day</th><th class="text-right pb-1">Rev</th><th class="text-right pb-1">Exp</th><th class="text-right pb-1">Net</th></tr></thead>
            <tbody>${hist}</tbody>
          </table>
        </div>
      `);
      document.getElementById('mod-rent-slider').addEventListener('input', (e) => {
        this.sim.globalRentMult = Number(e.target.value) / 100;
        document.getElementById('mod-rent-val').textContent = `${e.target.value}%`;
      });
      document.getElementById('btn-borrow-loan').addEventListener('click', () => {
        const res = this.sim.borrowLoan(500000);
        if (!res.ok) this.showToast(res.reason, 'error');
        this.updateHUD();
        this.openFinanceModal();
      });
      document.getElementById('btn-repay-loan').addEventListener('click', () => {
        const res = this.sim.repayLoan(500000);
        if (!res.ok) this.showToast(res.reason, 'error');
        this.updateHUD();
        this.openFinanceModal();
      });
      this.drawFinanceSparkline();
    }

    drawFinanceSparkline() {
      const c = document.getElementById('finance-chart');
      if (!c) return;
      const ctx = c.getContext('2d');
      ctx.clearRect(0, 0, c.width, c.height);
      const pts = [...this.sim.ledgerHistory].reverse();
      if (pts.length < 2) {
        ctx.fillStyle = '#64748b';
        ctx.font = '11px Inter, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Complete 2+ days to plot revenue vs. expenses', c.width / 2, c.height / 2 + 4);
        return;
      }
      const maxVal = Math.max(10000, ...pts.map(p => Math.max(p.rev, p.exp)));
      const plotLine = (key, color) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        pts.forEach((p, i) => {
          const x = 12 + (i / (pts.length - 1)) * (c.width - 24);
          const y = c.height - 10 - (p[key] / maxVal) * (c.height - 20);
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        });
        ctx.stroke();
      };
      plotLine('rev', '#34d399');
      plotLine('exp', '#fb7185');
    }

    openStarsModal() {
      const rows = STAR_TIERS.map(t => {
        const achieved = this.sim.starRating >= t.tier;
        return `
          <div class="p-2.5 rounded-xl border ${achieved ? 'bg-amber-500/15 border-amber-400/40' : 'bg-slate-800/70 border-slate-700'}">
            <div class="flex items-center justify-between">
              <span class="font-bold text-sm ${achieved ? 'text-amber-300' : 'text-slate-200'}">${achieved ? '✅' : '🔒'} ${t.label} (Max ${t.maxFloor}F)</span>
              <span class="mono text-[11px] text-slate-300">Pop: ${t.popReq.toLocaleString()}+</span>
            </div>
            <div class="text-[11px] text-slate-300 mt-0.5">${t.desc}</div>
          </div>
        `;
      }).join('');

      this.openModal('⭐ Star Rating Progression', `
        <div class="flex items-center justify-between bg-slate-800/80 rounded-xl p-3">
          <div>
            <div class="font-bold text-white">Current Status: ${STAR_TIERS[this.sim.starRating - 1].label}</div>
            <div class="text-[11px] text-slate-400">Pop: ${this.sim.population.toLocaleString()} • VIP: ${this.sim.vipApproved ? 'Approved ✅' : 'Pending'} • Avg Rating: ${this.sim.avgRating}%</div>
          </div>
          <label class="flex items-center gap-1.5 text-[11px] ${this.sim.cheatsEnabled ? 'cursor-pointer' : 'opacity-50 cursor-not-allowed'} bg-slate-900 px-2.5 py-1.5 rounded-lg border border-slate-700" title="${this.sim.cheatsEnabled ? 'Unlock all floors & rooms' : 'Enable Cheat Mode in ⚡ menu first'}">
            <input id="toggle-sandbox" type="checkbox" ${this.sim.sandboxUnlock ? 'checked' : ''} ${this.sim.cheatsEnabled ? '' : 'disabled'} class="accent-sky-400">
            <span>${this.sim.cheatsEnabled ? 'Unlock All' : '🔒 Unlock All'}</span>
          </label>
        </div>
        <div class="space-y-2">${rows}</div>
      `);
      document.getElementById('toggle-sandbox').addEventListener('change', (e) => {
        this.sim.sandboxUnlock = e.target.checked;
        this.renderBuildItems();
        this.showToast(this.sim.sandboxUnlock ? 'Sandbox Mode: All floors & buildings unlocked!' : 'Standard Star Progression active.', 'info');
      });
    }

    getAgentThought(ag) {
      if (ag.state === 'waiting_elevator' && ag.waitSec > 16) return 'This elevator wait is way too long!';
      if (ag.state === 'waiting_elevator' && ag.waitSec > 8) return 'Waiting a while for an elevator... maybe they need another car.';
      if ((ag.maxWaitSec || 0) > 14) return 'The elevator queue back there took forever!';
      if ((ag.stairsUsed || 0) >= 3) return 'So many stairs! My legs are exhausted.';
      if ((ag.tripElapsedSec || 0) > 26 && ag.stress > 45) return 'Taking way too long to get where I am going.';
      if (ag.homeRoomId) {
        const home = this.sim.roomById.get(ag.homeRoomId);
        if (home) {
          if (home.noiseSources && home.noiseSources.length && home.noiseLevel > (ROOM_DEFS[home.type]?.noiseTol || 40)) {
            return `It is way too noisy near ${home.noiseSources[0]}!`;
          }
          if (home.missingAmenities && home.missingAmenities.length) {
            return `Wish this tower had ${home.missingAmenities[0]} for the rent we pay.`;
          }
        }
      }
      if (ag.stress > 75) return 'I have had it with the delays in this building!';
      if (ag.stress > 40) return 'Running behind schedule—getting a bit annoyed.';
      if (ag.role === 'mom_kid') return 'Taking a nice stroll through the tower with the little one!';
      if (ag.isVip) return 'Evaluating the elevator flow and hospitality closely.';
      return 'Smooth trip so far—this skyscraper runs great!';
    }

    // =========================================================================
    // CHANGE #4: SEARCHABLE TENANT DIRECTORY & CITIZEN BIO MODAL
    // =========================================================================
    openDirectoryModal(filterText = '') {
      const q = filterText.trim().toLowerCase();
      const rows = [];
      for (const r of this.sim.rooms) {
        if ((r.type !== 'condo' && r.type !== 'office') || r.vacant) continue;
        this.sim.ensureRoomCitizens(r);
        const list = this.sim.citizensByRoom.get(r.id) || [];
        for (const c of list) {
          const rInfo = AGENT_ROLES[c.role];
          const unitLabel = `${formatFloor(r.floor)} ${getRoomDisplayName(r)}`;
          const hay = `${c.name} ${unitLabel} ${c.role}`.toLowerCase();
          if (q && !hay.includes(q)) continue;
          const activeAg = this.sim.agents.find(a => a.citizenName === c.name);
          rows.push({ c, r, rInfo, unitLabel, activeAg });
        }
      }

      const listHtml = rows.slice(0, 60).map(({ c, r, rInfo, unitLabel, activeAg }) => `
        <div class="bg-slate-900/75 rounded-lg px-2.5 py-2 flex items-center justify-between gap-2 border border-slate-800">
          <div class="min-w-0">
            <div class="text-xs font-bold text-white truncate">${c.name} <span class="text-[10px] font-normal text-slate-400">(${rInfo ? rInfo.label : c.role})</span></div>
            <div class="text-[10px] text-slate-400">
              ${unitLabel} • Eval <span class="${r.satisfaction >= 75 ? 'text-emerald-400' : (r.satisfaction >= 50 ? 'text-amber-300' : 'text-rose-400')}">${r.satisfaction}%</span> • ${c.trips} trips
              ${activeAg ? `<span class="text-sky-300 ml-1">• Active on ${formatFloor(activeAg.floor)}</span>` : ''}
            </div>
          </div>
          <button data-rid="${r.id}" data-aid="${activeAg ? activeAg.id : ''}" class="dir-locate px-2 py-1 rounded bg-sky-600 hover:bg-sky-500 text-[10px] font-semibold text-white shrink-0">Locate</button>
        </div>
      `).join('') || '<div class="text-slate-400 text-center py-4">No matching citizens found.</div>';

      this.openModal(`📋 Tenant Directory (${rows.length} Named Citizens)`, `
        <input id="dir-search" type="text" value="${filterText.replace(/"/g, '&quot;')}" placeholder="Search by name, floor (e.g. 5F), Condo, Mom..." class="w-full bg-slate-900 border border-slate-600 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-sky-400">
        <div class="space-y-1.5 max-h-80 overflow-y-auto scrollbar-thin pr-1">${listHtml}</div>
      `);

      const inp = document.getElementById('dir-search');
      if (inp) {
        inp.focus();
        inp.setSelectionRange(inp.value.length, inp.value.length);
        inp.addEventListener('input', (e) => this.openDirectoryModal(e.target.value));
      }
      document.querySelectorAll('.dir-locate').forEach(b => {
        b.addEventListener('click', () => {
          const aid = Number(b.dataset.aid);
          const rid = Number(b.dataset.rid);
          const ag = aid ? this.sim.agentById.get(aid) : null;
          if (ag) {
            this.renderer.camX = ag.x;
            this.renderer.camY = floorToWorldIndex(ag.floor);
            this.renderer.selectedEntity = { kind: 'agent', id: ag.id };
          } else {
            const rm = this.sim.roomById.get(rid);
            if (rm) {
              this.renderer.camX = rm.x + rm.width / 2;
              this.renderer.camY = floorToWorldIndex(rm.floor);
              this.renderer.selectedEntity = { kind: 'room', id: rm.id };
            }
          }
          this.renderInspector();
          this.closeModal();
        });
      });
    }

    // =========================================================================
    // CHANGE #5: FULL-TOWER HIGH-RES PNG PHOTO EXPORT
    // =========================================================================
    openPhotoExportModal() {
      // Compute bounding box of built tower (lowest basement to highest floor)
      let minX = 50, maxX = 94, minFIdx = -1, maxFIdx = Math.max(6, floorToWorldIndex(this.sim.highestFloor) + 2);
      for (const fStr in this.sim.floorExtents) {
        const f = Number(fStr);
        const fi = floorToWorldIndex(f);
        const ext = this.sim.floorExtents[f];
        if (ext) {
          minX = Math.min(minX, ext.minX - 5);
          maxX = Math.max(maxX, ext.maxX + 5);
          minFIdx = Math.min(minFIdx, fi - 1);
          maxFIdx = Math.max(maxFIdx, fi + 3);
        }
      }

      const spanX = Math.max(40, maxX - minX);
      const spanY = Math.max(10, maxFIdx - minFIdx);
      // Scale cleanly so even 100F towers fit crisp PNG dimensions (max ~1600x2400)
      const zoomSnap = Math.min(1.1, Math.max(0.32, Math.min(1400 / (spanX * CONFIG.TILE_W), 2200 / (spanY * CONFIG.FLOOR_H))));
      const outW = Math.min(1800, Math.max(640, Math.round(spanX * CONFIG.TILE_W * zoomSnap)));
      const outH = Math.min(2400, Math.max(480, Math.round(spanY * CONFIG.FLOOR_H * zoomSnap)));

      const off = document.createElement('canvas');
      off.width = outW;
      off.height = outH;

      // Temporarily render full tower onto offscreen canvas
      const saved = {
        canvas: this.renderer.canvas, ctx: this.renderer.ctx,
        w: this.renderer.w, h: this.renderer.h,
        camX: this.renderer.camX, camY: this.renderer.camY,
        zoom: this.renderer.zoom, hover: this.renderer.activeTool.mode
      };
      this.renderer.canvas = off;
      this.renderer.ctx = off.getContext('2d');
      this.renderer.w = outW;
      this.renderer.h = outH;
      this.renderer.camX = (minX + maxX) / 2;
      this.renderer.camY = (minFIdx + maxFIdx) / 2;
      this.renderer.zoom = zoomSnap;
      this.renderer.activeTool.mode = 'inspect';
      this.renderer.render(0, performance.now() / 1000);

      // Clean architectural postcard stamp in bottom-right corner
      const octx = this.renderer.ctx;
      octx.fillStyle = 'rgba(15, 23, 42, 0.82)';
      octx.fillRect(outW - 270, outH - 42, 258, 30);
      octx.fillStyle = '#f8fafc';
      octx.font = 'bold 12px Inter, sans-serif';
      octx.textAlign = 'right';
      octx.fillText(`${this.sim.towerName || 'SkyTower'} • ${STAR_TIERS[this.sim.starRating-1].label} • Pop ${this.sim.population.toLocaleString()} • ${this.sim.highestFloor}F`, outW - 20, outH - 22);

      // Restore live renderer
      this.renderer.canvas = saved.canvas;
      this.renderer.ctx = saved.ctx;
      this.renderer.w = saved.w;
      this.renderer.h = saved.h;
      this.renderer.camX = saved.camX;
      this.renderer.camY = saved.camY;
      this.renderer.zoom = saved.zoom;
      this.renderer.activeTool.mode = saved.hover;

      let dataUrl = '';
      try { dataUrl = off.toDataURL('image/png'); } catch (e) {}

      this.openModal('📸 Full-Tower Photo Snapshot', `
        <div class="bg-slate-950 rounded-xl p-2 border border-slate-700 flex items-center justify-center max-h-80 overflow-auto">
          ${dataUrl ? `<img src="${dataUrl}" alt="SkyTower Snapshot" class="max-w-full h-auto rounded-lg shadow-lg">` : '<div class="text-amber-300 py-6 text-center">Snapshot rendered (cross-origin export requires GitHub Pages same-origin).</div>'}
        </div>
        <div class="flex items-center justify-between gap-2">
          <span class="mono text-[11px] text-slate-400">${outW} × ${outH} px • ${this.sim.highestFloor}F • Pop ${this.sim.population.toLocaleString()}</span>
          ${dataUrl ? `<a id="btn-dl-photo" href="${dataUrl}" download="skytower_${this.sim.highestFloor}F_pop${this.sim.population}.png" class="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold">⬇ Download PNG</a>` : ''}
        </div>
      `);
    }

    openBookmarksModal() {
      const curFloor = worldIndexToFloor(Math.max(CONFIG.MIN_FLOOR, Math.min(CONFIG.MAX_FLOOR - 1, Math.round(this.renderer.camY))));
      const bmHtml = (this.sim.bookmarks || []).map((b, i) => `
        <div class="bg-slate-900/75 rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-2 border border-slate-800">
          <div>
            <span class="mono text-amber-300 font-bold mr-1.5">${formatFloor(b.floor)}</span>
            <span class="text-white font-semibold">${b.label}</span>
          </div>
          <div class="flex gap-1">
            <button data-bf="${b.floor}" class="bm-jump px-2 py-0.5 rounded bg-sky-600 hover:bg-sky-500 text-white text-[10px] font-semibold">Go</button>
            <button data-bi="${i}" class="bm-del px-1.5 py-0.5 rounded bg-slate-700 hover:bg-rose-600 text-slate-200 text-[10px]">&times;</button>
          </div>
        </div>
      `).join('') || '<div class="text-slate-400 text-center py-2">No floor bookmarks yet.</div>';

      this.openModal('🏛️ Tower Name & Floor Bookmarks', `
        <div class="bg-slate-800/80 rounded-xl p-3 space-y-1.5">
          <div class="text-[11px] font-semibold text-slate-300">Custom Skyscraper Name</div>
          <div class="flex gap-2">
            <input id="inp-tower-name" type="text" maxlength="24" value="${(this.sim.towerName || 'SkyTower').replace(/"/g, '&quot;')}" class="flex-1 bg-slate-900 border border-slate-600 rounded-lg px-2.5 py-1 text-xs text-white">
            <button id="btn-save-tower-name" class="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold">Save</button>
          </div>
        </div>
        <div class="bg-slate-800/80 rounded-xl p-3 space-y-2">
          <div class="text-[11px] font-semibold text-amber-300">Pin Current View (${formatFloor(curFloor)})</div>
          <div class="flex gap-2">
            <input id="inp-bm-label" type="text" maxlength="24" placeholder="e.g. Food Court, Sky Lobby, Penthouse..." class="flex-1 bg-slate-900 border border-slate-600 rounded-lg px-2.5 py-1 text-xs text-white">
            <button id="btn-add-bm" class="px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold">+ Pin</button>
          </div>
          <div class="space-y-1.5 max-h-56 overflow-y-auto scrollbar-thin pt-1">${bmHtml}</div>
        </div>
      `);

      document.getElementById('btn-save-tower-name').addEventListener('click', () => {
        const v = (document.getElementById('inp-tower-name').value || '').trim();
        this.sim.towerName = v || 'SkyTower';
        this.updateHUD();
        this.showToast(`Tower renamed to "${this.sim.towerName}"!`, 'success');
      });
      document.getElementById('btn-add-bm').addEventListener('click', () => {
        const lbl = (document.getElementById('inp-bm-label').value || '').trim() || `Floor ${formatFloor(curFloor)}`;
        this.sim.bookmarks.push({ floor: curFloor, label: lbl });
        this.openBookmarksModal();
      });
      document.querySelectorAll('.bm-jump').forEach(b => {
        b.addEventListener('click', () => {
          this.renderer.camY = floorToWorldIndex(Number(b.dataset.bf));
          this.closeModal();
        });
      });
      document.querySelectorAll('.bm-del').forEach(b => {
        b.addEventListener('click', () => {
          this.sim.bookmarks.splice(Number(b.dataset.bi), 1);
          this.openBookmarksModal();
        });
      });
    }

    openAchievementsModal() {
      this.sim.checkAchievements();
      const achHtml = ACHIEVEMENTS_DEF.map(a => {
        const done = this.sim.unlockedAchievements.has(a.id);
        return `<div class="p-2.5 rounded-xl border ${done ? 'bg-amber-500/15 border-amber-400/50' : 'bg-slate-800/70 border-slate-700'} flex items-center gap-2.5">
          <span class="text-xl">${a.icon}</span>
          <div class="flex-1">
            <div class="font-bold text-xs ${done ? 'text-amber-300' : 'text-slate-200'}">${done ? '✅ ' : ''}${a.name}</div>
            <div class="text-[10px] text-slate-400">${a.desc}</div>
          </div>
        </div>`;
      }).join('');

      const avgWaitAll = this.sim.elevators.length
        ? this.sim.elevators.reduce((s, e) => s + e.avgWaitSec, 0) / this.sim.elevators.length : 0;
      const dlxCondos = this.sim.rooms.filter(r => r.type === 'condo' && r.deluxe && !r.vacant).length;
      const chalRow = (title, cur, goal, ok) => `
        <div class="bg-slate-900/70 rounded-lg px-2.5 py-2 flex items-center justify-between text-[11px]">
          <span class="${ok ? 'text-emerald-300 font-semibold' : 'text-slate-200'}">${ok ? '✅' : '🎯'} ${title}</span>
          <span class="mono text-sky-300">${cur} / ${goal}</span>
        </div>`;

      this.openModal(`🏆 Achievements (${this.sim.unlockedAchievements.size}/${ACHIEVEMENTS_DEF.length}) & Challenges`, `
        <div class="space-y-1.5">
          <div class="text-[11px] font-bold text-sky-300 uppercase tracking-wider">Active Tower Challenges</div>
          ${chalRow('Reach 2-Star Before Year 2', `Y${this.sim.year} • ${this.sim.starRating}★`, '2★', this.sim.starRating >= 2)}
          ${chalRow('Rush Hour Efficiency (<8s Avg Wait)', `${avgWaitAll.toFixed(1)}s`, '<8.0s', avgWaitAll < 8 && this.sim.elevators.length > 0)}
          ${chalRow('Luxury Landlord (5 Occupied Deluxe Condos)', `${dlxCondos}`, '5', dlxCondos >= 5)}
        </div>
        <div class="space-y-1.5 pt-2 border-t border-slate-700/70">
          <div class="text-[11px] font-bold text-amber-300 uppercase tracking-wider">Badges</div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">${achHtml}</div>
        </div>
      `);
    }

    openEventsModal() {
      const ch = this.sim.cheatsEnabled;
      const dis = ch ? '' : 'disabled opacity-40 cursor-not-allowed';
      this.openModal('⚡ Event Director & Cheat Mode', `
        <div class="bg-slate-800/90 rounded-xl p-3 flex items-center justify-between border border-slate-700">
          <div>
            <div class="text-xs font-bold text-white">🔥 Fires in Closed / Unoccupied Rooms</div>
            <div class="text-[10px] text-slate-400">Off by default — fires only spark in open, occupied rooms.</div>
          </div>
          <label class="flex items-center gap-1.5 cursor-pointer bg-slate-900 px-2.5 py-1.5 rounded-lg border border-slate-700 text-xs font-semibold">
            <input id="toggle-fire-closed" type="checkbox" ${this.sim.settings && this.sim.settings.fireInClosedRooms ? 'checked' : ''} class="accent-rose-400">
            <span>Allow</span>
          </label>
        </div>
        <div class="bg-slate-800/90 rounded-xl p-3 flex items-center justify-between border ${ch ? 'border-amber-400/60' : 'border-slate-700'}">
          <div>
            <div class="text-xs font-bold ${ch ? 'text-amber-300' : 'text-white'}">${ch ? '🔓 Cheat Mode ACTIVE' : '🔒 Cheat Mode Locked (Legit Play)'}</div>
            <div class="text-[10px] text-slate-400">Unlocks +$1M cash, time-skip clock, unlock-all, &amp; manual event triggers.</div>
          </div>
          <label class="flex items-center gap-1.5 cursor-pointer bg-slate-900 px-2.5 py-1.5 rounded-lg border border-slate-700 text-xs font-semibold">
            <input id="toggle-cheat-mode" type="checkbox" ${ch ? 'checked' : ''} class="accent-amber-400">
            <span>Cheats</span>
          </label>
        </div>
        <div class="grid grid-cols-2 gap-2">
          <button data-ev="vip" class="ev-trig py-2 px-3 rounded-xl bg-amber-600/80 hover:bg-amber-500 text-white font-semibold">⭐ Invite VIP Inspector</button>
          <button data-ev="rush" ${dis} class="ev-trig py-2 px-3 rounded-xl bg-sky-600/80 hover:bg-sky-500 text-white font-semibold">🚦 Trigger Rush Hour</button>
          <button data-ev="fire" ${dis} class="ev-trig py-2 px-3 rounded-xl bg-red-600/80 hover:bg-red-500 text-white font-semibold">🔥 Simulate Fire</button>
          <button data-ev="bomb" ${dis} class="ev-trig py-2 px-3 rounded-xl bg-rose-700/80 hover:bg-rose-600 text-white font-semibold">💣 Simulate Bomb Threat</button>
          <button data-ev="outage" ${dis} class="ev-trig py-2 px-3 rounded-xl bg-slate-700 hover:bg-slate-600 text-amber-300 font-semibold">⚡ Power Outage</button>
          <button data-ev="quake" ${dis} class="ev-trig py-2 px-3 rounded-xl bg-orange-700/80 hover:bg-orange-600 text-white font-semibold">🌋 Earthquake Tremor</button>
        </div>
        <div class="bg-slate-800/70 rounded-xl p-2.5 flex items-center justify-between">
          <span class="text-slate-300">Season Preview (Q4 Winter Snow, Tree &amp; Santa)</span>
          <button id="btn-jump-winter" ${dis} class="px-3 py-1 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-semibold">❄️ Winter Night</button>
        </div>
        <div class="bg-slate-800/70 rounded-xl p-2.5 flex items-center justify-between">
          <span class="text-slate-300">Grant $1,000,000 Developer Stimulus</span>
          <button id="btn-grant-cash" ${dis} class="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold">+$1M</button>
        </div>
      `);
      document.getElementById('toggle-fire-closed').addEventListener('change', (e) => {
        if (!this.sim.settings) this.sim.settings = {};
        this.sim.settings.fireInClosedRooms = e.target.checked;
        this.showToast(e.target.checked ? 'Fires can now spark in closed/unoccupied rooms.' : 'Fires restricted to open, occupied rooms only.', 'info');
      });
      document.getElementById('toggle-cheat-mode').addEventListener('change', (e) => {
        this.sim.cheatsEnabled = e.target.checked;
        if (!this.sim.cheatsEnabled && this.sim.difficulty !== 'sandbox') this.sim.sandboxUnlock = false;
        this.renderBuildItems();
        this.showToast(this.sim.cheatsEnabled ? '🔓 Cheat Mode enabled!' : '🔒 Cheat Mode locked.', 'info');
        this.openEventsModal();
      });
      document.querySelectorAll('.ev-trig').forEach(b => {
        b.addEventListener('click', () => {
          if (b.disabled) return;
          this.sim.triggerEvent(b.dataset.ev);
          this.closeModal();
        });
      });
      document.getElementById('btn-jump-winter').addEventListener('click', () => {
        if (!this.sim.cheatsEnabled) return;
        this.sim.quarter = 4;
        this.sim.timeMin = 21 * 60 + 30;
        this.updateHUD();
        this.closeModal();
        this.showToast('❄️ Jumped to Q4 Winter Night — watch for snowflakes, Lobby tree & Santa!', 'info');
      });
      document.getElementById('btn-grant-cash').addEventListener('click', () => {
        if (!this.sim.cheatsEnabled) return;
        this.sim.cash += 1000000;
        this.audio.playCash();
        this.updateHUD();
        this.showToast('+$1,000,000 added to tower treasury!', 'success');
      });
    }

    initTitleScreen() {
      const ts = document.getElementById('title-screen');
      if (!ts) return;
      // Pause sim while on title screen so tower waits cleanly
      this.sim.speed = 0;

      // Refresh Continue Saved Tower button metadata if browser save exists
      const contBtn = document.getElementById('ts-continue-save');
      let hasSave = false;
      try {
        const raw = localStorage.getItem('skytower_save_v1');
        if (raw) {
          const parsed = JSON.parse(raw);
          hasSave = true;
          const tName = parsed.towerName || 'Saved Tower';
          const stars = parsed.starRating || 1;
          contBtn.textContent = `💾 Continue "${tName}" (${stars}★)`;
        }
      } catch (e) {}
      contBtn.disabled = !hasSave;

      document.querySelectorAll('.ts-diff-btn').forEach(b => {
        b.addEventListener('click', () => {
          this.selectedDifficulty = b.dataset.diff;
          document.querySelectorAll('.ts-diff-btn').forEach(x => x.classList.toggle('active', x === b));
        });
      });
      document.querySelectorAll('.ts-map-btn').forEach(b => {
        b.addEventListener('click', () => {
          this.selectedMap = b.dataset.map;
          document.querySelectorAll('.ts-map-btn').forEach(x => x.classList.toggle('active', x === b));
        });
      });

      const launchGame = () => {
        this.audio.init();
        ts.classList.add('hidden');
        this.sim.speed = 1;
        document.querySelectorAll('.speed-btn').forEach(b => b.classList.toggle('active', Number(b.dataset.speed) === 1));
        this.renderBuildItems();
        this.updateHUD();
      };

      document.getElementById('ts-start-new').addEventListener('click', () => {
        const name = (document.getElementById('ts-tower-name').value || '').trim() || 'SkyTower';
        this.sim.startNewGame({ towerName: name, difficulty: this.selectedDifficulty, mapType: this.selectedMap });
        this.renderer.camX = 70;
        this.renderer.camY = 2.5;
        this.renderer.zoom = 1.05;
        launchGame();
        this.activeCategory = 'lobby';
        document.querySelectorAll('.cat-tab').forEach(t => t.classList.toggle('active', t.dataset.cat === 'lobby'));
        this.setTool('build', 'lobby');
        this.renderBuildItems();
        this.showToast('Empty lot ready! Click or drag on Floor 1 to build your Main Lobby.', 'info');
      });

      contBtn.addEventListener('click', () => {
        try {
          const raw = localStorage.getItem('skytower_save_v1');
          if (!raw) return;
          this.sim.deserialize(raw);
          launchGame();
          this.showToast(`Loaded "${this.sim.towerName}"!`, 'success');
        } catch (e) { this.showToast('Could not read browser save.', 'error'); }
      });

      document.getElementById('ts-preset-1star').addEventListener('click', () => {
        this.sim.buildStarterTower();
        this.renderer.camX = 70; this.renderer.camY = 3.5; this.renderer.zoom = 1.05;
        launchGame();
      });

      document.getElementById('ts-preset-3star').addEventListener('click', () => {
        this.sim.loadSkyLobbyShowcase();
        this.renderer.camX = 68; this.renderer.camY = 8; this.renderer.zoom = 0.65;
        launchGame();
      });

      document.getElementById('ts-preset-5star').addEventListener('click', () => {
        this.sim.loadMetropolisShowcase();
        this.renderer.camX = 68; this.renderer.camY = 12; this.renderer.zoom = 0.48;
        launchGame();
      });

      document.getElementById('ts-import-json').addEventListener('click', () => {
        launchGame();
        this.openSaveLoadModal();
      });
    }

    showTitleScreen() {
      this.closeModal();
      this.sim.speed = 0;
      const ts = document.getElementById('title-screen');
      if (ts) ts.classList.remove('hidden');
    }

    openSaveLoadModal() {
      this.openModal('💾 Save / Load Tower (JSON)', `
        <div class="flex gap-2">
          <button id="btn-save-local" class="flex-1 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-semibold">Save to Browser</button>
          <button id="btn-load-local" class="flex-1 py-2 rounded-xl bg-slate-700 hover:bg-slate-600 text-white font-semibold">Load from Browser</button>
          <button id="btn-reset-tower" class="px-3 py-2 rounded-xl bg-red-700/80 hover:bg-red-600 text-white font-semibold">New 1★</button>
          <button id="btn-main-menu" class="px-3 py-2 rounded-xl bg-amber-600/80 hover:bg-amber-500 text-white font-semibold">🏠 Menu</button>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <button id="btn-load-showcase" class="py-2 px-2.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/50 text-amber-200 font-semibold text-[11px]">🏙️ 3-Star Sky Lobby (19F)</button>
          <button id="btn-load-metro" class="py-2 px-2.5 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/50 text-sky-200 font-semibold text-[11px]">🚇 5-Star Metropolis (35F + Metro)</button>
        </div>
        <div>
          <label class="text-[11px] text-slate-400 block mb-1">JSON Snapshot (Copy to export, or paste JSON &amp; click Import)</label>
          <textarea id="json-io" rows="6" class="w-full mono text-[10px] bg-slate-900 border border-slate-700 rounded-xl p-2 text-slate-200"></textarea>
        </div>
        <div class="flex gap-2">
          <button id="btn-export-json" class="flex-1 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold">Generate &amp; Copy JSON</button>
          <button id="btn-import-json" class="flex-1 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold">Import JSON</button>
        </div>
      `);

      document.getElementById('btn-save-local').addEventListener('click', () => {
        try {
          localStorage.setItem('skytower_save_v1', this.sim.serialize());
          this.showToast('Tower saved to browser storage!', 'success');
        } catch (e) { this.showToast('Storage unavailable; use JSON Export below.', 'warn'); }
      });
      document.getElementById('btn-load-local').addEventListener('click', () => {
        try {
          const raw = localStorage.getItem('skytower_save_v1');
          if (!raw) { this.showToast('No browser save found.', 'warn'); return; }
          this.sim.deserialize(raw);
          this.renderBuildItems();
          this.updateHUD();
          this.closeModal();
          this.showToast('Tower loaded!', 'success');
        } catch (e) { this.showToast('Failed to load save.', 'error'); }
      });
      document.getElementById('btn-main-menu').addEventListener('click', () => this.showTitleScreen());
      document.getElementById('btn-reset-tower').addEventListener('click', () => {
        this.sim.reset();
        this.renderBuildItems();
        this.updateHUD();
        this.closeModal();
        this.showToast('Started a fresh 1-Star Tower!', 'info');
      });
      document.getElementById('btn-load-showcase').addEventListener('click', () => {
        this.sim.loadSkyLobbyShowcase();
        this.renderer.camX = 68;
        this.renderer.camY = 8;
        this.renderer.zoom = 0.65;
        this.renderBuildItems();
        this.updateHUD();
        this.closeModal();
        this.showToast('Loaded 3-Star Sky Lobby Showcase Tower!', 'success');
      });
      document.getElementById('btn-load-metro').addEventListener('click', () => {
        this.sim.loadMetropolisShowcase();
        this.renderer.camX = 68;
        this.renderer.camY = 12;
        this.renderer.zoom = 0.48;
        this.renderBuildItems();
        this.updateHUD();
        this.closeModal();
        this.showToast('Loaded 5-Star Metropolis (35F + B10 Metro + Dual Express)!', 'success');
      });
      document.getElementById('btn-export-json').addEventListener('click', () => {
        const json = this.sim.serialize();
        const ta = document.getElementById('json-io');
        ta.value = json;
        ta.select();
        try { document.execCommand('copy'); } catch (e) {}
        this.showToast('Tower JSON generated & copied!', 'success');
      });
      document.getElementById('btn-import-json').addEventListener('click', () => {
        try {
          this.sim.deserialize(document.getElementById('json-io').value);
          this.renderBuildItems();
          this.updateHUD();
          this.closeModal();
          this.showToast('Tower imported from JSON!', 'success');
        } catch (e) { this.showToast('Invalid JSON save data.', 'error'); }
      });
    }

    openSoundboardModal() {
      const pads = [
        ['🛗 Ding Up', () => this.audio.playDing(1)],
        ['🛗 Ding Down', () => this.audio.playDing(-1)],
        ['🚪 Elev. Doors', () => this.audio.playDoors()],
        ['🏗️ Construct', () => this.audio.playBuild()],
        ['💥 Demolish', () => this.audio.playDemolish()],
        ['💰 Ka-Ching!', () => this.audio.playCash()],
        ['⭐ Star Fanfare', () => this.audio.playStarUp()],
        ['🔥 Fire Alarm', () => this.audio.playAlarm()],
        ['💣 Bomb Beep', () => this.audio.playBombBeep()],
        ['🐦 Dawn Birds', () => this.audio.playMorningBirds()],
        ['🦗 Night Crickets', () => this.audio.playEveningCrickets()],
        ['🚇 Metro Train', () => this.audio.playMetro()],
      ];
      const padHtml = pads.map((p, i) =>
        `<button data-pad="${i}" class="sfx-pad py-2 px-2 rounded-xl bg-slate-800 hover:bg-sky-600/80 border border-slate-700 text-xs font-semibold text-white transition">${p[0]}</button>`
      ).join('');
      const wavCount = Object.keys(this.audio.wavBuffers).length;

      this.openModal('🎵 90s Sound Mixer & Soundboard', `
        <div class="bg-slate-800/80 rounded-xl p-3 space-y-2.5">
          <div>
            <div class="flex justify-between text-[11px] mb-1"><span>Sound Effects Volume</span><span id="vol-sfx-lbl" class="mono text-sky-300">${Math.round(this.audio.sfxVol * 100)}%</span></div>
            <input id="vol-sfx" type="range" min="0" max="100" value="${Math.round(this.audio.sfxVol * 100)}" class="w-full accent-sky-400">
          </div>
          <div>
            <div class="flex justify-between text-[11px] mb-1">
              <label class="flex items-center gap-1.5 cursor-pointer"><input id="chk-bgm" type="checkbox" ${this.audio.bgmEnabled ? 'checked' : ''} class="accent-amber-400"><span>90s Lounge Background Music</span></label>
              <span id="vol-bgm-lbl" class="mono text-amber-300">${Math.round(this.audio.bgmVol * 100)}%</span>
            </div>
            <input id="vol-bgm" type="range" min="0" max="100" value="${Math.round(this.audio.bgmVol * 100)}" class="w-full accent-amber-400">
          </div>
          <div>
            <div class="flex justify-between text-[11px] mb-1"><span>Ambient (City &amp; Rain) Volume</span><span id="vol-amb-lbl" class="mono text-emerald-300">${Math.round(this.audio.ambVol * 100)}%</span></div>
            <input id="vol-amb" type="range" min="0" max="100" value="${Math.round(this.audio.ambVol * 100)}" class="w-full accent-emerald-400">
          </div>
          <div class="flex items-center justify-between text-[11px] pt-1 border-t border-slate-700/70">
            <span class="text-slate-300">GitHub WAV Pack (${wavCount}/13 loaded)</span>
            <label class="flex items-center gap-1.5 cursor-pointer">
              <input id="chk-gh-wav" type="checkbox" ${this.audio.useGithubWav ? 'checked' : ''} class="accent-sky-400">
              <span>Use GitHub WAVs</span>
            </label>
          </div>
        </div>
        <div>
          <div class="text-[11px] text-slate-400 mb-1.5">Click any pad to audition the 90s tower sound effects:</div>
          <div class="grid grid-cols-3 gap-2">${padHtml}</div>
        </div>
        <div class="bg-slate-800/80 rounded-xl p-3 space-y-2 border border-slate-700/80">
          <div class="flex items-center justify-between">
            <span class="text-xs font-bold text-amber-300">📂 Your GitHub assets/sfx/ Library</span>
            <button id="btn-scan-sfx" class="px-2 py-0.5 rounded bg-sky-600 hover:bg-sky-500 text-[10px] font-semibold text-white">Scan Repo</button>
          </div>
          <div id="custom-sfx-area" class="space-y-2 text-[11px] text-slate-300">
            <div class="text-slate-400">Click <b>Scan Repo</b> to audition &amp; map any custom <code>.wav</code> in <code>skytower/assets/sfx/</code> to a game event.</div>
          </div>
        </div>
      `);

      document.getElementById('vol-sfx').addEventListener('input', (e) => {
        this.audio.sfxVol = Number(e.target.value) / 100;
        document.getElementById('vol-sfx-lbl').textContent = `${e.target.value}%`;
      });
      document.getElementById('chk-bgm').addEventListener('change', (e) => {
        this.audio.bgmEnabled = e.target.checked;
      });
      document.getElementById('vol-bgm').addEventListener('input', (e) => {
        this.audio.bgmVol = Number(e.target.value) / 100;
        document.getElementById('vol-bgm-lbl').textContent = `${e.target.value}%`;
      });
      document.getElementById('vol-amb').addEventListener('input', (e) => {
        this.audio.ambVol = Number(e.target.value) / 100;
        document.getElementById('vol-amb-lbl').textContent = `${e.target.value}%`;
        this.audio.setZoom(this.renderer.zoom);
        this.audio.setWeather(this.sim.weather);
      });
      document.getElementById('chk-gh-wav').addEventListener('change', (e) => {
        this.audio.useGithubWav = e.target.checked;
        if (this.audio.useGithubWav) this.audio.preloadGithubWavs();
      });
      document.querySelectorAll('.sfx-pad').forEach(b => {
        b.addEventListener('click', () => {
          this.audio.init();
          pads[Number(b.dataset.pad)][1]();
        });
      });

      const renderCustomMapper = (files) => {
        const area = document.getElementById('custom-sfx-area');
        if (!area) return;
        if (!files || !files.length) {
          area.innerHTML = '<div class="text-amber-300">No WAV files returned yet (or offline in preview). Works live on GitHub Pages!</div>';
          return;
        }
        const slots = [
          'elevator_ding_up', 'elevator_ding_down', 'elevator_doors',
          'build_thud', 'demolish_boom', 'cash_register', 'star_fanfare',
          'fire_alarm', 'bomb_beep', 'morning_birds', 'evening_crickets',
          'metro_horn', 'ui_click'
        ];
        const fileOpts = files.map(f => `<option value="${f}">${f}</option>`).join('');
        const slotOpts = slots.map(s => `<option value="${s}">${s}</option>`).join('');
        area.innerHTML = `
          <div class="flex items-center gap-1.5">
            <select id="sfx-pick-file" class="flex-1 bg-slate-900 border border-slate-600 rounded px-2 py-1 text-[11px] text-white">${fileOpts}</select>
            <button id="sfx-play-file" class="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-semibold">▶ Play</button>
          </div>
          <div class="flex items-center gap-1.5">
            <select id="sfx-pick-slot" class="flex-1 bg-slate-900 border border-slate-600 rounded px-2 py-1 text-[11px] text-white">${slotOpts}</select>
            <button id="sfx-bind-slot" class="px-2.5 py-1 rounded bg-amber-600 hover:bg-amber-500 text-white font-semibold">Assign</button>
          </div>
          <div class="text-[10px] text-slate-400">Found ${files.length} WAV files in your GitHub <code>skytower/assets/sfx/</code> folder.</div>
        `;
        document.getElementById('sfx-play-file').addEventListener('click', () => {
          this.audio.previewRemoteWav(document.getElementById('sfx-pick-file').value);
        });
        document.getElementById('sfx-bind-slot').addEventListener('click', () => {
          const fn = document.getElementById('sfx-pick-file').value;
          const sl = document.getElementById('sfx-pick-slot').value;
          this.audio.setCustomSlot(sl, fn);
          this.showToast(`Assigned ${fn} → ${sl}`, 'success');
        });
      };

      document.getElementById('btn-scan-sfx').addEventListener('click', () => {
        this.audio.init();
        this.audio.fetchGithubSfxList().then(renderCustomMapper);
      });
      if (this.audio.customSfxFiles.length) renderCustomMapper(this.audio.customSfxFiles);
    }

    openHelpModal() {
      this.openModal('📘 SkyTower Architect — Quick Guide', `
        <ul class="list-disc pl-4 space-y-1.5 text-slate-200">
          <li><b>Vertical Logistics First:</b> Agents automatically route across Stairs, Escalators, Standard Elevators, and Express Elevators via <b>Sky Lobbies (15F, 30F, 45F, 60F, 75F, 90F)</b>.</li>
          <li><b>Building Elevators:</b> Select an elevator tool, then <b>click and drag vertically</b> across the floors you want the shaft to span. Click any shaft in Inspect mode to add up to 8 cars, extend floors, toggle stops, or configure <b>Up-Peak / Down-Peak</b> profiles.</li>
          <li><b>Stress &amp; Zoning:</b> Waiting agents shift from <b>Dark (Calm)</b> → <b>Pink (Annoyed)</b> → <b>Red (Furious)</b>. Keep noisy venues (Fast Food, Theaters, Motor Rooms) away from Condos and Hotel Suites.</li>
          <li><b>Controls:</b> Drag canvas (or WASD / Arrows) to pan, Scroll wheel to zoom, <b>Space</b> to Pause/Resume, <b>Esc</b> to cancel tool.</li>
        </ul>
      `);
    }

    showToast(msg, level = 'info') {
      const c = document.getElementById('toast-container');
      const el = document.createElement('div');
      const colors = {
        info: 'bg-slate-800/95 border-sky-400/50 text-sky-100',
        success: 'bg-emerald-900/95 border-emerald-400/60 text-emerald-100',
        warn: 'bg-amber-900/95 border-amber-400/60 text-amber-100',
        error: 'bg-red-900/95 border-red-400/60 text-red-100'
      };
      el.className = `px-3.5 py-2 rounded-xl border text-xs font-medium shadow-lg transition-opacity duration-300 ${colors[level] || colors.info}`;
      el.textContent = msg;
      c.appendChild(el);
      setTimeout(() => { el.style.opacity = '0'; setTimeout(() => el.remove(), 320); }, 3400);
    }
  }
