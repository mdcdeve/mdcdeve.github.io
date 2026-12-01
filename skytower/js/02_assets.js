'use strict';

// =========================================================================
  // 1B. CLASSIC 90s SIMTOWER PIXEL-ART ASSET MANAGER (GITHUB + EMBEDDED)
  // =========================================================================
  const ASSET_ATLAS = {"meta": {"style": "Classic 90s SimTower 16-bit Pixel Art", "repo": "https://github.com/mdcdeve/mdcdeve.github.io", "baseUrl": "https://mdcdeve.github.io/skytower/assets/"}, "rooms": {"office": {"x": 0, "y": 0, "w": 320, "h": 80}, "condo": {"x": 0, "y": 80, "w": 320, "h": 80}, "lobby": {"x": 0, "y": 160, "w": 320, "h": 80}, "fastfood": {"x": 0, "y": 240, "w": 320, "h": 80}, "restaurant": {"x": 0, "y": 320, "w": 320, "h": 80}, "hotel_suite": {"x": 0, "y": 400, "w": 320, "h": 80}, "retail": {"x": 0, "y": 480, "w": 320, "h": 80}, "theater": {"x": 0, "y": 560, "w": 320, "h": 80}, "metro": {"x": 0, "y": 640, "w": 320, "h": 80}, "security": {"x": 0, "y": 720, "w": 320, "h": 80}}, "roomAliases": {"skylobby": "lobby", "hotel_single": "hotel_suite", "hotel_twin": "hotel_suite", "partyhall": "restaurant", "medical": "security", "housekeeping": "security", "recycling": "security", "cathedral": "lobby", "laundry": "security"}, "agents": {"worker": {"x": 0, "y": 0, "w": 28, "h": 42, "frames": 4}, "resident": {"x": 0, "y": 42, "w": 28, "h": 42, "frames": 4}, "mom": {"x": 0, "y": 84, "w": 28, "h": 42, "frames": 4}, "mom_kid": {"x": 0, "y": 126, "w": 28, "h": 42, "frames": 4}, "annoyed": {"x": 0, "y": 168, "w": 28, "h": 42, "frames": 4}, "furious": {"x": 0, "y": 210, "w": 28, "h": 42, "frames": 4}, "vip": {"x": 0, "y": 252, "w": 28, "h": 42, "frames": 4}, "security": {"x": 0, "y": 294, "w": 28, "h": 42, "frames": 4}, "housekeeper": {"x": 0, "y": 336, "w": 28, "h": 42, "frames": 4}}, "transit": {"std_closed": {"x": 0, "y": 0, "w": 48, "h": 48}, "std_open": {"x": 0, "y": 48, "w": 48, "h": 48}, "std_shaft": {"x": 0, "y": 96, "w": 48, "h": 48}, "svc_closed": {"x": 48, "y": 0, "w": 48, "h": 48}, "svc_open": {"x": 48, "y": 48, "w": 48, "h": 48}, "svc_shaft": {"x": 48, "y": 96, "w": 48, "h": 48}, "exp_closed": {"x": 96, "y": 0, "w": 48, "h": 48}, "exp_open": {"x": 96, "y": 48, "w": 48, "h": 48}, "exp_shaft": {"x": 96, "y": 96, "w": 48, "h": 48}, "motor": {"x": 144, "y": 0, "w": 48, "h": 48}, "scaffolding": {"x": 144, "y": 48, "w": 48, "h": 48}, "skybridge": {"x": 144, "y": 96, "w": 48, "h": 48}, "dbl_closed": {"x": 192, "y": 0, "w": 48, "h": 48}, "dbl_open": {"x": 192, "y": 48, "w": 48, "h": 48}, "dbl_shaft": {"x": 192, "y": 96, "w": 48, "h": 48}}, "roomsDeluxe": {"office": {"x": 0, "y": 0, "w": 320, "h": 80}, "condo": {"x": 0, "y": 80, "w": 320, "h": 80}, "restaurant": {"x": 0, "y": 160, "w": 320, "h": 80}, "hotel_suite": {"x": 0, "y": 240, "w": 320, "h": 80}}, "deluxeAliases": {"fastfood": "restaurant", "hotel_single": "hotel_suite", "hotel_twin": "hotel_suite", "retail": "office", "partyhall": "restaurant", "theater": "restaurant"}, "fastfood": [{"id": "burger", "icon": "\ud83c\udf54", "name": "Burger Shack", "x": 0, "y": 0, "w": 320, "h": 80}, {"id": "pizza", "icon": "\ud83c\udf55", "name": "Slice O' Heaven Pizza", "x": 0, "y": 80, "w": 320, "h": 80}, {"id": "sushi", "icon": "\ud83c\udf63", "name": "Sakura Sushi Bar", "x": 0, "y": 160, "w": 320, "h": 80}, {"id": "cafe", "icon": "\u2615", "name": "Bean & Steam Caf\u00e9", "x": 0, "y": 240, "w": 320, "h": 80}, {"id": "icecream", "icon": "\ud83c\udf68", "name": "Scoops Ice Cream Parlor", "x": 0, "y": 320, "w": 320, "h": 80}, {"id": "taco", "icon": "\ud83c\udf2e", "name": "El Sol Taco Cantina", "x": 0, "y": 400, "w": 320, "h": 80}, {"id": "noodle", "icon": "\ud83c\udf5c", "name": "Golden Wok Noodle Bar", "x": 0, "y": 480, "w": 320, "h": 80}, {"id": "deli", "icon": "\ud83e\udd6a", "name": "Corner Deli & Sub Shop", "x": 0, "y": 560, "w": 320, "h": 80}], "fastfoodDeluxe": [{"id": "burger", "deluxeName": "Gourmet Burger Bistro", "x": 0, "y": 0, "w": 320, "h": 80}, {"id": "pizza", "deluxeName": "Trattoria Wood-Fired Pizza", "x": 0, "y": 80, "w": 320, "h": 80}, {"id": "sushi", "deluxeName": "Sakura Omakase Lounge", "x": 0, "y": 160, "w": 320, "h": 80}, {"id": "cafe", "deluxeName": "Parisian Espresso Salon", "x": 0, "y": 240, "w": 320, "h": 80}, {"id": "icecream", "deluxeName": "Grand Victorian Gelateria", "x": 0, "y": 320, "w": 320, "h": 80}, {"id": "taco", "deluxeName": "Hacienda Tapas Cantina", "x": 0, "y": 400, "w": 320, "h": 80}, {"id": "noodle", "deluxeName": "Imperial Dragon Noodle House", "x": 0, "y": 480, "w": 320, "h": 80}, {"id": "deli", "deluxeName": "Artisanal Charcuterie & Bakery", "x": 0, "y": 560, "w": 320, "h": 80}], "roomsExtra": {"parking_garage": {"x": 0, "y": 0, "w": 320, "h": 80}, "subway": {"x": 0, "y": 80, "w": 320, "h": 80}, "gym": {"x": 0, "y": 160, "w": 320, "h": 80}, "arcade": {"x": 0, "y": 240, "w": 320, "h": 80}}, "extraAliases": {"parking_space": "parking_garage", "parking_ramp": "parking_garage", "subway": "subway", "gym": "gym", "arcade": "arcade"}, "slabs": {"above": {"x": 0, "y": 0, "w": 160, "h": 48}, "basement": {"x": 0, "y": 48, "w": 160, "h": 48}}};
  const GITHUB_ASSET_BASES = [
    'https://mdcdeve.github.io/skytower/assets/',
    'https://mdcdeve.github.io/skytower/assets/skytower/'
  ];

  const FALLBACK_ASSETS = {}; // Assets served directly from ./assets/ on GitHub Pages

  class AssetManager {
    constructor() {
      this.mode = 'github'; // 'github' | 'vector'
      this.githubBase = GITHUB_ASSET_BASES[0];
      this.sheets = { rooms: null, roomsDeluxe: null, roomsExtra: null, slabs: null, fastfood: null, fastfoodDeluxe: null, agents: null, transit: null, bgDay: null, bgNight: null };
      this.ready = { rooms: false, roomsDeluxe: false, roomsExtra: false, slabs: false, fastfood: false, fastfoodDeluxe: false, agents: false, transit: false, bgDay: false, bgNight: false };
      this.initEmblem();
      this.loadMode('github');
    }

    initEmblem() {
      const el = document.getElementById('hud-emblem');
      if (el) {
        el.onerror = () => { if (el.src !== FALLBACK_ASSETS.emblem) el.src = FALLBACK_ASSETS.emblem; };
      }
    }

    loadMode(mode) {
      this.mode = mode;
      if (mode === 'vector') return;
      const cacheBust = `?v=${Date.now()}`;
      const loadOne = (key, filename, baseIdx = 0) => {
        if (baseIdx >= GITHUB_ASSET_BASES.length) {
          // Fall back cleanly to embedded copy if not yet uploaded to GitHub
          if (FALLBACK_ASSETS[key]) {
            const fb = new Image();
            fb.onload = () => { this.sheets[key] = fb; this.ready[key] = true; };
            fb.src = FALLBACK_ASSETS[key];
          } else {
            this.ready[key] = false;
          }
          return;
        }
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          this.githubBase = GITHUB_ASSET_BASES[baseIdx];
          this.sheets[key] = img;
          this.ready[key] = true;
        };
        img.onerror = () => {
          loadOne(key, filename, baseIdx + 1);
        };
        img.src = GITHUB_ASSET_BASES[baseIdx] + filename + cacheBust;
      };
      loadOne('rooms', 'rooms_sheet.png');
      loadOne('roomsDeluxe', 'rooms_deluxe_sheet.png');
      loadOne('roomsExtra', 'rooms_extra_sheet.png');
      loadOne('slabs', 'slab_textures.png');
      loadOne('fastfood', 'fastfood_sheet.png');
      loadOne('fastfoodDeluxe', 'fastfood_deluxe_sheet.png');
      loadOne('agents', 'agents_v3_sheet.png');
      loadOne('transit', 'transit_v2_sheet.png');
      loadOne('bgDay', 'bg_skyline_day.png');
      loadOne('bgNight', 'bg_skyline_night.png');
    }

    getRoomSpriteRect(roomType) {
      const key = ASSET_ATLAS.rooms[roomType] ? roomType : (ASSET_ATLAS.roomAliases[roomType] || null);
      return key ? ASSET_ATLAS.rooms[key] : null;
    }

    getFastFoodSpriteRect(variantIdx = 0) {
      if (!ASSET_ATLAS.fastfood || !ASSET_ATLAS.fastfood.length) return null;
      return ASSET_ATLAS.fastfood[variantIdx % ASSET_ATLAS.fastfood.length];
    }

    getFastFoodDeluxeSpriteRect(variantIdx = 0) {
      if (!ASSET_ATLAS.fastfoodDeluxe || !ASSET_ATLAS.fastfoodDeluxe.length) return null;
      return ASSET_ATLAS.fastfoodDeluxe[variantIdx % ASSET_ATLAS.fastfoodDeluxe.length];
    }

    getExtraRoomSpriteRect(roomType) {
      if (!ASSET_ATLAS.roomsExtra) return null;
      const key = ASSET_ATLAS.roomsExtra[roomType] ? roomType : (ASSET_ATLAS.extraAliases && ASSET_ATLAS.extraAliases[roomType]);
      return key ? ASSET_ATLAS.roomsExtra[key] : null;
    }

    getDeluxeSpriteRect(roomType) {
      if (!ASSET_ATLAS.roomsDeluxe) return null;
      const key = ASSET_ATLAS.roomsDeluxe[roomType] ? roomType : (ASSET_ATLAS.deluxeAliases[roomType] || null);
      return key ? ASSET_ATLAS.roomsDeluxe[key] : null;
    }
  }
