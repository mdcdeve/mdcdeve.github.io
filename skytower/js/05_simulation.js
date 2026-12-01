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

    reset() {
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
      this.floorsBuilt = new Set([1]); // floors with slab/corridor
      this.highestFloor = 1;
      this.floorExtents = { 1: { minX: 48, maxX: 92 } };

      // Agents (object array capped at CONFIG.MAX_AGENTS)
      this.agents = [];
      this.nextAgentId = 1;
      this.perf = { simMs: 0, fps: 60 };

      // Events
      this.activeEvent = null; // { type, title, desc, floor, x, roomId, timer, maxTimer, vipAgentId, vipScore }
      this.eventCooldown = 140; // seconds of sim time
      this.ledgerHistory = [];

      // Callbacks to UI
      this.onNotify = null;
      this.onStarChange = null;
      this.onEventUpdate = null;

      this.buildStarterTower();
    }

    buildStarterTower() {
      // Main Lobby across center of Floor 1 (50..94) + starter Underground Car Park in B1
      this.placeRoomInternal('lobby', 50, 1, true);
      this.placeRoomInternal('lobby', 60, 1, true);
      this.placeRoomInternal('lobby', 70, 1, true);
      this.placeRoomInternal('lobby', 80, 1, true);
      this.placeRoomInternal('lobby', 84, 1, true);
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

    // Check overlap for placing a room
    canPlaceRoom(type, x, floor) {
      const def = ROOM_DEFS[type];
      if (!def) return { ok: false, reason: 'Unknown room' };
      if (!this.isUnlocked(def.minStar)) return { ok: false, reason: `Requires ${def.minStar}-Star rating` };
      if (x < 2 || x + def.width > CONFIG.GRID_WIDTH - 2) return { ok: false, reason: 'Out of horizontal bounds' };

      // Floor rules
      if (type === 'lobby' && floor !== 1) return { ok: false, reason: 'Main Lobby must be on Floor 1' };
      if (type === 'skylobby' && !isSkyLobbyFloor(floor)) return { ok: false, reason: 'Sky Lobby must be on 15F, 30F, 45F, 60F, 75F, or 90F' };
      if (def.basementOnly && (floor >= 1 || floor < -7)) return { ok: false, reason: 'Must be built in Basements B1–B7' };
      if (def.deepBasementOnly && floor !== -10) return { ok: false, reason: 'Metro Station must be placed at B10 (spans B10–B8)' };
      if (def.topFloorOnly && floor !== 99 && floor !== 100) return { ok: false, reason: 'Must be placed at Floor 99 (spans 99F–100F)' };

      const topFloor = floor > 0 ? floor + def.height - 1 : worldIndexToFloor(floorToWorldIndex(floor) + def.height - 1);
      if (topFloor > this.getMaxAllowedFloor()) return { ok: false, reason: `Max floor for ${this.starRating}-Star is ${this.getMaxAllowedFloor()}F` };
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

      // Check collision with existing rooms
      const spannedFloors = getFloorsBetween(floor, topFloor);
      for (const r of this.rooms) {
        const rTop = r.floor > 0 ? r.floor + r.height - 1 : worldIndexToFloor(floorToWorldIndex(r.floor) + r.height - 1);
        const rFloors = getFloorsBetween(r.floor, rTop);
        const floorOverlap = spannedFloors.some(sf => rFloors.includes(sf));
        if (floorOverlap && x < r.x + r.width && x + def.width > r.x) {
          return { ok: false, reason: 'Space occupied by another room' };
        }
      }

      // Classic SimTower rule: Rooms can be placed freely behind/across elevator shafts!

      if (this.cash < def.cost) return { ok: false, reason: `Need $${def.cost.toLocaleString()}` };
      return { ok: true };
    }

    placeRoomInternal(type, x, floor, free = false) {
      const def = ROOM_DEFS[type];
      if (!free) {
        const chk = this.canPlaceRoom(type, x, floor);
        if (!chk.ok) return { ok: false, reason: chk.reason };
        this.cash -= def.cost;
        this.dayExpense += def.cost;
        this.quarterExpense += def.cost;
      }

      const room = {
        id: this.nextId++,
        type,
        x,
        floor,
        width: def.width,
        height: def.height,
        rentMult: 1.0,
        occupants: type === 'condo' || type === 'office' ? Math.ceil(def.maxOcc * 0.7) : 0,
        activeInside: 0,
        satisfaction: 85,
        noiseLevel: def.noiseOut,
        trash: 0,
        dirty: false,
        infested: false,
        onFire: false,
        fireProgress: 0,
        deluxe: false,
        vacant: false,
        unhappyHours: 0,
        noiseSources: [],
        missingAmenities: [],
        marketValue: def.isOneTimeSale ? def.baseRent : 0,
        buildTimer: free ? 0 : 2.6,
        variantIdx: type === 'fastfood' ? (this.fastFoodSeq++ % FAST_FOOD_VARIANTS.length) : 0,
        sold: type === 'condo'
      };

      // Condo gives immediate sale income when placed (unless free starter)
      if (type === 'condo' && !free) {
        const salePrice = Math.round(def.baseRent * this.globalRentMult);
        this.cash += salePrice;
        this.dayRevenue += salePrice;
        this.quarterRevenue += salePrice;
        this.audio.playCash();
        this.addFloatingText(x + def.width / 2, floor, `+$${salePrice.toLocaleString()}`, '#4ade80');
        this.notify(`Condo sold immediately for $${salePrice.toLocaleString()}!`, 'success');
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
      if (!free) {
        this.audio.playBuild();
        this.recalcMetrics();
      }
      return { ok: true, room };
    }

    canPlaceConnector(type, x, floor) {
      const def = TRANSIT_DEFS[type];
      if (!this.isUnlocked(def.minStar)) return { ok: false, reason: `Requires ${def.minStar}-Star rating` };
      const topFloor = nextFloorUp(floor);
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
      const topFloor = nextFloorUp(floor);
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
      if (!free) this.audio.playBuild();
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
      this.elevators.push(shaft);
      this.shaftById.set(shaft.id, shaft);
      this.graph.invalidate();
      for (const f of getFloorsBetween(lowF, highF)) {
        this.ensureFloorExtent(f, x - 2, x + def.width + 2);
      }
      if (!free) this.audio.playBuild();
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
        if (shaft.canServeFloor(f)) shaft.servedFloors.add(f);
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

      // Main Lobby (1F, 2x height)
      for (let lx = 44; lx <= 84; lx += 10) this.placeRoomInternal('lobby', lx, 1, true);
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
      for (let sx = 46; sx <= 86; sx += 10) this.placeRoomInternal('skylobby', sx, 15, true);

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

      // Main Lobby (1F, 3x Grand Height)
      for (let lx = 36; lx <= 96; lx += 10) this.placeRoomInternal('lobby', lx, 1, true);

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
      for (let sx = 40; sx <= 90; sx += 10) this.placeRoomInternal('skylobby', sx, 15, true);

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
      for (let sx = 46; sx <= 86; sx += 10) this.placeRoomInternal('skylobby', sx, 30, true);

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
      const cost = targetH === 2 ? 150000 : 400000;
      if (this.cash < cost) return { ok: false, reason: `Need $${cost.toLocaleString()}` };
      // Ensure no non-lobby rooms are occupying targetH floor
      const blocking = this.rooms.some(r => r.floor === targetH);
      if (blocking) return { ok: false, reason: `Clear all rooms on Floor ${targetH}F first` };
      this.cash -= cost;
      this.dayExpense += cost;
      this.lobbyHeight = targetH;
      this.audio.playStarUp();
      this.notify(`Main Lobby upgraded to ${targetH}x Grand Height!`, 'success');
      return { ok: true };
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
        if (r.type === 'lobby' && this.rooms.filter(rm => rm.type === 'lobby').length <= 1) {
          return { ok: false, reason: 'Cannot demolish the last Main Lobby section' };
        }
        const refund = Math.round(ROOM_DEFS[r.type].cost * 0.25);
        this.cash += refund;
        this.rooms.splice(rIdx, 1);
        this.roomById.delete(r.id);
        const rList = this.roomsByFloor.get(floorToWorldIndex(r.floor));
        if (rList) {
          const idxInF = rList.indexOf(r);
          if (idxInF !== -1) rList.splice(idxInF, 1);
        }
        this.audio.playDemolish();
        this.recalcMetrics();
        return { ok: true, msg: `Demolished ${ROOM_DEFS[r.type].name} (+$${refund.toLocaleString()})` };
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

      // 3. Update Elevators
      this.updateElevators(dtSim);

      // 4. Update Agents
      this.updateAgents(dtSim);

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

      for (const r of this.rooms) {
        const def = ROOM_DEFS[r.type];
        maintCost += def.maint;

        // Trash & Infestation check
        if (r.type === 'fastfood' || r.type === 'restaurant' || r.type === 'office') {
          r.trash = hasRecycling ? Math.max(0, r.trash - 20) : Math.min(100, r.trash + 18);
          if (r.trash >= 85 && !r.infested) {
            r.infested = true;
            this.notify(`Roach infestation in ${def.name} (${formatFloor(r.floor)})! Build a Recycling Center or exterminate.`, 'warn');
          }
        }
        if (def.isHotel && r.dirty) {
          r.infested = true;
        }

        // Daily Income (Vacant rooms earn $0!)
        if (!r.infested && !r.onFire && !r.vacant) {
          const dlx = r.deluxe ? 1.25 : 1.0;
          if (r.type === 'office' && !isWeekend) {
            const occRatio = r.occupants / Math.max(1, def.maxOcc);
            rentIncome += Math.round(def.baseRent * r.rentMult * this.globalRentMult * dlx * occRatio);
          } else if (def.isHotel && !r.dirty) {
            const occRatio = Math.max(0.4, r.satisfaction / 100);
            rentIncome += Math.round(def.baseRent * r.rentMult * this.globalRentMult * dlx * occRatio);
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
    spawnAgent({ role, homeRoomId, startFloor, startX, destFloor, destX, destRoomId, isVip = false }) {
      if (this.agents.length >= CONFIG.MAX_AGENTS) return null;
      const isStaff = role === 'security' || role === 'housekeeper';
      const route = this.graph.findRoute(startFloor, startX, destFloor, destX, isStaff);
      if (!route) return null;

      const ag = {
        id: this.nextAgentId++,
        role, // 'worker' | 'resident' | 'shopper' | 'guest' | 'security' | 'housekeeper' | 'vip'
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

        if (ag.state === 'despawn') {
          this.agentById.delete(ag.id);
          const last = this.agents.pop();
          if (i < this.agents.length) this.agents[i] = last;
          continue;
        }

        if (ag.state === 'inside_room') {
          ag.stayTimer -= dt;
          if (ag.stayTimer <= 0) {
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

        const targetX = step.type === 'walk' ? step.targetX : step.x;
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
            const shaft = this.shaftById.get(step.transitId);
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

      // Customer / commercial revenue on visit
      if (rm.type === 'fastfood' || rm.type === 'restaurant' || rm.type === 'retail' ||
          rm.type === 'theater' || rm.type === 'partyhall' || rm.type === 'cathedral' ||
          rm.type === 'gym' || rm.type === 'arcade') {
        const rev = Math.round(def.baseRent * rm.rentMult * this.globalRentMult * (rm.deluxe ? 1.25 : 1.0));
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
      const hasMetro = this.rooms.some(r => r.type === 'metro');
      const parkingCount = this.rooms.filter(r => r.type === 'parking_space').length;
      const capacityBoost = 1 + (hasMetro ? 0.5 : 0) + Math.min(0.4, parkingCount * 0.04);

      const lobbyRooms = this.rooms.filter(r => r.type === 'lobby');
      if (!lobbyRooms.length) return;
      const pickLobbyX = () => {
        const lr = lobbyRooms[Math.floor(Math.random() * lobbyRooms.length)];
        return lr.x + Math.random() * lr.width;
      };

      const spawnCount = Math.min(8, Math.ceil((2 + this.rooms.length * 0.25) * weatherMult * capacityBoost));

      for (let i = 0; i < spawnCount; i++) {
        if (this.agents.length >= CONFIG.MAX_AGENTS) break;

        // Choose eligible open room
        const candidates = this.rooms.filter(r => {
          const d = ROOM_DEFS[r.type];
          if (r.type === 'lobby' || r.type === 'skylobby' || d.cat === 'services' || r.infested || r.onFire) return false;
          if (r.type === 'office' && isWeekend) return false;
          if (d.isHotel) return hour >= 14 || hour < 2;
          return hour >= d.openH && hour < d.closeH;
        });
        if (!candidates.length) break;

        const target = candidates[Math.floor(Math.random() * candidates.length)];
        const startFloor = hasMetro && Math.random() < 0.35 ? -10 : 1;
        const startX = startFloor === -10
          ? (this.rooms.find(r => r.type === 'metro').x + 14)
          : pickLobbyX();

        let role = 'shopper';
        if (target.type === 'office') role = 'worker';
        else if (target.type === 'condo') {
          const cr = Math.random();
          role = cr < 0.36 ? 'resident' : (cr < 0.68 ? 'mom' : 'mom_kid');
        } else if (ROOM_DEFS[target.type].isHotel) role = 'guest';

        this.spawnAgent({
          role,
          startFloor,
          startX,
          destFloor: target.floor,
          destX: target.x + Math.random() * target.width,
          destRoomId: target.id
        });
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
        const bonus = (am.medical ? 6 : 0) + (am.security ? 4 : 0) + (am.gym ? 5 : 0) + (am.laundry ? 4 : 0) + (this.lobbyHeight - 1) * 5 + parkingBonus * 0.5 + (r.deluxe ? 8 : 0);
        const targetSat = Math.max(8, Math.min(100, 86 + bonus - noisePenalty - amenityPenalty - pricePenalty - (r.infested ? 45 : 0)));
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
              this.pushNews(`💼 New tenants leased Office on ${formatFloor(r.floor)}!`);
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

      // Bonus pop from Metro & Subway
      if (am.metro) pop += 1200;
      if (am.subway) pop += 450;
      this.population = pop;
      this.avgRating = ratingCount > 0 ? Math.round(ratingSum / ratingCount) : 85;
    }

    checkStarProgression() {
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
            // Spread horizontally after 17s unchecked
            if (!ev.spreadDone && ev.timer < ev.maxTimer - 17) {
              ev.spreadDone = true;
              const srcRm = burning[0];
              const neighbor = this.rooms.find(r => r.id !== srcRm.id && r.floor === srcRm.floor && !r.onFire &&
                r.type !== 'lobby' && Math.abs(r.x - srcRm.x) <= Math.max(r.width, srcRm.width) + 4);
              if (neighbor) {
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
        }
        if (this.onEventUpdate) this.onEventUpdate(this.activeEvent);
        return;
      }

      this.eventCooldown -= dt;
      if (this.eventCooldown <= 0 && this.rooms.length >= 6) {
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
        const elig = this.rooms.filter(r => r.type !== 'lobby' && r.type !== 'skylobby');
        if (!elig.length) return;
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
        version: 1,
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
    }
  }
