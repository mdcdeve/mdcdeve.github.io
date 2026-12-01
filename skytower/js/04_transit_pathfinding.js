'use strict';

// =========================================================================
  // 3. DATA STRUCTURES: ELEVATOR CAR, ELEVATOR SHAFT, PATHFINDING GRAPH
  // =========================================================================
  class ElevatorCar {
    constructor(id, shaftId, startFloor) {
      this.id = id;
      this.shaftId = shaftId;
      this.floorPos = floorToWorldIndex(startFloor); // float world index
      this.prevFloorPos = this.floorPos;
      this.targetFloor = null; // logical floor
      this.direction = 0; // 1 up, -1 down, 0 idle
      this.state = 'idle'; // 'idle' | 'moving' | 'doors_open'
      this.doorTimer = 0;
      this.passengers = []; // agent IDs
      this.stops = new Set(); // logical floors requested from inside
    }
  }

  class ElevatorShaft {
    constructor(id, type, x, lowFloor, highFloor) {
      this.id = id;
      this.type = type; // elevator_std | elevator_svc | elevator_exp
      this.x = x;
      this.width = TRANSIT_DEFS[type].width;
      this.lowFloor = lowFloor;
      this.highFloor = highFloor;
      this.servedFloors = new Set();
      this.profile = 'custom'; // 'custom' (24h timeline) | 'auto' | 'standard' | 'up_peak' | 'down_peak'
      // 24-hour granular schedule: 'S'=Standard, 'U'=Up-Peak, 'D'=Down-Peak, 'X'=Express Fast-Turn
      this.hourlySchedule = Array.from({ length: 24 }, (_, h) =>
        (h >= 7 && h <= 10) ? 'U' : ((h >= 16 && h <= 19) ? 'D' : 'S')
      );
      this.doorDwellSec = 0.85;
      this.cars = [new ElevatorCar(1, id, lowFloor)];
      this.waitQueues = {}; // floor -> [agentId, ...]
      this.totalWaitSamples = 0;
      this.avgWaitSec = 0;
      this.tripsCompleted = 0;
      this.totalServed = 0;
      this.initDefaultServedFloors();
    }

    initDefaultServedFloors() {
      this.servedFloors.clear();
      const floors = getFloorsBetween(this.lowFloor, this.highFloor);
      for (const f of floors) {
        if (this.type === 'elevator_exp') {
          if (f === 1 || f < 0 || isSkyLobbyFloor(f)) {
            this.servedFloors.add(f);
          }
        } else {
          this.servedFloors.add(f);
        }
      }
    }

    canServeFloor(f, lobbyHeight = 1) {
      if (floorToWorldIndex(f) < floorToWorldIndex(this.lowFloor) ||
          floorToWorldIndex(f) > floorToWorldIndex(this.highFloor)) return false;
      // Open-air multi-story lobby atrium floors (e.g. 2F in 2-story lobby) cannot be served!
      if (f >= 2 && f <= lobbyHeight) return false;
      if (this.type === 'elevator_exp') {
        return f === 1 || f < 0 || isSkyLobbyFloor(f);
      }
      return true;
    }

    getEffectiveProfile(hour) {
      if (this.profile === 'custom' && Array.isArray(this.hourlySchedule)) {
        const code = this.hourlySchedule[Math.floor(hour) % 24] || 'S';
        if (code === 'U') return 'up_peak';
        if (code === 'D') return 'down_peak';
        if (code === 'X') return 'express_turn';
        return 'standard';
      }
      if (this.profile !== 'auto') return this.profile;
      if (hour >= 7 && hour < 10.5) return 'up_peak';
      if (hour >= 16.5 && hour < 19.5) return 'down_peak';
      return 'standard';
    }

    applySchedulePreset(preset) {
      this.profile = 'custom';
      for (let h = 0; h < 24; h++) {
        if (preset === 'office') this.hourlySchedule[h] = (h >= 7 && h <= 10) ? 'U' : ((h >= 16 && h <= 19) ? 'D' : (h === 12 || h === 13 ? 'X' : 'S'));
        else if (preset === 'hotel') this.hourlySchedule[h] = (h >= 8 && h <= 11) ? 'D' : ((h >= 15 && h <= 21) ? 'U' : 'S');
        else this.hourlySchedule[h] = 'S';
      }
    }
  }

  // Multi-modal Pathfinding Graph (Corridors + Stairs/Escalators + Elevators)
  class PathfindingGraph {
    constructor(sim) {
      this.sim = sim;
      this.dirty = true;
      this.connByFloor = new Map();
      this.shaftsByFloor = new Map();
      this.routeCache = new Map();
      this.cacheHits = 0;
      this.cacheLookups = 0;
    }

    invalidate() {
      this.dirty = true;
      this.routeCache.clear();
    }

    rebuildCache() {
      this.connByFloor.clear();
      this.shaftsByFloor.clear();
      for (const conn of this.sim.connectors) {
        const def = TRANSIT_DEFS[conn.type];
        const cost = conn.type === 'escalator' ? 14 : 26;
        const cx = conn.x + def.width / 2;
        for (const [a, b] of [[conn.lowFloor, conn.highFloor], [conn.highFloor, conn.lowFloor]]) {
          if (!this.connByFloor.has(a)) this.connByFloor.set(a, []);
          this.connByFloor.get(a).push({
            to: b, cost,
            step: { type: 'connector', transitId: conn.id, transitType: conn.type, fromFloor: a, toFloor: b, x: cx }
          });
        }
      }
      for (const shaft of this.sim.elevators) {
        for (const f of shaft.servedFloors) {
          if (!this.shaftsByFloor.has(f)) this.shaftsByFloor.set(f, []);
          this.shaftsByFloor.get(f).push(shaft);
        }
      }
      this.dirty = false;
    }

    // Finds a sequence of legs from (startFloor, startX) to (destFloor, destX)
    findRoute(startFloor, startX, destFloor, destX, isStaff = false) {
      if (startFloor === destFloor) {
        return [{ type: 'walk', floor: destFloor, targetX: destX }];
      }
      if (this.dirty) this.rebuildCache();

      this.cacheLookups++;
      const nowT = this.sim.timeMin;
      const cKey = `${startFloor}_${destFloor}_${isStaff ? 1 : 0}`;
      const cached = this.routeCache.get(cKey);
      if (cached && Math.abs(nowT - cached.ts) < 12) {
        this.cacheHits++;
        if (!cached.legs) return null;
        return [...cached.legs, { type: 'walk', floor: destFloor, targetX: destX }];
      }

      const dist = new Map();
      const prev = new Map();
      const visited = new Set();
      dist.set(startFloor, 0);

      const getEdges = (floor) => {
        const edges = [];
        const conns = this.connByFloor.get(floor);
        if (conns) {
          for (let i = 0; i < conns.length; i++) edges.push(conns[i]);
        }
        const shafts = this.shaftsByFloor.get(floor);
        if (shafts) {
          const fromIdx = floorToWorldIndex(floor);
          for (let i = 0; i < shafts.length; i++) {
            const shaft = shafts[i];
            if (shaft.type === 'elevator_svc' && !isStaff) continue;
            const queueLen = (shaft.waitQueues[floor] || []).length;
            const baseWait = (shaft.type === 'elevator_exp' ? 10 : 15) + queueLen * 2.5;
            const speedFactor = shaft.type === 'elevator_exp' ? 0.8 : 1.8;
            const sx = shaft.x + shaft.width / 2;
            for (const targetF of shaft.servedFloors) {
              if (targetF === floor) continue;
              const floorsDiff = Math.abs(floorToWorldIndex(targetF) - fromIdx);
              edges.push({
                to: targetF,
                cost: baseWait + floorsDiff * speedFactor,
                step: { type: 'elevator', transitId: shaft.id, transitType: shaft.type, fromFloor: floor, toFloor: targetF, x: sx }
              });
            }
          }
        }
        return edges;
      };

      // Priority queue (small floor count <= 110, simple linear min scan is ultra-fast)
      while (true) {
        let u = null;
        let bestD = Infinity;
        for (const [f, d] of dist.entries()) {
          if (!visited.has(f) && d < bestD) {
            bestD = d;
            u = f;
          }
        }
        if (u === null || u === destFloor) break;
        visited.add(u);

        const edges = getEdges(u);
        for (const e of edges) {
          if (visited.has(e.to)) continue;
          const alt = bestD + e.cost;
          if (alt < (dist.get(e.to) ?? Infinity)) {
            dist.set(e.to, alt);
            prev.set(e.to, { from: u, step: e.step });
          }
        }
      }

      if (!prev.has(destFloor)) {
        this.routeCache.set(cKey, { ts: nowT, legs: null });
        return null;
      }

      const legs = [];
      let curr = destFloor;
      while (curr !== startFloor) {
        const p = prev.get(curr);
        legs.push(p.step);
        curr = p.from;
      }
      legs.reverse();
      if (this.routeCache.size > 400) this.routeCache.clear();
      this.routeCache.set(cKey, { ts: nowT, legs });
      return [...legs, { type: 'walk', floor: destFloor, targetX: destX }];
    }
  }
