'use strict';

// 1. CORE CONFIGURATION, ROOM DEFINITIONS, TRANSIT & STAR TIERS
  // =========================================================================
  const CONFIG = {
    GRID_WIDTH: 140,
    MIN_FLOOR: -10,   // B10
    MAX_FLOOR: 100,   // 100F
    TILE_W: 14,       // Base pixels per horizontal tile at zoom 1.0
    FLOOR_H: 38,      // Base pixels per vertical floor at zoom 1.0
    SIM_HZ: 15,       // Fixed simulation tick rate (15 ticks/sec)
    DAY_MINUTES: 1440,
    // 1x speed: 8 in-game minutes per real second -> 180 real seconds (3 min) per day
    SIM_MINS_PER_REAL_SEC: 8,
    SKY_LOBBIES: [15, 30, 45, 60, 75, 90],
    MAX_AGENTS: 5000,
    START_CASH: 2200000
  };

  // Floor helper: logical floor (-10..-1, 1..100) <-> vertical world index (0..109)
  // Floor 1 is world Y index 0 (ground line); B1 is -1; 100F is 99.
  function floorToWorldIndex(f) {
    return f > 0 ? f - 1 : f;
  }
  function worldIndexToFloor(idx) {
    return idx >= 0 ? idx + 1 : idx;
  }
  function formatFloor(f) {
    return f < 0 ? `B${Math.abs(f)}` : `${f}F`;
  }
  function isSkyLobbyFloor(f) {
    return CONFIG.SKY_LOBBIES.includes(f);
  }
  function nextFloorUp(f) {
    if (f === -1) return 1;
    return f + 1;
  }
  function nextFloorDown(f) {
    if (f === 1) return -1;
    return f - 1;
  }
  function floorSpanCount(lowF, highF) {
    return floorToWorldIndex(highF) - floorToWorldIndex(lowF) + 1;
  }
  function getFloorsBetween(lowF, highF) {
    const out = [];
    for (let idx = floorToWorldIndex(lowF); idx <= floorToWorldIndex(highF); idx++) {
      out.push(worldIndexToFloor(idx));
    }
    return out;
  }

  const ROOM_DEFS = {
    lobby: {
      id: 'lobby', name: 'Main Lobby', cat: 'lobby', icon: '🏛️',
      width: 5, height: 1, cost: 2500, maint: 50, maxOcc: 0,
      noiseOut: 18, noiseTol: 100, openH: 0, closeH: 24, minStar: 1,
      baseRent: 0, color: '#cbd5e1', accent: '#f59e0b',
      desc: 'Floor 1 ground lobby (drag to extend). Upgradeable to 2x or 3x grand height.'
    },
    skylobby: {
      id: 'skylobby', name: 'Sky Lobby', cat: 'lobby', icon: '☁️',
      width: 5, height: 1, cost: 9000, maint: 125, maxOcc: 0,
      noiseOut: 14, noiseTol: 100, openH: 0, closeH: 24, minStar: 2,
      baseRent: 0, color: '#93c5fd', accent: '#3b82f6',
      desc: 'Transfer lobby on every 15th floor (15, 30, 45, 60, 75, 90) for Express Elevators.'
    },
    skybridge: {
      id: 'skybridge', name: 'Glass Sky Bridge', cat: 'lobby', icon: '🌉',
      width: 16, height: 1, cost: 65000, maint: 450, maxOcc: 0,
      noiseOut: 10, noiseTol: 100, openH: 0, closeH: 24, minStar: 3,
      canSpanAir: true, baseRent: 0, color: '#0891b2', accent: '#67e8f9',
      desc: 'Suspended glass pedestrian bridge (Floor 5+). Spans open air to link twin towers!'
    },
    office: {
      id: 'office', name: 'Office', cat: 'rooms', icon: '💼',
      width: 10, height: 1, cost: 40000, maint: 400, maxOcc: 6,
      noiseOut: 15, noiseTol: 65, openH: 8, closeH: 17, minStar: 1,
      baseRent: 10000, color: '#3b82f6', accent: '#93c5fd',
      desc: 'Weekday 8:00–17:00 rent income. Drives heavy morning, lunch & evening peaks.'
    },
    condo: {
      id: 'condo', name: 'Condo', cat: 'rooms', icon: '🏠',
      width: 16, height: 1, cost: 80000, maint: 200, maxOcc: 3,
      noiseOut: 5, noiseTol: 32, openH: 0, closeH: 24, minStar: 1,
      baseRent: 150000, isOneTimeSale: true, color: '#10b981', accent: '#6ee7b7',
      desc: 'One-time sale income. Very sensitive to noise and elevator wait times.'
    },
    fastfood: {
      id: 'fastfood', name: 'Fast Food', cat: 'rooms', icon: '🍔',
      width: 12, height: 1, cost: 55000, maint: 600, maxOcc: 14,
      noiseOut: 42, noiseTol: 85, openH: 10, closeH: 21, minStar: 1,
      baseRent: 280, color: '#f97316', accent: '#fdba74',
      desc: 'Visit revenue. Lunch (12–14) & dinner (17–21) peaks. Generates trash & noise.'
    },
    restaurant: {
      id: 'restaurant', name: 'Restaurant', cat: 'rooms', icon: '🍽️',
      width: 16, height: 1, cost: 140000, maint: 1600, maxOcc: 22,
      noiseOut: 36, noiseTol: 72, openH: 11, closeH: 22, minStar: 2,
      baseRent: 580, color: '#e11d48', accent: '#fda4af',
      desc: 'Upscale dining. Required for VIP inspections. Generates trash & evening traffic.'
    },
    retail: {
      id: 'retail', name: 'Retail Shop', cat: 'rooms', icon: '🛍️',
      width: 14, height: 1, cost: 110000, maint: 1100, maxOcc: 18,
      noiseOut: 35, noiseTol: 80, openH: 10, closeH: 21, minStar: 4,
      baseRent: 460, color: '#a855f7', accent: '#d8b4fe',
      desc: 'Thrives near Lobbies, Sky Lobbies, or Metro. Revenue scales with foot traffic.'
    },
    gym: {
      id: 'gym', name: 'Fitness Center', cat: 'rooms', icon: '🏋️',
      width: 14, height: 1, cost: 85000, maint: 900, maxOcc: 16,
      noiseOut: 28, noiseTol: 75, openH: 6, closeH: 22, minStar: 2,
      baseRent: 360, color: '#06b6d4', accent: '#67e8f9',
      desc: '90s health club. Earns daily visits and boosts Condo & Office satisfaction (+5).'
    },
    arcade: {
      id: 'arcade', name: '90s Retro Arcade', cat: 'hospitality', icon: '🕹️',
      width: 14, height: 1, cost: 72000, maint: 800, maxOcc: 24,
      noiseOut: 58, noiseTol: 95, openH: 10, closeH: 23, minStar: 1,
      visitRevenue: true, baseRent: 340, color: '#7c3aed', accent: '#c4b5fd',
      desc: 'Bustling 90s CRT arcade & pinball parlor. High afternoon & weekend foot traffic.'
    },
    daycare: {
      id: 'daycare', name: 'Daycare Academy', cat: 'rooms', icon: '🧸',
      width: 14, height: 1, cost: 68000, maint: 850, maxOcc: 18,
      noiseOut: 34, noiseTol: 75, openH: 7, closeH: 18, minStar: 1,
      visitRevenue: true, amenityBonus: 6, baseRent: 310, color: '#f59e0b', accent: '#fde68a',
      desc: 'Pairs with Condo Moms & Kids! Earns tuition visits and boosts tower satisfaction (+6).'
    },
    bowling: {
      id: 'bowling', name: '90s Bowling Alley', cat: 'hospitality', icon: '🎳',
      width: 18, height: 1, cost: 135000, maint: 1400, maxOcc: 30,
      noiseOut: 64, noiseTol: 95, openH: 11, closeH: 23, minStar: 2,
      visitRevenue: true, baseRent: 490, color: '#0ea5e9', accent: '#7dd3fc',
      desc: 'Classic neon bowling lanes. High evening & weekend revenue; loud (keep away from Condos).'
    },
    museum: {
      id: 'museum', name: 'Art Museum', cat: 'hospitality', icon: '🖼️',
      width: 20, height: 2, cost: 290000, maint: 3200, maxOcc: 36,
      noiseOut: 12, noiseTol: 55, openH: 9, closeH: 20, minStar: 3,
      visitRevenue: true, amenityBonus: 8, bonusPop: 250, baseRent: 680, color: '#d97706', accent: '#fef3c7',
      desc: '2-floor quiet cultural landmark. Boosts tower prestige (+8 satisfaction) & tourist traffic.'
    },
    observatory: {
      id: 'observatory', name: 'Observation Deck', cat: 'hospitality', icon: '🔭',
      width: 22, height: 1, cost: 340000, maint: 3600, maxOcc: 45,
      noiseOut: 20, noiseTol: 80, openH: 8, closeH: 22, minStar: 3,
      minFloorReq: 15, visitRevenue: true, bonusPop: 500, baseRent: 820, color: '#0284c7', accent: '#bae6fd',
      desc: 'High-altitude panoramic deck (Floor 15+). Massive tourist ticket income & +500 pop!'
    },
    helipad: {
      id: 'helipad', name: 'Rooftop Helipad', cat: 'services', icon: '🚁',
      width: 14, height: 1, cost: 260000, maint: 2800, maxOcc: 0,
      noiseOut: 66, noiseTol: 100, openH: 6, closeH: 22, minStar: 3,
      minFloorReq: 6, amenityBonus: 6, bonusPop: 200, baseRent: 0, color: '#475569', accent: '#facc15',
      desc: 'Executive rooftop landing pad (Floor 6+). Animated helicopter arrivals & prestige boost!'
    },
    fire_escape: {
      id: 'fire_escape', name: 'Fire Escape Stairs', cat: 'services', icon: '🔥',
      width: 4, height: 1, cost: 16000, maint: 120, maxOcc: 0,
      noiseOut: 6, noiseTol: 100, openH: 0, closeH: 24, minStar: 2,
      baseRent: 0, color: '#dc2626', accent: '#fca5a5',
      desc: 'Emergency steel stairwell. Prevents horizontal fire spread & cuts fire damage in half!'
    },
    generator: {
      id: 'generator', name: 'Backup Generator', cat: 'services', icon: '⚡',
      width: 10, height: 1, cost: 95000, maint: 1100, maxOcc: 0,
      noiseOut: 62, noiseTol: 100, openH: 0, closeH: 24, minStar: 2,
      basementOnly: true, baseRent: 0, color: '#eab308', accent: '#fef08a',
      desc: 'Basement (B1–B7). Keeps elevators & lights running automatically during Power Outages!'
    },
    hotel_single: {
      id: 'hotel_single', name: 'Hotel Single', cat: 'hospitality', icon: '🛏️',
      width: 6, height: 1, cost: 28000, maint: 350, maxOcc: 1,
      noiseOut: 8, noiseTol: 42, openH: 15, closeH: 10, minStar: 2,
      baseRent: 4500, isHotel: true, color: '#06b6d4', accent: '#67e8f9',
      desc: 'Overnight guest room. Needs Housekeeping via Service Elevator daily.'
    },
    hotel_twin: {
      id: 'hotel_twin', name: 'Hotel Twin', cat: 'hospitality', icon: '🏨',
      width: 10, height: 1, cost: 52000, maint: 600, maxOcc: 2,
      noiseOut: 10, noiseTol: 40, openH: 15, closeH: 10, minStar: 3,
      baseRent: 8500, isHotel: true, color: '#0891b2', accent: '#a5f3fc',
      desc: 'Mid-tier double room. Must be cleaned daily to prevent roach infestations.'
    },
    hotel_suite: {
      id: 'hotel_suite', name: 'Hotel Suite', cat: 'hospitality', icon: '👑',
      width: 16, height: 1, cost: 120000, maint: 1400, maxOcc: 2,
      noiseOut: 6, noiseTol: 30, openH: 15, closeH: 10, minStar: 3,
      baseRent: 22000, isHotel: true, color: '#eab308', accent: '#fef08a',
      desc: 'Luxury suite required to host VIP Inspectors. Quiet & fast elevators needed.'
    },
    theater: {
      id: 'theater', name: 'Movie Theater', cat: 'hospitality', icon: '🎬',
      width: 24, height: 2, cost: 320000, maint: 4000, maxOcc: 45,
      noiseOut: 68, noiseTol: 95, openH: 12, closeH: 23, minStar: 3,
      baseRent: 620, color: '#be123c', accent: '#fb7185',
      desc: '2-floor venue with massive burst traffic on showtimes.'
    },
    partyhall: {
      id: 'partyhall', name: 'Party Hall', cat: 'hospitality', icon: '🎉',
      width: 20, height: 2, cost: 280000, maint: 3500, maxOcc: 40,
      noiseOut: 74, noiseTol: 95, openH: 16, closeH: 23, minStar: 3,
      baseRent: 720, color: '#db2777', accent: '#f472b6',
      desc: '2-floor banquet venue. Huge evening & weekend burst crowds.'
    },
    security: {
      id: 'security', name: 'Security Office', cat: 'services', icon: '🛡️',
      width: 10, height: 1, cost: 90000, maint: 2200, maxOcc: 4,
      noiseOut: 15, noiseTol: 90, openH: 0, closeH: 24, minStar: 2,
      baseRent: 0, color: '#1d4ed8', accent: '#60a5fa',
      desc: 'Dispatches guards to extinguish fires & defuse bomb threats.'
    },
    housekeeping: {
      id: 'housekeeping', name: 'Housekeeping / Maids', cat: 'services', icon: '🧹',
      width: 10, height: 1, cost: 75000, maint: 1800, maxOcc: 4,
      noiseOut: 18, noiseTol: 90, openH: 8, closeH: 18, minStar: 2,
      baseRent: 0, color: '#14b8a6', accent: '#5eead4',
      desc: 'Dispatches maid carts via Service Elevators for Hotels & Deluxe Condos.'
    },
    laundry: {
      id: 'laundry', name: 'Valet Laundry', cat: 'services', icon: '🧺',
      width: 10, height: 1, cost: 48000, maint: 950, maxOcc: 2,
      noiseOut: 26, noiseTol: 95, openH: 7, closeH: 21, minStar: 1,
      baseRent: 0, color: '#0ea5e9', accent: '#bae6fd',
      desc: 'Dry cleaning & valet laundry. Required amenity for Deluxe Condos & Suites.'
    },
    medical: {
      id: 'medical', name: 'Medical Center', cat: 'services', icon: '🏥',
      width: 12, height: 1, cost: 160000, maint: 3000, maxOcc: 6,
      noiseOut: 12, noiseTol: 55, openH: 0, closeH: 24, minStar: 2,
      baseRent: 0, color: '#ef4444', accent: '#fecaca',
      desc: 'Reduces tower stress and required for 3-Star & 4-Star ratings.'
    },
    recycling: {
      id: 'recycling', name: 'Recycling Center', cat: 'services', icon: '♻️',
      width: 14, height: 2, cost: 220000, maint: 2800, maxOcc: 4,
      noiseOut: 55, noiseTol: 100, openH: 0, closeH: 24, minStar: 3,
      baseRent: 0, color: '#16a34a', accent: '#86efac',
      desc: '2-floor basement/lower facility. Clears trash and prevents roaches.'
    },
    parking_ramp: {
      id: 'parking_ramp', name: 'Parking Ramp', cat: 'services', icon: '🚗',
      width: 10, height: 1, cost: 65000, maint: 500, maxOcc: 0,
      noiseOut: 38, noiseTol: 100, openH: 0, closeH: 24, minStar: 3,
      basementOnly: true, baseRent: 0, color: '#475569', accent: '#94a3b8',
      desc: 'Basement only (B1–B7). Connects basement parking levels.'
    },
    parking_space: {
      id: 'parking_space', name: 'Underground Car Park', cat: 'services', icon: '🅿️',
      width: 12, height: 1, cost: 28000, maint: 220, maxOcc: 0,
      noiseOut: 22, noiseTol: 100, openH: 0, closeH: 24, minStar: 1,
      basementOnly: true, baseRent: 1200, color: '#64748b', accent: '#cbd5e1',
      desc: 'Basement (B1–B7). Concrete car park that boosts visitor capacity & daily parking fees.'
    },
    subway: {
      id: 'subway', name: 'Subway Platform', cat: 'services', icon: '🚈',
      width: 22, height: 2, cost: 360000, maint: 4200, maxOcc: 0,
      noiseOut: 62, noiseTol: 100, openH: 5, closeH: 24, minStar: 2,
      basementOnly: true, baseRent: 0, color: '#0284c7', accent: '#7dd3fc',
      desc: 'Mid-basement (B2–B7, 2 floors). Local commuter subway stop that drives steady foot traffic.'
    },
    metro: {
      id: 'metro', name: 'Metro Station', cat: 'services', icon: '🚇',
      width: 28, height: 3, cost: 1200000, maint: 12000, maxOcc: 0,
      noiseOut: 70, noiseTol: 100, openH: 5, closeH: 24, minStar: 4,
      deepBasementOnly: true, baseRent: 0, color: '#0284c7', accent: '#38bdf8',
      desc: 'Deep Basement (B8–B10, 3 floors). Massive commuter & retail boost. Needed for 5-Star.'
    },
    cathedral: {
      id: 'cathedral', name: 'Cathedral / Observatory', cat: 'hospitality', icon: '⛪',
      width: 28, height: 2, cost: 2500000, maint: 15000, maxOcc: 60,
      noiseOut: 10, noiseTol: 40, openH: 9, closeH: 22, minStar: 5,
      topFloorOnly: true, baseRent: 1200, color: '#fbbf24', accent: '#fef3c7',
      desc: 'Built at Floor 99–100 (or top floor). Required with 15,000+ pop for TOWER Status!'
    }
  };

  // DATA-DRIVEN NPC REGISTRY: Add any new character role here (zero engine switch edits needed!)
  const AGENT_ROLES = {
    worker:      { label: '💼 Office Worker',    spriteRow: 0, speedMult: 1.0,  stressRate: 2.5 },
    resident:    { label: '🏠 Condo Resident',   spriteRow: 1, speedMult: 0.95, stressRate: 3.8 },
    mom:         { label: '👩 Condo Mom',        spriteRow: 2, speedMult: 0.92, stressRate: 3.8 },
    mom_kid:     { label: '👩‍👧 Condo Mom & Kid',  spriteRow: 3, speedMult: 0.85, stressRate: 4.0 },
    shopper:     { label: '🛍️ Visitor / Shopper',spriteRow: 1, speedMult: 1.0,  stressRate: 2.4 },
    staff:       { label: '👨‍🍳 Restaurant / Shop Staff', spriteRow: 0, speedMult: 1.15, stressRate: 1.8 },
    guest:       { label: '🧳 Hotel Guest',      spriteRow: 0, speedMult: 0.95, stressRate: 3.2 },
    vip:         { label: '⭐ VIP Inspector',    spriteRow: 6, speedMult: 1.05, stressRate: 4.2 },
    security:    { label: '🛡️ Security Guard',   spriteRow: 7, speedMult: 1.45, stressRate: 0.5 },
    housekeeper: { label: '🧹 Housekeeper',      spriteRow: 8, speedMult: 1.35, stressRate: 0.5 }
  };

  const FAST_FOOD_VARIANTS = [{"id": "burger", "icon": "\ud83c\udf54", "name": "Burger Shack", "deluxeName": "Gourmet Burger Bistro"}, {"id": "pizza", "icon": "\ud83c\udf55", "name": "Slice O' Heaven Pizza", "deluxeName": "Trattoria Wood-Fired Pizza"}, {"id": "sushi", "icon": "\ud83c\udf63", "name": "Sakura Sushi Bar", "deluxeName": "Sakura Omakase Lounge"}, {"id": "cafe", "icon": "\u2615", "name": "Bean & Steam Caf\u00e9", "deluxeName": "Parisian Espresso Salon"}, {"id": "icecream", "icon": "\ud83c\udf68", "name": "Scoops Ice Cream Parlor", "deluxeName": "Grand Victorian Gelateria"}, {"id": "taco", "icon": "\ud83c\udf2e", "name": "El Sol Taco Cantina", "deluxeName": "Hacienda Tapas Cantina"}, {"id": "noodle", "icon": "\ud83c\udf5c", "name": "Golden Wok Noodle Bar", "deluxeName": "Imperial Dragon Noodle House"}, {"id": "deli", "icon": "\ud83e\udd6a", "name": "Corner Deli & Sub Shop", "deluxeName": "Artisanal Charcuterie & Bakery"}];

  function getRoomDisplayName(room) {
    if (room.customName && room.customName.trim()) return room.customName.trim();
    if (room.type === 'office' && !room.vacant && room.businessName) return room.businessName;
    if (room.type === 'fastfood' && typeof room.variantIdx === 'number') {
      const v = FAST_FOOD_VARIANTS[room.variantIdx % FAST_FOOD_VARIANTS.length];
      if (v) return (room.deluxe && v.deluxeName) ? v.deluxeName : v.name;
    }
    return ROOM_DEFS[room.type] ? ROOM_DEFS[room.type].name : room.type;
  }

  function getRoomDisplayIcon(room) {
    if (room.type === 'fastfood' && typeof room.variantIdx === 'number') {
      const v = FAST_FOOD_VARIANTS[room.variantIdx % FAST_FOOD_VARIANTS.length];
      if (v) return v.icon;
    }
    return ROOM_DEFS[room.type] ? ROOM_DEFS[room.type].icon : '🏢';
  }

  const TRANSIT_DEFS = {
    stairs: {
      id: 'stairs', name: 'Stairs', cat: 'transit', icon: '🪜',
      width: 4, cost: 4000, maint: 20, maxSpan: 4, speed: 0.45,
      capacity: 10, noiseOut: 12, minStar: 1,
      desc: 'Connects adjacent floors (max 4-floor climb). Cheap, minor stress if overused.'
    },
    escalator: {
      id: 'escalator', name: 'Escalator', cat: 'transit', icon: '↗️',
      width: 5, cost: 22000, maint: 320, maxSpan: 4, speed: 0.85,
      capacity: 30, noiseOut: 32, minStar: 2,
      desc: 'High-throughput commercial/lobby connector (max 4-floor span). Generates noise.'
    },
    elevator_std: {
      id: 'elevator_std', name: 'Standard Elevator', cat: 'transit', icon: '🛗',
      width: 4, cost: 120000, carCost: 60000, maint: 1200, maxSpan: 30,
      speed: 3.4, capacity: 16, noiseOut: 28, minStar: 1, maxCars: 8,
      desc: 'Up to 30 floors & 8 cars. Click/drag vertically to build or extend shaft. Motor room adds noise.'
    },
    elevator_svc: {
      id: 'elevator_svc', name: 'Service Elevator', cat: 'transit', icon: '🔧',
      width: 4, cost: 100000, carCost: 50000, maint: 1000, maxSpan: 30,
      speed: 3.1, capacity: 12, noiseOut: 26, minStar: 2, maxCars: 8, staffOnly: true,
      desc: 'Staff-only (Housekeeping & Security). Essential for cleaning Hotel rooms.'
    },
    elevator_exp: {
      id: 'elevator_exp', name: 'Express Elevator', cat: 'transit', icon: '⚡',
      width: 6, cost: 420000, carCost: 150000, maint: 4200, maxSpan: 110,
      speed: 8.5, capacity: 32, noiseOut: 40, minStar: 3, maxCars: 8, express: true,
      desc: 'Full-tower high-speed shaft. Stops ONLY at Main Lobby (1F), Basements & Sky Lobbies (15, 30, 45, 60, 75, 90).'
    },
    elevator_dbl: {
      id: 'elevator_dbl', name: 'Double-Decker Elevator', cat: 'transit', icon: '🏛️',
      width: 6, cost: 520000, carCost: 180000, maint: 4800, maxSpan: 60,
      speed: 5.2, capacity: 48, noiseOut: 38, minStar: 3, maxCars: 8, doubleDecker: true,
      desc: 'Twin-deck 48-pax luxury shaft (up to 60F). Boards 2 adjacent floors simultaneously!'
    }
  };

  const ACHIEVEMENTS_DEF = [
    { id: 'star2',    icon: '⭐', name: 'Skyline Pioneer',      desc: 'Reach 2-Star Rating (300+ Pop)',              check: (s) => s.starRating >= 2 },
    { id: 'express',  icon: '⚡', name: 'Express Architect',    desc: 'Build an Express or Double-Decker Elevator',  check: (s) => s.elevators.some(e => e.type === 'elevator_exp' || e.type === 'elevator_dbl') },
    { id: 'vip',      icon: '👑', name: 'Five-Star Hospitality',desc: 'Pass a VIP Tower Inspection',                 check: (s) => s.vipApproved },
    { id: 'food8',    icon: '🍔', name: 'Food Court Mogul',     desc: 'Open all 8 unique Fast Food eateries',        check: (s) => new Set(s.rooms.filter(r => r.type === 'fastfood').map(r => r.variantIdx)).size >= 8 },
    { id: 'zen500',   icon: '💎', name: 'Zero-Stress Rush',     desc: '85%+ Avg Rating with 500+ Population',        check: (s) => s.population >= 500 && s.avgRating >= 85 },
    { id: 'tower100', icon: '🏆', name: 'Metropolis Legend',    desc: 'Achieve TOWER Status (Floor 100 Cathedral)',  check: (s) => s.starRating >= 6 }
  ];

  const FIRST_NAMES = [
    'Alex', 'Sarah', 'Marcus', 'Elena', 'David', 'Priya', 'Kenji', 'Maya', 'Liam', 'Chloe',
    'Omar', 'Sofia', 'Noah', 'Hannah', 'Lucas', 'Zoe', 'Ethan', 'Nadia', 'Julian', 'Tessa',
    'Victor', 'Amina', 'Caleb', 'claire', 'Owen', 'Freya', 'Mateo', 'Grace', 'Isaac', 'Leila',
    'Arthur', 'Naomi', 'Theo', 'Audrey', 'Gavin', 'Ivy'
  ].map(n => n[0].toUpperCase() + n.slice(1));
  const LAST_NAMES = [
    'Miller', 'Chen', 'Rossi', 'Patel', 'Sato', 'Brooks', 'Kim', 'Rivera', 'Foster', 'Grant',
    'Hayes', 'Park', 'Reed', 'Cole', 'Vargas', 'Kowalski', 'Bauer', 'Nakamura', 'Sinclair', 'Diaz',
    'Wallace', 'Bennett', 'Holloway', 'Mercer', 'Keller', 'Okafor', 'Delgado', 'Sorensen', 'Whitman', 'Quinn',
    'Fletcher', 'Gallagher', 'Alvarez', 'Houghton', 'Morales', 'Tanner'
  ];
  const KID_NAMES = ['Leo', 'Mia', 'Max', 'Lily', 'Sam', 'Ava', 'Ben', 'Ruby', 'Eli', 'Nora', 'Toby', 'Zara', 'Milo', 'Eva'];
  const BUSINESS_NAMES = [
    'Apex Systems', 'Summit Law', 'Vanguard Media', 'Horizon Design', 'Meridian Capital', 'Sterling PR',
    'Atlas Logistics', 'Cobalt Studios', 'Beacon Consulting', 'Solstice Tech', 'Northstar Arch', 'Pinnacle Ventures',
    'Keystone Finance', 'Veritas Labs', 'Pacific Realty', 'Redwood Digital', 'Ironclad Legal', 'Crestline Group',
    'Harbor Analytics', 'Orion Software', 'Lumina Creative', 'Clearview Tax', 'Metro Partners', 'Skyline Solutions'
  ];

  const DIFFICULTY_DEFS = {
    sandbox: { id: 'sandbox', label: 'Sandbox', startCash: 10000000, maintMult: 0.6,  sandboxUnlock: true,  disasters: false, satOffset: 8 },
    normal:  { id: 'normal',  label: 'Normal',  startCash: 2200000,  maintMult: 1.0,  sandboxUnlock: false, disasters: true,  satOffset: 0 },
    tycoon:  { id: 'tycoon',  label: 'Tycoon',  startCash: 1250000,  maintMult: 1.3,  sandboxUnlock: false, disasters: true,  satOffset: -6 }
  };

  const MAP_DEFS = {
    downtown: { id: 'downtown', label: 'Downtown Financial', minFloor: -10, officeMult: 1.15, hotelMult: 1.0,  retailMult: 1.0,  basementCostMult: 1.0,  sunnyBias: 0.62 },
    resort:   { id: 'resort',   label: 'Waterfront Resort',  minFloor: -4,  officeMult: 0.95, hotelMult: 1.25, retailMult: 1.1,  basementCostMult: 1.2,  sunnyBias: 0.80 },
    bedrock:  { id: 'bedrock',  label: 'Metro Hub Bedrock',  minFloor: -10, officeMult: 1.0,  hotelMult: 1.0,  retailMult: 1.2,  basementCostMult: 0.75, sunnyBias: 0.45 }
  };

  const STAR_TIERS = [
    { tier: 1, label: '1-Star', maxFloor: 15, popReq: 0, desc: 'Start: Max 15F. Lobby, Offices, Condos, Fast Food, Stairs, Standard Elevators.' },
    { tier: 2, label: '2-Star', maxFloor: 30, popReq: 300, desc: '300+ Pop. Unlocks Security, Housekeeping, Medical, Hotel Single, Escalators, Restaurants, Service Elevators.' },
    { tier: 3, label: '3-Star', maxFloor: 50, popReq: 1000, reqSecurity: true, reqMedical: true, desc: '1,000+ Pop + Security + Medical. Unlocks Express Elevators, Theaters, Party Halls, Twins/Suites, Recycling, Parking.' },
    { tier: 4, label: '4-Star', maxFloor: 75, popReq: 5000, reqVip: true, reqRecycling: true, reqMedical: true, desc: '5,000+ Pop + VIP Approval + Recycling + Medical. Unlocks Metro Station (B8–B10) & Retail.' },
    { tier: 5, label: '5-Star', maxFloor: 100, popReq: 10000, reqMetro: true, reqRating: 75, desc: '10,000+ Pop + Metro + 75%+ Rating. Unlocks Floor 100 Cathedral / Observatory.' },
    { tier: 6, label: 'TOWER', maxFloor: 100, popReq: 15000, reqCathedral: true, desc: '15,000+ Pop + Cathedral/Observatory at Floor 100. Ultimate Metropolis Status!' }
  ];
