'use strict';

// =========================================================================
  // 4. SIMULATION ENGINE (FIXED TIMESTEP, DECOUPLED FROM RENDERER)
  // =========================================================================
  class SimulationEngine {
    constructor(audio) {
      this.audio = audio;
      this.graph = new PathfindingGraph(this);
      this.reset();
    }

    startNewGame({ towerName = 'SkyTower', difficulty = 'normal', mapType = 'downtown' } = {}) {
      this.reset();
      const d = DIFFICULTY_DEFS[difficulty] || DIFFICULTY_DEFS.normal;
      const m = MAP_DEFS[mapType] || MAP_DEFS.downtown;
      this.towerName = (towerName || 'SkyTower').trim() || 'SkyTower';
      this.difficulty = d.id;
      this.mapType = m.id;
      this.cash = d.startCash;
      this.sandboxUnlock = d.sandboxUnlock;
      this.cheatsEnabled = (d.id === 'sandbox');
      this.speed = 1;
      this.pushNews(`🏙️ Groundbreaking at ${this.towerName} (${m.label} • ${d.label} Mode)!`);
      this.recalcMetrics();
    }

    getMapMinFloor() {
      const m = MAP_DEFS[this.mapType] || MAP_DEFS.downtown;
      return m.minFloor;
    }

    reset() {
      this.towerName = 'SkyTower';
      this.difficulty = 'normal';
      this.mapType = 'downtown';
      this.cheatsEnabled = false;
      this.settings = { fireInClosedRooms: false };
      this.demand = { work: 72, live: 65, food: 78, fun: 60 };
      this.bookmarks = [
        { floor: 1, label: 'Main Lobby' },
        { floor: 2, label: 'Food Court' },
        { floor: 5, label: 'Condo Wing' }
      ];
      this.cash = CONFIG.START_CASH;
      this.dayRevenue = 0;
      this.dayExpense = 0;
      this.lastDayNet = 0;
      this.quarterRevenue = 0;
      this.quarterExpense = 0;
      this.globalRentMult = 1.0;
      this.loanBalance = 0;
      this.floatingTexts = [];
      this.streetCars = Array.from({ length: 7 }, (_, i) => ({
        x: 10 + i * 20,
        dir: i % 2 === 0 ? 1 : -1,
        speed: 5 + (i % 3) * 2.4,
        color: ['#ef4444', '#3b82f6', '#eab308', '#f8fafc', '#10b981', '#a855f7', '#f97316'][i]
      }));
      this.metroTrain = { x: -35, state: 'away', timer: 4 };

      // Time & Calendar
      this.timeMin = 7 * 60 + 30; // 07:30
      this.dayInQuarter = 1; // 1 = WD1, 2 = WD2, 3 = Weekend
      this.quarter = 1;
      this.year = 1;
      this.totalDays = 1;
      this.speed = 1; // 0, 1, 2, 4
      this.weather = 'sunny'; // 'sunny' | 'overcast' | 'rainy'
      this.weatherTimer = 180;
      this.powerOutage = false;
      this.quakeTimer = 0;
      this.santaX = -20;

      // Progression
      this.starRating = 1;
      this.sandboxUnlock = false;
      this.vipApproved = false;
      this.lobbyHeight = 1; // 1, 2, or 3 floors
      this.population = 0;
      this.avgRating = 85;
      this.amenities = {
        security: false, housekeeping: false, laundry: false,
        medical: false, recycling: false, gym: false,
        dining: false, subway: false, metro: false, parkingCount: 0
      };
      this.newsFeed = ['Welcome to SkyTower Architect! Keep Condos quiet and well-serviced to boost resale value.'];
      this.newsIdx = 0;
      this.undoStack = [];
      this.citizensByRoom = new Map(); // Persistent named residents & office workers per occupied room!
      this.activeCitizenNames = new Set(); // Guarantees zero duplicate citizens across the entire tower!
      this.citizenPool = []; // Recycled citizens who moved out or switched jobs
      this.businessIdx = 0;
      this.unlockedAchievements = new Set();

      // Entities
      this.nextId = 1;
      this.fastFoodSeq = 0;
      this.rooms = [];
      this.elevators = [];
      this.connectors = []; // stairs & escalators
      this.roomById = new Map();
      this.roomsByFloor = new Map();
      this.shaftById = new Map();
      this.agentById = new Map();
      this.floorsBuilt = new Set(); // Starts as an empty lot until player places Floor 1 Lobby!
      this.highestFloor = 1;
      this.floorExtents = {};

      // Agents + Zero-GC TypedArray ECS Render Buffer (supports 5,000+ concurrent agents!)
      this.agents = [];
      this.nextAgentId = 1;
      const cap = CONFIG.MAX_AGENTS;
      this.ecsRender = {
        count: 0,
        x: new Float32Array(cap),
        prevX: new Float32Array(cap),
        floorIdx: new Float32Array(cap), // Float32 enables smooth diagonal escalator & stair climbing!
        roleRow: new Uint8Array(cap),
        flags: new Uint8Array(cap), // bit0: walking, bit1: facingLeft, bit2: isVip, bit3: isHousekeeper
        bubble: new Uint8Array(cap) // 0=none, 1=⏰ wait, 2=💢 stress, 3=🪜 stairs, 4=❤️ happy
      };
      this.perf = { simMs: 0, fps: 60, visibleAgents: 0 };

      // Events
      this.activeEvent = null; // { type, title, desc, floor, x, roomId, timer, maxTimer, vipAgentId, vipScore }
      this.eventCooldown = 140; // seconds of sim time
      this.ledgerHistory = [];

      // Callbacks to UI
      this.onNotify = null;
      this.onStarChange = null;
      this.onEventUpdate = null;

      // New games start on a clean empty lot (use Test Level presets for pre-built towers!)
      this.recalcMetrics();
      this.packAgentRenderBuffer();
    }

    buildStarterTower() {
      this.reset();
      // Main Lobby across center of Floor 1 (50..95, 5-wide sections) + starter Underground Car Park in B1
      for (let lx = 50; lx < 95; lx += 5) this.placeRoomInternal('lobby', lx, 1, true);
      this.placeRoomInternal('parking_space', 52, -1, true);
      this.placeRoomInternal('parking_space', 76, -1, true);

      // Starter Standard Elevator from 1F to 6F
      this.placeElevatorInternal('elevator_std', 70, 1, 6, true);
      // Starter Stairs 1F->2F and 2F->3F
      this.placeConnectorInternal('stairs', 64, 1, true);
      this.placeConnectorInternal('stairs', 64, 2, true);

      // Starter Rooms on Floors 2–5
      this.placeRoomInternal('fastfood', 52, 2, true);
      this.placeRoomInternal('office', 75, 2, true);
      this.placeRoomInternal('office', 84, 2, true);

      this.placeRoomInternal('office', 55, 3, true);
      this.placeRoomInternal('office', 75, 3, true);
      this.placeRoomInternal('office', 84, 3, true);

      this.placeRoomInternal('office', 55, 4, true);
      this.placeRoomInternal('office', 75, 4, true);

      this.placeRoomInternal('condo', 53, 5, true);
      this.placeRoomInternal('condo', 75, 5, true);

      this.recalcMetrics();
      // Spawn initial morning commuters & condo residents (including Mom & Mom w/ Kid)
      for (let i = 0; i < 16; i++) this.spawnStarterAgent();
      const condos = this.rooms.filter(r => r.type === 'condo');
      const condoRoles = ['resident', 'mom', 'mom_kid', 'mom', 'mom_kid', 'resident'];
      condoRoles.forEach((cRole, idx) => {
        if (!condos.length) return;
        const c = condos[idx % condos.length];
        this.spawnAgent({
          role: cRole,
          homeRoomId: c.id,
          startFloor: 1,
          startX: 54 + idx * 5,
          destFloor: c.floor,
          destX: c.x + Math.random() * c.width,
          destRoomId: c.id
        });
      });
      this.packAgentRenderBuffer();
    }

    spawnStarterAgent() {
      const offices = this.rooms.filter(r => r.type === 'office');
      if (!offices.length) return;
      const target = offices[Math.floor(Math.random() * offices.length)];
      this.spawnAgent({
        role: 'worker',
        homeRoomId: target.id,
        startFloor: 1,
        startX: 52 + Math.random() * 38,
        destFloor: target.floor,
        destX: target.x + Math.random() * target.width,
        destRoomId: target.id
      });
    }

    getMaxAllowedFloor() {
      if (this.sandboxUnlock) return CONFIG.MAX_FLOOR;
      return STAR_TIERS[this.starRating - 1].maxFloor;
    }

    isUnlocked(minStar) {
      return this.sandboxUnlock || this.starRating >= minStar;
    }

    ensureFloorExtent(floor, x1, x2) {
      this.floorsBuilt.add(floor);
      if (floor > this.highestFloor) this.highestFloor = floor;
      if (!this.floorExtents[floor]) {
        this.floorExtents[floor] = { minX: x1, maxX: x2 };
      } else {
        this.floorExtents[floor].minX = Math.min(this.floorExtents[floor].minX, x1);
        this.floorExtents[floor].maxX = Math.max(this.floorExtents[floor].maxX, x2);
      }
    }

    recalcFloorExtents() {
      this.floorsBuilt.clear();
      this.floorExtents = {};
      this.highestFloor = 1;
      for (const r of this.rooms) {
        const topF = r.floor > 0 ? r.floor + r.height - 1 : worldIndexToFloor(floorToWorldIndex(r.floor) + r.height - 1);
        for (const f of getFloorsBetween(r.floor, topF)) this.ensureFloorExtent(f, r.x, r.x + r.width);
      }
      for (const c of this.connectors) {
        this.ensureFloorExtent(c.lowFloor, c.x, c.x + c.width);
        this.ensureFloorExtent(c.highFloor, c.x, c.x + c.width);
      }
      for (const el of this.elevators) {
        for (const f of getFloorsBetween(el.lowFloor, el.highFloor)) this.ensureFloorExtent(f, el.x - 2, el.x + el.width + 2);
      }
      // Keep Floor 1 empty if no structures exist on the lot yet
    }

    // Check overlap for placing or relocating a room (ignoreRoomId skips self-overlap during Move/Relocate!)
    canPlaceRoom(type, x, floor, ignoreRoomId = null) {
      const def = ROOM_DEFS[type];
      if (!def) return { ok: false, reason: 'Unknown room' };
      if (!this.isUnlocked(def.minStar)) return { ok: false, reason: `Requires ${def.minStar}-Star rating` };
      if (x < 2 || x + def.width > CONFIG.GRID_WIDTH - 2) return { ok: false, reason: 'Out of horizontal bounds' };

      // Floor rules + Continuous Single-Lobby Rule (no split lobbies or scaffolding gaps!)
      if (type === 'lobby' && floor !== 1) return { ok: false, reason: 'Main Lobby must be on Floor 1' };
      if (type === 'skylobby' && !isSkyLobbyFloor(floor)) return { ok: false, reason: 'Sky Lobby must be on 15F, 30F, 45F, 60F, 75F, or 90F' };
      if (type === 'lobby' || type === 'skylobby') {
        const existingLobby = this.rooms.find(r => r.type === type && r.floor === floor);
        if (existingLobby) {
          // Must touch the left or right end of the continuous lobby!
          const touchesLeft = (x + def.width) >= existingLobby.x && x < existingLobby.x;
          const touchesRight = x <= (existingLobby.x + existingLobby.width) && (x + def.width) > (existingLobby.x + existingLobby.width);
          if (!touchesLeft && !touchesRight) {
            return { ok: false, reason: 'Lobby must be ONE continuous hall — place directly beside the left or right end!' };
          }
        }
      }
      if (def.basementOnly && (floor >= 1 || floor < -7)) return { ok: false, reason: 'Must be built in Basements B1–B7' };
      if (def.deepBasementOnly && floor !== -10) return { ok: false, reason: 'Metro Station must be placed at B10 (spans B10–B8)' };
      if (def.topFloorOnly && floor !== 99 && floor !== 100) return { ok: false, reason: 'Must be placed at Floor 99 (spans 99F–100F)' };
      if (def.minFloorReq && floor < def.minFloorReq) return { ok: false, reason: `Must be built on Floor ${def.minFloorReq}F or higher` };

      const topFloor = floor > 0 ? floor + def.height - 1 : worldIndexToFloor(floorToWorldIndex(floor) + def.height - 1);
      if (topFloor > this.getMaxAllowedFloor()) return { ok: false, reason: `Max floor for ${this.starRating}-Star is ${this.getMaxAllowedFloor()}F` };
      const mapMinF = this.getMapMinFloor();
      if (floor < mapMinF) return { ok: false, reason: `Water table / bedrock limit on this map is ${formatFloor(mapMinF)}` };
      if (floor < CONFIG.MIN_FLOOR || topFloor > CONFIG.MAX_FLOOR) return { ok: false, reason: 'Out of vertical bounds' };

      // Prevent building normal rooms on Floor 1 (Main Lobby) or inside expanded lobby height
      if (type !== 'lobby' && floor >= 1 && floor <= this.lobbyHeight) {
        return { ok: false, reason: `Floor 1–${this.lobbyHeight}F is reserved for Main Lobby` };
      }

      // STRUCTURAL SUPPORT RULE: Cannot build floating/overhanging rooms (except Glass Sky Bridge on Floor 5+)!
      if (def.canSpanAir) {
        if (floor < 5) return { ok: false, reason: 'Glass Sky Bridge must be built on Floor 5 or higher' };
      } else if (floor >= 2) {
        const belowFloor = floor - 1;
        const extBelow = this.floorExtents[belowFloor];
        if (!extBelow) {
          return { ok: false, reason: `No floor below on ${formatFloor(belowFloor)} — build upward from supported floors` };
        }
        if (x < extBelow.minX || (x + def.width) > extBelow.maxX) {
          return { ok: false, reason: `Cannot overhang edge! Extend ${formatFloor(belowFloor)} (${extBelow.minX}–${extBelow.maxX}) first` };
        }
      } else if (floor <= -1) {
        if (def.deepBasementOnly) {
          const ext1F = this.floorExtents[1];
          if (!ext1F || x < ext1F.minX - 6 || (x + def.width) > ext1F.maxX + 6) {
            return { ok: false, reason: 'Metro Station must sit beneath the Main Lobby footprint' };
          }
        } else {
          const aboveFloor = nextFloorUp(topFloor);
          const extAbove = this.floorExtents[aboveFloor];
          if (!extAbove) {
            return { ok: false, reason: `Excavate ${formatFloor(aboveFloor)} directly above first` };
          }
          if (x < extAbove.minX || (x + def.width) > extAbove.maxX) {
            return { ok: false, reason: `Basement must stay within ${formatFloor(aboveFloor)} footprint (no overhang)` };
          }
        }
      }

      // Check collision with existing rooms (lobby extension auto-snaps flush to its own edge!)
      const spannedFloors = getFloorsBetween(floor, topFloor);
      for (const r of this.rooms) {
        if (ignoreRoomId !== null && r.id === ignoreRoomId) continue;
        if ((type === 'lobby' || type === 'skylobby') && r.type === type && r.floor === floor) continue;
        const rTop = r.floor > 0 ? r.floor + r.height - 1 : worldIndexToFloor(floorToWorldIndex(r.floor) + r.height - 1);
        const rFloors = getFloorsBetween(r.floor, rTop);
        const floorOverlap = spannedFloors.some(sf => rFloors.includes(sf));
        if (floorOverlap && x < r.x + r.width && x + def.width > r.x) {
          return { ok: false, reason: 'Space occupied by another room' };
        }
      }

      // Classic SimTower rule: Rooms can be placed freely behind/across elevator shafts!

      const reqCash = ignoreRoomId !== null ? 5000 : def.cost;
      if (this.cash < reqCash) return { ok: false, reason: `Need $${reqCash.toLocaleString()}` };
      return { ok: true };
    }

    relocateRoom(roomId, newX, newFloor) {
      const r = this.roomById.get(roomId);
      if (!r) return { ok: false, reason: 'Room no longer exists' };
      if (r.type === 'lobby' || r.type === 'skylobby') return { ok: false, reason: 'Lobbies cannot be relocated' };
      const chk = this.canPlaceRoom(r.type, newX, newFloor, r.id);
      if (!chk.ok) return chk;
      const moveFee = 5000;
      this.cash -= moveFee;
      this.dayExpense += moveFee;
      const oldList = this.roomsByFloor.get(floorToWorldIndex(r.floor));
      if (oldList) { const idx = oldList.indexOf(r); if (idx !== -1) oldList.splice(idx, 1); }
      r.x = newX;
      r.floor = newFloor;
      const newFi = floorToWorldIndex(newFloor);
      if (!this.roomsByFloor.has(newFi)) this.roomsByFloor.set(newFi, []);
      this.roomsByFloor.get(newFi).push(r);
      this.recalcFloorExtents();
      this.recalcMetrics();
      this.audio.playBuild();
      return { ok: true, room: r };
    }

    placeRoomInternal(type, x, floor, free = false) {
      const def = ROOM_DEFS[type];
      const mDef = MAP_DEFS[this.mapType] || MAP_DEFS.downtown;
      const effCost = floor < 0 ? Math.round(def.cost * mDef.basementCostMult) : def.cost;
      if (!free) {
        const chk = this.canPlaceRoom(type, x, floor);
        if (!chk.ok) return { ok: false, reason: chk.reason };
        this.cash -= effCost;
        this.dayExpense += effCost;
        this.quarterExpense += effCost;
      }

      // Auto-merge into ONE continuous Lobby / Sky Lobby room when extending!
      if (type === 'lobby' || type === 'skylobby') {
        const existing = this.rooms.find(r => r.type === type && r.floor === floor);
        if (existing) {
          const extendLeft = x < existing.x;
          if (extendLeft) {
            const addW = def.width;
            existing.x = Math.max(2, existing.x - addW);
            existing.width += addW;
          } else {
            const addW = Math.min(def.width, (CONFIG.GRID_WIDTH - 2) - (existing.x + existing.width));
            existing.width += addW;
          }
          this.ensureFloorExtent(floor, existing.x, existing.x + existing.width);
          if (!free) {
            this.audio.playBuild();
            this.recalcMetrics();
          }
          return { ok: true, room: existing };
        }
      }

      const room = {
        id: this.nextId++,
        type,
        x,
        floor,
        width: def.width,
        height: def.height,
        rentMult: 1.0,
        occupants: (free && (type === 'condo' || type === 'office')) ? Math.ceil(def.maxOcc * 0.7) : 0,
        activeInside: 0,
        workersInside: 0,
        satisfaction: 82,
        noiseLevel: def.noiseOut,
        trash: 0,
        dirty: false,
        infested: false,
        onFire: false,
        fireProgress: 0,
        deluxe: false,
        vacant: (!free && (type === 'condo' || type === 'office')),
        leaseProgress: free ? 100 : 0,
        foodReach: 80,
        funReach: 70,
        amenityReach: 70,
        unhappyHours: 0,
        noiseSources: [],
        missingAmenities: [],
        marketValue: def.isOneTimeSale ? def.baseRent : 0,
        buildTimer: free ? 0 : 2.6,
        variantIdx: type === 'fastfood' ? (this.fastFoodSeq++ % FAST_FOOD_VARIANTS.length) : 0,
        sold: (free && type === 'condo')
      };
      let saleIncome = 0;
      if (!free && (type === 'condo' || type === 'office')) {
        this.notify(`${def.name} listed ${type === 'condo' ? 'For Sale' : 'For Lease'} — buyers arrive based on demand & reach!`, 'info');
      }

      this.rooms.push(room);
      this.roomById.set(room.id, room);
      const rFi = floorToWorldIndex(floor);
      if (!this.roomsByFloor.has(rFi)) this.roomsByFloor.set(rFi, []);
      this.roomsByFloor.get(rFi).push(room);
      const topFloor = floor > 0 ? floor + def.height - 1 : worldIndexToFloor(floorToWorldIndex(floor) + def.height - 1);
      for (const f of getFloorsBetween(floor, topFloor)) {
        this.ensureFloorExtent(f, x, x + def.width);
      }
      this.ensureRoomCitizens(room);
      if (!free) {
        this.pushUndo({ kind: 'room', id: room.id, cost: def.cost, saleIncome });
        this.audio.playBuild();
        this.recalcMetrics();
      }
      return { ok: true, room };
    }

    canPlaceConnector(type, x, floor) {
      const def = TRANSIT_DEFS[type];
      if (!this.isUnlocked(def.minStar)) return { ok: false, reason: `Requires ${def.minStar}-Star rating` };
      if (floor >= 2 && floor <= this.lobbyHeight) return { ok: false, reason: `Floor ${floor}F is open-air Main Lobby — place on 1F to span to ${this.lobbyHeight + 1}F` };
      const topFloor = (floor === 1 && this.lobbyHeight > 1) ? (this.lobbyHeight + 1) : nextFloorUp(floor);
      if (topFloor > this.getMaxAllowedFloor() || floor < CONFIG.MIN_FLOOR) {
        return { ok: false, reason: 'Out of floor range' };
      }
      if (x < 2 || x + def.width > CONFIG.GRID_WIDTH - 2) return { ok: false, reason: 'Out of horizontal bounds' };
      // Check max 4-floor continuous stack
      let stack = 1;
      let fCheck = nextFloorDown(floor);
      while (this.connectors.some(c => c.type === type && Math.abs(c.x - x) < 3 && c.lowFloor === fCheck)) {
        stack++;
        fCheck = nextFloorDown(fCheck);
      }
      fCheck = nextFloorUp(floor);
      while (this.connectors.some(c => c.type === type && Math.abs(c.x - x) < 3 && c.lowFloor === fCheck)) {
        stack++;
        fCheck = nextFloorUp(fCheck);
      }
      if (stack > def.maxSpan) return { ok: false, reason: `Max ${def.maxSpan}-floor continuous span for ${def.name}` };
      if (this.cash < def.cost) return { ok: false, reason: `Need $${def.cost.toLocaleString()}` };
      return { ok: true };
    }

    placeConnectorInternal(type, x, floor, free = false) {
      const def = TRANSIT_DEFS[type];
      if (!free) {
        const chk = this.canPlaceConnector(type, x, floor);
        if (!chk.ok) return chk;
        this.cash -= def.cost;
        this.dayExpense += def.cost;
        this.quarterExpense += def.cost;
      }
      const topFloor = (floor === 1 && this.lobbyHeight > 1) ? (this.lobbyHeight + 1) : nextFloorUp(floor);
      const conn = {
        id: this.nextId++,
        type,
        x,
        width: def.width,
        lowFloor: floor,
        highFloor: topFloor
      };
      this.connectors.push(conn);
      this.graph.invalidate();
      this.ensureFloorExtent(floor, x, x + def.width);
      this.ensureFloorExtent(topFloor, x, x + def.width);
      if (!free) {
        this.pushUndo({ kind: 'connector', id: conn.id, cost: def.cost });
        this.audio.playBuild();
      }
      return { ok: true, conn };
    }

    canPlaceElevator(type, x, lowF, highF) {
      const def = TRANSIT_DEFS[type];
      if (!this.isUnlocked(def.minStar)) return { ok: false, reason: `Requires ${def.minStar}-Star rating` };
      if (floorToWorldIndex(lowF) > floorToWorldIndex(highF)) {
        [lowF, highF] = [highF, lowF];
      }
      if (lowF === highF) highF = nextFloorUp(lowF);
      if (highF > this.getMaxAllowedFloor()) return { ok: false, reason: `Max floor for ${this.starRating}-Star is ${this.getMaxAllowedFloor()}F` };
      if (lowF < CONFIG.MIN_FLOOR || highF > CONFIG.MAX_FLOOR) return { ok: false, reason: 'Out of vertical bounds' };
      const span = floorSpanCount(lowF, highF);
      if (span > def.maxSpan) return { ok: false, reason: `Max shaft span is ${def.maxSpan} floors` };
      if (x < 2 || x + def.width > CONFIG.GRID_WIDTH - 2) return { ok: false, reason: 'Out of horizontal bounds' };

      // Check overlap with existing elevators
      for (const el of this.elevators) {
        if (x < el.x + el.width && x + def.width > el.x) {
          const overlap = floorToWorldIndex(lowF) <= floorToWorldIndex(el.highFloor) &&
                          floorToWorldIndex(highF) >= floorToWorldIndex(el.lowFloor);
          if (overlap) return { ok: false, reason: 'Overlaps another elevator shaft' };
        }
      }
      const totalCost = def.cost + (span - 2) * 3500;
      if (this.cash < totalCost) return { ok: false, reason: `Need $${totalCost.toLocaleString()}` };
      return { ok: true, lowF, highF, totalCost };
    }

    placeElevatorInternal(type, x, lowF, highF, free = false) {
      const def = TRANSIT_DEFS[type];
      if (floorToWorldIndex(lowF) > floorToWorldIndex(highF)) [lowF, highF] = [highF, lowF];
      if (lowF === highF) highF = nextFloorUp(lowF);
      if (!free) {
        const chk = this.canPlaceElevator(type, x, lowF, highF);
        if (!chk.ok) return chk;
        this.cash -= chk.totalCost;
        this.dayExpense += chk.totalCost;
        this.quarterExpense += chk.totalCost;
      }
      const shaft = new ElevatorShaft(this.nextId++, type, x, lowF, highF);
      for (let af = 2; af <= this.lobbyHeight; af++) shaft.servedFloors.delete(af);
      this.elevators.push(shaft);
      this.shaftById.set(shaft.id, shaft);
      this.graph.invalidate();
      for (const f of getFloorsBetween(lowF, highF)) {
        this.ensureFloorExtent(f, x - 2, x + def.width + 2);
      }
      if (!free) {
        this.pushUndo({ kind: 'elevator', id: shaft.id, cost: def.cost });
        this.audio.playBuild();
      }
      return { ok: true, shaft };
    }

    extendElevatorShaft(shaft, newLowF, newHighF) {
      const def = TRANSIT_DEFS[shaft.type];
      const span = floorSpanCount(newLowF, newHighF);
      if (span > def.maxSpan) return { ok: false, reason: `Max span ${def.maxSpan} floors` };
      if (newHighF > this.getMaxAllowedFloor()) return { ok: false, reason: `Max floor ${this.getMaxAllowedFloor()}F` };
      if (newLowF < CONFIG.MIN_FLOOR) return { ok: false, reason: 'Min floor B10' };
      const addedFloors = span - floorSpanCount(shaft.lowFloor, shaft.highFloor);
      const cost = Math.max(0, addedFloors * 4500);
      if (this.cash < cost) return { ok: false, reason: `Need $${cost.toLocaleString()}` };
      this.cash -= cost;
      this.dayExpense += cost;
      shaft.lowFloor = newLowF;
      shaft.highFloor = newHighF;
      for (const f of getFloorsBetween(newLowF, newHighF)) {
        if (shaft.canServeFloor(f, this.lobbyHeight)) shaft.servedFloors.add(f);
        this.ensureFloorExtent(f, shaft.x - 2, shaft.x + shaft.width + 2);
      }
      this.graph.invalidate();
      this.audio.playBuild();
      return { ok: true };
    }

    addFloatingText(x, floor, text, color = '#4ade80') {
      if (this.floatingTexts.length > 35) this.floatingTexts.shift();
      this.floatingTexts.push({ x, floor, text, color, life: 1.6, maxLife: 1.6 });
    }

    borrowLoan(amount = 500000) {
      if (this.loanBalance >= 2500000) return { ok: false, reason: 'Max credit line ($2.5M) reached' };
      this.loanBalance += amount;
      this.cash += amount;
      this.audio.playCash();
      this.notify(`Borrowed $${amount.toLocaleString()} (1.5% daily interest).`, 'info');
      return { ok: true };
    }

    repayLoan(amount = 500000) {
      if (this.loanBalance <= 0) return { ok: false, reason: 'No active loan balance' };
      const pay = Math.min(amount, this.loanBalance);
      if (this.cash < pay) return { ok: false, reason: `Need $${pay.toLocaleString()} to repay` };
      this.cash -= pay;
      this.loanBalance -= pay;
      this.audio.playCash();
      this.notify(`Repaid $${pay.toLocaleString()} of bank loan!`, 'success');
      return { ok: true };
    }

    removeElevatorCar(shaft) {
      if (shaft.cars.length <= 1) return { ok: false, reason: 'Shaft requires at least 1 car' };
      const removed = shaft.cars.pop();
      for (const aid of removed.passengers) {
        const ag = this.agents.find(a => a.id === aid);
        if (ag) ag.state = 'despawn';
      }
      const refund = Math.round(TRANSIT_DEFS[shaft.type].carCost * 0.5);
      this.cash += refund;
      this.audio.playDemolish();
      return { ok: true, refund };
    }

    loadSkyLobbyShowcase() {
      this.reset();
      this.rooms = [];
      this.elevators = [];
      this.connectors = [];
      this.agents = [];
      this.roomById.clear();
      this.roomsByFloor.clear();
      this.shaftById.clear();
      this.agentById.clear();
      this.graph.invalidate();
      this.floorsBuilt = new Set([1]);
      this.highestFloor = 1;
      this.floorExtents = { 1: { minX: 44, maxX: 98 } };
      this.starRating = 3;
      this.cash = 1850000;
      this.lobbyHeight = 2;

      // Main Lobby (1F, 2x height, 5-wide sections)
      for (let lx = 44; lx <= 90; lx += 5) this.placeRoomInternal('lobby', lx, 1, true);
      // Basements B1-B2: Parking & Recycling
      this.placeRoomInternal('parking_ramp', 46, -1, true);
      this.placeRoomInternal('parking_space', 58, -1, true);
      this.placeRoomInternal('parking_space', 76, -1, true);
      this.placeRoomInternal('parking_space', 84, -1, true);
      this.placeRoomInternal('parking_ramp', 46, -2, true);
      this.placeRoomInternal('recycling', 78, -2, true);

      // Express Elevator (B2 -> 1F -> 15F) with 2 cars
      const expRes = this.placeElevatorInternal('elevator_exp', 67, -2, 15, true);
      if (expRes.shaft) expRes.shaft.cars.push(new ElevatorCar(2, expRes.shaft.id, 15));

      // Local Standard Elevators (1F-15F) + Upper Standard (15F-19F) + Service Elevator (1F-19F)
      const std1 = this.placeElevatorInternal('elevator_std', 61, 1, 15, true);
      if (std1.shaft) std1.shaft.cars.push(new ElevatorCar(2, std1.shaft.id, 8));
      const std2 = this.placeElevatorInternal('elevator_std', 75, 15, 19, true);
      if (std2.shaft) std2.shaft.cars.push(new ElevatorCar(2, std2.shaft.id, 17));
      this.placeElevatorInternal('elevator_svc', 92, 1, 19, true);

      // Escalators on lower commercial floors
      this.placeConnectorInternal('escalator', 54, 1, true);
      this.placeConnectorInternal('escalator', 54, 2, true);
      this.placeConnectorInternal('escalator', 54, 3, true);

      // Lower Tower (3F-14F): Services, Dining, Offices, Theater
      this.placeRoomInternal('security', 45, 3, true);
      this.placeRoomInternal('medical', 78, 3, true);
      this.placeRoomInternal('fastfood', 45, 4, true);
      this.placeRoomInternal('restaurant', 74, 4, true);
      this.placeRoomInternal('housekeeping', 81, 5, true);
      this.placeRoomInternal('theater', 36, 5, true);

      for (let f = 7; f <= 14; f++) {
        this.placeRoomInternal('office', 42, f, true);
        this.placeRoomInternal('office', 51, f, true);
        this.placeRoomInternal('office', 74, f, true);
        this.placeRoomInternal('office', 83, f, true);
      }

      // 15F Sky Lobby!
      for (let sx = 46; sx <= 91; sx += 5) this.placeRoomInternal('skylobby', sx, 15, true);

      // Upper Tower (16F-19F): Hotels, Suite, Condos
      for (let hx = 46; hx <= 64; hx += 6) this.placeRoomInternal('hotel_single', hx, 16, true);
      this.placeRoomInternal('hotel_twin', 80, 16, true);
      this.placeRoomInternal('hotel_suite', 52, 17, true);
      this.placeRoomInternal('hotel_suite', 80, 17, true);
      this.placeRoomInternal('condo', 52, 18, true);
      this.placeRoomInternal('condo', 80, 18, true);
      this.placeRoomInternal('condo', 52, 19, true);

      this.recalcMetrics();
      for (let i = 0; i < 36; i++) this.spawnStarterAgent();
    }

    renovateRoom(room) {
      const def = ROOM_DEFS[room.type];
      if (!def || room.deluxe) return { ok: false, reason: 'Already renovated to Deluxe Tier' };
      const cost = Math.round(def.cost * 0.45);
      if (this.cash < cost) return { ok: false, reason: `Need $${cost.toLocaleString()} to renovate` };
      this.cash -= cost;
      this.dayExpense += cost;
      room.deluxe = true;
      room.satisfaction = Math.min(100, room.satisfaction + 12);
      this.audio.playStarUp();
      this.addFloatingText(room.x + room.width / 2, room.floor, '★ DELUXE', '#facc15');
      this.recalcMetrics();
      return { ok: true, cost };
    }

    loadMetropolisShowcase() {
      this.reset();
      this.rooms = [];
      this.elevators = [];
      this.connectors = [];
      this.agents = [];
      this.roomById.clear();
      this.roomsByFloor.clear();
      this.shaftById.clear();
      this.agentById.clear();
      this.graph.invalidate();
      this.floorsBuilt = new Set([1]);
      this.highestFloor = 1;
      this.floorExtents = { 1: { minX: 34, maxX: 108 } };
      this.starRating = 5;
      this.vipApproved = true;
      this.cash = 4500000;
      this.lobbyHeight = 3;

      // Main Lobby (1F, 3x Grand Height, 5-wide sections)
      for (let lx = 36; lx <= 101; lx += 5) this.placeRoomInternal('lobby', lx, 1, true);

      // Deep Underground Metro Station (B10–B8) + Parking & Recycling (B1–B3)
      this.placeRoomInternal('metro', 56, -10, true);
      this.placeRoomInternal('parking_ramp', 38, -1, true);
      this.placeRoomInternal('parking_space', 50, -1, true);
      this.placeRoomInternal('parking_space', 78, -1, true);
      this.placeRoomInternal('parking_space', 86, -1, true);
      this.placeRoomInternal('recycling', 84, -3, true);

      // Dual Express Elevators (B10 -> 1F -> 15F -> 30F) with 3 cars each
      const exp1 = this.placeElevatorInternal('elevator_exp', 63, -10, 30, true);
      if (exp1.shaft) {
        exp1.shaft.cars.push(new ElevatorCar(2, exp1.shaft.id, 15));
        exp1.shaft.cars.push(new ElevatorCar(3, exp1.shaft.id, 30));
      }
      const exp2 = this.placeElevatorInternal('elevator_exp', 71, -10, 30, true);
      if (exp2.shaft) {
        exp2.shaft.cars.push(new ElevatorCar(2, exp2.shaft.id, 1));
        exp2.shaft.cars.push(new ElevatorCar(3, exp2.shaft.id, 15));
      }

      // Local Standard Elevators (1F-15F, 15F-30F, 30F-35F) + Service Elevator
      const loc1 = this.placeElevatorInternal('elevator_std', 56, 1, 15, true);
      if (loc1.shaft) loc1.shaft.cars.push(new ElevatorCar(2, loc1.shaft.id, 8));
      const loc2 = this.placeElevatorInternal('elevator_std', 80, 15, 30, true);
      if (loc2.shaft) loc2.shaft.cars.push(new ElevatorCar(2, loc2.shaft.id, 22));
      const loc3 = this.placeElevatorInternal('elevator_std', 68, 30, 35, true);
      if (loc3.shaft) loc3.shaft.cars.push(new ElevatorCar(2, loc3.shaft.id, 33));
      this.placeElevatorInternal('elevator_svc', 98, 1, 30, true);

      // Escalators near lobbies
      this.placeConnectorInternal('escalator', 50, 1, true);
      this.placeConnectorInternal('escalator', 50, 2, true);
      this.placeConnectorInternal('escalator', 50, 3, true);

      // Lower Retail & Entertainment Zone (4F–14F)
      this.placeRoomInternal('retail', 38, 4, true);
      this.placeRoomInternal('retail', 80, 4, true);
      this.placeRoomInternal('security', 38, 5, true);
      this.placeRoomInternal('medical', 84, 5, true);
      this.placeRoomInternal('fastfood', 38, 6, true);
      this.placeRoomInternal('restaurant', 78, 6, true);
      this.placeRoomInternal('housekeeping', 86, 7, true);
      this.placeRoomInternal('theater', 34, 8, true);
      this.placeRoomInternal('partyhall', 78, 8, true);

      for (let f = 10; f <= 14; f++) {
        this.placeRoomInternal('office', 38, f, true);
        this.placeRoomInternal('office', 47, f, true);
        this.placeRoomInternal('office', 78, f, true);
        this.placeRoomInternal('office', 87, f, true);
      }

      // 15F Sky Lobby
      for (let sx = 40; sx <= 95; sx += 5) this.placeRoomInternal('skylobby', sx, 15, true);

      // Mid Tower Corporate & Retail (16F–29F)
      this.placeRoomInternal('retail', 42, 16, true);
      this.placeRoomInternal('restaurant', 86, 16, true);
      for (let f = 17; f <= 26; f++) {
        this.placeRoomInternal('office', 42, f, true);
        this.placeRoomInternal('office', 51, f, true);
        this.placeRoomInternal('office', 86, f, true);
      }
      for (let f = 27; f <= 29; f++) {
        this.placeRoomInternal('hotel_twin', 42, f, true);
        this.placeRoomInternal('hotel_twin', 52, f, true);
        this.placeRoomInternal('hotel_suite', 86, f, true);
      }

      // 30F Sky Lobby
      for (let sx = 46; sx <= 91; sx += 5) this.placeRoomInternal('skylobby', sx, 30, true);

      // Luxury Penthouse Condos & Suites (31F–35F)
      for (let f = 31; f <= 35; f++) {
        const c1 = this.placeRoomInternal('condo', 46, f, true);
        const c2 = this.placeRoomInternal('condo', 74, f, true);
        if (c1.room) c1.room.deluxe = true;
        if (c2.room) c2.room.deluxe = true;
      }

      this.recalcMetrics();
      for (let i = 0; i < 65; i++) this.spawnStarterAgent();
    }

    upgradeLobbyHeight() {
      if (this.lobbyHeight >= 3) return { ok: false, reason: 'Main Lobby is already at max 3x height' };
      const targetH = this.lobbyHeight + 1;
      const reqStar = targetH === 2 ? 2 : 4;
      if (!this.isUnlocked(reqStar)) return { ok: false, reason: `Fancy ${targetH}-Story Lobby requires ${reqStar}-Star rating (or Sandbox)` };
      const cost = targetH === 2 ? 150000 : 400000;
      if (this.cash < cost) return { ok: false, reason: `Need $${cost.toLocaleString()}` };
      // Ensure no non-lobby rooms are occupying targetH floor
      const blocking = this.rooms.some(r => r.floor === targetH);
      if (blocking) return { ok: false, reason: `Clear all rooms on Floor ${targetH}F first` };
      this.cash -= cost;
      this.dayExpense += cost;
      this.lobbyHeight = targetH;

      // 1. Auto-relocate any agents currently on open-air atrium floor(s) down to Floor 1!
      for (const ag of this.agents) {
        if (ag.floor >= 2 && ag.floor <= targetH) {
          ag.floor = 1;
          ag.prevFloor = 1;
          if (ag.state === 'waiting_elevator' || ag.state === 'using_connector') {
            ag.state = 'walking';
            ag.waitSec = 0;
            ag.route = [{ type: 'walk', floor: 1, targetX: ag.x }];
            ag.stepIdx = 0;
          }
        }
      }

      // 2. Disable elevator stops & clear queues on open-air atrium floor(s)!
      for (const shaft of this.elevators) {
        for (let af = 2; af <= targetH; af++) {
          shaft.servedFloors.delete(af);
          if (shaft.waitQueues[af]) shaft.waitQueues[af] = [];
          for (const car of shaft.cars) {
            car.stops.delete(af);
            if (car.targetFloor === af) car.targetFloor = 1;
          }
        }
      }

      // 3. Convert any 1F lobby stairs/escalators into grand multi-story lobby stairs spanning 1F -> (targetH+1)F!
      const newTopLanding = targetH + 1;
      for (let i = this.connectors.length - 1; i >= 0; i--) {
        const c = this.connectors[i];
        if (c.lowFloor === 1 && c.highFloor <= targetH) {
          c.highFloor = newTopLanding;
          this.ensureFloorExtent(newTopLanding, c.x, c.x + c.width);
        } else if (c.lowFloor >= 2 && c.lowFloor <= targetH) {
          // Remove orphaned mid-air stairs starting inside the open-air atrium
          this.connectors.splice(i, 1);
        }
      }

      this.graph.invalidate();
      this.recalcFloorExtents();
      this.audio.playStarUp();
      this.notify(`Main Lobby upgraded to ${targetH}x Grand Height! People moved to 1F & lobby stairs expanded to ${newTopLanding}F.`, 'success');
      return { ok: true };
    }

    upgradeConnectorToEscalator(conn) {
      if (!conn || conn.type !== 'stairs') return { ok: false, reason: 'Already an Escalator' };
      if (!this.isUnlocked(TRANSIT_DEFS.escalator.minStar)) return { ok: false, reason: `Requires ${TRANSIT_DEFS.escalator.minStar}-Star rating (or Sandbox)` };
      const diffCost = Math.max(0, TRANSIT_DEFS.escalator.cost - TRANSIT_DEFS.stairs.cost);
      if (this.cash < diffCost) return { ok: false, reason: `Need $${diffCost.toLocaleString()} to upgrade` };
      this.cash -= diffCost;
      this.dayExpense += diffCost;
      conn.type = 'escalator';
      conn.width = TRANSIT_DEFS.escalator.width;
      this.graph.invalidate();
      this.audio.playBuild();
      return { ok: true, cost: diffCost };
    }

    demolishAt(x, floor) {
      // 1. Check rooms
      const rIdx = this.rooms.findIndex(r => {
        const rTop = r.floor > 0 ? r.floor + r.height - 1 : worldIndexToFloor(floorToWorldIndex(r.floor) + r.height - 1);
        const fMatch = floorToWorldIndex(floor) >= floorToWorldIndex(r.floor) && floorToWorldIndex(floor) <= floorToWorldIndex(rTop);
        return fMatch && x >= r.x && x < r.x + r.width;
      });
      if (rIdx !== -1) {
        const r = this.rooms[rIdx];
        if (r.type === 'lobby' || r.type === 'skylobby') {
          if (r.width > 5) {
            // Trim 5 tiles from whichever outer end was clicked (keeps lobby continuous!)
            const distLeft = x - r.x;
            const distRight = (r.x + r.width) - x;
            if (distLeft <= distRight) {
              r.x += 5;
              r.width -= 5;
            } else {
              r.width -= 5;
            }
            const refund = Math.round(ROOM_DEFS[r.type].cost * 0.25);
            this.cash += refund;
            this.recalcFloorExtents();
            this.audio.playDemolish();
            this.recalcMetrics();
            return { ok: true, msg: `Trimmed ${ROOM_DEFS[r.type].name} by 5 tiles (+$${refund.toLocaleString()})` };
          }
          if (r.type === 'lobby' && this.rooms.length > 1) {
            return { ok: false, reason: 'Cannot demolish the last Main Lobby section while other rooms exist' };
          }
        }
        const refund = Math.round(ROOM_DEFS[r.type].cost * 0.25);
        this.cash += refund;
        this.releaseRoomCitizens(r);
        this.rooms.splice(rIdx, 1);
        this.roomById.delete(r.id);
        const rList = this.roomsByFloor.get(floorToWorldIndex(r.floor));
        if (rList) {
          const idxInF = rList.indexOf(r);
          if (idxInF !== -1) rList.splice(idxInF, 1);
        }
        this.recalcFloorExtents();
        this.audio.playDemolish();
        this.recalcMetrics();
        return { ok: true, msg: `Demolished ${getRoomDisplayName(r)} (+$${refund.toLocaleString()})` };
      }
      // 2. Check connectors
      const cIdx = this.connectors.findIndex(c => (c.lowFloor === floor || c.highFloor === floor) && x >= c.x && x < c.x + c.width);
      if (cIdx !== -1) {
        const c = this.connectors[cIdx];
        this.connectors.splice(cIdx, 1);
        this.graph.invalidate();
        this.audio.playDemolish();
        return { ok: true, msg: `Demolished ${TRANSIT_DEFS[c.type].name}` };
      }
      // 3. Check elevators
      const eIdx = this.elevators.findIndex(e => {
        const fMatch = floorToWorldIndex(floor) >= floorToWorldIndex(e.lowFloor) && floorToWorldIndex(floor) <= floorToWorldIndex(e.highFloor);
        return fMatch && x >= e.x && x < e.x + e.width;
      });
      if (eIdx !== -1) {
        const e = this.elevators[eIdx];
        // Release trapped passengers
        for (const car of e.cars) {
          for (const aid of car.passengers) {
            const ag = this.agents.find(a => a.id === aid);
            if (ag) { ag.state = 'despawn'; }
          }
        }
        this.elevators.splice(eIdx, 1);
        this.shaftById.delete(e.id);
        this.graph.invalidate();
        this.audio.playDemolish();
        return { ok: true, msg: `Demolished ${TRANSIT_DEFS[e.type].name}` };
      }
      return { ok: false, reason: 'Nothing to demolish here' };
    }

    // -----------------------------------------------------------------------
    // FIXED-TIMESTEP TICK (15 Hz)
    // -----------------------------------------------------------------------
    step(dtReal) {
      if (this.speed === 0) return;
      const dtSim = dtReal * this.speed;

      // 1. Advance Clock & Calendar
      const prevHour = Math.floor(this.timeMin / 60);
      this.timeMin += dtSim * CONFIG.SIM_MINS_PER_REAL_SEC;
      if (this.timeMin >= CONFIG.DAY_MINUTES) {
        this.timeMin -= CONFIG.DAY_MINUTES;
        this.onNewDay();
      }
      const curHour = Math.floor(this.timeMin / 60);
      if (curHour !== prevHour) {
        this.onNewHour(curHour);
      }

      // 2. Weather Timer
      this.weatherTimer -= dtSim;
      if (this.weatherTimer <= 0) {
        this.weatherTimer = 140 + Math.random() * 180;
        const r = Math.random();
        this.weather = r < 0.62 ? 'sunny' : (r < 0.84 ? 'overcast' : 'rainy');
      }
      this.audio.setWeather(this.weather);

      // 2b. Update ambient street cars, floating texts & metro train
      for (const c of this.streetCars) {
        c.x += c.dir * c.speed * dtReal;
        if (c.x > CONFIG.GRID_WIDTH + 10) c.x = -10;
        if (c.x < -10) c.x = CONFIG.GRID_WIDTH + 10;
      }
      for (let i = this.floatingTexts.length - 1; i >= 0; i--) {
        this.floatingTexts[i].life -= dtReal;
        if (this.floatingTexts[i].life <= 0) this.floatingTexts.splice(i, 1);
      }
      const metro = this.rooms.find(r => r.type === 'metro');
      if (metro) {
        this.metroTrain.timer -= dtReal;
        if (this.metroTrain.state === 'away' && this.metroTrain.timer <= 0) {
          this.metroTrain.state = 'arriving';
          this.metroTrain.x = metro.x - 24;
          this.audio.playMetro();
        } else if (this.metroTrain.state === 'arriving') {
          this.metroTrain.x += 18 * dtReal;
          if (this.metroTrain.x >= metro.x + 2) {
            this.metroTrain.x = metro.x + 2;
            this.metroTrain.state = 'docked';
            this.metroTrain.timer = 4.5;
          }
        } else if (this.metroTrain.state === 'docked' && this.metroTrain.timer <= 0) {
          this.metroTrain.state = 'departing';
        } else if (this.metroTrain.state === 'departing') {
          this.metroTrain.x += 22 * dtReal;
          if (this.metroTrain.x > metro.x + metro.width + 20) {
            this.metroTrain.state = 'away';
            this.metroTrain.timer = 7;
          }
        }
      }

      // 2c. Advance room construction scaffolding timers
      for (const r of this.rooms) {
        if (r.buildTimer > 0) {
          r.buildTimer = Math.max(0, r.buildTimer - dtReal);
        }
      }

      if (this.quakeTimer > 0) this.quakeTimer = Math.max(0, this.quakeTimer - dtReal);
      // 3. Update Elevators (stalled during unbacked Power Outage!)
      if (!this.powerOutage) this.updateElevators(dtSim);

      // 4. Update Agents & Pack Contiguous TypedArray Render Snapshot (Zero-GC!)
      this.updateAgents(dtSim);
      this.packAgentRenderBuffer();

      // 5. Periodic Spawning & Events
      this.spawnTickAccum = (this.spawnTickAccum || 0) + dtSim;
      if (this.spawnTickAccum >= 1.2) {
        this.spawnTickAccum = 0;
        this.spawnTrafficWave();
      }

      this.eventTick(dtSim);
    }

    onNewHour(hour) {
      if (hour === 6) this.audio.playMorningBirds();
      if (hour === 20) this.audio.playEveningCrickets();
      if (hour === 17 || this.dayInQuarter === 3) {
        for (let i = 0; i < this.rooms.length; i++) {
          if (this.rooms[i].type === 'office') this.rooms[i].workersInside = 0;
        }
      }
      // Hourly room evaluations & hotel housekeeping dispatch
      if (hour === 10) {
        // Hotels become dirty after checkout
        for (const r of this.rooms) {
          if (ROOM_DEFS[r.type].isHotel && r.occupants > 0) {
            r.dirty = true;
            r.occupants = 0;
          }
        }
        this.dispatchHousekeeping();
      }
      if (hour === 12 || hour === 18) {
        // Lunch & dinner burst
        this.spawnBurstVisits(['fastfood', 'restaurant'], 14);
      }
      if (hour === 15 || hour === 19 || hour === 21) {
        this.spawnBurstVisits(['theater', 'partyhall'], 22);
      }
      this.recalcMetrics();
      this.checkStarProgression();
    }

    onNewDay() {
      this.totalDays++;
      this.dayInQuarter++;
      let isNewQuarter = false;
      if (this.dayInQuarter > 3) {
        this.dayInQuarter = 1;
        this.quarter++;
        isNewQuarter = true;
        if (this.quarter > 4) {
          this.quarter = 1;
          this.year++;
        }
      }

      // Daily Rent, Hotel & Maintenance settlement
      let rentIncome = 0;
      let maintCost = 0;
      const isWeekend = this.dayInQuarter === 3;
      const hasRecycling = this.rooms.some(r => r.type === 'recycling');

      const dDef = DIFFICULTY_DEFS[this.difficulty] || DIFFICULTY_DEFS.normal;
      const mDef = MAP_DEFS[this.mapType] || MAP_DEFS.downtown;
      for (const r of this.rooms) {
        const def = ROOM_DEFS[r.type];
        maintCost += Math.round(def.maint * dDef.maintMult);

        // Trash & Infestation check (only active at 3-Star+ once Recycling Centers unlock!)
        if (this.starRating >= 3 && (r.type === 'fastfood' || r.type === 'restaurant' || r.type === 'office')) {
          r.trash = hasRecycling ? Math.max(0, r.trash - 20) : Math.min(100, r.trash + 18);
          if (r.trash >= 85 && !r.infested) {
            r.infested = true;
            this.notify(`Roach infestation in ${getRoomDisplayName(r)} (${formatFloor(r.floor)})! Build a Recycling Center or exterminate.`, 'warn');
          }
        } else if (this.starRating < 3) {
          r.trash = 0;
        }
        if (def.isHotel && r.dirty) {
          r.infested = true;
        }

        // Daily Income (Vacant rooms earn $0!)
        if (!r.infested && !r.onFire && !r.vacant) {
          const dlx = r.deluxe ? 1.25 : 1.0;
          if (r.type === 'office' && !isWeekend) {
            const occRatio = r.occupants / Math.max(1, def.maxOcc);
            rentIncome += Math.round(def.baseRent * r.rentMult * this.globalRentMult * dlx * mDef.officeMult * occRatio);
          } else if (def.isHotel && !r.dirty) {
            const occRatio = Math.max(0.4, r.satisfaction / 100);
            rentIncome += Math.round(def.baseRent * r.rentMult * this.globalRentMult * dlx * mDef.hotelMult * occRatio);
          } else if (r.type === 'parking_space') {
            rentIncome += def.baseRent;
          }
        }
      }

      for (const el of this.elevators) {
        maintCost += TRANSIT_DEFS[el.type].maint * el.cars.length;
      }
      for (const c of this.connectors) {
        maintCost += TRANSIT_DEFS[c.type].maint;
      }
      if (this.loanBalance > 0) {
        maintCost += Math.round(this.loanBalance * 0.015);
      }

      this.cash += rentIncome - maintCost;
      this.dayRevenue += rentIncome;
      this.dayExpense += maintCost;
      this.quarterRevenue += rentIncome;
      this.quarterExpense += maintCost;
      this.lastDayNet = this.dayRevenue - this.dayExpense;

      this.ledgerHistory.unshift({
        label: `Y${this.year} Q${this.quarter} D${this.dayInQuarter}`,
        rev: this.dayRevenue,
        exp: this.dayExpense,
        net: this.lastDayNet
      });
      if (this.ledgerHistory.length > 16) this.ledgerHistory.pop();

      if (isNewQuarter) {
        const qNet = this.quarterRevenue - this.quarterExpense;
        const tax = qNet > 0 ? Math.round(qNet * 0.08) : 0;
        this.cash -= tax;
        this.notify(`Quarter Summary: Net ${qNet >= 0 ? '+' : ''}$${qNet.toLocaleString()} (Tax: $${tax.toLocaleString()})`, qNet >= 0 ? 'success' : 'warn');
        this.quarterRevenue = 0;
        this.quarterExpense = 0;
      }

      this.dayRevenue = 0;
      this.dayExpense = 0;
      this.recalcMetrics();
      this.checkStarProgression();
    }

    // -----------------------------------------------------------------------
    // ELEVATOR SCAN/LOOK ALGORITHM + TIME-OF-DAY PROFILES
    // -----------------------------------------------------------------------
    updateElevators(dt) {
      const hour = this.timeMin / 60;
      for (const shaft of this.elevators) {
        const def = TRANSIT_DEFS[shaft.type];
        const profile = shaft.getEffectiveProfile(hour);
        const claimedFloors = new Set();
        for (const c of shaft.cars) {
          if (c.targetFloor !== null) claimedFloors.add(c.targetFloor);
        }

        for (const car of shaft.cars) {
          car.prevFloorPos = car.floorPos;

          if (car.state === 'doors_open') {
            car.doorTimer -= dt;
            if (car.doorTimer <= 0) {
              car.state = 'idle';
            }
            continue;
          }

          if (car.state === 'moving' && car.targetFloor !== null) {
            const targetIdx = floorToWorldIndex(car.targetFloor);
            const diff = targetIdx - car.floorPos;
            const step = def.speed * dt;
            if (Math.abs(diff) <= step) {
              car.floorPos = targetIdx;
              const arrivedF = car.targetFloor;
              car.targetFloor = null;
              car.stops.delete(arrivedF);
              this.handleCarArrival(shaft, car, arrivedF);
            } else {
              car.direction = Math.sign(diff);
              car.floorPos += car.direction * step;
            }
            continue;
          }

          // IDLE: Pick next stop using SCAN/LOOK
          const curFloor = worldIndexToFloor(Math.round(car.floorPos));

          // Check if anyone is waiting on current floor
          const qHere = shaft.waitQueues[curFloor];
          if (qHere && qHere.length > 0 && car.passengers.length < def.capacity) {
            this.handleCarArrival(shaft, car, curFloor);
            continue;
          }

          // Gather candidate target floors (internal stops + waiting queues)
          const candidates = new Set(car.stops);
          if (car.passengers.length < def.capacity) {
            for (const fKey in shaft.waitQueues) {
              if (shaft.waitQueues[fKey] && shaft.waitQueues[fKey].length > 0) {
                candidates.add(Number(fKey));
              }
            }
          }

          if (candidates.size > 0) {
            let bestF = null;
            let bestDist = Infinity;
            const curIdx = car.floorPos;

            // Prefer same direction first (LOOK)
            for (const f of candidates) {
              const fIdx = floorToWorldIndex(f);
              const d = fIdx - curIdx;
              if (car.direction !== 0 && Math.sign(d) === car.direction) {
                if (Math.abs(d) < bestDist) {
                  bestDist = Math.abs(d);
                  bestF = f;
                }
              }
            }
            // Prefer unclaimed waiting floors to prevent car bunching
            if (bestF === null) {
              for (const f of candidates) {
                if (claimedFloors.has(f) && !car.stops.has(f)) continue;
                const d = Math.abs(floorToWorldIndex(f) - curIdx);
                if (d < bestDist) {
                  bestDist = d;
                  bestF = f;
                }
              }
            }
            // Fallback to nearest candidate
            if (bestF === null) {
              for (const f of candidates) {
                const d = Math.abs(floorToWorldIndex(f) - curIdx);
                if (d < bestDist) {
                  bestDist = d;
                  bestF = f;
                }
              }
            }
            if (bestF !== null) {
              car.targetFloor = bestF;
              claimedFloors.add(bestF);
              car.direction = Math.sign(floorToWorldIndex(bestF) - curIdx);
              car.state = 'moving';
            }
          } else {
            // No active calls: Apply Time-of-Day Staging Profile
            car.direction = 0;
            if (profile === 'up_peak') {
              const stageF = shaft.servedFloors.has(1) ? 1 : shaft.lowFloor;
              if (curFloor !== stageF) {
                car.targetFloor = stageF;
                car.state = 'moving';
              }
            } else if (profile === 'down_peak') {
              const stageF = shaft.highFloor;
              if (curFloor !== stageF && shaft.servedFloors.has(stageF)) {
                car.targetFloor = stageF;
                car.state = 'moving';
              }
            } else if (profile === 'express_turn') {
              const midIdx = Math.round((floorToWorldIndex(shaft.lowFloor) + floorToWorldIndex(shaft.highFloor)) / 2);
              const midF = worldIndexToFloor(midIdx);
              if (curFloor !== midF && shaft.servedFloors.has(midF)) {
                car.targetFloor = midF;
                car.state = 'moving';
              }
            }
          }
        }
      }
    }

    handleCarArrival(shaft, car, floor) {
      const def = TRANSIT_DEFS[shaft.type];
      let activity = false;

      // 1. Disembark passengers arriving at their floor
      for (let i = car.passengers.length - 1; i >= 0; i--) {
        const aid = car.passengers[i];
        const ag = this.agentById.get(aid);
        if (!ag) {
          car.passengers.splice(i, 1);
          continue;
        }
        const curStep = ag.route[ag.stepIdx];
        if (curStep && curStep.toFloor === floor) {
          car.passengers.splice(i, 1);
          ag.floor = floor;
          ag.x = shaft.x + shaft.width / 2 + (Math.random() - 0.5) * 1.5;
          ag.stepIdx++;
          ag.state = 'walking';
          ag.inCarId = null;
          ag.queueSide = 0;
          shaft.totalServed++;
          activity = true;
        }
      }

      // 2. Board waiting passengers on this floor (+ upper deck floor simultaneously for Double-Decker!)
      const boardFloors = def.doubleDecker ? [floor, nextFloorUp(floor)] : [floor];
      for (const bf of boardFloors) {
        const queue = shaft.waitQueues[bf];
        if (!queue || queue.length === 0) continue;
        while (queue.length > 0 && car.passengers.length < def.capacity) {
          const aid = queue.shift();
          const ag = this.agentById.get(aid);
          if (!ag || ag.state !== 'waiting_elevator') continue;
          const curStep = ag.route[ag.stepIdx];
          if (!curStep) continue;
          car.passengers.push(aid);
          car.stops.add(curStep.toFloor);
          ag.state = 'riding_elevator';
          ag.inCarId = car.id;
          ag.inShaftId = shaft.id;
          shaft.totalWaitSamples++;
          shaft.avgWaitSec = shaft.avgWaitSec * 0.85 + ag.waitSec * 0.15;
          ag.waitSec = 0;
          activity = true;
        }
      }

      if (activity) {
        shaft.tripsCompleted++;
        car.state = 'doors_open';
        const profNow = shaft.getEffectiveProfile(this.timeMin / 60);
        car.doorTimer = profNow === 'express_turn' ? Math.max(0.4, shaft.doorDwellSec * 0.6) : (shaft.doorDwellSec || 0.85);
        if (Math.random() < 0.4) {
          this.audio.playDing(car.direction >= 0 ? 1 : -1);
          this.audio.playDoors();
        }
      }
    }

    // -----------------------------------------------------------------------
    // AUTONOMOUS AGENT SIMULATION
    // -----------------------------------------------------------------------
    packAgentRenderBuffer() {
      const buf = this.ecsRender;
      let n = 0;
      const list = this.agents;
      for (let i = 0; i < list.length; i++) {
        const ag = list[i];
        if (ag.state === 'inside_room' || ag.state === 'riding_elevator' || ag.state === 'despawn') continue;

        let rx = ag.x;
        let rPrevX = ag.prevX;
        let rFloorIdx = floorToWorldIndex(ag.floor);
        let isMoving = (ag.state === 'walking');

        // Smooth diagonal movement along Stairs & Escalators!
        if (ag.state === 'using_connector') {
          const st = ag.route[ag.stepIdx];
          if (st) {
            const t = Math.max(0, Math.min(1, ag.connProgress || 0));
            const fromFi = floorToWorldIndex(st.fromFloor);
            const toFi = floorToWorldIndex(st.toFloor);
            const goingUp = toFi > fromFi;
            const halfW = (st.transitType === 'escalator' ? 2.1 : 1.6);
            const xStart = goingUp ? (st.x - halfW) : (st.x + halfW);
            const xEnd = goingUp ? (st.x + halfW) : (st.x - halfW);
            rx = xStart + (xEnd - xStart) * t;
            rPrevX = rx;
            rFloorIdx = fromFi + (toFi - fromFi) * t;
            ag.facingLeft = !goingUp;
            isMoving = (st.transitType === 'stairs');
          }
        } else if (Math.abs(ag.x - ag.prevX) > 0.002) {
          ag.facingLeft = ag.x < ag.prevX;
        }

        buf.x[n] = rx;
        buf.prevX[n] = rPrevX;
        buf.floorIdx[n] = rFloorIdx;

        let row = 0;
        if (ag.isVip) row = 6;
        else if (ag.role === 'security') row = 7;
        else if (ag.role === 'housekeeper') row = 8;
        else if (ag.stress > 75) row = 5;
        else if (ag.stress > 40) row = 4;
        else {
          const ri = AGENT_ROLES[ag.role];
          row = ri ? ri.spriteRow : 0;
        }
        buf.roleRow[n] = row;
        buf.flags[n] = (isMoving ? 1 : 0) | (ag.facingLeft ? 2 : 0) | (ag.isVip ? 4 : 0) | (ag.role === 'housekeeper' ? 8 : 0);

        let bub = 0;
        if (ag.state === 'waiting_elevator' && ag.waitSec > 9) bub = 1;
        else if (ag.stress > 75) bub = 2;
        else if ((ag.stairsUsed || 0) >= 2 && ag.state === 'using_connector') bub = 3;
        else if ((ag.isVip || ag.role === 'mom_kid') && ag.stress < 20 && (ag.id % 5 === 0)) bub = 4;
        buf.bubble[n] = bub;
        n++;
      }
      buf.count = n;
    }

    spawnAgent({ role, citizenName = '', citizenTrips = 0, purpose = '', homeRoomId, startFloor, startX, destFloor, destX, destRoomId, isVip = false }) {
      if (this.agents.length >= CONFIG.MAX_AGENTS) return null;
      const isStaff = role === 'security' || role === 'housekeeper';
      const route = this.graph.findRoute(startFloor, startX, destFloor, destX, isStaff);
      if (!route) return null;

      const ag = {
        id: this.nextAgentId++,
        role,
        citizenName,
        citizenTrips,
        purpose: purpose || (AGENT_ROLES[role] ? AGENT_ROLES[role].label : role),
        isVip,
        homeRoomId: homeRoomId || null,
        destRoomId: destRoomId || null,
        floor: startFloor,
        x: startX,
        prevX: startX,
        prevFloor: startFloor,
        speed: isStaff ? 4.4 : (2.6 + Math.random() * 1.1),
        stress: 0,
        waitSec: 0,
        maxWaitSec: 0,
        tripElapsedSec: 0,
        stairsUsed: 0,
        state: 'walking', // 'walking' | 'waiting_elevator' | 'riding_elevator' | 'using_connector' | 'inside_room' | 'despawn'
        route,
        stepIdx: 0,
        connProgress: 0,
        stayTimer: 0,
        inShaftId: null,
        inCarId: null
      };
      this.agents.push(ag);
      this.agentById.set(ag.id, ag);
      return ag;
    }

    updateAgents(dt) {
      for (let i = this.agents.length - 1; i >= 0; i--) {
        const ag = this.agents[i];
        ag.prevX = ag.x;
        ag.prevFloor = ag.floor;
        if (ag.state !== 'inside_room' && ag.state !== 'despawn') ag.tripElapsedSec = (ag.tripElapsedSec || 0) + dt;

        if (ag.state === 'despawn') {
          this.agentById.delete(ag.id);
          const last = this.agents.pop();
          if (i < this.agents.length) this.agents[i] = last;
          continue;
        }

        if (ag.state === 'inside_room') {
          ag.stayTimer -= dt;
          if (ag.stayTimer <= 0) {
            if (ag.destRoomId) {
              const leftRm = this.roomById.get(ag.destRoomId);
              if (leftRm && leftRm.workersInside > 0 && ag.role === 'worker') leftRm.workersInside--;
            }
            // Head back to lobby / exit or next VIP stop
            if (ag.isVip) {
              this.advanceVipAgent(ag);
            } else {
              const exitFloor = this.rooms.some(r => r.type === 'metro') && Math.random() < 0.4 ? -10 : 1;
              const exitX = 52 + Math.random() * 38;
              const route = this.graph.findRoute(ag.floor, ag.x, exitFloor, exitX, ag.role === 'security' || ag.role === 'housekeeper');
              if (route) {
                ag.route = route;
                ag.stepIdx = 0;
                ag.destRoomId = null;
                ag.state = 'walking';
              } else {
                ag.state = 'despawn';
              }
            }
          }
          continue;
        }

        if (ag.state === 'riding_elevator') {
          const shaft = this.shaftById.get(ag.inShaftId);
          const car = shaft ? shaft.cars.find(c => c.id === ag.inCarId) : null;
          if (car) {
            ag.floor = worldIndexToFloor(Math.round(car.floorPos));
            ag.x = shaft.x + shaft.width / 2;
          } else {
            ag.state = 'despawn';
          }
          continue;
        }

        if (ag.state === 'waiting_elevator') {
          ag.waitSec += dt;
          if (ag.waitSec > (ag.maxWaitSec || 0)) ag.maxWaitSec = ag.waitSec;
          const qShaft = this.shaftById.get(ag.inShaftId);
          if (qShaft && qShaft.waitQueues[ag.floor]) {
            const qArr = qShaft.waitQueues[ag.floor];
            const side = ag.queueSide || -1;
            let sideRank = 0;
            for (let qi = 0; qi < qArr.length; qi++) {
              if (qArr[qi] === ag.id) break;
              const other = this.agentById.get(qArr[qi]);
              if (other && (other.queueSide || -1) === side) sideRank++;
            }
            const slotX = side < 0
              ? (qShaft.x - 0.65 - Math.min(12, sideRank) * 0.72)
              : (qShaft.x + qShaft.width + 0.65 + Math.min(12, sideRank) * 0.72);
            ag.x += (slotX - ag.x) * Math.min(1, dt * 8);
            ag.facingLeft = (side > 0); // Face toward the elevator shaft!
          }
          // Stress rises every second waiting
          const stressRate = ag.role === 'resident' || ag.isVip ? 3.8 : 2.5;
          ag.stress = Math.min(100, ag.stress + stressRate * dt);
          if (ag.stress >= 99) {
            // Furious! Abandon queue & penalize room satisfaction
            const shaft = this.shaftById.get(ag.inShaftId);
            if (shaft && shaft.waitQueues[ag.floor]) {
              const idx = shaft.waitQueues[ag.floor].indexOf(ag.id);
              if (idx !== -1) shaft.waitQueues[ag.floor].splice(idx, 1);
            }
            if (ag.destRoomId) {
              const rm = this.roomById.get(ag.destRoomId);
              if (rm) rm.satisfaction = Math.max(10, rm.satisfaction - 12);
            }
            if (ag.isVip && this.activeEvent && this.activeEvent.type === 'vip') {
              this.activeEvent.vipScore = Math.max(0, this.activeEvent.vipScore - 35);
            }
            ag.state = 'despawn';
          }
          continue;
        }

        if (ag.state === 'using_connector') {
          const step = ag.route[ag.stepIdx];
          const def = TRANSIT_DEFS[step.transitType];
          ag.connProgress += def.speed * dt;
          if (step.transitType === 'stairs') {
            ag.stress = Math.min(100, ag.stress + 1.8 * dt);
          }
          if (ag.connProgress >= 1) {
            if (step.transitType === 'stairs') ag.stairsUsed = (ag.stairsUsed || 0) + 1;
            ag.floor = step.toFloor;
            ag.connProgress = 0;
            ag.stepIdx++;
            ag.state = 'walking';
          }
          continue;
        }

        // WALKING
        const step = ag.route[ag.stepIdx];
        if (!step) {
          // Reached final destination!
          this.handleAgentArrival(ag);
          continue;
        }

        // For elevators, walk to the NEAR EDGE (left or right side) rather than standing on top of the shaft!
        let targetX = step.type === 'walk' ? step.targetX : step.x;
        let approachShaft = null;
        if (step.type === 'elevator') {
          approachShaft = this.shaftById.get(step.transitId);
          if (approachShaft) {
            const mid = approachShaft.x + approachShaft.width * 0.5;
            if (!ag.queueSide) ag.queueSide = ag.x <= mid ? -1 : 1;
            targetX = ag.queueSide < 0 ? (approachShaft.x - 0.55) : (approachShaft.x + approachShaft.width + 0.55);
          }
        }
        const dx = targetX - ag.x;
        const move = ag.speed * dt;
        if (Math.abs(dx) <= move) {
          ag.x = targetX;
          if (step.type === 'walk') {
            ag.stepIdx++;
            if (ag.stepIdx >= ag.route.length) {
              this.handleAgentArrival(ag);
            }
          } else if (step.type === 'connector') {
            ag.state = 'using_connector';
            ag.connProgress = 0;
          } else if (step.type === 'elevator') {
            const shaft = approachShaft || this.shaftById.get(step.transitId);
            if (!shaft) { ag.state = 'despawn'; continue; }
            if (!shaft.waitQueues[ag.floor]) shaft.waitQueues[ag.floor] = [];
            shaft.waitQueues[ag.floor].push(ag.id);
            ag.inShaftId = shaft.id;
            ag.waitSec = 0;
            ag.state = 'waiting_elevator';
          }
        } else {
          ag.x += Math.sign(dx) * move;
        }
      }
    }

    handleAgentArrival(ag) {
      if (!ag.destRoomId) {
        ag.state = 'despawn';
        return;
      }
      const rm = this.roomById.get(ag.destRoomId);
      if (!rm) {
        ag.state = 'despawn';
        return;
      }

      const def = ROOM_DEFS[rm.type];

      // Staff actions
      if (ag.role === 'housekeeper') {
        rm.dirty = false;
        rm.infested = false;
        rm.satisfaction = Math.min(100, rm.satisfaction + 10);
        ag.stayTimer = 2.5;
        ag.state = 'inside_room';
        return;
      }
      if (ag.role === 'security') {
        if (rm.onFire) {
          rm.onFire = false;
          rm.fireProgress = 0;
          if (this.activeEvent && this.activeEvent.type === 'fire') {
            this.notify('Security extinguished the fire!', 'success');
            this.clearActiveEvent();
          }
        }
        if (this.activeEvent && this.activeEvent.type === 'bomb' && this.activeEvent.roomId === rm.id) {
          this.notify('Security located and defused the bomb!', 'success');
          this.clearActiveEvent();
        }
        ag.stayTimer = 2;
        ag.state = 'inside_room';
        return;
      }

      if (rm.type === 'office' && ag.role === 'worker') {
        rm.workersInside = (rm.workersInside || 0) + 1;
      }

      // Customer / commercial revenue on visit (+35% Summer Heatwave boost for Ice Cream & Fast Food!)
      if (def.visitRevenue || rm.type === 'fastfood' || rm.type === 'restaurant' || rm.type === 'retail' ||
          rm.type === 'theater' || rm.type === 'partyhall' || rm.type === 'cathedral' ||
          rm.type === 'gym') {
        const summerBoost = (this.quarter === 2 && rm.type === 'fastfood') ? 1.35 : 1.0;
        const rev = Math.round(def.baseRent * rm.rentMult * this.globalRentMult * (rm.deluxe ? 1.25 : 1.0) * summerBoost);
        this.cash += rev;
        this.dayRevenue += rev;
        this.quarterRevenue += rev;
        if (Math.random() < 0.28) {
          this.addFloatingText(rm.x + rm.width / 2, rm.floor, `+$${rev.toLocaleString()}`, '#4ade80');
        }
      }

      // Update room satisfaction based on agent stress
      if (ag.stress < 35) rm.satisfaction = Math.min(100, rm.satisfaction + 1.2);
      else if (ag.stress > 65) rm.satisfaction = Math.max(10, rm.satisfaction - 3.5);

      if (ag.isVip && this.activeEvent && this.activeEvent.type === 'vip') {
        const bonus = ag.stress < 35 ? 15 : (ag.stress < 65 ? 5 : -18);
        this.activeEvent.vipScore = Math.max(0, Math.min(100, this.activeEvent.vipScore + bonus));
      }

      ag.stayTimer = ag.role === 'worker' ? (12 + Math.random() * 14) : (6 + Math.random() * 10);
      ag.state = 'inside_room';
    }

    spawnTrafficWave() {
      const hour = this.timeMin / 60;
      const isWeekend = this.dayInQuarter === 3;
      const weatherMult = this.weather === 'rainy' ? 0.78 : (this.weather === 'overcast' ? 0.92 : 1.0);
      const metroRm = this.rooms.find(r => r.type === 'metro');
      const subwayRm = this.rooms.find(r => r.type === 'subway');
      const lobbyRooms = this.rooms.filter(r => r.type === 'lobby');
      if (!lobbyRooms.length) return;

      const pickEntry = () => {
        if (metroRm && Math.random() < 0.32) return { floor: metroRm.floor, x: metroRm.x + metroRm.width * 0.5 };
        if (subwayRm && Math.random() < 0.24) return { floor: subwayRm.floor, x: subwayRm.x + subwayRm.width * 0.5 };
        const lr = lobbyRooms[Math.floor(Math.random() * lobbyRooms.length)];
        return { floor: 1, x: lr.x + Math.random() * lr.width };
      };
      const pick = (arr) => arr.length ? arr[Math.floor(Math.random() * arr.length)] : null;
      const activeRooms = this.rooms.filter(r => !r.infested && !r.onFire && !r.vacant && !r.buildTimer);

      const offices   = activeRooms.filter(r => r.type === 'office');
      const condos    = activeRooms.filter(r => r.type === 'condo');
      const dining    = activeRooms.filter(r => (r.type === 'fastfood' || r.type === 'restaurant') && hour >= ROOM_DEFS[r.type].openH && hour < ROOM_DEFS[r.type].closeH);
      const venues    = activeRooms.filter(r => (r.type === 'retail' || r.type === 'arcade' || r.type === 'bowling' || r.type === 'museum' || r.type === 'observatory' || r.type === 'gym' || r.type === 'theater' || r.type === 'partyhall') && hour >= ROOM_DEFS[r.type].openH && hour < ROOM_DEFS[r.type].closeH);
      const daycares  = activeRooms.filter(r => r.type === 'daycare' && hour >= 7 && hour < 18);
      const hotels    = activeRooms.filter(r => ROOM_DEFS[r.type].isHotel && !r.dirty);
      const secRooms  = activeRooms.filter(r => r.type === 'security');

      const todMult = (hour >= 22 || hour < 5.5) ? 0.16 : 1.0;
      const maxTrips = Math.max(1, Math.min(10, Math.ceil((2 + activeRooms.length * 0.18) * weatherMult * todMult)));

      for (let t = 0; t < maxTrips; t++) {
        if (this.agents.length >= CONFIG.MAX_AGENTS) break;
        const r = Math.random();

        // 1. WEEKDAY OFFICE WORKERS (07:30-10:30 Commute UP, 11:45-13:45 Real Office Lunch, 16:45-18:00 Commute Home)
        if (!isWeekend && offices.length) {
          if (hour >= 7.5 && hour < 10.5 && r < 0.55) {
            const needWorkers = offices.filter(o => (o.workersInside || 0) < ROOM_DEFS.office.maxOcc);
            const off = pick(needWorkers.length ? needWorkers : offices);
            const ent = pickEntry();
            const cit = this.pickCitizen(off);
            this.spawnAgent({ role: 'worker', citizenName: cit ? cit.name : '', citizenTrips: cit ? cit.trips : 0, purpose: `Commuting to Office (${formatFloor(off.floor)})`, startFloor: ent.floor, startX: ent.x, destFloor: off.floor, destX: off.x + Math.random() * off.width, destRoomId: off.id });
            continue;
          }
          if (hour >= 11.75 && hour < 13.75 && dining.length && r < 0.48) {
            const staffed = offices.filter(o => (o.workersInside || 0) > 0);
            const off = pick(staffed);
            const eat = pick(dining);
            if (off && eat) {
              this.spawnAgent({ role: 'worker', purpose: `Office Lunch → ${getRoomDisplayName(eat)}`, startFloor: off.floor, startX: off.x + off.width * 0.5, destFloor: eat.floor, destX: eat.x + Math.random() * eat.width, destRoomId: eat.id });
              continue;
            }
          }
          if (hour >= 16.75 && hour < 18.2 && r < 0.55) {
            const staffed = offices.filter(o => (o.workersInside || 0) > 0);
            const off = pick(staffed);
            if (off) {
              off.workersInside = Math.max(0, off.workersInside - 1);
              const ex = pickEntry();
              this.spawnAgent({ role: 'worker', purpose: `Leaving Office (${formatFloor(off.floor)}) for Home`, startFloor: off.floor, startX: off.x + off.width * 0.5, destFloor: ex.floor, destX: ex.x, destRoomId: null });
              continue;
            }
          }
        }

        // 2. CONDO RESIDENTS, MOMS & MOMS W/ KIDS (Morning departure / Daycare dropoff / Evening return / Weekend visits)
        if (condos.length && r < 0.34) {
          const condo = pick(condos);
          const cit = this.pickCitizen(condo);
          const cRole = cit ? cit.role : 'resident';
          const cName = cit ? cit.name : '';
          const cTrips = cit ? cit.trips : 0;
          if (cRole === 'mom_kid' && daycares.length && hour >= 7.5 && hour < 12) {
            const dc = pick(daycares);
            this.spawnAgent({ role: 'mom_kid', citizenName: cName, citizenTrips: cTrips, purpose: `Drop-off → Daycare (${formatFloor(dc.floor)})`, startFloor: condo.floor, startX: condo.x + condo.width * 0.5, destFloor: dc.floor, destX: dc.x + dc.width * 0.5, destRoomId: dc.id });
            continue;
          }
          if (hour >= 7 && hour < 9.5 && !isWeekend) {
            const ex = pickEntry();
            this.spawnAgent({ role: cRole, citizenName: cName, citizenTrips: cTrips, purpose: `Leaving Condo (${formatFloor(condo.floor)})`, startFloor: condo.floor, startX: condo.x + condo.width * 0.5, destFloor: ex.floor, destX: ex.x, destRoomId: null });
            continue;
          }
          if (hour >= 16.5 && hour < 21.5) {
            const ent = pickEntry();
            this.spawnAgent({ role: cRole, citizenName: cName, citizenTrips: cTrips, purpose: `Returning Home → Condo (${formatFloor(condo.floor)})`, startFloor: ent.floor, startX: ent.x, destFloor: condo.floor, destX: condo.x + Math.random() * condo.width, destRoomId: condo.id });
            continue;
          }
          if ((isWeekend || (hour >= 11 && hour < 17)) && (dining.length || venues.length)) {
            const dest = pick([...dining, ...venues]);
            this.spawnAgent({ role: cRole, citizenName: cName, citizenTrips: cTrips, purpose: `Resident Visiting ${getRoomDisplayName(dest)}`, startFloor: condo.floor, startX: condo.x + condo.width * 0.5, destFloor: dest.floor, destX: dest.x + Math.random() * dest.width, destRoomId: dest.id });
            continue;
          }
        }

        // 3. RESTAURANT / VENUE STAFF ARRIVALS (Opening shifts)
        if (hour >= 9 && hour < 12 && (dining.length || venues.length) && r < 0.45) {
          const shop = pick([...dining, ...venues]);
          const ent = pickEntry();
          this.spawnAgent({ role: 'staff', purpose: `Staff Shift → ${getRoomDisplayName(shop)}`, startFloor: ent.floor, startX: ent.x, destFloor: shop.floor, destX: shop.x + shop.width * 0.5, destRoomId: shop.id });
          continue;
        }

        // 4. HOTEL GUESTS (Check-in 14:00-22:30, Check-out 07:30-10:30)
        if (hotels.length && r < 0.62) {
          const h = pick(hotels);
          if (hour >= 14 && hour < 22.5) {
            const ent = pickEntry();
            this.spawnAgent({ role: 'guest', purpose: `Hotel Check-In (${formatFloor(h.floor)})`, startFloor: ent.floor, startX: ent.x, destFloor: h.floor, destX: h.x + h.width * 0.5, destRoomId: h.id });
            continue;
          } else if (hour >= 7.5 && hour < 10.5) {
            const ex = pickEntry();
            this.spawnAgent({ role: 'guest', purpose: `Hotel Check-Out (${formatFloor(h.floor)})`, startFloor: h.floor, startX: h.x + h.width * 0.5, destFloor: ex.floor, destX: ex.x, destRoomId: null });
            continue;
          }
        }

        // 5. EXTERNAL DINERS & VISITORS (Only to open dining/retail/entertainment!)
        if ((dining.length || venues.length) && (hour >= 10 && hour < 22)) {
          const dest = pick([...dining, ...venues]);
          const ent = pickEntry();
          this.spawnAgent({ role: 'shopper', purpose: `Visitor → ${getRoomDisplayName(dest)}`, startFloor: ent.floor, startX: ent.x, destFloor: dest.floor, destX: dest.x + Math.random() * dest.width, destRoomId: dest.id });
          continue;
        }

        // 6. SECURITY PATROLS (Especially at night!)
        if (secRooms.length && (hour >= 21 || hour < 6) && Math.random() < 0.25) {
          const sec = pick(secRooms);
          const lr = pick(lobbyRooms);
          this.spawnAgent({ role: 'security', purpose: 'Night Security Patrol → Main Lobby', startFloor: sec.floor, startX: sec.x + sec.width * 0.5, destFloor: 1, destX: lr.x + lr.width * 0.5, destRoomId: lr.id });
        }
      }
    }

    spawnBurstVisits(types, count) {
      const targets = this.rooms.filter(r => types.includes(r.type) && !r.infested && !r.onFire);
      if (!targets.length) return;
      const lobbyRooms = this.rooms.filter(r => r.type === 'lobby');
      if (!lobbyRooms.length) return;
      for (let i = 0; i < count; i++) {
        const target = targets[Math.floor(Math.random() * targets.length)];
        const lr = lobbyRooms[Math.floor(Math.random() * lobbyRooms.length)];
        this.spawnAgent({
          role: 'shopper',
          startFloor: 1,
          startX: lr.x + Math.random() * lr.width,
          destFloor: target.floor,
          destX: target.x + Math.random() * target.width,
          destRoomId: target.id
        });
      }
    }

    dispatchHousekeeping() {
      const hkRooms = this.rooms.filter(r => r.type === 'housekeeping');
      if (!hkRooms.length) return;
      const dirtyHotels = this.rooms.filter(r =>
        (ROOM_DEFS[r.type].isHotel && (r.dirty || r.infested)) ||
        (r.type === 'condo' && r.deluxe && !r.vacant && Math.random() < 0.45)
      );
      for (const h of dirtyHotels) {
        const hk = hkRooms[Math.floor(Math.random() * hkRooms.length)];
        this.spawnAgent({
          role: 'housekeeper',
          startFloor: hk.floor,
          startX: hk.x + hk.width / 2,
          destFloor: h.floor,
          destX: h.x + h.width / 2,
          destRoomId: h.id
        });
      }
    }

    dispatchSecurityTo(room) {
      const secRooms = this.rooms.filter(r => r.type === 'security');
      if (!secRooms.length) return false;
      const sec = secRooms[Math.floor(Math.random() * secRooms.length)];
      const ag = this.spawnAgent({
        role: 'security',
        startFloor: sec.floor,
        startX: sec.x + sec.width / 2,
        destFloor: room.floor,
        destX: room.x + room.width / 2,
        destRoomId: room.id
      });
      return !!ag;
    }

    // -----------------------------------------------------------------------
    // METRICS, NOISE, SATISFACTION & STAR PROGRESSION
    // -----------------------------------------------------------------------
    recalcMetrics() {
      let pop = 0;
      let ratingSum = 0;
      let ratingCount = 0;
      // Single-pass cached amenity scan (O(R))
      const am = {
        security: false, housekeeping: false, laundry: false,
        medical: false, recycling: false, gym: false,
        dining: false, subway: false, metro: false, parkingCount: 0
      };
      for (let i = 0; i < this.rooms.length; i++) {
        const t = this.rooms[i].type;
        if (t === 'security') am.security = true;
        else if (t === 'housekeeping') am.housekeeping = true;
        else if (t === 'laundry') am.laundry = true;
        else if (t === 'medical') am.medical = true;
        else if (t === 'recycling') am.recycling = true;
        else if (t === 'gym') am.gym = true;
        else if (t === 'fastfood' || t === 'restaurant') am.dining = true;
        else if (t === 'subway') am.subway = true;
        else if (t === 'metro') am.metro = true;
        else if (t === 'parking_space') am.parkingCount++;
      }
      this.amenities = am;
      const parkingBonus = Math.min(12, am.parkingCount * 2);
      // Data-driven landmark/amenity bonuses (defined declaratively in ROOM_DEFS!)
      const seenBonusTypes = new Set();
      let extraAmenityBonus = 0;
      let extraLandmarkPop = 0;
      for (let i = 0; i < this.rooms.length; i++) {
        const rd = ROOM_DEFS[this.rooms[i].type];
        if (!rd || this.rooms[i].vacant || this.rooms[i].onFire) continue;
        if (rd.amenityBonus && !seenBonusTypes.has(rd.id)) {
          seenBonusTypes.add(rd.id);
          extraAmenityBonus += rd.amenityBonus;
        }
        if (rd.bonusPop) extraLandmarkPop += rd.bonusPop;
      }

      for (const r of this.rooms) {
        const def = ROOM_DEFS[r.type];
        const rFi = floorToWorldIndex(r.floor);
        let noise = def.noiseOut * 0.35;
        const nSources = [];

        // 1. Neighboring room noise (only adjacent floors via O(1) roomsByFloor!)
        for (let df = -1; df <= 1; df++) {
          const bucket = this.roomsByFloor.get(rFi + df);
          if (!bucket) continue;
          const fDist = Math.abs(df);
          for (let j = 0; j < bucket.length; j++) {
            const other = bucket[j];
            if (other.id === r.id) continue;
            const oNoise = ROOM_DEFS[other.type].noiseOut;
            if (oNoise < 15) continue;
            const xDist = Math.max(0, Math.max(r.x - (other.x + other.width), other.x - (r.x + r.width)));
            if (xDist <= 12) {
              const contrib = oNoise * (1 / (1 + fDist * 1.15 + xDist * 0.18));
              noise += contrib;
              if (contrib >= 10 && nSources.length < 3) nSources.push(getRoomDisplayName(other));
            }
          }
        }
        // 2. Elevator Motor Room noise
        for (const el of this.elevators) {
          const fDist = Math.abs(floorToWorldIndex(el.highFloor) - rFi);
          const xDist = Math.max(0, Math.max(r.x - (el.x + el.width), el.x - (r.x + r.width)));
          if (fDist <= 1 && xDist <= 10) {
            noise += TRANSIT_DEFS[el.type].noiseOut * 0.72;
            if (nSources.length < 3) nSources.push('Elevator Motor');
          }
        }
        // 3. Nearby Escalator mechanical noise
        for (const c of this.connectors) {
          if (c.type !== 'escalator') continue;
          const fDist = Math.min(Math.abs(floorToWorldIndex(c.lowFloor) - rFi), Math.abs(floorToWorldIndex(c.highFloor) - rFi));
          const xDist = Math.max(0, Math.max(r.x - (c.x + c.width), c.x - (r.x + r.width)));
          if (fDist <= 1 && xDist <= 8) {
            noise += 14 / (1 + fDist + xDist * 0.2);
            if (nSources.length < 3) nSources.push('Escalator');
          }
        }

        r.noiseLevel = Math.min(100, Math.round(noise));
        r.noiseSources = nSources;

        // Effective noise tolerance (Deluxe Condos & Suites are stricter!)
        const effNoiseTol = (r.type === 'condo' && r.deluxe) ? 24 : def.noiseTol;
        const noisePenalty = r.noiseLevel > effNoiseTol ? (r.noiseLevel - effNoiseTol) * 0.75 : 0;

        // Luxury & Basic Amenity Requirements
        const missing = [];
        let amenityPenalty = 0;
        if (r.type === 'condo') {
          if (!am.dining) { missing.push('Dining'); amenityPenalty += 8; }
          if (r.deluxe) {
            if (!am.laundry) { missing.push('Valet Laundry'); amenityPenalty += 12; }
            if (!am.housekeeping) { missing.push('Maid Service'); amenityPenalty += 12; }
            if (!am.security) { missing.push('Security'); amenityPenalty += 10; }
            if (!am.gym) { missing.push('Fitness Center'); amenityPenalty += 7; }
          }
        } else if (r.type === 'hotel_suite') {
          if (!am.housekeeping) { missing.push('Maid Service'); amenityPenalty += 14; }
          if (!am.laundry) { missing.push('Valet Laundry'); amenityPenalty += 10; }
        }
        r.missingAmenities = missing;

        // Price/Rent sensitivity + bonuses
        const pricePenalty = Math.max(-10, (r.rentMult * this.globalRentMult - 1.0) * 48);
        const bonus = (am.medical ? 6 : 0) + (am.security ? 4 : 0) + (am.gym ? 5 : 0) + (am.laundry ? 4 : 0) + Math.min(16, extraAmenityBonus) + (this.lobbyHeight - 1) * 6 + parkingBonus * 0.5 + (r.deluxe ? 8 : 0);
        const diffSat = (DIFFICULTY_DEFS[this.difficulty] || DIFFICULTY_DEFS.normal).satOffset;
        const targetSat = Math.max(8, Math.min(100, 86 + diffSat + bonus - noisePenalty - amenityPenalty - pricePenalty - (r.infested ? 45 : 0)));
        r.satisfaction = Math.round(r.satisfaction * 0.65 + targetSat * 0.35);

        // Condo Resale Market Value appreciation tied to tower prestige & satisfaction
        if (r.type === 'condo') {
          const prestigeMult = 1 + (this.starRating - 1) * 0.15 + (this.lobbyHeight - 1) * 0.08 + (r.deluxe ? 0.35 : 0);
          const satFactor = 0.65 + (r.satisfaction / 100) * 0.55;
          r.marketValue = Math.round(def.baseRent * prestigeMult * satFactor);
        }

        // Tenant Move-Out / Vacancy Check (Condos & Offices)
        if ((r.type === 'condo' || r.type === 'office') && !r.buildTimer) {
          if (!r.vacant && r.satisfaction < 36) {
            r.unhappyHours = (r.unhappyHours || 0) + 1;
            if (r.unhappyHours >= 3) {
              r.vacant = true;
              r.occupants = 0;
              r.workersInside = 0;
              r.businessName = '';
              this.releaseRoomCitizens(r);
              const reasons = [];
              if (noisePenalty > 6) reasons.push(`Noise ${r.noiseLevel}dB`);
              if (pricePenalty > 8) reasons.push('High Rent');
              if (missing.length) reasons.push(`No ${missing[0]}`);
              const why = reasons.length ? ` (${reasons.join(', ')})` : '';
              this.pushNews(`📦 Tenants moved out of ${getRoomDisplayName(r)} on ${formatFloor(r.floor)}!${why}`);
            }
          } else if (r.vacant && r.satisfaction >= 60) {
            // Auto re-lease offices when fixed
            if (r.type === 'office') {
              r.vacant = false;
              r.unhappyHours = 0;
              r.businessName = BUSINESS_NAMES[(this.businessIdx++) % BUSINESS_NAMES.length];
              this.ensureRoomCitizens(r);
              this.pushNews(`💼 ${r.businessName} moved into Office on ${formatFloor(r.floor)}!`);
            }
          } else if (r.satisfaction >= 45) {
            r.unhappyHours = Math.max(0, (r.unhappyHours || 0) - 1);
          }
        }

        // Population & occupancy
        if (def.maxOcc > 0) {
          const occRatio = (r.infested || r.onFire || r.vacant) ? 0 : Math.max(0.2, Math.min(1, r.satisfaction / 85));
          const popScale = r.type === 'office' ? 28 : (r.type === 'condo' ? 22 : (r.type === 'theater' || r.type === 'partyhall' ? 60 : 18));
          r.occupants = occRatio === 0 ? 0 : Math.max(1, Math.round(def.maxOcc * occRatio));
          pop += Math.round(popScale * occRatio);
          if (!r.vacant) {
            ratingSum += r.satisfaction;
            ratingCount++;
          }
        }
      }

      // Compute Per-Room Travel Reach Limits (Food, Entertainment, Amenities: ~8 floors & 34 tiles)
      const foodRooms = this.rooms.filter(rm => (rm.type === 'fastfood' || rm.type === 'restaurant') && !rm.onFire && !rm.infested);
      const funRooms  = this.rooms.filter(rm => (rm.type === 'arcade' || rm.type === 'bowling' || rm.type === 'theater' || rm.type === 'partyhall' || rm.type === 'museum' || rm.type === 'observatory' || rm.type === 'retail') && !rm.onFire && !rm.infested);
      const svcRooms  = this.rooms.filter(rm => (rm.type === 'security' || rm.type === 'medical' || rm.type === 'housekeeping' || rm.type === 'laundry' || rm.type === 'gym' || rm.type === 'daycare') && !rm.onFire && !rm.infested);

      const calcReach = (room, targets, maxFloors, maxTiles) => {
        if (!targets.length) return 0;
        const rFi = floorToWorldIndex(room.floor);
        const rMid = room.x + room.width * 0.5;
        let best = 0;
        for (let i = 0; i < targets.length; i++) {
          const t = targets[i];
          const df = Math.abs(floorToWorldIndex(t.floor) - rFi);
          const dx = Math.abs((t.x + t.width * 0.5) - rMid);
          // Sky Lobbies / Express extend effective vertical comfort slightly
          const effDf = df > maxFloors ? df * 1.35 : df;
          const distNorm = (effDf / maxFloors) * 0.65 + (dx / maxTiles) * 0.35;
          const score = Math.max(0, Math.min(100, Math.round((1 - distNorm * 0.78) * 100)));
          if (score > best) best = score;
        }
        return best;
      };

      // Count capacities for Tower-wide RCI Need / Demand system
      let officeCnt = 0, condoCnt = 0, foodCap = 0, funCap = 0;
      for (const r of this.rooms) {
        if (r.type === 'office') officeCnt++;
        else if (r.type === 'condo') condoCnt++;
        else if (r.type === 'fastfood' || r.type === 'restaurant') foodCap += ROOM_DEFS[r.type].maxOcc;
        else if (r.type === 'arcade' || r.type === 'bowling' || r.type === 'theater' || r.type === 'partyhall' || r.type === 'museum' || r.type === 'observatory') funCap += ROOM_DEFS[r.type].maxOcc;
      }

      const avgSatNow = ratingCount > 0 ? (ratingSum / ratingCount) : 82;
      const mDefD = MAP_DEFS[this.mapType] || MAP_DEFS.downtown;
      this.demand = {
        work: Math.max(10, Math.min(100, Math.round(62 + (condoCnt * 7) + (am.metro ? 28 : 0) + (am.subway ? 16 : 0) + (am.parkingCount * 4) - (officeCnt * 4) + (mDefD.officeMult - 1) * 40))),
        live: Math.max(10, Math.min(100, Math.round(56 + (officeCnt * 6) + (am.gym ? 10 : 0) + (am.laundry ? 8 : 0) + (avgSatNow - 70) * 0.6 - (condoCnt * 7)))),
        food: Math.max(10, Math.min(100, Math.round(45 + (pop / 6.5) - (foodCap * 2.2)))),
        fun:  Math.max(10, Math.min(100, Math.round(42 + (pop / 8.0) - (funCap * 1.6) + (mDefD.hotelMult - 1) * 35)))
      };

      // Apply local Reach Scores + Realistic Lease/Sale Progression for newly listed empty Offices & Condos!
      for (const r of this.rooms) {
        r.foodReach = calcReach(r, foodRooms, 8, 36);
        r.funReach = calcReach(r, funRooms, 10, 42);
        r.amenityReach = calcReach(r, svcRooms, 12, 46);

        // Gently reward great local reach & penalize isolated upper floors
        if ((r.type === 'office' || r.type === 'condo') && !r.vacant) {
          if (r.foodReach < 25) r.satisfaction = Math.max(15, r.satisfaction - 3);
          if (r.type === 'condo' && r.funReach < 20) r.satisfaction = Math.max(15, r.satisfaction - 2);
        }

        // Advance For-Lease / For-Sale progress for newly built vacant rooms!
        if (r.vacant && !r.buildTimer && (r.type === 'office' || r.type === 'condo') && r.satisfaction >= 45) {
          const dem = r.type === 'office' ? this.demand.work : this.demand.live;
          const reachBonus = (r.foodReach + r.amenityReach) / 200; // 0..1
          const priceFactor = Math.max(0.25, 1.4 - (r.rentMult * this.globalRentMult));
          const gain = Math.max(8, Math.round((14 + dem * 0.35 + reachBonus * 18) * priceFactor));
          r.leaseProgress = Math.min(100, (r.leaseProgress || 0) + gain);
          if (r.leaseProgress >= 100) {
            r.vacant = false;
            r.unhappyHours = 0;
            r.occupants = Math.ceil(ROOM_DEFS[r.type].maxOcc * 0.75);
            if (r.type === 'condo' && !r.sold) {
              r.sold = true;
              const salePrice = Math.round((r.marketValue || ROOM_DEFS.condo.baseRent) * this.globalRentMult);
              this.cash += salePrice;
              this.dayRevenue += salePrice;
              this.quarterRevenue += salePrice;
              this.audio.playCash();
              this.addFloatingText(r.x + r.width / 2, r.floor, `+$${salePrice.toLocaleString()}`, '#4ade80');
              this.pushNews(`🏠 ${getRoomDisplayName(r)} on ${formatFloor(r.floor)} SOLD for $${salePrice.toLocaleString()}!`);
            } else if (r.type === 'office') {
              r.businessName = BUSINESS_NAMES[(this.businessIdx++) % BUSINESS_NAMES.length];
              this.ensureRoomCitizens(r);
              this.pushNews(`💼 ${r.businessName} leased Office on ${formatFloor(r.floor)}!`);
            }
            if (r.type === 'condo') this.ensureRoomCitizens(r);
          }
        }
      }

      // Bonus pop from Metro & Subway
      if (am.metro) pop += 1200;
      if (am.subway) pop += 450;
      pop += extraLandmarkPop;
      this.population = pop;
      this.avgRating = ratingCount > 0 ? Math.round(ratingSum / ratingCount) : 85;
    }

    checkStarProgression() {
      this.checkAchievements();
      if (this.starRating >= 6) return;
      const next = STAR_TIERS[this.starRating]; // 0-indexed next tier
      if (!next) return;
      if (this.population < next.popReq) return;
      if (next.reqSecurity && !this.rooms.some(r => r.type === 'security')) return;
      if (next.reqMedical && !this.rooms.some(r => r.type === 'medical')) return;
      if (next.reqRecycling && !this.rooms.some(r => r.type === 'recycling')) return;
      if (next.reqVip && !this.vipApproved) return;
      if (next.reqMetro && !this.rooms.some(r => r.type === 'metro')) return;
      if (next.reqRating && this.avgRating < next.reqRating) return;
      if (next.reqCathedral && !this.rooms.some(r => r.type === 'cathedral')) return;

      this.starRating = next.tier;
      this.audio.playStarUp();
      this.notify(`Congratulations! Tower promoted to ${next.label}! ${next.desc}`, 'success');
      if (this.onStarChange) this.onStarChange(this.starRating);
    }

    // -----------------------------------------------------------------------
    // EVENT DIRECTOR (FIRE, BOMB THREAT, VIP VISIT, ROACHES, RUSH HOUR)
    // -----------------------------------------------------------------------
    eventTick(dt) {
      if (this.activeEvent) {
        const ev = this.activeEvent;
        if (ev.type === 'fire') {
          ev.timer -= dt;
          const burning = this.rooms.filter(r => r.onFire);
          if (burning.length === 0) {
            this.clearActiveEvent();
          } else {
            // Spread horizontally after 17s unchecked (blocked if floor has a Fire Escape!)
            if (!ev.spreadDone && ev.timer < ev.maxTimer - 17) {
              ev.spreadDone = true;
              const srcRm = burning[0];
              const hasFireEscape = this.rooms.some(r => r.type === 'fire_escape' && Math.abs(r.floor - srcRm.floor) <= 1);
              const neighbor = hasFireEscape ? null : this.rooms.find(r => r.id !== srcRm.id && r.floor === srcRm.floor && !r.onFire &&
                r.type !== 'lobby' && Math.abs(r.x - srcRm.x) <= Math.max(r.width, srcRm.width) + 4);
              if (hasFireEscape) {
                this.pushNews(`🔥 Fire Escape contained the fire on ${formatFloor(srcRm.floor)}!`);
              } else if (neighbor) {
                neighbor.onFire = true;
                this.dispatchSecurityTo(neighbor);
                ev.desc = `Fire spread to ${ROOM_DEFS[neighbor.type].name} on ${formatFloor(neighbor.floor)}!`;
                this.notify(`Fire spread horizontally on ${formatFloor(neighbor.floor)}!`, 'error');
              }
            }
            if (ev.timer <= 0) {
              const cost = burning.length * 25000;
              this.cash -= cost;
              burning.forEach(r => { r.onFire = false; r.satisfaction = 20; });
              this.notify(`Fire burned out across ${burning.length} room(s) (-$${cost.toLocaleString()} repair).`, 'error');
              this.clearActiveEvent();
            }
          }
        } else if (ev.type === 'bomb') {
          ev.timer -= dt;
          if (ev.timer <= 0) {
            this.cash -= 120000;
            this.notify('Bomb detonated! Emergency repairs cost $120,000.', 'error');
            this.clearActiveEvent();
          }
        } else if (ev.type === 'vip') {
          ev.timer -= dt;
          if (ev.timer <= 0) {
            this.finishVipVisit();
          }
        } else if (ev.type === 'outage') {
          ev.timer -= dt;
          if (ev.timer <= 0) {
            this.powerOutage = false;
            this.notify('⚡ Grid power restored to the tower!', 'success');
            this.clearActiveEvent();
          }
        }
        if (this.onEventUpdate) this.onEventUpdate(this.activeEvent);
        return;
      }

      const dDefEv = DIFFICULTY_DEFS[this.difficulty] || DIFFICULTY_DEFS.normal;
      this.eventCooldown -= dt * (this.difficulty === 'tycoon' ? 1.35 : 1.0);
      if (this.eventCooldown <= 0 && this.rooms.length >= 6 && dDefEv.disasters) {
        this.eventCooldown = 160 + Math.random() * 140;
        const r = Math.random();
        if (this.starRating >= 3 && !this.vipApproved && this.rooms.some(rm => rm.type === 'hotel_suite')) {
          this.triggerEvent('vip');
        } else if (r < 0.45) {
          this.triggerEvent('fire');
        } else if (r < 0.72 && this.starRating >= 2) {
          this.triggerEvent('bomb');
        } else {
          this.triggerEvent('rush');
        }
      }
    }

    triggerEvent(type) {
      if (this.activeEvent && type !== 'rush') {
        this.notify('Resolve the current active event first.', 'warn');
        return;
      }
      if (type === 'fire') {
        const hourNow = this.timeMin / 60;
        const isWknd = this.dayInQuarter === 3;
        const elig = this.rooms.filter(r => {
          if (r.type === 'lobby' || r.type === 'skylobby' || r.buildTimer > 0) return false;
          if (this.settings && this.settings.fireInClosedRooms) return true;
          if (r.vacant) return false;
          const d = ROOM_DEFS[r.type];
          if (r.type === 'office') return !isWknd && hourNow >= 8 && hourNow < 17 && (r.workersInside > 0);
          if (r.type === 'condo' || d.isHotel || d.cat === 'services') return true;
          return hourNow >= d.openH && hourNow < d.closeH;
        });
        if (!elig.length) {
          this.notify('No open/occupied rooms available for a fire right now.', 'info');
          return;
        }
        const rm = elig[Math.floor(Math.random() * elig.length)];
        rm.onFire = true;
        const dispatched = this.dispatchSecurityTo(rm);
        this.activeEvent = {
          type: 'fire',
          title: `🔥 Fire on ${formatFloor(rm.floor)}!`,
          desc: dispatched
            ? `Security dispatched to ${ROOM_DEFS[rm.type].name}.`
            : `No Security Office reachable! Extinguish manually ($15k) or build Security.`,
          roomId: rm.id,
          floor: rm.floor,
          x: rm.x,
          timer: 35,
          maxTimer: 35
        };
        this.audio.playAlarm();
      } else if (type === 'bomb') {
        const elig = this.rooms.filter(r => r.type !== 'lobby');
        if (!elig.length) return;
        const rm = elig[Math.floor(Math.random() * elig.length)];
        const dispatched = this.dispatchSecurityTo(rm);
        this.activeEvent = {
          type: 'bomb',
          title: `💣 Bomb Threat on ${formatFloor(rm.floor)}!`,
          desc: dispatched
            ? `Security sweeping ${formatFloor(rm.floor)}. Or pay $40,000 ransom.`
            : `No Security reachable! Pay $40,000 ransom before countdown expires.`,
          roomId: rm.id,
          floor: rm.floor,
          x: rm.x,
          timer: 40,
          maxTimer: 40
        };
        this.audio.playBombBeep();
      } else if (type === 'vip') {
        const suite = this.rooms.find(r => r.type === 'hotel_suite');
        const rest = this.rooms.find(r => r.type === 'restaurant' || r.type === 'fastfood');
        const target = suite || rest || this.rooms.find(r => r.type === 'office');
        if (!target) return;
        const ag = this.spawnAgent({
          role: 'vip',
          isVip: true,
          startFloor: 1,
          startX: 70,
          destFloor: target.floor,
          destX: target.x + target.width / 2,
          destRoomId: target.id
        });
        this.activeEvent = {
          type: 'vip',
          title: '⭐ VIP Inspector Arrived!',
          desc: `Evaluating elevator wait times, ${suite ? 'Hotel Suite' : 'Tower'}, and dining.`,
          floor: target.floor,
          x: target.x,
          vipAgentId: ag ? ag.id : null,
          vipScore: suite ? 72 : 58,
          timer: 45,
          maxTimer: 45
        };
        this.audio.playStarUp();
      } else if (type === 'rush') {
        this.spawnBurstVisits(['office', 'fastfood', 'restaurant', 'retail'], 28);
        this.notify('🚦 Sudden Rush Hour! Heavy commuter wave arriving at Lobby.', 'info');
      } else if (type === 'outage') {
        const hasGen = this.rooms.some(r => r.type === 'generator');
        if (hasGen) {
          this.notify('⚡ City blackout hit, but your Basement Backup Generator kept power on!', 'success');
          this.pushNews('⚡ Backup Generator saved the tower during a city-wide blackout!');
        } else {
          this.powerOutage = true;
          this.activeEvent = {
            type: 'outage',
            title: '⚡ City Power Outage!',
            desc: 'Elevators stalled & lights out! Build a Basement Backup Generator to stay immune.',
            floor: 1, x: 70, timer: 24, maxTimer: 24
          };
          this.audio.playAlarm();
          this.pushNews('⚡ Blackout! Elevators stalled — build a Basement Backup Generator.');
        }
      } else if (type === 'quake') {
        this.quakeTimer = 4.2;
        this.audio.playDemolish();
        this.notify('🌋 Minor Earthquake tremor shook the skyscraper! Structural integrity held.', 'warn');
        this.pushNews('🌋 Earthquake tremor felt across the tower — all steel beams held!');
      }
      if (this.onEventUpdate) this.onEventUpdate(this.activeEvent);
    }

    advanceVipAgent(ag) {
      const rest = this.rooms.find(r => r.type === 'restaurant');
      if (rest && ag.destRoomId !== rest.id) {
        const route = this.graph.findRoute(ag.floor, ag.x, rest.floor, rest.x + rest.width / 2, false);
        if (route) {
          ag.route = route;
          ag.stepIdx = 0;
          ag.destRoomId = rest.id;
          ag.state = 'walking';
          return;
        }
      }
      this.finishVipVisit();
      ag.state = 'despawn';
    }

    finishVipVisit() {
      if (!this.activeEvent || this.activeEvent.type !== 'vip') return;
      const score = this.activeEvent.vipScore;
      if (score >= 70) {
        this.vipApproved = true;
        this.notify(`VIP Inspection PASSED (${score}/100)! 4-Star VIP requirement satisfied!`, 'success');
        this.checkStarProgression();
      } else {
        this.notify(`VIP Inspection failed (${score}/100). Reduce elevator wait times & build a Hotel Suite + Restaurant.`, 'warn');
      }
      this.clearActiveEvent();
    }

    resolveEventAction(action) {
      if (!this.activeEvent) return;
      if (action === 'extinguish' && this.activeEvent.type === 'fire') {
        if (this.cash < 15000) { this.notify('Need $15,000 for Emergency Fire Brigade!', 'error'); return; }
        this.cash -= 15000;
        this.rooms.forEach(r => { if (r.onFire) r.onFire = false; });
        this.notify('Emergency Fire Brigade extinguished the fire (-$15,000).', 'success');
        this.clearActiveEvent();
      } else if (action === 'ransom' && this.activeEvent.type === 'bomb') {
        if (this.cash < 40000) { this.notify('Need $40,000 to pay ransom!', 'error'); return; }
        this.cash -= 40000;
        this.notify('Ransom paid. Bomb threat neutralized (-$40,000).', 'warn');
        this.clearActiveEvent();
      }
    }

    clearActiveEvent() {
      this.activeEvent = null;
      if (this.onEventUpdate) this.onEventUpdate(null);
    }

    drawUniqueCitizen(role, roomId) {
      // 35% chance to pull a recycled citizen from the city pool (switched jobs / moved units!) without duplicating
      if (this.citizenPool.length > 0 && Math.random() < 0.35) {
        for (let i = 0; i < this.citizenPool.length; i++) {
          const cand = this.citizenPool[i];
          if (!this.activeCitizenNames.has(cand.baseName)) {
            this.citizenPool.splice(i, 1);
            this.activeCitizenNames.add(cand.baseName);
            const displayName = role === 'mom_kid'
              ? `${cand.first} & ${KID_NAMES[Math.floor(Math.random() * KID_NAMES.length)]} ${cand.last}`
              : cand.baseName;
            return { name: displayName, baseName: cand.baseName, first: cand.first, last: cand.last, role, homeRoomId: roomId, trips: cand.trips || 0 };
          }
        }
      }
      // Otherwise generate a brand-new unique citizen from the large name pool
      for (let tries = 0; tries < 40; tries++) {
        const fn = FIRST_NAMES[Math.floor(Math.random() * FIRST_NAMES.length)];
        const ln = LAST_NAMES[Math.floor(Math.random() * LAST_NAMES.length)];
        const baseName = `${fn} ${ln}`;
        if (!this.activeCitizenNames.has(baseName)) {
          this.activeCitizenNames.add(baseName);
          const displayName = role === 'mom_kid'
            ? `${fn} & ${KID_NAMES[Math.floor(Math.random() * KID_NAMES.length)]} ${ln}`
            : baseName;
          return { name: displayName, baseName, first: fn, last: ln, role, homeRoomId: roomId, trips: 0 };
        }
      }
      const fallback = `Citizen #${this.nextAgentId++}`;
      return { name: fallback, baseName: fallback, first: fallback, last: '', role, homeRoomId: roomId, trips: 0 };
    }

    releaseRoomCitizens(room) {
      const list = this.citizensByRoom.get(room.id);
      if (!list) return;
      for (const c of list) {
        if (c.baseName) this.activeCitizenNames.delete(c.baseName);
        if (c.first && c.last && this.citizenPool.length < 180) {
          this.citizenPool.push({ baseName: c.baseName, first: c.first, last: c.last, trips: c.trips });
        }
      }
      this.citizensByRoom.delete(room.id);
    }

    ensureRoomCitizens(room) {
      if (room.type !== 'condo' && room.type !== 'office') return;
      if (room.vacant) {
        this.releaseRoomCitizens(room);
        return;
      }
      if (this.citizensByRoom.has(room.id)) return;
      if (room.type === 'office' && !room.customName) {
        room.businessName = BUSINESS_NAMES[(this.businessIdx++) % BUSINESS_NAMES.length];
      }
      const count = room.type === 'condo' ? 3 : 5;
      const list = [];
      for (let i = 0; i < count; i++) {
        const role = room.type === 'condo' ? (i === 0 ? 'mom_kid' : (i === 1 ? 'mom' : 'resident')) : 'worker';
        list.push(this.drawUniqueCitizen(role, room.id));
      }
      this.citizensByRoom.set(room.id, list);
    }

    pickCitizen(room) {
      this.ensureRoomCitizens(room);
      const list = this.citizensByRoom.get(room.id);
      if (!list || !list.length) return null;
      const c = list[Math.floor(Math.random() * list.length)];
      c.trips++;
      return c;
    }

    pushUndo(entry) {
      this.undoStack.push(entry);
      if (this.undoStack.length > 25) this.undoStack.shift();
    }

    undoLastBuild() {
      const last = this.undoStack.pop();
      if (!last) return { ok: false, reason: 'Nothing to undo' };
      if (last.kind === 'room') {
        const idx = this.rooms.findIndex(r => r.id === last.id);
        if (idx === -1) return { ok: false, reason: 'Room already removed' };
        const r = this.rooms[idx];
        this.rooms.splice(idx, 1);
        this.roomById.delete(r.id);
        const rList = this.roomsByFloor.get(floorToWorldIndex(r.floor));
        if (rList) { const k = rList.indexOf(r); if (k !== -1) rList.splice(k, 1); }
        const netRefund = last.cost - (last.saleIncome || 0);
        this.cash += netRefund;
        this.recalcFloorExtents();
        this.recalcMetrics();
        this.audio.playDemolish();
        return { ok: true, msg: `Undid ${getRoomDisplayName(r)} (${netRefund >= 0 ? '+' : ''}$${netRefund.toLocaleString()})` };
      } else if (last.kind === 'connector') {
        const idx = this.connectors.findIndex(c => c.id === last.id);
        if (idx === -1) return { ok: false, reason: 'Already removed' };
        this.connectors.splice(idx, 1);
        this.graph.invalidate();
        this.cash += last.cost;
        this.audio.playDemolish();
        return { ok: true, msg: `Undid connector (+$${last.cost.toLocaleString()})` };
      } else if (last.kind === 'elevator') {
        const idx = this.elevators.findIndex(e => e.id === last.id);
        if (idx === -1) return { ok: false, reason: 'Already removed' };
        const e = this.elevators[idx];
        for (const car of e.cars) {
          for (const aid of car.passengers) {
            const ag = this.agentById.get(aid);
            if (ag) ag.state = 'despawn';
          }
        }
        this.elevators.splice(idx, 1);
        this.shaftById.delete(e.id);
        this.graph.invalidate();
        this.recalcFloorExtents();
        this.cash += last.cost;
        this.audio.playDemolish();
        return { ok: true, msg: `Undid elevator shaft (+$${last.cost.toLocaleString()})` };
      }
      return { ok: false, reason: 'Nothing to undo' };
    }

    cloneFloorUp(srcFloor) {
      if (srcFloor < 2) return { ok: false, reason: 'Select a room on Floor 2F or higher to clone upward' };
      const destFloor = srcFloor + 1;
      if (destFloor > this.getMaxAllowedFloor()) return { ok: false, reason: `Max floor for your Star Rating is ${this.getMaxAllowedFloor()}F` };
      const srcRooms = (this.roomsByFloor.get(floorToWorldIndex(srcFloor)) || []).filter(r => r.height === 1 && r.type !== 'lobby' && r.type !== 'skylobby');
      if (!srcRooms.length) return { ok: false, reason: `No single-floor rooms to clone on ${formatFloor(srcFloor)}` };
      let built = 0;
      for (const r of srcRooms) {
        const res = this.placeRoomInternal(r.type, r.x, destFloor, false);
        if (res.ok) built++;
      }
      if (built === 0) return { ok: false, reason: `Could not clone onto ${formatFloor(destFloor)} (check space or cash)` };
      this.notify(`📋 Cloned ${built} rooms from ${formatFloor(srcFloor)} → ${formatFloor(destFloor)}!`, 'success');
      return { ok: true, built };
    }

    checkAchievements() {
      for (const a of ACHIEVEMENTS_DEF) {
        if (!this.unlockedAchievements.has(a.id) && a.check(this)) {
          this.unlockedAchievements.add(a.id);
          this.audio.playStarUp();
          this.notify(`🏆 Achievement Unlocked: ${a.icon} ${a.name}!`, 'success');
          this.pushNews(`🏆 Achievement Unlocked: ${a.name} — ${a.desc}`);
        }
      }
    }

    pushNews(msg) {
      if (this.newsFeed[0] === msg) return;
      this.newsFeed.unshift(msg);
      if (this.newsFeed.length > 24) this.newsFeed.pop();
      this.newsIdx = 0;
    }

    resellCondo(room) {
      if (room.type !== 'condo' || !room.vacant) return { ok: false, reason: 'Condo is not vacant' };
      if (room.satisfaction < 50) return { ok: false, reason: 'Satisfaction must be 50%+ before new buyers will move in' };
      const val = Math.round(room.marketValue || ROOM_DEFS.condo.baseRent);
      this.cash += val;
      this.dayRevenue += val;
      this.quarterRevenue += val;
      room.vacant = false;
      room.unhappyHours = 0;
      room.occupants = ROOM_DEFS.condo.maxOcc;
      this.ensureRoomCitizens(room);
      this.audio.playCash();
      this.addFloatingText(room.x + room.width / 2, room.floor, `+$${val.toLocaleString()}`, '#4ade80');
      this.pushNews(`🏠 ${room.deluxe ? 'Deluxe ' : ''}Condo on ${formatFloor(room.floor)} resold for $${val.toLocaleString()}!`);
      this.recalcMetrics();
      return { ok: true, val };
    }

    notify(msg, level = 'info') {
      if (this.onNotify) this.onNotify(msg, level);
    }

    // -----------------------------------------------------------------------
    // FULL JSON SERIALIZATION (SAVE / LOAD)
    // -----------------------------------------------------------------------
    serialize() {
      return JSON.stringify({
        version: 2,
        towerName: this.towerName,
        difficulty: this.difficulty,
        mapType: this.mapType,
        cheatsEnabled: this.cheatsEnabled,
        settings: this.settings,
        bookmarks: this.bookmarks,
        cash: this.cash,
        loanBalance: this.loanBalance,
        globalRentMult: this.globalRentMult,
        timeMin: this.timeMin,
        dayInQuarter: this.dayInQuarter,
        quarter: this.quarter,
        year: this.year,
        totalDays: this.totalDays,
        weather: this.weather,
        starRating: this.starRating,
        sandboxUnlock: this.sandboxUnlock,
        vipApproved: this.vipApproved,
        unlockedAchievements: Array.from(this.unlockedAchievements),
        lobbyHeight: this.lobbyHeight,
        nextId: this.nextId,
        fastFoodSeq: this.fastFoodSeq,
        rooms: this.rooms,
        connectors: this.connectors,
        floorsBuilt: Array.from(this.floorsBuilt),
        floorExtents: this.floorExtents,
        ledgerHistory: this.ledgerHistory,
        elevators: this.elevators.map(e => ({
          id: e.id,
          type: e.type,
          x: e.x,
          lowFloor: e.lowFloor,
          highFloor: e.highFloor,
          servedFloors: Array.from(e.servedFloors),
          profile: e.profile,
          hourlySchedule: e.hourlySchedule,
          doorDwellSec: e.doorDwellSec,
          carCount: e.cars.length
        }))
      });
    }

    deserialize(jsonStr) {
      const data = JSON.parse(jsonStr);
      if (!data || !Array.isArray(data.rooms)) throw new Error('Invalid save file');
      this.towerName = data.towerName || 'SkyTower';
      this.difficulty = data.difficulty || 'normal';
      this.mapType = data.mapType || 'downtown';
      this.cheatsEnabled = !!data.cheatsEnabled;
      this.settings = Object.assign({ fireInClosedRooms: false }, data.settings || {});
      this.bookmarks = Array.isArray(data.bookmarks) ? data.bookmarks : [{ floor: 1, label: 'Main Lobby' }];
      this.cash = data.cash ?? CONFIG.START_CASH;
      this.loanBalance = data.loanBalance ?? 0;
      this.globalRentMult = data.globalRentMult ?? 1.0;
      this.timeMin = data.timeMin ?? 450;
      this.dayInQuarter = data.dayInQuarter ?? 1;
      this.quarter = data.quarter ?? 1;
      this.year = data.year ?? 1;
      this.totalDays = data.totalDays ?? 1;
      this.weather = data.weather ?? 'sunny';
      this.starRating = data.starRating ?? 1;
      this.sandboxUnlock = !!data.sandboxUnlock;
      this.vipApproved = !!data.vipApproved;
      this.unlockedAchievements = new Set(data.unlockedAchievements || []);
      this.lobbyHeight = data.lobbyHeight ?? 1;
      this.nextId = data.nextId ?? 100;
      this.fastFoodSeq = data.fastFoodSeq ?? 0;
      this.rooms = data.rooms || [];
      this.connectors = data.connectors || [];
      this.floorsBuilt = new Set(data.floorsBuilt || [1]);
      this.floorExtents = data.floorExtents || { 1: { minX: 48, maxX: 92 } };
      this.ledgerHistory = data.ledgerHistory || [];
      this.agents = [];
      this.activeEvent = null;
      this.elevators = (data.elevators || []).map(ed => {
        const sh = new ElevatorShaft(ed.id, ed.type, ed.x, ed.lowFloor, ed.highFloor);
        sh.servedFloors = new Set(ed.servedFloors);
        sh.profile = ed.profile || 'custom';
        if (Array.isArray(ed.hourlySchedule) && ed.hourlySchedule.length === 24) sh.hourlySchedule = ed.hourlySchedule;
        if (typeof ed.doorDwellSec === 'number') sh.doorDwellSec = ed.doorDwellSec;
        sh.cars = [];
        const cnt = Math.max(1, Math.min(8, ed.carCount || 1));
        for (let i = 1; i <= cnt; i++) {
          sh.cars.push(new ElevatorCar(i, sh.id, sh.lowFloor));
        }
        return sh;
      });
      this.roomById.clear();
      this.roomsByFloor.clear();
      for (const r of this.rooms) {
        this.roomById.set(r.id, r);
        const fi = floorToWorldIndex(r.floor);
        if (!this.roomsByFloor.has(fi)) this.roomsByFloor.set(fi, []);
        this.roomsByFloor.get(fi).push(r);
      }
      this.shaftById.clear();
      for (const el of this.elevators) this.shaftById.set(el.id, el);
      this.agentById.clear();
      this.highestFloor = Math.max(1, ...Array.from(this.floorsBuilt));
      this.graph.invalidate();
      this.recalcMetrics();
      for (let i = 0; i < 12; i++) this.spawnStarterAgent();
      this.packAgentRenderBuffer();
    }
  }
