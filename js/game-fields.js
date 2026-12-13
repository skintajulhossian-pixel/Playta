/* ═══════════════════════════════════════════════════════════
   PLAYTA — Game-specific registration fields
   js/game-fields.js     (window.PlaytaGameFields)

   Every game can ask for its OWN player details when someone joins a match:
     Free Fire   -> In-Game Name + UID
     BGMI        -> In-Game Name + Character ID
     COD Mobile  -> In-Game Name + Player ID
     Valorant    -> Riot ID  (Name#TAG)
   The admin sets them per game in  Admin -> Games -> Edit game
   (saved on the game as `registrationFields` inside playta_games).
   A game with no `registrationFields` gets the sensible default below.

   One field = {
     key,          short id, used in the saved data ("ign", "uid", "riotId")
     label,        text shown to the player
     placeholder,  grey hint inside the box
     format,       "text" | "digits" | "riot"
     min, max,     allowed length (riot: always Name#TAG)
     required,     true / false
     unique        true = two players in one team cannot use the same value
   }

   The same file also holds each game's MATCH FORMATS and MAPS:
     matchFormats  [{ name, teamSize, slots }]
        name      "Solo", "Duo", "Squad", "5v5 Team" ... (shown to players)
        teamSize  players in one team (Solo = 1)
        slots     how many slots a match has. Solo: players. Team formats: TEAMS.
                  (BGMI Squad = 4 players x 25 teams = 100 players)
     maps          ["Erangel", "Miramar", ...]   for the Create Match form
   Admin -> Games -> Edit game. Games without these get the preset below.

   Used by:  join.html (renders + validates)   admin/index.html (editor)
   Player's last-used values are kept per game in  playta_game_profiles
     { "<username>": { "<gameId>": { "<fieldKey>": "value" } } }
   Everything is localStorage today; only read/write helpers move to
   Firebase later.

   NOTE: the length limits in the presets are reasonable starting values,
   not official rules of each game. The admin can change them any time.
═══════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  var PROFILES_KEY = 'playta_game_profiles';
  var OLD_PROFILES_KEY = 'playta_profiles';   /* Free Fire UID + name (teams) */
  var MAX_FIELDS = 5;
  var FORMATS = ['text', 'digits', 'riot'];

  var IGN = { key: 'ign', label: 'In-Game Name', placeholder: 'IGN', format: 'text', min: 2, max: 30, required: true, unique: false };

  var PRESETS = {
    freefire: [IGN, { key: 'uid', label: 'UID', placeholder: 'Free Fire UID', format: 'digits', min: 8, max: 12, required: true, unique: true }],
    bgmi:     [IGN, { key: 'characterId', label: 'Character ID', placeholder: 'BGMI Character ID', format: 'digits', min: 8, max: 12, required: true, unique: true }],
    cod:      [IGN, { key: 'playerId', label: 'Player ID', placeholder: 'COD Mobile Player ID', format: 'digits', min: 6, max: 20, required: true, unique: true }],
    valorant: [{ key: 'riotId', label: 'Riot ID', placeholder: 'Name#TAG', format: 'riot', min: 5, max: 22, required: true, unique: true }],
    generic:  [IGN, { key: 'playerId', label: 'Player ID', placeholder: 'Player ID', format: 'text', min: 3, max: 30, required: true, unique: true }]
  };

  var MAX_FORMATS = 6;
  var MAX_MAPS = 12;

  /* Starting values (the admin can change every number). Player counts are
     the commonly used ones for each game, NOT an official rulebook: check
     them against the tournament you really run. */
  var FORMAT_PRESETS = {
    freefire: [{ name: 'Solo', teamSize: 1, slots: 48 }, { name: 'Duo', teamSize: 2, slots: 24 }, { name: 'Squad', teamSize: 4, slots: 12 }],
    bgmi:     [{ name: 'Solo', teamSize: 1, slots: 100 }, { name: 'Duo', teamSize: 2, slots: 50 }, { name: 'Squad', teamSize: 4, slots: 25 }],
    cod:      [{ name: 'Solo', teamSize: 1, slots: 100 }, { name: 'Duo', teamSize: 2, slots: 50 }, { name: 'Squad', teamSize: 4, slots: 25 }],
    valorant: [{ name: '5v5 Team', teamSize: 5, slots: 16 }],
    generic:  [{ name: 'Solo', teamSize: 1, slots: 48 }, { name: 'Duo', teamSize: 2, slots: 24 }, { name: 'Squad', teamSize: 4, slots: 12 }]
  };

  var MAP_PRESETS = {
    freefire: ['Bermuda', 'Kalahari', 'Purgatory', 'Alpine'],
    bgmi:     ['Erangel', 'Miramar', 'Sanhok', 'Vikendi'],
    cod:      ['Isolated', 'Alcatraz'],
    valorant: ['Ascent', 'Bind', 'Haven', 'Split', 'Icebox'],
    generic:  ['Default']
  };

  function clone(list) { return JSON.parse(JSON.stringify(list)); }

  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } }
  function readJson(k, fallback) {
    try { var v = JSON.parse(lsGet(k)); return v == null ? fallback : v; } catch (e) { return fallback; }
  }
  function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }

  /* Which preset fits this game? (by id, slug or name) */
  function presetName(game) {
    var s = ((game && (game.id || '')) + ' ' + (game && (game.slug || '')) + ' ' + (game && (game.name || ''))).toLowerCase();
    if (/free.?fire|game-ff/.test(s)) return 'freefire';
    if (/bgmi|battlegrounds|game-bg/.test(s)) return 'bgmi';
    if (/\bcod\b|call.?of.?duty|game-cd/.test(s)) return 'cod';
    if (/valorant|game-vl/.test(s)) return 'valorant';
    return 'generic';
  }

  function defaultsFor(game) { return clone(PRESETS[presetName(game)]); }

  function slugKey(label) {
    var base = String(label || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').map(function (w, i) {
      return i ? w.charAt(0).toUpperCase() + w.slice(1) : w;
    }).join('');
    return (base || 'field').slice(0, 24);
  }

  function clampInt(v, lo, hi, fb) {
    var n = parseInt(v, 10);
    if (isNaN(n)) return fb;
    return Math.min(hi, Math.max(lo, n));
  }

  /* Turns whatever is stored (or typed in the admin editor) into a clean,
     safe list. Returns [] when nothing usable is left. */
  function normalize(list) {
    if (!Array.isArray(list)) return [];
    var out = [], used = {};
    list.forEach(function (f) {
      if (!isObj(f) || out.length >= MAX_FIELDS) return;
      var label = String(f.label == null ? '' : f.label).replace(/[<>]/g, '').trim().slice(0, 30);
      if (!label) return;
      var format = FORMATS.indexOf(f.format) >= 0 ? f.format : 'text';
      var key = String(f.key || '').replace(/[^A-Za-z0-9_]/g, '').slice(0, 24) || slugKey(label);
      var base = key, n = 2;
      while (used[key]) { key = base + n; n += 1; }
      used[key] = true;
      var min = clampInt(f.min, 1, 64, 1), max = clampInt(f.max, 1, 64, 30);
      if (min > max) { var t = min; min = max; max = t; }
      if (format === 'riot') { min = 5; max = 22; }
      out.push({
        key: key,
        label: label,
        placeholder: String(f.placeholder == null ? '' : f.placeholder).replace(/[<>]/g, '').trim().slice(0, 40) || label,
        format: format,
        min: min,
        max: max,
        required: f.required !== false,
        unique: f.unique === true
      });
    });
    return out;
  }

  /* The fields a game asks for: its own list, or the default. */
  function fieldsFor(game) {
    var own = game && normalize(game.registrationFields);
    return own && own.length ? own : defaultsFor(game);
  }

  function getGames() {
    var g = readJson('playta_games', []);
    return Array.isArray(g) ? g : [];
  }

  function findGame(gameId) {
    var id = String(gameId || '');
    var g = getGames().filter(function (x) { return x && x.id === id; })[0];
    return g || { id: id };      /* not in the list -> preset by id */
  }

  /* ── validation ── */
  var RIOT = /^[^#\s][^#]{1,14}[^#\s]#[A-Za-z0-9]{3,5}$/;

  /* returns '' when fine, otherwise a short message */
  function validateValue(field, raw) {
    var v = String(raw == null ? '' : raw).trim();
    if (!v) return field.required ? field.label + ' is required' : '';
    if (field.format === 'digits') {
      if (!/^\d+$/.test(v)) return field.label + ' must contain digits only';
      if (v.length < field.min || v.length > field.max) {
        return field.label + ' must be ' + (field.min === field.max ? field.min : field.min + '-' + field.max) + ' digits';
      }
      return '';
    }
    if (field.format === 'riot') {
      if (!RIOT.test(v)) return 'Riot ID must look like Name#TAG (3-16 letters, # and a 3-5 character tag)';
      var nm = v.split('#')[0];
      if (nm.length < 3 || nm.length > 16) return 'Riot ID name must be 3-16 characters';
      return '';
    }
    if (v.length < field.min || v.length > field.max) {
      return field.label + ' must be ' + field.min + '-' + field.max + ' characters';
    }
    return '';
  }

  /* values = { key: 'text' }  ->  { ok, errors:{key:msg}, clean:{key:value} } */
  function validatePlayer(fields, values) {
    var errors = {}, clean = {}, ok = true;
    fields.forEach(function (f) {
      var v = String((values || {})[f.key] == null ? '' : values[f.key]).trim();
      var msg = validateValue(f, v);
      if (msg) { errors[f.key] = msg; ok = false; }
      clean[f.key] = v;
    });
    return { ok: ok, errors: errors, clean: clean };
  }

  /* Finds repeats among the players of ONE team for `unique` fields.
     Returns { playerIndex, key, label } of the first repeat, or null. */
  function findDuplicate(fields, players) {
    for (var i = 0; i < fields.length; i++) {
      var f = fields[i];
      if (!f.unique) continue;
      var seen = {};
      for (var p = 0; p < players.length; p++) {
        var v = String(players[p][f.key] || '').trim().toLowerCase();
        if (!v) continue;
        if (seen[v] !== undefined) return { playerIndex: p, key: f.key, label: f.label };
        seen[v] = p;
      }
    }
    return null;
  }

  /* ── remembered details (per player, per game) ── */
  function userKey(username) { return String(username || '').trim().toLowerCase(); }

  function getSavedValues(username, game) {
    var u = userKey(username);
    if (!u) return {};
    var all = readJson(PROFILES_KEY, {});
    var mine = isObj(all) && isObj(all[u]) && isObj(all[u][game.id]) ? all[u][game.id] : null;
    var out = {};
    if (mine) {
      Object.keys(mine).forEach(function (k) { if (typeof mine[k] === 'string') out[k] = mine[k]; });
      return out;
    }
    /* Free Fire: fall back to the UID + name already saved in the Profile tab */
    if (presetName(game) === 'freefire') {
      var old = readJson(OLD_PROFILES_KEY, {});
      var p = isObj(old) && isObj(old[u]) ? old[u] : {};
      if (p.ffName) out.ign = String(p.ffName);
      if (p.ffUid) out.uid = String(p.ffUid);
    }
    return out;
  }

  function saveValues(username, game, values) {
    var u = userKey(username);
    if (!u || !game || !game.id) return false;
    var all = readJson(PROFILES_KEY, {});
    if (!isObj(all)) all = {};
    if (!isObj(all[u])) all[u] = {};
    all[u][game.id] = values;
    return lsSet(PROFILES_KEY, JSON.stringify(all));
  }

  /* ── match formats ── */
  function normalizeFormats(list) {
    if (!Array.isArray(list)) return [];
    var out = [], seen = {};
    list.forEach(function (f) {
      if (!isObj(f) || out.length >= MAX_FORMATS) return;
      var name = String(f.name == null ? '' : f.name).replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 20);
      if (!name || seen[name.toLowerCase()]) return;
      seen[name.toLowerCase()] = true;
      out.push({ name: name, teamSize: clampInt(f.teamSize, 1, 10, 1), slots: clampInt(f.slots, 1, 200, 1) });
    });
    return out;
  }

  function defaultFormatsFor(game) { return clone(FORMAT_PRESETS[presetName(game)]); }

  function formatsFor(game) {
    var own = game && normalizeFormats(game.matchFormats);
    return own && own.length ? own : defaultFormatsFor(game);
  }

  /* the format called `name` for this game (case does not matter), or null */
  function findFormat(game, name) {
    var n = String(name || '').trim().toLowerCase();
    var list = formatsFor(game);
    for (var i = 0; i < list.length; i++) if (list[i].name.toLowerCase() === n) return list[i];
    return null;
  }

  /* ── maps (array, or one comma separated text) ── */
  function normalizeMaps(input) {
    var list = Array.isArray(input) ? input : String(input == null ? '' : input).split(',');
    var out = [], seen = {};
    list.forEach(function (m) {
      var s = String(m == null ? '' : m).replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 24);
      if (!s || seen[s.toLowerCase()] || out.length >= MAX_MAPS) return;
      seen[s.toLowerCase()] = true;
      out.push(s);
    });
    return out;
  }

  function defaultMapsFor(game) { return clone(MAP_PRESETS[presetName(game)]); }

  function mapsFor(game) {
    var own = game && normalizeMaps(game.maps);
    return own && own.length ? own : defaultMapsFor(game);
  }

  /* ── match rules text (shown in the "Match Rules" box) ──
     One rule per line. Admin edits it per game (Games -> Edit game). */
  var RULES_PRESET = [
    'Points: every kill earns the per-kill amount shown on the match. Rank prizes come from the prize pool.',
    'Tie-breaker: if points are tied, more kills wins. If still tied, the better placement in the last round wins.',
    'Join the room with the exact in-game name you registered. Do not share the room ID or password.'
  ];

  function normalizeRules(input) {
    var lines = Array.isArray(input) ? input : String(input == null ? '' : input).split(/\r?\n/);
    var out = [];
    lines.forEach(function (l) {
      var s = String(l == null ? '' : l).replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 180);
      if (s && out.length < 12) out.push(s);
    });
    return out;
  }

  function rulesFor(game) {
    var own = game && normalizeRules(game.rules);
    return own && own.length ? own : clone(RULES_PRESET);
  }

  window.PlaytaGameFields = {
    RULES_PRESET: RULES_PRESET, normalizeRules: normalizeRules, rulesFor: rulesFor,
    MAX_FORMATS: MAX_FORMATS, MAX_MAPS: MAX_MAPS,
    normalizeFormats: normalizeFormats, defaultFormatsFor: defaultFormatsFor, formatsFor: formatsFor, findFormat: findFormat,
    normalizeMaps: normalizeMaps, defaultMapsFor: defaultMapsFor, mapsFor: mapsFor,
    MAX_FIELDS: MAX_FIELDS, FORMATS: FORMATS,
    presetName: presetName, defaultsFor: defaultsFor, normalize: normalize, fieldsFor: fieldsFor,
    findGame: findGame, validateValue: validateValue, validatePlayer: validatePlayer, findDuplicate: findDuplicate,
    getSavedValues: getSavedValues, saveValues: saveValues
  };
}());
