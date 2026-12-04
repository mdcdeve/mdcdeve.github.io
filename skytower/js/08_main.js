'use strict';

// =========================================================================
  // 7. MAIN BOOTSTRAP & FIXED-TIMESTEP LOOP (15 Hz SIM / 60 FPS RENDER)
  // =========================================================================
  window.onload = () => {
    const canvas = document.getElementById('game-canvas');
    const audio = new AudioEngine();
    const assets = new AssetManager();
    const sim = new SimulationEngine(audio);
    const renderer = new TowerRenderer(canvas, sim, assets);
    const ui = new UIController(sim, renderer, audio);

    const FIXED_DT = 1 / CONFIG.SIM_HZ;
    const minimapEl = document.getElementById('minimap-canvas');
    let accumulator = 0;
    let lastTime = performance.now();
    let hudTimer = 0;
    let miniTimer = 0;

    function loop(now) {
      const dt = Math.min(0.1, (now - lastTime) / 1000);
      lastTime = now;
      if (dt > 0) sim.perf.fps = sim.perf.fps * 0.9 + (1 / dt) * 0.1;

      ui.updateCameraKeyboard(dt);

      accumulator += dt;
      while (accumulator >= FIXED_DT) {
        const t0 = performance.now();
        sim.step(FIXED_DT);
        sim.perf.simMs = sim.perf.simMs * 0.85 + (performance.now() - t0) * 0.15;
        accumulator -= FIXED_DT;
      }

      const alpha = accumulator / FIXED_DT;
      renderer.render(alpha, now / 1000);

      miniTimer += dt;
      if (miniTimer >= 0.1) {
        miniTimer = 0;
        renderer.renderMinimap(minimapEl);
      }

      hudTimer += dt;
      if (hudTimer >= 0.2) {
        hudTimer = 0;
        ui.updateHUD();
        let movingCars = 0;
        for (let i = 0; i < sim.elevators.length; i++) {
          const cs = sim.elevators[i].cars;
          for (let j = 0; j < cs.length; j++) if (cs[j].state === 'moving') movingCars++;
        }
        audio.updateDynamicMix(renderer.zoom, renderer.camY, sim.agents.length, movingCars);
      }

      requestAnimationFrame(loop);
    }

    requestAnimationFrame(loop);
  };
