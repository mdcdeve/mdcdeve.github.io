'use strict';

// =========================================================================
  // 5. HTML5 CANVAS 2D RENDERER (60 FPS INTERPOLATION + SKYBOX + HEATMAPS)
  // =========================================================================
  class TowerRenderer {
    constructor(canvas, sim, assets) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.sim = sim;
      this.assets = assets;

      // Camera in world coordinates (worldX = tiles, worldY = floorWorldIndex)
      this.camX = 70; // center tile
      this.camY = 3.5; // floor ~4.5F
      this.zoom = 1.05; // 0.25 to 2.4

      this.overlay = 'none'; // 'none' | 'eval' | 'traffic' | 'noise' | 'service'
      this.hoverTile = { x: 70, floor: 1 };
      this.activeTool = { mode: 'inspect', itemId: null };
      this.elevatorDrag = null; // { x, startFloor, curFloor }
      this.selectedEntity = null; // { kind: 'room'|'elevator'|'agent', id }

      // Background stars & city skyline silhouettes
      this.stars = Array.from({ length: 85 }, () => ({
        x: Math.random(),
        y: Math.random() * 0.65,
        r: 0.7 + Math.random() * 1.4,
        twinkle: Math.random() * Math.PI * 2
      }));
      this.skyline = Array.from({ length: 34 }, (_, i) => ({
        x: i * 4.5 - 8,
        w: 3 + (i * 7) % 5,
        h: 4 + ((i * 19) % 16)
      }));
      this.rainDrops = Array.from({ length: 120 }, () => ({
        x: Math.random(),
        y: Math.random(),
        len: 10 + Math.random() * 14,
        spd: 0.6 + Math.random() * 0.5
      }));
      this.snowFlakes = Array.from({ length: 95 }, () => ({
        x: Math.random(),
        y: Math.random(),
        r: 1.2 + Math.random() * 2.0,
        spd: 0.12 + Math.random() * 0.18,
        drift: Math.random() * Math.PI * 2
      }));
      this.clouds = Array.from({ length: 9 }, (_, i) => ({
        x: i * 0.13,
        y: 0.08 + (i % 4) * 0.08,
        w: 70 + (i % 3) * 40,
        h: 18 + (i % 2) * 10,
        spd: 0.004 + (i % 3) * 0.002
      }));
      this.lightningAlpha = 0;

      this.resize();
    }

    resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.w = this.canvas.clientWidth || window.innerWidth;
      this.h = this.canvas.clientHeight || window.innerHeight;
      this.canvas.width = Math.floor(this.w * dpr);
      this.canvas.height = Math.floor(this.h * dpr);
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    worldToScreen(tileX, floorIdx) {
      const tw = CONFIG.TILE_W * this.zoom;
      const fh = CONFIG.FLOOR_H * this.zoom;
      const sx = this.w / 2 + (tileX - this.camX) * tw;
      const sy = this.h / 2 - (floorIdx - this.camY) * fh;
      return { x: sx, y: sy };
    }

    screenToWorld(sx, sy) {
      const tw = CONFIG.TILE_W * this.zoom;
      const fh = CONFIG.FLOOR_H * this.zoom;
      const tileX = this.camX + (sx - this.w / 2) / tw;
      const floorIdx = this.camY - (sy - this.h / 2) / fh;
      const fIdxFloor = Math.floor(floorIdx);
      const floor = worldIndexToFloor(Math.max(CONFIG.MIN_FLOOR, Math.min(CONFIG.MAX_FLOOR - 1, fIdxFloor)));
      return { tileX, floorIdx, x: Math.floor(tileX), floor };
    }

    lerpColor(c1, c2, t) {
      const a = Math.max(0, Math.min(1, t));
      const r = Math.round(c1[0] + (c2[0] - c1[0]) * a);
      const g = Math.round(c1[1] + (c2[1] - c1[1]) * a);
      const b = Math.round(c1[2] + (c2[2] - c1[2]) * a);
      return `rgb(${r},${g},${b})`;
    }

    drawSkybox(nowSec) {
      const ctx = this.ctx;
      const hour = this.sim.timeMin / 60;
      const groundY = this.worldToScreen(0, 0).y;

      // Sky gradient matched seamlessly to bg_skyline_day (#39bef6) & bg_skyline_night (#0f1538) + stratosphere altitude tint!
      const altT = Math.max(0, Math.min(1, (this.camY - 20) / 80));
      let topC, botC, nightAlpha = 0;
      if (hour < 5) {
        topC = [8, 12, 34]; botC = [18, 26, 62]; nightAlpha = 1;
      } else if (hour < 7.5) {
        const t = (hour - 5) / 2.5;
        topC = [8 + 30 * t, 12 + 132 * t, 34 + 196 * t];
        botC = [18 + 205 * t, 26 + 150 * t, 62 + 110 * t];
        nightAlpha = 1 - t;
      } else if (hour < 17) {
        topC = [24 - 12 * altT, 138 - 46 * altT, 226 - 35 * altT];
        botC = [66, 194, 248];
        nightAlpha = 0;
      } else if (hour < 20) {
        const t = (hour - 17) / 3;
        topC = [24 - 16 * t, 138 - 124 * t, 226 - 190 * t];
        botC = [66 + 170 * (1 - Math.abs(t - 0.45) * 2) - 48 * t, 194 - 166 * t, 248 - 186 * t];
        nightAlpha = t;
      } else {
        topC = [8, 12, 34]; botC = [18, 26, 62]; nightAlpha = 1;
      }

      if (this.sim.weather === 'overcast') {
        topC = topC.map(v => v * 0.72 + 35);
        botC = botC.map(v => v * 0.72 + 45);
      } else if (this.sim.weather === 'rainy') {
        topC = topC.map(v => v * 0.55 + 22);
        botC = botC.map(v => v * 0.58 + 30);
      }

      const grad = ctx.createLinearGradient(0, 0, 0, Math.max(this.h, groundY));
      grad.addColorStop(0, `rgb(${topC.map(Math.round).join(',')})`);
      grad.addColorStop(1, `rgb(${botC.map(Math.round).join(',')})`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, this.w, Math.max(0, Math.min(this.h, groundY)));

      // Stars at night
      if (nightAlpha > 0.1 && this.sim.weather !== 'rainy') {
        ctx.fillStyle = '#ffffff';
        for (const st of this.stars) {
          const sy = st.y * Math.min(this.h, groundY);
          if (sy < groundY - 20) {
            ctx.globalAlpha = nightAlpha * (0.45 + 0.55 * Math.sin(nowSec * 2 + st.twinkle));
            ctx.beginPath();
            ctx.arc(st.x * this.w, sy, st.r, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.globalAlpha = 1;
      }

      // Sun / Moon arc
      const sunAngle = ((hour - 6) / 12) * Math.PI;
      if (hour >= 5.5 && hour <= 18.5 && this.sim.weather !== 'rainy') {
        const sx = this.w * (0.12 + 0.76 * ((hour - 5.5) / 13));
        const sy = Math.min(groundY - 40, this.h * 0.75 - Math.sin(Math.max(0, sunAngle)) * this.h * 0.6);
        ctx.fillStyle = 'rgba(254, 240, 138, 0.9)';
        ctx.beginPath();
        ctx.arc(sx, sy, 22, 0, Math.PI * 2);
        ctx.fill();
      } else if (nightAlpha > 0.35 && this.sim.weather !== 'rainy') {
        ctx.fillStyle = 'rgba(226, 232, 240, 0.85)';
        ctx.beginPath();
        ctx.arc(this.w * 0.82, this.h * 0.16, 16, 0, Math.PI * 2);
        ctx.fill();
      }

      // Drifting sky clouds
      if (groundY > 40) {
        const cloudCol = this.sim.weather === 'rainy' ? 'rgba(71, 85, 105, 0.5)'
          : (nightAlpha > 0.5 ? 'rgba(51, 65, 85, 0.25)' : 'rgba(255, 255, 255, 0.35)');
        ctx.fillStyle = cloudCol;
        for (const cl of this.clouds) {
          cl.x = (cl.x + cl.spd * 0.016) % 1.25;
          const cx = (cl.x - 0.12) * this.w;
          const cy = cl.y * Math.min(this.h * 0.75, groundY - 30);
          ctx.beginPath();
          ctx.ellipse(cx, cy, cl.w * 0.5, cl.h * 0.5, 0, 0, Math.PI * 2);
          ctx.ellipse(cx + cl.w * 0.25, cy - cl.h * 0.2, cl.w * 0.35, cl.h * 0.45, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Occasional lightning flash in rainy storms
      if (this.sim.weather === 'rainy') {
        if (this.lightningAlpha > 0) {
          ctx.fillStyle = `rgba(224, 242, 254, ${this.lightningAlpha})`;
          ctx.fillRect(0, 0, this.w, Math.max(0, groundY));
          this.lightningAlpha = Math.max(0, this.lightningAlpha - 0.06);
        } else if (Math.random() < 0.0025) {
          this.lightningAlpha = 0.45;
        }
      }

      // Distant parallax panoramic 90s pixel-art city skyline (smooth Day <-> Night crossfade!)
      if (groundY > 0 && groundY < this.h + 450) {
        const useBgImg = this.assets && this.assets.mode !== 'vector' && (this.assets.ready.bgDay || this.assets.ready.bgNight);
        if (useBgImg) {
          // Taller panoramic skyline (~16-20 floors tall) with feathered top edge blending cleanly into upper sky!
          const bgH = Math.max(360, Math.min(920, CONFIG.FLOOR_H * 17 * this.zoom));
          const bgW = bgH * (960 / 380);
          const parallaxX = -((this.camX - 70) * 3.5);
          const drawTiledBg = (img, alpha) => {
            if (!img || alpha <= 0.01) return;
            ctx.save();
            ctx.globalAlpha = alpha;
            ctx.imageSmoothingEnabled = false;
            // Anchor tile #0 centered on screen (seams pushed to far edges & mirrored seamlessly!)
            const originX = (this.w - bgW) * 0.5 + parallaxX;
            const firstIdx = Math.floor(-originX / bgW) - 1;
            const lastIdx = Math.ceil((this.w - originX) / bgW) + 1;
            for (let ti = firstIdx; ti <= lastIdx; ti++) {
              const tx = originX + ti * bgW;
              if (Math.abs(ti) % 2 === 1) {
                ctx.save();
                ctx.translate(tx + bgW, groundY - bgH);
                ctx.scale(-1, 1);
                ctx.drawImage(img, 0, 0, bgW, bgH);
                ctx.restore();
              } else {
                ctx.drawImage(img, tx, groundY - bgH, bgW, bgH);
              }
            }
            ctx.restore();
          };
          drawTiledBg(this.assets.sheets.bgDay, (1 - nightAlpha) * (this.sim.weather === 'rainy' ? 0.65 : 0.92));
          drawTiledBg(this.assets.sheets.bgNight, nightAlpha * 0.96);
        } else {
          ctx.fillStyle = nightAlpha > 0.45 ? 'rgba(15, 23, 42, 0.78)' : 'rgba(71, 85, 105, 0.32)';
          const fh = CONFIG.FLOOR_H * this.zoom;
          const tw = CONFIG.TILE_W * this.zoom;
          for (let bi = 0; bi < this.skyline.length; bi++) {
            const b = this.skyline[bi];
            const bx = this.w / 2 + (b.x - this.camX * 0.35) * tw * 1.4;
            const bw = b.w * tw * 1.5;
            const bh = b.h * fh * 0.48;
            ctx.fillRect(bx, groundY - bh, bw, bh);
          }
        }
      }

      // Underground soil & bedrock below groundY
      if (groundY < this.h) {
        const soilGrad = ctx.createLinearGradient(0, groundY, 0, this.h);
        soilGrad.addColorStop(0, '#3b2f26');
        soilGrad.addColorStop(0.25, '#261f1b');
        soilGrad.addColorStop(1, '#111827');
        ctx.fillStyle = soilGrad;
        ctx.fillRect(0, Math.max(0, groundY), this.w, this.h - Math.max(0, groundY));

        // Street sidewalk & boulevard surface line
        ctx.fillStyle = '#334155';
        ctx.fillRect(0, groundY - 3, this.w, 7);
        ctx.fillStyle = '#94a3b8';
        ctx.fillRect(0, groundY - 3, this.w, 1.5);

        // Moving ground-level boulevard cars
        if (this.zoom >= 0.45) {
          for (const car of this.sim.streetCars) {
            const cx = this.worldToScreen(car.x, 0).x;
            if (cx < -30 || cx > this.w + 30) continue;
            const cw = 18 * this.zoom;
            const ch = 6 * this.zoom;
            ctx.fillStyle = car.color;
            ctx.fillRect(cx, groundY - ch - 2, cw, ch);
            ctx.fillStyle = '#fef08a';
            ctx.fillRect(car.dir > 0 ? cx + cw - 2 : cx, groundY - ch, 2, 2.5 * this.zoom);
          }
        }
      }

      return nightAlpha;
    }

    render(alpha, nowSec) {
      const ctx = this.ctx;
      ctx.save();
      if (this.sim.quakeTimer > 0) {
        const mag = Math.min(7, this.sim.quakeTimer * 2.2);
        ctx.translate((Math.random() - 0.5) * mag * 2, (Math.random() - 0.5) * mag * 2);
      }
      const tw = CONFIG.TILE_W * this.zoom;
      const fh = CONFIG.FLOOR_H * this.zoom;
      const nightAlpha = this.drawSkybox(nowSec);

      // Flying Santa Claus & Reindeer on Q4 Winter Nights!
      if (this.sim.quarter === 4 && nightAlpha > 0.45) {
        this.sim.santaX = (this.sim.santaX + 0.9) % (this.w + 260);
        const sx = this.w + 120 - this.sim.santaX;
        const sy = this.h * 0.16 + Math.sin(nowSec * 2.5) * 14;
        ctx.fillStyle = 'rgba(254, 240, 138, 0.7)';
        for (let st = 1; st <= 5; st++) {
          ctx.fillRect(sx + 28 + st * 11, sy + Math.sin(nowSec * 6 + st) * 4, 2.5, 2.5);
        }
        // Sleigh & reindeer silhouette
        ctx.fillStyle = '#dc2626';
        ctx.fillRect(sx + 10, sy, 18, 7);
        ctx.fillStyle = '#facc15';
        ctx.fillRect(sx + 8, sy + 7, 22, 2);
        ctx.fillStyle = '#92400e';
        ctx.fillRect(sx - 12, sy + 1, 9, 5);
        ctx.fillRect(sx - 24, sy, 9, 5);
        ctx.fillStyle = '#ef4444'; // Rudolph's glowing nose!
        ctx.fillRect(sx - 26, sy + 1, 3, 3);
      }

      // Visible floor bounds
      const minVisIdx = Math.max(CONFIG.MIN_FLOOR, Math.floor(this.camY - (this.h / 2) / fh) - 2);
      const maxVisIdx = Math.min(CONFIG.MAX_FLOOR - 1, Math.ceil(this.camY + (this.h / 2) / fh) + 2);

      // 1. Draw Floor Slabs, Sky Lobby Guides, and Floor Numbers
      for (let idx = minVisIdx; idx <= maxVisIdx; idx++) {
        const f = worldIndexToFloor(idx);
        const topY = this.worldToScreen(0, idx + 1).y;
        const botY = this.worldToScreen(0, idx).y;

        // Sky Lobby dashed guide line
        if (isSkyLobbyFloor(f)) {
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.22)';
          ctx.setLineDash([6, 6]);
          ctx.beginPath();
          ctx.moveTo(0, botY);
          ctx.lineTo(this.w, botY);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        // Built floor structural slab & textured empty corridor backdrop!
        const ext = this.sim.floorExtents[f];
        if (ext) {
          const x1 = this.worldToScreen(ext.minX, idx).x;
          const x2 = this.worldToScreen(ext.maxX, idx).x;
          const slabKey = f < 0 ? 'basement' : 'above';
          const slabRect = ASSET_ATLAS.slabs && ASSET_ATLAS.slabs[slabKey];
          if (slabRect && this.assets && this.assets.mode !== 'vector' && this.assets.ready.slabs && this.assets.sheets.slabs) {
            ctx.save();
            ctx.imageSmoothingEnabled = false;
            const tileW = Math.max(32, fh * (slabRect.w / slabRect.h));
            for (let sx = x1; sx < x2; sx += tileW) {
              const drawW = Math.min(tileW, x2 - sx);
              ctx.drawImage(this.assets.sheets.slabs, slabRect.x, slabRect.y, slabRect.w * (drawW / tileW), slabRect.h, sx, topY, drawW, fh);
            }
            // Subtle open-truss scaffolding accents in unfilled spans between rooms (NEVER on Lobby or Sky Lobby floors!)
            const isLobbyFloor = (f === 1) || (isSkyLobbyFloor(f) && (this.sim.roomsByFloor.get(idx) || []).some(rm => rm.type === 'skylobby'));
            if (f > 1 && !isLobbyFloor && ASSET_ATLAS.transit && ASSET_ATLAS.transit.scaffolding && this.assets.ready.transit) {
              const sc = ASSET_ATLAS.transit.scaffolding;
              ctx.globalAlpha = 0.28;
              const scW = Math.max(24, fh);
              for (let sx = x1; sx < x2; sx += scW) {
                const dw = Math.min(scW, x2 - sx);
                ctx.drawImage(this.assets.sheets.transit, sc.x, sc.y, sc.w * (dw / scW), sc.h, sx, topY, dw, fh);
              }
              ctx.globalAlpha = 1;
            }
            if (nightAlpha > 0.25 && f > 0) {
              ctx.fillStyle = `rgba(10, 18, 42, ${nightAlpha * 0.42})`;
              ctx.fillRect(x1, topY, x2 - x1, fh);
            }
            ctx.restore();
          } else {
            ctx.fillStyle = f < 0 ? '#1e293b' : '#334155';
            ctx.fillRect(x1, topY, x2 - x1, fh);
          }
          // Concrete floor beam + exterior side steel columns
          ctx.fillStyle = '#64748b';
          ctx.fillRect(x1 - 2, botY - Math.max(2, 3 * this.zoom), x2 - x1 + 4, Math.max(2, 3 * this.zoom));
          ctx.fillStyle = '#475569';
          ctx.fillRect(x1 - Math.max(2, 3 * this.zoom), topY, Math.max(2, 3 * this.zoom), fh);
          ctx.fillRect(x2, topY, Math.max(2, 3 * this.zoom), fh);
        }

        // Left-side Floor Label Badge
        if (this.zoom >= 0.35 && (f === 1 || f % 5 === 0 || this.zoom >= 0.65)) {
          const label = formatFloor(f);
          ctx.fillStyle = isSkyLobbyFloor(f) ? 'rgba(14, 165, 233, 0.85)' : (f === 1 ? 'rgba(245, 158, 11, 0.9)' : 'rgba(15, 23, 42, 0.72)');
          ctx.fillRect(8, topY + fh * 0.25, 36, Math.max(14, fh * 0.5));
          ctx.fillStyle = '#f8fafc';
          ctx.font = `600 ${Math.max(9, Math.min(11, fh * 0.32))}px "JetBrains Mono", monospace`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(label, 26, topY + fh * 0.5);
        }
      }

      // 2. Draw Rooms (Spatial floor-bucketed culling — only iterates visible floors!)
      for (let fIdx = minVisIdx - 2; fIdx <= maxVisIdx; fIdx++) {
        const bucket = this.sim.roomsByFloor.get(fIdx);
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          this.drawRoom(bucket[i], tw, fh, nightAlpha, nowSec);
        }
      }

      // 3. Draw Connectors (Stairs & Escalators)
      for (const c of this.sim.connectors) {
        const idx = floorToWorldIndex(c.lowFloor);
        if (idx + 1 < minVisIdx || idx > maxVisIdx) continue;
        this.drawConnector(c, tw, fh, nowSec);
      }

      // 4. Draw Elevator Shafts, Motor Rooms, Cars & Wait Queues
      for (const shaft of this.sim.elevators) {
        this.drawElevatorShaft(shaft, tw, fh, alpha);
      }

      // 5. Draw Autonomous Agents from Contiguous TypedArray ECS Buffer (Zero-GC + 2D Frustum Culling!)
      const halfVisTiles = (this.w / 2) / tw + 3;
      const minVisX = this.camX - halfVisTiles;
      const maxVisX = this.camX + halfVisTiles;
      const ecs = this.sim.ecsRender;
      let visCount = 0;
      const useSheet = this.assets && this.assets.mode !== 'vector' && this.assets.ready.agents && this.assets.sheets.agents;
      const sheet = useSheet ? this.assets.sheets.agents : null;
      const frameCount = sheet ? (sheet.naturalWidth >= 90 ? 4 : 2) : 4;
      const fw = sheet ? Math.floor(sheet.naturalWidth / frameCount) : 28;
      const rh = sheet ? Math.floor(sheet.naturalHeight / 9) : 42;
      const sh = Math.max(14, fh * 0.58);
      const sw = sh * (fw / rh);

      if (useSheet) ctx.imageSmoothingEnabled = false;
      for (let i = 0; i < ecs.count; i++) {
        const ax = ecs.x[i];
        if (ax < minVisX || ax > maxVisX) continue;
        const fIdx = ecs.floorIdx[i];
        if (fIdx < minVisIdx || fIdx > maxVisIdx) continue;
        visCount++;
        const ix = ecs.prevX[i] + (ax - ecs.prevX[i]) * alpha;
        const pos = this.worldToScreen(ix, fIdx);
        const flags = ecs.flags[i];
        const rowIdx = ecs.roleRow[i];

        if (useSheet) {
          const frame = (flags & 1) ? (Math.floor(Math.abs(ix) * 3.2) % frameCount) : 0;
          ctx.save();
          ctx.translate(pos.x, pos.y - sh - 1);
          if (flags & 2) ctx.scale(-1, 1);
          ctx.drawImage(sheet, frame * fw, rowIdx * rh, fw, rh, -sw / 2, 0, sw, sh);
          if (flags & 8) {
            const cw = sw * 0.72, ch = sh * 0.45;
            ctx.fillStyle = '#f8fafc';
            ctx.fillRect(sw * 0.35, sh - ch - 2, cw, ch * 0.72);
            ctx.strokeStyle = '#ca8a04';
            ctx.lineWidth = 1.2;
            ctx.strokeRect(sw * 0.35, sh - ch - 2, cw, ch * 0.78);
            ctx.fillStyle = '#1e293b';
            ctx.fillRect(sw * 0.42, sh - 3, 2.5, 2.5);
            ctx.fillRect(sw * 0.35 + cw - 4, sh - 3, 2.5, 2.5);
          }
          ctx.restore();
          // Crisp miniature context-clue thought bubble above agent!
          const bub = ecs.bubble[i];
          if (bub > 0 && this.zoom >= 0.65) {
            const by = pos.y - sh - 13;
            ctx.fillStyle = bub === 2 ? '#fee2e2' : (bub === 1 ? '#fef3c7' : '#f8fafc');
            ctx.strokeStyle = '#0f172a';
            ctx.lineWidth = 1;
            ctx.fillRect(pos.x - 7, by - 7, 14, 12);
            ctx.strokeRect(pos.x - 7, by - 7, 14, 12);
            ctx.font = '9px sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(bub === 1 ? '⏰' : (bub === 2 ? '💢' : (bub === 3 ? '🪜' : '❤️')), pos.x, by - 0.5);
          }
        } else {
          const h = Math.max(6, fh * 0.36);
          const w = Math.max(3, h * 0.42);
          ctx.fillStyle = rowIdx === 5 ? '#ef4444' : (rowIdx === 4 ? '#ec4899' : (rowIdx === 6 ? '#fbbf24' : '#1e293b'));
          ctx.fillRect(pos.x - w / 2, pos.y - h - 2, w, h * 0.72);
          ctx.fillStyle = '#fed7aa';
          ctx.beginPath();
          ctx.arc(pos.x, pos.y - h - 2, w * 0.55, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      this.sim.perf.visibleAgents = visCount;

      // 5a. Side Entrance Awnings & Brass Street Lamps flanking Floor 1 Main Lobby!
      const ext1F = this.sim.floorExtents[1];
      if (ext1F && this.zoom >= 0.4) {
        const awW = 2.6 * tw;
        const awH = 0.42 * fh;
        const leftPt = this.worldToScreen(ext1F.minX, 0);
        const rightPt = this.worldToScreen(ext1F.maxX, 0);
        const drawAwning = (ax, isLeft) => {
          const xStart = isLeft ? ax - awW : ax;
          const yTop = leftPt.y - fh * 0.68;
          // Striped burgundy & cream classic 90s hotel/tower canopy
          const stripes = 5;
          const sw = awW / stripes;
          for (let s = 0; s < stripes; s++) {
            ctx.fillStyle = s % 2 === 0 ? '#9f1239' : '#fef3c7';
            ctx.beginPath();
            if (isLeft) {
              ctx.moveTo(xStart + s * sw, yTop + awH * 0.45);
              ctx.lineTo(xStart + (s + 1) * sw, yTop + awH * 0.45);
              ctx.lineTo(xStart + (s + 1) * sw + 3, yTop);
              ctx.lineTo(xStart + s * sw + 3, yTop);
            } else {
              ctx.moveTo(xStart + s * sw, yTop + awH * 0.45);
              ctx.lineTo(xStart + (s + 1) * sw, yTop + awH * 0.45);
              ctx.lineTo(xStart + (s + 1) * sw - 3, yTop);
              ctx.lineTo(xStart + s * sw - 3, yTop);
            }
            ctx.closePath();
            ctx.fill();
          }
          // Gold valance trim & brass support posts
          ctx.fillStyle = '#facc15';
          ctx.fillRect(xStart, yTop + awH * 0.45, awW, Math.max(2, 2.5 * this.zoom));
          ctx.fillStyle = '#ca8a04';
          ctx.fillRect(isLeft ? xStart + 2 : xStart + awW - 4, yTop + awH * 0.45, 2.5, leftPt.y - (yTop + awH * 0.45));
          // Warm glowing entrance globe lamp
          ctx.fillStyle = nightAlpha > 0.3 ? '#fef08a' : '#fde68a';
          ctx.beginPath();
          ctx.arc(isLeft ? xStart + 3 : xStart + awW - 3, yTop - 2, Math.max(2.5, 3.5 * this.zoom), 0, Math.PI * 2);
          ctx.fill();
        };
        drawAwning(leftPt.x, true);
        drawAwning(rightPt.x, false);
      }

      // 5b. Rooftop Spire on Highest Built Floor (O(1) zero-allocation lookup)
      const highestF = this.sim.highestFloor;
      const topExt = this.sim.floorExtents[highestF];
      if (topExt && highestF >= 3) {
        const midX = (topExt.minX + topExt.maxX) / 2;
        const roofPos = this.worldToScreen(midX, floorToWorldIndex(highestF) + 1);
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = Math.max(1.5, 2 * this.zoom);
        ctx.beginPath();
        ctx.moveTo(roofPos.x, roofPos.y);
        ctx.lineTo(roofPos.x, roofPos.y - 38 * this.zoom);
        ctx.stroke();
        // Blinking aviation beacon
        const blink = Math.sin(nowSec * 4) > 0;
        ctx.fillStyle = blink ? '#ef4444' : '#7f1d1d';
        ctx.beginPath();
        ctx.arc(roofPos.x, roofPos.y - 38 * this.zoom, Math.max(2, 3 * this.zoom), 0, Math.PI * 2);
        ctx.fill();
      }

      // 5c. Floating Revenue & Event Texts
      for (const ft of this.sim.floatingTexts) {
        const prog = 1 - ft.life / ft.maxLife;
        const pos = this.worldToScreen(ft.x, floorToWorldIndex(ft.floor) + 0.8 + prog * 1.1);
        ctx.globalAlpha = Math.max(0, 1 - prog);
        ctx.fillStyle = ft.color;
        ctx.font = `700 ${Math.max(10, 12 * this.zoom)}px "JetBrains Mono", monospace`;
        ctx.textAlign = 'center';
        ctx.fillText(ft.text, pos.x, pos.y);
      }
      ctx.globalAlpha = 1;

      // 5d. Selected Agent Live Multi-Modal Route & Selected Room Noise Halo
      if (this.selectedEntity) {
        if (this.selectedEntity.kind === 'agent') {
          const ag = this.sim.agents.find(a => a.id === this.selectedEntity.id);
          if (ag && ag.route && ag.route.length > 0) {
            ctx.save();
            ctx.strokeStyle = '#38bdf8';
            ctx.lineWidth = 2.5;
            ctx.setLineDash([6, 4]);
            ctx.beginPath();
            let p0 = this.worldToScreen(ag.x, floorToWorldIndex(ag.floor) + 0.35);
            ctx.moveTo(p0.x, p0.y);
            for (let s = ag.stepIdx; s < ag.route.length; s++) {
              const st = ag.route[s];
              if (st.type === 'walk') {
                const pt = this.worldToScreen(st.targetX, floorToWorldIndex(st.floor) + 0.35);
                ctx.lineTo(pt.x, pt.y);
              } else {
                const pStart = this.worldToScreen(st.x, floorToWorldIndex(st.fromFloor) + 0.35);
                const pEnd = this.worldToScreen(st.x, floorToWorldIndex(st.toFloor) + 0.35);
                ctx.lineTo(pStart.x, pStart.y);
                ctx.lineTo(pEnd.x, pEnd.y);
              }
            }
            ctx.stroke();
            ctx.restore();
          }
        } else if (this.selectedEntity.kind === 'room') {
          const r = this.sim.rooms.find(rm => rm.id === this.selectedEntity.id);
          if (r && ROOM_DEFS[r.type].noiseOut >= 30) {
            const p = this.worldToScreen(r.x - 10, floorToWorldIndex(r.floor) + r.height + 1);
            ctx.fillStyle = 'rgba(249, 115, 22, 0.12)';
            ctx.strokeStyle = 'rgba(249, 115, 22, 0.45)';
            ctx.lineWidth = 1.5;
            ctx.setLineDash([4, 4]);
            ctx.fillRect(p.x, p.y, (r.width + 20) * tw, (r.height + 2) * fh);
            ctx.strokeRect(p.x, p.y, (r.width + 20) * tw, (r.height + 2) * fh);
            ctx.setLineDash([]);
          }
        }
      }

      // 6. Placement Ghost Preview
      this.drawPlacementPreview(tw, fh);

      // 7. Weather Particles: Q4 Winter Snowfall or Rain!
      if (this.sim.quarter === 4) {
        ctx.fillStyle = 'rgba(248, 250, 252, 0.78)';
        for (const sf of this.snowFlakes) {
          sf.y = (sf.y + sf.spd * 0.014) % 1;
          sf.x = (sf.x + Math.sin(nowSec + sf.drift) * 0.0008 + 1) % 1;
          ctx.beginPath();
          ctx.arc(sf.x * this.w, sf.y * this.h, sf.r, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (this.sim.weather === 'rainy') {
        ctx.strokeStyle = 'rgba(186, 230, 253, 0.35)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (const d of this.rainDrops) {
          d.y = (d.y + d.spd * 0.025) % 1;
          d.x = (d.x - 0.004 + 1) % 1;
          const rx = d.x * this.w;
          const ry = d.y * this.h;
          ctx.moveTo(rx, ry);
          ctx.lineTo(rx - 3, ry + d.len);
        }
        ctx.stroke();
      }
      ctx.restore();
    }

    drawRoom(r, tw, fh, nightAlpha, nowSec) {
      const ctx = this.ctx;
      const def = ROOM_DEFS[r.type];
      const idx = floorToWorldIndex(r.floor);
      const hFloors = r.type === 'lobby' ? this.sim.lobbyHeight : r.height;
      const pos = this.worldToScreen(r.x, idx + hFloors);
      const rw = r.width * tw;
      const rh = hFloors * fh;

      // Dynamic Time-of-Day Lighting: Offices stay dark on Weekends, outside 8–17, and until first worker arrives!
      const hour = this.sim.timeMin / 60;
      const isWeekend = this.sim.dayInQuarter === 3;
      let isLit = false;
      if (this.sim.powerOutage) {
        isLit = false;
      } else if (r.type === 'office') {
        isLit = !isWeekend && hour >= 8 && hour < 17 && (r.workersInside > 0) && !r.vacant;
      } else if (r.type === 'condo') {
        isLit = !r.vacant && (hour < 8 || hour >= 17 || isWeekend);
      } else if (def.isHotel) {
        isLit = !r.dirty && (hour >= 16 || hour < 9);
      } else {
        isLit = r.type === 'lobby' || r.type === 'skylobby' || def.cat === 'services' ||
                (hour >= def.openH && hour < def.closeH);
      }

      let fill = def.color;
      if (this.overlay === 'eval') {
        fill = r.satisfaction >= 75 ? '#2563eb' : (r.satisfaction >= 50 ? '#eab308' : '#dc2626');
      } else if (this.overlay === 'noise') {
        fill = r.noiseLevel > def.noiseTol ? '#dc2626' : (r.noiseLevel > 35 ? '#f59e0b' : '#10b981');
      } else if (this.overlay === 'service') {
        const covered = this.sim.rooms.some(rm => rm.type === 'security') && this.sim.rooms.some(rm => rm.type === 'medical');
        fill = r.dirty || r.infested ? '#dc2626' : (covered ? '#0ea5e9' : '#64748b');
      } else if (this.overlay === 'traffic') {
        fill = '#1e293b';
      } else if (this.overlay === 'food_reach' || this.overlay === 'fun_reach' || this.overlay === 'amenity_reach') {
        const val = this.overlay === 'food_reach' ? (r.foodReach ?? 50)
          : (this.overlay === 'fun_reach' ? (r.funReach ?? 50) : (r.amenityReach ?? 50));
        fill = val >= 68 ? '#10b981' : (val >= 35 ? '#f59e0b' : '#dc2626');
      }

      const useFfDeluxe = r.type === 'fastfood' && r.deluxe && this.assets && this.assets.mode !== 'vector' && this.assets.ready.fastfoodDeluxe && this.overlay === 'none';
      const useDeluxeArt = !useFfDeluxe && r.deluxe && this.assets && this.assets.mode !== 'vector' && this.assets.ready.roomsDeluxe && this.overlay === 'none';
      const useFastFoodArt = r.type === 'fastfood' && !r.deluxe && this.assets && this.assets.mode !== 'vector' && this.assets.ready.fastfood && this.overlay === 'none';
      const useVenueDlx = r.deluxe && this.assets && this.assets.mode !== 'vector' && this.assets.ready.roomsVenuesDeluxe && this.overlay === 'none';
      const venueDlxRect = useVenueDlx ? this.assets.getVenueDeluxeSpriteRect(r.type) : null;
      const useExtraDlx = !venueDlxRect && r.deluxe && this.assets && this.assets.mode !== 'vector' && this.assets.ready.roomsExtraDeluxe && this.overlay === 'none';
      const extraDlxRect = useExtraDlx ? this.assets.getExtraDeluxeSpriteRect(r.type) : null;
      const useSvcArt = !venueDlxRect && !extraDlxRect && this.assets && this.assets.mode !== 'vector' && this.assets.ready.roomsServices && this.overlay === 'none';
      const svcRect = useSvcArt ? this.assets.getServiceSpriteRect(r.type) : null;
      const useLmArt = !venueDlxRect && !extraDlxRect && !svcRect && this.assets && this.assets.mode !== 'vector' && this.assets.ready.roomsLandmarks && this.overlay === 'none';
      const lmRect = useLmArt ? this.assets.getLandmarkSpriteRect(r.type) : null;
      const useExtraArt = !venueDlxRect && !extraDlxRect && !svcRect && !lmRect && !r.deluxe && this.assets && this.assets.mode !== 'vector' && this.assets.ready.roomsExtra && this.overlay === 'none';
      const extraRect = useExtraArt ? this.assets.getExtraRoomSpriteRect(r.type) : null;
      const ffDeluxeRect = useFfDeluxe ? this.assets.getFastFoodDeluxeSpriteRect(r.variantIdx || 0) : null;
      const deluxeRect = (!venueDlxRect && !extraDlxRect && useDeluxeArt) ? this.assets.getDeluxeSpriteRect(r.type) : null;
      const ffRect = useFastFoodArt ? this.assets.getFastFoodSpriteRect(r.variantIdx || 0) : null;
      const useOffAnim = r.type === 'office' && !r.deluxe && isLit && this.assets && this.assets.mode !== 'vector' && this.assets.ready.officeAnim && ASSET_ATLAS.officeAnim && this.overlay === 'none';
      const offAnimFrame = useOffAnim ? (Math.floor(nowSec * 1.2 + r.id * 1.7) % ASSET_ATLAS.officeAnim.length) : 0;
      const offAnimRect = useOffAnim ? ASSET_ATLAS.officeAnim[offAnimFrame] : null;
      const useCondoAnim = r.type === 'condo' && !r.deluxe && !r.vacant && isLit && this.assets && this.assets.mode !== 'vector' && this.assets.ready.condoAnim && ASSET_ATLAS.condoAnim && this.overlay === 'none';
      const condoAnimFrame = useCondoAnim ? (Math.floor(nowSec * 0.9 + r.id * 2.3) % ASSET_ATLAS.condoAnim.length) : 0;
      const condoAnimRect = useCondoAnim ? ASSET_ATLAS.condoAnim[condoAnimFrame] : null;
      const useRestAnim = r.type === 'restaurant' && !r.deluxe && isLit && this.assets && this.assets.mode !== 'vector' && this.assets.ready.restaurantAnim && ASSET_ATLAS.restaurantAnim && this.overlay === 'none';
      const restAnimRect = useRestAnim ? ASSET_ATLAS.restaurantAnim[Math.floor(nowSec * 1.1 + r.id * 1.9) % ASSET_ATLAS.restaurantAnim.length] : null;
      const useHotAnim = def.isHotel && !r.deluxe && !r.dirty && isLit && this.assets && this.assets.mode !== 'vector' && this.assets.ready.hotelAnim && ASSET_ATLAS.hotelAnim && this.overlay === 'none';
      const hotAnimRect = useHotAnim ? ASSET_ATLAS.hotelAnim[Math.floor(nowSec * 0.75 + r.id * 2.7) % ASSET_ATLAS.hotelAnim.length] : null;
      const spriteRect = ffDeluxeRect || venueDlxRect || extraDlxRect || svcRect || lmRect || deluxeRect || offAnimRect || condoAnimRect || restAnimRect || hotAnimRect || ffRect || extraRect || ((this.assets && this.assets.mode !== 'vector' && this.assets.ready.rooms && this.overlay === 'none')
        ? this.assets.getRoomSpriteRect(r.type)
        : null);
      const activeSheet = ffDeluxeRect
        ? this.assets.sheets.fastfoodDeluxe
        : (venueDlxRect ? this.assets.sheets.roomsVenuesDeluxe
          : (extraDlxRect ? this.assets.sheets.roomsExtraDeluxe
            : (svcRect ? this.assets.sheets.roomsServices
              : (lmRect ? this.assets.sheets.roomsLandmarks
                : (deluxeRect ? this.assets.sheets.roomsDeluxe
                  : (offAnimRect ? this.assets.sheets.officeAnim
                    : (condoAnimRect ? this.assets.sheets.condoAnim
                      : (restAnimRect ? this.assets.sheets.restaurantAnim
                        : (hotAnimRect ? this.assets.sheets.hotelAnim
                          : (ffRect ? this.assets.sheets.fastfood
                            : (extraRect ? this.assets.sheets.roomsExtra
                              : (this.assets ? this.assets.sheets.rooms : null))))))))))));

      if ((r.type === 'lobby' || r.type === 'skylobby') && this.overlay === 'none' && this.assets && this.assets.mode !== 'vector' && this.assets.ready.lobbyTile && this.assets.sheets.lobbyTile) {
        // Seamless horizontally repeatable Grand Lobby architectural tile!
        const lt = this.assets.sheets.lobbyTile;
        ctx.save();
        ctx.beginPath();
        ctx.rect(pos.x + 1, pos.y + 1, rw - 2, rh - 2);
        ctx.clip();
        ctx.imageSmoothingEnabled = false;
        // Scale tile cleanly to lobby height (so 1x, 2x, 3x lobbies stay crisp & proportionate!)
        const tileW = Math.max(48, rh * (lt.naturalWidth / lt.naturalHeight));
        for (let sx = pos.x; sx < pos.x + rw; sx += tileW) {
          ctx.drawImage(lt, sx, pos.y + 1, tileW + 0.5, rh - 2);
        }
        // Single centered Grand Marble Reception Desk (only when wide enough, never repeated!)
        if (rw >= 64 * this.zoom) {
          const dw = Math.min(rw * 0.28, 62 * this.zoom);
          const dh = Math.min(rh * 0.36, 15 * this.zoom);
          const dx = pos.x + (rw - dw) * 0.5;
          const dy = pos.y + rh - dh - 2;
          ctx.fillStyle = '#e2e8f0';
          ctx.fillRect(dx, dy, dw, dh);
          ctx.fillStyle = '#ca8a04';
          ctx.fillRect(dx - 2, dy, dw + 4, Math.max(2, 3 * this.zoom));
          ctx.strokeStyle = '#475569';
          ctx.lineWidth = 1;
          ctx.strokeRect(dx, dy, dw, dh);
        }
        if (r.type === 'skylobby') {
          ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
          ctx.fillRect(pos.x + 1, pos.y + 1, rw - 2, rh - 2);
        }
        if (!isLit) {
          ctx.fillStyle = 'rgba(10, 16, 32, 0.56)';
          ctx.fillRect(pos.x + 1, pos.y + 1, rw - 2, rh - 2);
        }
        ctx.restore();
      } else if (r.type === 'skybridge' && this.overlay === 'none' && this.assets && this.assets.mode !== 'vector' && this.assets.ready.transit && ASSET_ATLAS.transit.skybridge) {
        const sb = ASSET_ATLAS.transit.skybridge;
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        const tileW = Math.max(24, fh);
        for (let sx = pos.x; sx < pos.x + rw; sx += tileW) {
          const drawW = Math.min(tileW, pos.x + rw - sx);
          ctx.drawImage(this.assets.sheets.transit, sb.x, sb.y, sb.w * (drawW / tileW), sb.h, sx, pos.y, drawW, rh);
        }
        ctx.restore();
      } else if (spriteRect && activeSheet) {
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(
          activeSheet,
          spriteRect.x, spriteRect.y, spriteRect.w, spriteRect.h,
          pos.x + 1, pos.y + 1, rw - 2, rh - 2
        );
        // Dim unlit rooms smoothly at night/after hours
        if (!isLit) {
          ctx.fillStyle = 'rgba(10, 16, 32, 0.56)';
          ctx.fillRect(pos.x + 1, pos.y + 1, rw - 2, rh - 2);
        } else if (r.type === 'skylobby') {
          ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
          ctx.fillRect(pos.x + 1, pos.y + 1, rw - 2, rh - 2);
        } else if (r.type === 'medical' && !svcRect) {
          ctx.fillStyle = 'rgba(239, 68, 68, 0.14)';
          ctx.fillRect(pos.x + 1, pos.y + 1, rw - 2, rh - 2);
        } else if (r.type === 'cathedral') {
          ctx.fillStyle = 'rgba(251, 191, 36, 0.2)';
          ctx.fillRect(pos.x + 1, pos.y + 1, rw - 2, rh - 2);
        }
        ctx.restore();
      } else {
        // Base room fill (Vector fallback or Heatmap mode)
        ctx.fillStyle = fill;
        ctx.globalAlpha = this.overlay !== 'none' ? 0.82 : (isLit ? 0.88 : 0.35);
        ctx.fillRect(pos.x + 1, pos.y + 1, rw - 2, rh - 2);
        ctx.globalAlpha = 1;
      }

      // Architectural interior detail when in Vector mode (skipped when pixel-art sprite is active)
      if (!spriteRect && this.overlay === 'none' && this.zoom >= 0.45) {
        // Window / glass strip
        ctx.fillStyle = isLit ? (nightAlpha > 0.4 ? 'rgba(254, 243, 199, 0.32)' : 'rgba(255, 255, 255, 0.22)') : 'rgba(15, 23, 42, 0.5)';
        ctx.fillRect(pos.x + 4, pos.y + 4, rw - 8, rh * 0.42);

        // Furniture silhouettes by type
        ctx.fillStyle = 'rgba(15, 23, 42, 0.35)';
        if (r.type === 'office') {
          const desks = Math.max(2, Math.floor(r.width / 3));
          for (let d = 0; d < desks; d++) {
            const dx = pos.x + 6 + d * (rw - 12) / desks;
            ctx.fillStyle = 'rgba(15, 23, 42, 0.42)';
            ctx.fillRect(dx, pos.y + rh - 10 * this.zoom, 10 * this.zoom, 6 * this.zoom);
            if (isLit) {
              // Monitor glow + seated worker silhouette
              ctx.fillStyle = 'rgba(125, 211, 252, 0.7)';
              ctx.fillRect(dx + 2 * this.zoom, pos.y + rh - 14 * this.zoom, 5 * this.zoom, 3.5 * this.zoom);
              ctx.fillStyle = 'rgba(15, 23, 42, 0.65)';
              ctx.beginPath();
              ctx.arc(dx + 8 * this.zoom, pos.y + rh - 15 * this.zoom, 2.2 * this.zoom, 0, Math.PI * 2);
              ctx.fill();
            }
          }
        } else if (r.type === 'theater' || r.type === 'partyhall') {
          // Glowing screen or disco lights
          const pulse = 0.5 + 0.5 * Math.sin(nowSec * (r.type === 'partyhall' ? 6 : 2));
          ctx.fillStyle = r.type === 'partyhall'
            ? `rgba(244, 114, 182, ${0.25 + pulse * 0.35})`
            : `rgba(186, 230, 253, ${0.25 + pulse * 0.25})`;
          ctx.fillRect(pos.x + 6, pos.y + 6, rw - 12, rh * 0.45);
        } else if (r.type === 'metro') {
          // Metro platform + animated train
          ctx.fillStyle = 'rgba(15, 23, 42, 0.75)';
          ctx.fillRect(pos.x + 4, pos.y + rh * 0.5, rw - 8, rh * 0.45);
          const tr = this.sim.metroTrain;
          if (tr.state !== 'away') {
            ctx.save();
            ctx.beginPath();
            ctx.rect(pos.x + 2, pos.y, rw - 4, rh);
            ctx.clip();
            const tx = this.worldToScreen(tr.x, 0).x;
            const trainW = 22 * tw;
            ctx.fillStyle = '#e2e8f0';
            ctx.fillRect(tx, pos.y + rh * 0.55, trainW, rh * 0.35);
            ctx.fillStyle = '#38bdf8';
            ctx.fillRect(tx + 4, pos.y + rh * 0.62, trainW - 8, rh * 0.12);
            ctx.restore();
          }
        } else if (r.type === 'lobby' || r.type === 'skylobby') {
          // Pillars
          ctx.fillStyle = 'rgba(255,255,255,0.28)';
          ctx.fillRect(pos.x + 4, pos.y + 2, 4 * this.zoom, rh - 4);
          ctx.fillRect(pos.x + rw - 8 * this.zoom, pos.y + 2, 4 * this.zoom, rh - 4);
        } else if (def.isHotel || r.type === 'condo') {
          // Bed / sofa silhouette
          ctx.fillStyle = 'rgba(255,255,255,0.35)';
          ctx.fillRect(pos.x + 8, pos.y + rh - 9 * this.zoom, Math.min(22 * this.zoom, rw * 0.35), 6 * this.zoom);
        } else if (r.type === 'cathedral') {
          // Arched stained glass
          ctx.fillStyle = 'rgba(254, 240, 138, 0.45)';
          for (let a = 0; a < 4; a++) {
            ctx.beginPath();
            ctx.arc(pos.x + rw * (0.2 + a * 0.2), pos.y + rh * 0.45, Math.min(14, tw * 1.4), Math.PI, 0);
            ctx.fill();
          }
        }
      }

      // Special architectural overlays: Rooftop Helipad + Helicopter, Fire Escape, Fancy 2/3-Story Lobby Chandeliers
      if (this.overlay === 'none') {
        if (r.type === 'helipad') {
          ctx.fillStyle = '#334155';
          ctx.fillRect(pos.x + 1, pos.y + rh - 8 * this.zoom, rw - 2, 8 * this.zoom);
          ctx.strokeStyle = '#facc15';
          ctx.lineWidth = Math.max(1.5, 2 * this.zoom);
          ctx.strokeRect(pos.x + 6, pos.y + rh - 7 * this.zoom, rw - 12, 5 * this.zoom);
          // Animated executive helicopter bobbing/hovering on pad!
          const cycle = (nowSec * 0.22 + r.id) % 4;
          const lift = cycle < 2.2 ? 0 : Math.sin(((cycle - 2.2) / 1.8) * Math.PI) * 28 * this.zoom;
          const hx = pos.x + rw * 0.5;
          const hy = pos.y + rh - 14 * this.zoom - lift;
          ctx.fillStyle = '#1e293b';
          ctx.fillRect(hx - 14 * this.zoom, hy - 6 * this.zoom, 24 * this.zoom, 9 * this.zoom);
          ctx.fillStyle = '#38bdf8';
          ctx.fillRect(hx + 2 * this.zoom, hy - 5 * this.zoom, 7 * this.zoom, 5 * this.zoom);
          ctx.fillStyle = '#facc15';
          ctx.fillRect(hx - 24 * this.zoom, hy - 4 * this.zoom, 12 * this.zoom, 3 * this.zoom);
          // Spinning main rotor blur
          const rSpan = (18 + Math.sin(nowSec * 45) * 6) * this.zoom;
          ctx.strokeStyle = '#e2e8f0';
          ctx.beginPath();
          ctx.moveTo(hx - rSpan, hy - 9 * this.zoom);
          ctx.lineTo(hx + rSpan, hy - 9 * this.zoom);
          ctx.stroke();
        } else if (r.type === 'fire_escape') {
          ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
          ctx.fillRect(pos.x + 1, pos.y + 1, rw - 2, rh - 2);
          ctx.strokeStyle = '#ef4444';
          ctx.lineWidth = Math.max(1.5, 2 * this.zoom);
          ctx.beginPath();
          ctx.moveTo(pos.x + 4, pos.y + rh - 3);
          ctx.lineTo(pos.x + rw - 4, pos.y + rh * 0.5);
          ctx.lineTo(pos.x + 4, pos.y + 4);
          ctx.stroke();
        } else if (r.type === 'lobby' && this.sim.lobbyHeight >= 2) {
          // Fancy 2-Story / 3-Story Grand Atrium Gold Archway & Chandelier Accent!
          ctx.strokeStyle = 'rgba(250, 204, 21, 0.75)';
          ctx.lineWidth = Math.max(1.5, 2 * this.zoom);
          ctx.strokeRect(pos.x + 3, pos.y + 3, rw - 6, rh - 6);
          ctx.fillStyle = 'rgba(254, 240, 138, 0.85)';
          ctx.beginPath();
          ctx.arc(pos.x + rw / 2, pos.y + 12 * this.zoom, Math.max(3, 5 * this.zoom), 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Office & Condo animations are now handled cleanly by 5-frame sprite sheets (no floating overlay dots!)

      // Q4 Winter Twinkling Christmas Tree inside Main Lobby!
      if (r.type === 'lobby' && this.sim.quarter === 4 && this.overlay === 'none' && r.id % 2 === 0) {
        const tx = pos.x + rw * 0.5;
        const ty = pos.y + rh - 3;
        const th = Math.min(rh * 0.78, 30 * this.zoom);
        ctx.fillStyle = '#15803d';
        ctx.beginPath();
        ctx.moveTo(tx, ty - th);
        ctx.lineTo(tx - th * 0.42, ty);
        ctx.lineTo(tx + th * 0.42, ty);
        ctx.closePath();
        ctx.fill();
        // Twinkling ornaments & gold star
        const twk = Math.floor(nowSec * 4) % 2;
        ctx.fillStyle = twk ? '#ef4444' : '#38bdf8';
        ctx.fillRect(tx - 3, ty - th * 0.38, 2.5, 2.5);
        ctx.fillStyle = twk ? '#facc15' : '#ec4899';
        ctx.fillRect(tx + 2, ty - th * 0.62, 2.5, 2.5);
        ctx.fillStyle = '#fef08a';
        ctx.fillRect(tx - 1.5, ty - th - 2, 3, 3);
      }

      // Deluxe gold trim
      if (r.deluxe && this.overlay === 'none') {
        ctx.fillStyle = '#facc15';
        ctx.fillRect(pos.x + 1, pos.y + 1, rw - 2, Math.max(2, 2.5 * this.zoom));
      }

      // Room border
      const isSelected = this.selectedEntity && this.selectedEntity.kind === 'room' && this.selectedEntity.id === r.id;
      ctx.strokeStyle = isSelected ? '#38bdf8' : (r.deluxe ? 'rgba(250, 204, 21, 0.7)' : 'rgba(15, 23, 42, 0.85)');
      ctx.lineWidth = isSelected ? 2.5 : 1;
      ctx.strokeRect(pos.x + 0.5, pos.y + 0.5, rw - 1, rh - 1);

      // Construction Scaffolding Overlay when newly built!
      if (r.buildTimer > 0) {
        const sc = ASSET_ATLAS.transit && ASSET_ATLAS.transit.scaffolding;
        if (sc && this.assets && this.assets.ready.transit && this.assets.sheets.transit) {
          ctx.save();
          ctx.imageSmoothingEnabled = false;
          const tileW = Math.max(24, fh);
          for (let sx = pos.x; sx < pos.x + rw; sx += tileW) {
            const drawW = Math.min(tileW, pos.x + rw - sx);
            ctx.drawImage(this.assets.sheets.transit, sc.x, sc.y, sc.w * (drawW / tileW), sc.h, sx, pos.y, drawW, rh);
          }
          ctx.restore();
        } else {
          ctx.fillStyle = 'rgba(249, 115, 22, 0.35)';
          ctx.fillRect(pos.x, pos.y, rw, rh);
        }
        // Animated welding sparks + progress bar
        const pct = Math.max(0, Math.min(1, 1 - r.buildTimer / 2.6));
        ctx.fillStyle = '#facc15';
        const sparkX = pos.x + ((nowSec * 90 + r.id * 37) % Math.max(10, rw - 6));
        ctx.fillRect(sparkX, pos.y + rh * 0.45, 3, 3);
        ctx.fillStyle = 'rgba(15, 23, 42, 0.8)';
        ctx.fillRect(pos.x + 6, pos.y + rh - 7, rw - 12, 4);
        ctx.fillStyle = '#38bdf8';
        ctx.fillRect(pos.x + 6, pos.y + rh - 7, (rw - 12) * pct, 4);
      }

      // Status icons: Fire, Infestation, Dirty
      if (r.onFire) {
        const flicker = 0.65 + 0.35 * Math.sin(nowSec * 16);
        ctx.fillStyle = `rgba(239, 68, 68, ${flicker * 0.7})`;
        ctx.fillRect(pos.x, pos.y, rw, rh);
        ctx.font = `${Math.max(12, 16 * this.zoom)}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('🔥', pos.x + rw / 2, pos.y + rh / 2);
      } else if (r.infested) {
        ctx.fillStyle = 'rgba(120, 53, 15, 0.72)';
        ctx.fillRect(pos.x, pos.y, rw, rh);
        ctx.fillStyle = '#fef08a';
        ctx.font = `bold ${Math.max(9, 10 * this.zoom)}px Inter, sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillText('🪳 CLOSED', pos.x + rw / 2, pos.y + rh / 2);
      } else if (r.vacant) {
        // Dim empty interior + crisp retro 90s "FOR SALE" / "FOR LEASE" architectural sign banner!
        ctx.fillStyle = 'rgba(15, 23, 42, 0.68)';
        ctx.fillRect(pos.x + 1, pos.y + 1, rw - 2, rh - 2);
        const isNewListing = (r.type === 'condo' && !r.sold) || (r.leaseProgress > 0 && r.leaseProgress < 100);
        const signText = r.type === 'condo' ? (isNewListing ? 'FOR SALE' : 'VACANT • RESELL') : (isNewListing ? 'FOR LEASE' : 'VACANT');
        const bw = Math.min(rw - 8, Math.max(46, 72 * this.zoom));
        const bh = Math.min(rh - 8, Math.max(13, 18 * this.zoom));
        const bx = pos.x + (rw - bw) / 2;
        const by = pos.y + (rh - bh) / 2;
        ctx.fillStyle = isNewListing ? '#1e3a8a' : '#7f1d1d';
        ctx.fillRect(bx, by, bw, bh);
        ctx.strokeStyle = isNewListing ? '#38bdf8' : '#fb7185';
        ctx.lineWidth = 1.4;
        ctx.strokeRect(bx, by, bw, bh);
        ctx.fillStyle = '#f8fafc';
        ctx.font = `bold ${Math.max(7, 9 * this.zoom)}px "JetBrains Mono", monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(signText, pos.x + rw / 2, pos.y + rh / 2);
        // Subtle buyer interest progress bar along bottom edge
        if (isNewListing && r.leaseProgress > 0) {
          ctx.fillStyle = '#38bdf8';
          ctx.fillRect(bx + 2, by + bh - 3, (bw - 4) * (r.leaseProgress / 100), 2);
        }
      } else if (r.dirty) {
        ctx.fillStyle = 'rgba(251, 191, 36, 0.9)';
        ctx.font = `bold ${Math.max(8, 9 * this.zoom)}px Inter, sans-serif`;
        ctx.textAlign = 'right';
        ctx.fillText('🧹', pos.x + rw - 4, pos.y + 12 * this.zoom);
      }

      // Subtle corner label tag (only on hover/select or vector mode so pixel art shines!)
      if (this.zoom >= 0.55 && rw > 42 && !r.onFire && !r.infested && (!spriteRect || isSelected)) {
        if (spriteRect && isSelected) {
          ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
          ctx.fillRect(pos.x + 4, pos.y + 3, Math.min(rw - 8, 92), 14);
        }
        ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
        ctx.font = `600 ${Math.max(8, Math.min(11, 10 * this.zoom))}px Inter, sans-serif`;
        ctx.textAlign = spriteRect ? 'left' : 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(getRoomDisplayName(r), spriteRect ? pos.x + 8 : pos.x + rw / 2, spriteRect ? pos.y + 10 : pos.y + rh * 0.52);
      }
    }

    drawConnector(c, tw, fh, nowSec) {
      const ctx = this.ctx;
      const lowIdx = floorToWorldIndex(c.lowFloor);
      const highIdx = floorToWorldIndex(c.highFloor);
      const span = Math.max(1, highIdx - lowIdx);
      const botPos = this.worldToScreen(c.x, lowIdx);
      const topPos = this.worldToScreen(c.x, highIdx);
      const w = c.width * tw;
      const totalH = botPos.y - topPos.y;
      const isSel = this.selectedEntity && this.selectedEntity.kind === 'connector' && this.selectedEntity.id === c.id;

      // Selection halo
      if (isSel) {
        ctx.fillStyle = 'rgba(56, 189, 248, 0.2)';
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2;
        ctx.fillRect(topPos.x - 2, topPos.y, w + 4, totalH);
        ctx.strokeRect(topPos.x - 2, topPos.y, w + 4, totalH);
      }

      // Main diagonal rail + upper handrail
      ctx.strokeStyle = c.type === 'escalator' ? '#38bdf8' : '#cbd5e1';
      ctx.lineWidth = Math.max(2, 2.8 * this.zoom);
      ctx.beginPath();
      ctx.moveTo(botPos.x + 3, botPos.y - 3);
      ctx.lineTo(botPos.x + w - 3, topPos.y + 3);
      ctx.stroke();

      ctx.strokeStyle = c.type === 'escalator' ? 'rgba(186, 230, 253, 0.6)' : 'rgba(241, 245, 249, 0.45)';
      ctx.lineWidth = Math.max(1, 1.5 * this.zoom);
      ctx.beginPath();
      ctx.moveTo(botPos.x + 3, botPos.y - 10 * this.zoom);
      ctx.lineTo(botPos.x + w - 3, topPos.y - 4 * this.zoom);
      ctx.stroke();

      // Steps / moving escalator treads scaled cleanly to span!
      const steps = 6 * span;
      const phase = c.type === 'escalator' ? (nowSec * 1.4) % 1 : 0;
      ctx.fillStyle = c.type === 'escalator' ? '#7dd3fc' : '#94a3b8';
      for (let s = 0; s < steps; s++) {
        const t = (s + phase) / steps;
        const sx = botPos.x + 3 + (w - 6) * t;
        const sy = botPos.y - 3 - (totalH - 6) * t;
        ctx.fillRect(sx - 2, sy - 1.5, 4, 3);
      }
    }

    drawElevatorShaft(shaft, tw, fh, alpha) {
      const ctx = this.ctx;
      const lowIdx = floorToWorldIndex(shaft.lowFloor);
      const highIdx = floorToWorldIndex(shaft.highFloor);
      const topPos = this.worldToScreen(shaft.x, highIdx + 1);
      const botPos = this.worldToScreen(shaft.x, lowIdx);
      const sw = shaft.width * tw;
      const sh = botPos.y - topPos.y;

      // Architectural 16-bit Translucent Elevator Shaft Tiles (rooms behind stay visible!)
      const shPrefix = shaft.type === 'elevator_dbl' ? 'dbl' : (shaft.type === 'elevator_exp' ? 'exp' : (shaft.type === 'elevator_svc' ? 'svc' : 'std'));
      const shRect = ASSET_ATLAS.transit && ASSET_ATLAS.transit[`${shPrefix}_shaft`];
      if (shRect && this.assets && this.assets.mode !== 'vector' && this.assets.ready.transit && this.assets.sheets.transit) {
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        for (let fIdx = lowIdx; fIdx <= highIdx; fIdx++) {
          const segY = this.worldToScreen(shaft.x, fIdx + 1).y;
          ctx.drawImage(this.assets.sheets.transit, shRect.x, shRect.y, shRect.w, shRect.h, topPos.x, segY, sw, fh);
        }
        ctx.restore();
      } else {
        ctx.fillStyle = shaft.type === 'elevator_exp' ? 'rgba(14, 116, 144, 0.34)'
          : (shaft.type === 'elevator_svc' ? 'rgba(20, 83, 45, 0.34)' : 'rgba(15, 23, 42, 0.46)');
        ctx.fillRect(topPos.x, topPos.y, sw, sh);
      }

      // Motor room on top of shaft
      if (this.assets && this.assets.mode !== 'vector' && this.assets.ready.transit) {
        const mr = ASSET_ATLAS.transit.motor;
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(this.assets.sheets.transit, mr.x, mr.y, mr.w, mr.h, topPos.x - 2, topPos.y - fh * 0.42, sw + 4, fh * 0.42);
      } else {
        ctx.fillStyle = '#334155';
        ctx.fillRect(topPos.x - 2, topPos.y - fh * 0.32, sw + 4, fh * 0.32);
        ctx.strokeStyle = '#64748b';
        ctx.strokeRect(topPos.x - 2, topPos.y - fh * 0.32, sw + 4, fh * 0.32);
      }

      // Served floor ticks + Traffic heatmap
      for (const f of getFloorsBetween(shaft.lowFloor, shaft.highFloor)) {
        const fIdx = floorToWorldIndex(f);
        const fy = this.worldToScreen(shaft.x, fIdx + 1).y;
        const served = shaft.servedFloors.has(f);
        if (served) {
          ctx.fillStyle = shaft.type === 'elevator_exp' ? '#38bdf8' : '#cbd5e1';
          ctx.fillRect(topPos.x, fy + fh * 0.45, 3, 4);
          ctx.fillRect(topPos.x + sw - 3, fy + fh * 0.45, 3, 4);
        }
        const qLen = (shaft.waitQueues[f] || []).length;
        if (qLen > 0) {
          // Glowing call indicator on shaft door frame
          ctx.fillStyle = qLen > 6 ? '#ef4444' : '#facc15';
          ctx.fillRect(topPos.x - 4, fy + fh * 0.28, 3, fh * 0.44);
          if (this.zoom >= 0.5) {
            ctx.fillStyle = qLen > 6 ? 'rgba(239,68,68,0.9)' : 'rgba(250,204,21,0.9)';
            ctx.font = `bold ${Math.max(8, 9 * this.zoom)}px "JetBrains Mono", monospace`;
            ctx.textAlign = 'right';
            ctx.fillText(`Q:${qLen}`, topPos.x - 6, fy + fh * 0.55);
          }
        }
        if (this.overlay === 'traffic' && qLen > 0) {
          ctx.fillStyle = qLen > 8 ? 'rgba(239, 68, 68, 0.75)' : 'rgba(245, 158, 11, 0.65)';
          ctx.fillRect(topPos.x - 10, fy, sw + 20, fh);
        }
      }

      // Cars
      for (const car of shaft.cars) {
        const interpIdx = car.prevFloorPos + (car.floorPos - car.prevFloorPos) * alpha;
        const carY = this.worldToScreen(shaft.x, interpIdx + 1).y;
        // Cable
        ctx.strokeStyle = 'rgba(203, 213, 225, 0.5)';
        ctx.beginPath();
        ctx.moveTo(topPos.x + sw / 2, topPos.y);
        ctx.lineTo(topPos.x + sw / 2, carY + 2);
        ctx.stroke();

        // Car body (90s pixel-art sprite or vector — Double-Decker draws stacked twin cabs!)
        if (this.assets && this.assets.mode !== 'vector' && this.assets.ready.transit) {
          const prefix = shaft.type === 'elevator_dbl' ? 'dbl' : (shaft.type === 'elevator_exp' ? 'exp' : (shaft.type === 'elevator_svc' ? 'svc' : 'std'));
          const key = `${prefix}_${car.state === 'doors_open' ? 'open' : 'closed'}`;
          const cr = ASSET_ATLAS.transit[key];
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(this.assets.sheets.transit, cr.x, cr.y, cr.w, cr.h, topPos.x + 2, carY + 2, sw - 4, fh - 4);
          if (shaft.type === 'elevator_dbl') {
            // Second upper deck cab right above!
            ctx.drawImage(this.assets.sheets.transit, cr.x, cr.y, cr.w, cr.h, topPos.x + 2, carY - fh + 4, sw - 4, fh - 4);
          }
        } else {
          const carColor = shaft.type === 'elevator_exp' ? '#38bdf8'
            : (shaft.type === 'elevator_svc' ? '#2dd4bf' : '#f8fafc');
          ctx.fillStyle = car.state === 'doors_open' ? '#fde047' : carColor;
          ctx.fillRect(topPos.x + 3, carY + 3, sw - 6, fh - 6);
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 1.2;
          ctx.strokeRect(topPos.x + 3, carY + 3, sw - 6, fh - 6);
        }

        // Passenger count inside car
        if (car.passengers.length > 0 && this.zoom >= 0.45) {
          ctx.fillStyle = '#0f172a';
          ctx.font = `bold ${Math.max(8, 9 * this.zoom)}px "JetBrains Mono", monospace`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(String(car.passengers.length), topPos.x + sw / 2, carY + fh / 2);
        }
      }

      // Selection highlight
      const isSelected = this.selectedEntity && this.selectedEntity.kind === 'elevator' && this.selectedEntity.id === shaft.id;
      ctx.strokeStyle = isSelected ? '#38bdf8' : 'rgba(148, 163, 184, 0.45)';
      ctx.lineWidth = isSelected ? 2.5 : 1;
      ctx.strokeRect(topPos.x, topPos.y, sw, sh);
    }

    renderMinimap(miniCanvas) {
      if (!miniCanvas || miniCanvas.parentElement.classList.contains('hidden')) return;
      const ctx = miniCanvas.getContext('2d');
      const mw = miniCanvas.width;
      const mh = miniCanvas.height;
      ctx.clearRect(0, 0, mw, mh);

      // Sky & underground split (B10..100F -> 110 floors total)
      const totalFloors = CONFIG.MAX_FLOOR - CONFIG.MIN_FLOOR;
      const floorToMiniY = (fIdx) => mh - ((fIdx - CONFIG.MIN_FLOOR) / totalFloors) * mh;
      const groundMiniY = floorToMiniY(0);

      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 0, mw, groundMiniY);
      ctx.fillStyle = '#261f1b';
      ctx.fillRect(0, groundMiniY, mw, mh - groundMiniY);

      // Sky Lobby guide ticks
      ctx.fillStyle = 'rgba(56, 189, 248, 0.25)';
      for (const sf of CONFIG.SKY_LOBBIES) {
        ctx.fillRect(0, floorToMiniY(floorToWorldIndex(sf)), mw, 1);
      }

      // Rooms
      for (const r of this.sim.rooms) {
        const def = ROOM_DEFS[r.type];
        const rx = (r.x / CONFIG.GRID_WIDTH) * mw;
        const rw = Math.max(2, (r.width / CONFIG.GRID_WIDTH) * mw);
        const ry = floorToMiniY(floorToWorldIndex(r.floor) + r.height);
        const rh = Math.max(1.5, (r.height / totalFloors) * mh);
        ctx.fillStyle = r.onFire ? '#ef4444' : def.color;
        ctx.fillRect(rx, ry, rw, rh);
      }

      // Elevators
      ctx.fillStyle = '#f8fafc';
      for (const el of this.sim.elevators) {
        const ex = (el.x / CONFIG.GRID_WIDTH) * mw;
        const ew = Math.max(1.5, (el.width / CONFIG.GRID_WIDTH) * mw);
        const yTop = floorToMiniY(floorToWorldIndex(el.highFloor) + 1);
        const yBot = floorToMiniY(floorToWorldIndex(el.lowFloor));
        ctx.fillStyle = el.type === 'elevator_exp' ? '#38bdf8' : '#e2e8f0';
        ctx.fillRect(ex, yTop, ew, Math.max(2, yBot - yTop));
      }

      // Current viewport box
      const visTilesW = this.w / (CONFIG.TILE_W * this.zoom);
      const visFloorsH = this.h / (CONFIG.FLOOR_H * this.zoom);
      const vx = ((this.camX - visTilesW / 2) / CONFIG.GRID_WIDTH) * mw;
      const vw = (visTilesW / CONFIG.GRID_WIDTH) * mw;
      const vy = floorToMiniY(this.camY + visFloorsH / 2);
      const vh = (visFloorsH / totalFloors) * mh;
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(vx, vy, vw, vh);
    }

    drawPlacementPreview(tw, fh) {
      const { mode, itemId } = this.activeTool;
      if (mode === 'inspect') return;
      const ctx = this.ctx;
      const { x, floor } = this.hoverTile;

      if (mode === 'demolish') {
        const pos = this.worldToScreen(x, floorToWorldIndex(floor) + 1);
        ctx.fillStyle = 'rgba(239, 68, 68, 0.35)';
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 2;
        ctx.fillRect(pos.x, pos.y, tw * 4, fh);
        ctx.strokeRect(pos.x, pos.y, tw * 4, fh);
        return;
      }

      if (mode === 'relocate') {
        const rm = this.sim.roomById.get(itemId);
        if (!rm) return;
        const def = ROOM_DEFS[rm.type];
        const chk = this.sim.canPlaceRoom(rm.type, x, floor, rm.id);
        const pos = this.worldToScreen(x, floorToWorldIndex(floor) + def.height);
        ctx.fillStyle = chk.ok ? 'rgba(56, 189, 248, 0.38)' : 'rgba(239, 68, 68, 0.38)';
        ctx.strokeStyle = chk.ok ? '#38bdf8' : '#f87171';
        ctx.lineWidth = 2;
        ctx.fillRect(pos.x, pos.y, def.width * tw, def.height * fh);
        ctx.strokeRect(pos.x, pos.y, def.width * tw, def.height * fh);
        ctx.fillStyle = '#ffffff';
        ctx.font = '600 11px Inter, sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText(chk.ok ? `Move ${getRoomDisplayName(rm)} here ($5,000)` : chk.reason, pos.x + 4, pos.y - 6);
        return;
      }

      if (ROOM_DEFS[itemId]) {
        const def = ROOM_DEFS[itemId];
        const chk = this.sim.canPlaceRoom(itemId, x, floor);
        const idx = floorToWorldIndex(floor);
        const pos = this.worldToScreen(x, idx + def.height);
        ctx.fillStyle = chk.ok ? 'rgba(34, 197, 94, 0.35)' : 'rgba(239, 68, 68, 0.38)';
        ctx.strokeStyle = chk.ok ? '#4ade80' : '#f87171';
        ctx.lineWidth = 2;
        ctx.fillRect(pos.x, pos.y, def.width * tw, def.height * fh);
        ctx.strokeRect(pos.x, pos.y, def.width * tw, def.height * fh);
        if (!chk.ok) {
          ctx.fillStyle = '#fecaca';
          ctx.font = '600 11px Inter, sans-serif';
          ctx.textAlign = 'left';
          ctx.fillText(chk.reason, pos.x + 4, pos.y - 6);
        }
      } else if (itemId === 'stairs' || itemId === 'escalator') {
        const def = TRANSIT_DEFS[itemId];
        const chk = this.sim.canPlaceConnector(itemId, x, floor);
        const pos = this.worldToScreen(x, floorToWorldIndex(floor) + 2);
        ctx.fillStyle = chk.ok ? 'rgba(34, 197, 94, 0.35)' : 'rgba(239, 68, 68, 0.38)';
        ctx.strokeStyle = chk.ok ? '#4ade80' : '#f87171';
        ctx.lineWidth = 2;
        ctx.fillRect(pos.x, pos.y + fh, def.width * tw, fh);
        ctx.strokeRect(pos.x, pos.y + fh, def.width * tw, fh);
      } else if (TRANSIT_DEFS[itemId]) {
        const def = TRANSIT_DEFS[itemId];
        const drag = this.elevatorDrag;
        const lowF = drag ? Math.min(drag.startFloor, drag.curFloor) : floor;
        const highF = drag ? Math.max(drag.startFloor, drag.curFloor) : nextFloorUp(floor);
        const useX = drag ? drag.x : x;
        const chk = this.sim.canPlaceElevator(itemId, useX, lowF, highF);
        const topPos = this.worldToScreen(useX, floorToWorldIndex(highF) + 1);
        const botPos = this.worldToScreen(useX, floorToWorldIndex(lowF));
        ctx.fillStyle = chk.ok ? 'rgba(56, 189, 248, 0.35)' : 'rgba(239, 68, 68, 0.38)';
        ctx.strokeStyle = chk.ok ? '#38bdf8' : '#f87171';
        ctx.lineWidth = 2;
        ctx.fillRect(topPos.x, topPos.y, def.width * tw, botPos.y - topPos.y);
        ctx.strokeRect(topPos.x, topPos.y, def.width * tw, botPos.y - topPos.y);
        ctx.fillStyle = '#ffffff';
        ctx.font = '600 11px Inter, sans-serif';
        ctx.textAlign = 'left';
        const txt = chk.ok ? `${formatFloor(lowF)} → ${formatFloor(highF)} ($${chk.totalCost.toLocaleString()})` : chk.reason;
        ctx.fillText(txt, topPos.x + 4, topPos.y - 6);
      }
    }
  }
