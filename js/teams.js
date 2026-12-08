/* ═══════════════════════════════════════════════════════════
   PLAYTA — Teams  (Solo / Duo / Squad)
   js/teams.js

   Used by TWO pages:
     • the player app (index.html)      — load BEFORE js/app.js
     • the admin panel (admin/index.html) — load as ../js/teams.js
   Both pages share this one engine, so the score and eligibility rules
   are written once and always agree.

   The player app calls:
     PlaytaTeams.open()             when the banner "team box" opens
     PlaytaTeams.saveProfile(p)     after the player saves UID / in-game name
     PlaytaTeams.loadProfileInto(p) on page load (profile survives a refresh)
   The admin panel calls the "ADMIN" functions near the bottom.

   STORAGE — localStorage for now, so everything lives on ONE device:
     playta_teams           list of teams (a Solo entry is a team of 1)
     playta_team_settings   rules edited in Admin -> Teams -> Settings
     playta_profiles        { username: { ffUid, ffName, country, state } }
     playta_users           registered players (sign-up / admin)
     playta_results         admin-approved match results (the score source)
     playta_score_adjust    { username: { points, history[] } }  admin changes
     playta_team_blocked    { username: { reason, by, at } }     admin blocks

   Every read and write goes through the `Store` object below. Moving to
   Firebase later means replacing that one object, not the screens.
═══════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  const KEY = {
    teams:    'playta_teams',
    settings: 'playta_team_settings',
    users:    'playta_users',
    profiles: 'playta_profiles',
    results:  'playta_results',
    adjust:   'playta_score_adjust',
    blocked:  'playta_team_blocked',
    session:  'playta_user_sess'
  };

  const MODES = ['solo', 'duo', 'squad'];
  const MODE_LABEL = { solo: 'Solo', duo: 'Duo', squad: 'Squad' };

  /* Defaults. Admin -> Teams -> Settings overwrites these through
     playta_team_settings. A Solo entry is always exactly 1 player. */
  const DEFAULTS = {
    teamsEnabled: true,
    modes:        { solo: true, duo: true, squad: true },
    sizes:        { duo: 2, squad: 4 },
    nameMin:      3,
    nameMax:      16,
    weights:      { kill: 10, tournament: 25, win: 50 },
    maxTeamScore: 0                      /* 0 = no limit */
  };

  /* ───────────────────────────────
     STORAGE LAYER
  ─────────────────────────────── */
  const Store = {
    read(key, fallback) {
      try {
        const raw = localStorage.getItem(key);
        if (raw === null) return fallback;
        const val = JSON.parse(raw);
        return val === null || val === undefined ? fallback : val;
      } catch (e) {
        return fallback;
      }
    },
    write(key, value) {
      try {
        localStorage.setItem(key, JSON.stringify(value));
        return true;
      } catch (e) {
        return false;
      }
    }
  };

  /* ───────────────────────────────
     SMALL HELPERS
  ─────────────────────────────── */
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function normKey(v) {
    return String(v == null ? '' : v).trim().toLowerCase();
  }

  function isPlainObject(v) {
    return !!v && typeof v === 'object' && !Array.isArray(v);
  }

  function clampNum(v, fallback, min, max) {
    const n = Number(v);
    return Number.isFinite(n) && n >= min && n <= max ? n : fallback;
  }

  function fail(error) {
    return { ok: false, error };
  }

  function toast(msg) {
    if (typeof window.showToast === 'function') window.showToast(msg);
  }

  function announce(type, detail) {
    try {
      document.dispatchEvent(new CustomEvent('playta:teams-changed', { detail: Object.assign({ type }, detail || {}) }));
    } catch (e) { /* older browsers: ignore */ }
  }

  /* ───────────────────────────────
     SETTINGS  (always sanitised: bad values fall back to defaults)
  ─────────────────────────────── */
  function getSettings() {
    const stored = Store.read(KEY.settings, {});
    const o = isPlainObject(stored) ? stored : {};
    const modes = isPlainObject(o.modes) ? o.modes : {};
    const sizes = isPlainObject(o.sizes) ? o.sizes : {};
    const weights = isPlainObject(o.weights) ? o.weights : {};

    let nameMin = Math.round(clampNum(o.nameMin, DEFAULTS.nameMin, 1, 10));
    let nameMax = Math.round(clampNum(o.nameMax, DEFAULTS.nameMax, 5, 30));
    if (nameMin > nameMax) { nameMin = DEFAULTS.nameMin; nameMax = DEFAULTS.nameMax; }

    return {
      teamsEnabled: o.teamsEnabled !== false,
      modes: {
        solo:  modes.solo  !== false,
        duo:   modes.duo   !== false,
        squad: modes.squad !== false
      },
      sizes: {
        solo:  1,
        duo:   Math.round(clampNum(sizes.duo,   DEFAULTS.sizes.duo,   2, 6)),
        squad: Math.round(clampNum(sizes.squad, DEFAULTS.sizes.squad, 2, 6))
      },
      nameMin,
      nameMax,
      weights: {
        kill:       clampNum(weights.kill,       DEFAULTS.weights.kill,       0, 1000),
        tournament: clampNum(weights.tournament, DEFAULTS.weights.tournament, 0, 1000),
        win:        clampNum(weights.win,        DEFAULTS.weights.win,        0, 1000)
      },
      maxTeamScore: clampNum(o.maxTeamScore, DEFAULTS.maxTeamScore, 0, 10000000)
    };
  }

  /* Checks a settings change WITHOUT saving it (the admin page asks for the
     password first, then calls saveSettings). Blank or non-number -> error. */
  function validateSettings(patch) {
    const cur = getSettings();
    const p = isPlainObject(patch) ? patch : {};
    const pm = isPlainObject(p.modes) ? p.modes : {};
    const ps = isPlainObject(p.sizes) ? p.sizes : {};
    const pw = isPlainObject(p.weights) ? p.weights : {};
    const num = (v, d) => (v === undefined ? d : (v === '' || v === null ? NaN : Number(v)));
    const flag = (v, d) => (v === undefined ? d : !!v);

    const next = {
      teamsEnabled: flag(p.teamsEnabled, cur.teamsEnabled),
      modes: {
        solo:  flag(pm.solo,  cur.modes.solo),
        duo:   flag(pm.duo,   cur.modes.duo),
        squad: flag(pm.squad, cur.modes.squad)
      },
      sizes: {
        duo:   num(ps.duo,   cur.sizes.duo),
        squad: num(ps.squad, cur.sizes.squad)
      },
      nameMin: num(p.nameMin, cur.nameMin),
      nameMax: num(p.nameMax, cur.nameMax),
      weights: {
        kill:       num(pw.kill,       cur.weights.kill),
        tournament: num(pw.tournament, cur.weights.tournament),
        win:        num(pw.win,        cur.weights.win)
      },
      maxTeamScore: num(p.maxTeamScore, cur.maxTeamScore)
    };

    const isInt = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
    const isNum = (v, min, max) => Number.isFinite(v) && v >= min && v <= max;

    if (!isInt(next.sizes.duo, 2, 6))   return fail('Duo size must be a whole number from 2 to 6.');
    if (!isInt(next.sizes.squad, 2, 6)) return fail('Squad size must be a whole number from 2 to 6.');
    if (!isInt(next.nameMin, 1, 10))    return fail('Minimum name length must be a whole number from 1 to 10.');
    if (!isInt(next.nameMax, 5, 30))    return fail('Maximum name length must be a whole number from 5 to 30.');
    if (next.nameMin > next.nameMax)    return fail('Minimum name length cannot be bigger than the maximum.');
    if (!isNum(next.weights.kill, 0, 1000))       return fail('Points per kill must be between 0 and 1000.');
    if (!isNum(next.weights.tournament, 0, 1000)) return fail('Points per tournament must be between 0 and 1000.');
    if (!isNum(next.weights.win, 0, 1000))        return fail('Points per win must be between 0 and 1000.');
    if (!isNum(next.maxTeamScore, 0, 10000000))   return fail('Max team score must be 0 (no limit) or a positive number.');
    if (next.teamsEnabled && !(next.modes.solo || next.modes.duo || next.modes.squad)) {
      return fail('Keep at least one team type switched on, or switch the Teams feature off.');
    }
    return { ok: true, settings: next };
  }

  function saveSettings(patch) {
    const v = validateSettings(patch);
    if (!v.ok) return v;
    const toStore = Object.assign({}, v.settings, { updatedAt: Date.now() });
    if (!Store.write(KEY.settings, toStore)) return fail('Could not save the settings (device storage may be full).');
    announce('settings');
    return { ok: true, settings: getSettings() };
  }

  /* ───────────────────────────────
     WHO IS LOGGED IN / WHO IS REGISTERED
  ─────────────────────────────── */
  function sessionUser() {
    const sess = Store.read(KEY.session, null);
    if (!sess || typeof sess !== 'object' || !sess.loggedIn) return null;
    const key = normKey(sess.username || sess.name || sess.email);
    if (!key) return null;
    return {
      key,
      name:   String(sess.name || sess.username || key),
      email:  String(sess.email || ''),
      mobile: String(sess.mobile || '')
    };
  }

  function getUsers() {
    const u = Store.read(KEY.users, []);
    return Array.isArray(u) ? u : [];
  }

  function findUser(key) {
    return getUsers().find((u) => u && normKey(u.username) === key) || null;
  }

  /* Login currently accepts any name, so the person using the app may not
     be in the list yet. Add them once, so they count as a registered player.
     (Real accounts come with Firebase.) */
  function ensureRegistered(me) {
    if (findUser(me.key)) return true;
    const users = getUsers();
    users.push({
      name: me.name, username: me.key, email: me.email, mobile: me.mobile,
      status: 'active', joinTime: Date.now(), source: 'session'
    });
    return Store.write(KEY.users, users);
  }

  /* ───────────────────────────────
     ADMIN BLOCK LIST  (blocked players cannot use teams)
  ─────────────────────────────── */
  function getBlockedMap() {
    const b = Store.read(KEY.blocked, {});
    return isPlainObject(b) ? b : {};
  }

  function isBlocked(key) {
    return !!getBlockedMap()[key];
  }

  /* ───────────────────────────────
     FREE FIRE PROFILE  (UID + in-game name, saved per player)
  ─────────────────────────────── */
  function getProfiles() {
    const p = Store.read(KEY.profiles, {});
    return isPlainObject(p) ? p : {};
  }

  function getProfile(key) {
    const p = getProfiles()[key];
    return p && typeof p === 'object' ? p : {};
  }

  function profileOk(key) {
    const p = getProfile(key);
    return String(p.ffUid || '').trim() !== '' && String(p.ffName || '').trim() !== '';
  }

  function saveProfile(profile) {
    const me = sessionUser();
    if (!me || !profile) return false;
    const all = getProfiles();
    all[me.key] = {
      ffUid:   String(profile.ffUid || ''),
      ffName:  String(profile.ffName || ''),
      country: String(profile.country || ''),
      state:   String(profile.state || ''),
      updatedAt: Date.now()
    };
    return Store.write(KEY.profiles, all);
  }

  /* Fill the live profile object from the saved copy (only empty fields). */
  function loadProfileInto(profile) {
    const me = sessionUser();
    if (!me || !profile) return;
    const saved = getProfile(me.key);
    ['ffUid', 'ffName', 'country', 'state'].forEach((f) => {
      if (!String(profile[f] || '').trim() && saved[f]) profile[f] = String(saved[f]);
    });
  }

  function displayName(key) {
    const ign = String(getProfile(key).ffName || '').trim();
    if (ign) return ign;
    const user = findUser(key);
    const nm = user && String(user.name || '').trim();
    return nm || key;
  }

  /* ───────────────────────────────
     SCORE  (automatic, from admin-approved results)
       base score   = kills x W.kill + tournaments x W.tournament + wins x W.win
       player score = base score + admin adjustment (never below 0)
       team score   = sum of its members' scores
  ─────────────────────────────── */
  function playerStats(key) {
    const out = { kills: 0, tournaments: 0, wins: 0 };
    const results = Store.read(KEY.results, []);
    if (!Array.isArray(results)) return out;
    results.forEach((r) => {
      if (!r || r.status !== 'approved' || normKey(r.username) !== key) return;
      out.tournaments += 1;
      out.kills += Math.max(0, Number(r.adminKills) || 0);
      if (Number(r.adminRank) === 1) out.wins += 1;
    });
    return out;
  }

  function getAdjustMap() {
    const a = Store.read(KEY.adjust, {});
    return isPlainObject(a) ? a : {};
  }

  function adjustPoints(key) {
    const e = getAdjustMap()[key];
    const n = e ? Number(e.points) : 0;
    return Number.isFinite(n) ? n : 0;
  }

  function playerBaseScore(key, settings) {
    const s = playerStats(key);
    const w = (settings || getSettings()).weights;
    return Math.round(s.kills * w.kill + s.tournaments * w.tournament + s.wins * w.win);
  }

  function playerScore(key, settings) {
    return Math.max(0, playerBaseScore(key, settings) + Math.round(adjustPoints(key)));
  }

  /* ───────────────────────────────
     TEAMS  (a Solo entry is simply a team of 1)
  ─────────────────────────────── */
  function readTeamsRaw() {
    const t = Store.read(KEY.teams, []);
    return Array.isArray(t) ? t : [];
  }

  function getTeams() {
    return readTeamsRaw().filter((t) => t && typeof t === 'object' && Array.isArray(t.members));
  }

  function activeTeams() {
    return getTeams().filter((t) => t.status === 'active');
  }

  function teamOf(key) {
    return activeTeams().find((t) => t.members.includes(key)) || null;
  }

  function cleanName(raw) {
    return String(raw == null ? '' : raw).replace(/\s+/g, ' ').trim();
  }

  function nameKey(name) {
    return String(name).toLowerCase().replace(/[\s_-]+/g, '');
  }

  /* Solo entries use the player's own name, so only Duo / Squad names have
     to be unique. */
  function validateName(raw, settings, ignoreTeamId) {
    const name = cleanName(raw);
    const len = Array.from(name).length;
    if (!name) return fail('Enter a team name.');
    if (len < settings.nameMin) return fail('Team name must be at least ' + settings.nameMin + ' characters.');
    if (len > settings.nameMax) return fail('Team name can be at most ' + settings.nameMax + ' characters.');
    if (!/^[\p{L}\p{N} _-]+$/u.test(name) || !/[\p{L}\p{N}]/u.test(name)) {
      return fail('Use only letters, numbers, spaces, _ and -.');
    }
    const key = nameKey(name);
    const taken = activeTeams().some((t) => t.mode !== 'solo' && t.id !== ignoreTeamId && nameKey(t.name) === key);
    if (taken) return fail('That team name is already taken.');
    return { ok: true, name };
  }

  function soloEntryName(key) {
    return Array.from(displayName(key)).slice(0, 30).join('') || key;
  }

  function newTeamId() {
    return 'TEAM-' + Date.now().toString(36).toUpperCase() + '-' + Math.random().toString(36).slice(2, 6).toUpperCase();
  }

  function createTeam(input) {
    const settings = getSettings();
    if (!settings.teamsEnabled) return fail('Teams are switched off right now.');

    const me = sessionUser();
    if (!me) return fail('Please log in first.');
    if (!ensureRegistered(me)) return fail('Could not save your player record. Please try again.');

    const user = findUser(me.key);
    if (user && user.status === 'banned') return fail('Your account is not allowed to create a team.');
    if (isBlocked(me.key)) return fail('You are not allowed to use teams. Please contact support.');
    if (teamOf(me.key)) return fail('You are already in a team.');

    const mode = input && MODES.includes(input.mode) ? input.mode : null;
    if (!mode) return fail('Choose Solo, Duo or Squad.');
    if (!settings.modes[mode]) return fail('This team type is not available right now.');

    let name;
    if (mode === 'solo') {
      name = soloEntryName(me.key);
    } else {
      const v = validateName(input.name, settings);
      if (!v.ok) return v;
      name = v.name;
    }

    const now = Date.now();
    const team = {
      id: newTeamId(),
      name,
      mode,
      size: settings.sizes[mode],
      leader: me.key,
      members: [me.key],
      status: 'active',
      createdAt: now,
      updatedAt: now
    };

    const list = readTeamsRaw();
    list.push(team);
    if (!Store.write(KEY.teams, list)) return fail('Could not save the team (device storage may be full).');

    announce('created', { teamId: team.id });
    return { ok: true, team };
  }

  /* The leader disbands their own team (player side). */
  function disbandTeam(teamId) {
    const me = sessionUser();
    if (!me) return fail('Please log in first.');

    const list = readTeamsRaw();
    const team = list.find((t) => t && t.id === teamId && t.status === 'active');
    if (!team) return fail('Team not found.');
    if (team.leader !== me.key) return fail('Only the team leader can disband the team.');

    const now = Date.now();
    team.status = 'disbanded';
    team.disbandedAt = now;
    team.disbandedBy = me.key;
    team.updatedAt = now;

    if (!Store.write(KEY.teams, list)) return fail('Could not save the change. Please try again.');
    announce('disbanded', { teamId });
    return { ok: true };
  }

  /* ───────────────────────────────
     ELIGIBILITY  (automatic: recalculated every time it is shown)
       A team is eligible when
         - it is full for its type (Solo 1 / Duo 2 / Squad 4 ...)
         - every member is a registered, non-banned, non-blocked player
         - every member has saved a Free Fire UID + in-game name
         - the team score is within the limit (only if the admin set one)
  ─────────────────────────────── */
  function evaluate(team, viewerKey) {
    const settings = getSettings();
    const members = team.members.map((key) => {
      const user = findUser(key);
      return {
        key,
        name: displayName(key),
        isLeader: key === team.leader,
        isYou: key === viewerKey,
        registered: !!user,
        banned: !!(user && user.status === 'banned'),
        blocked: isBlocked(key),
        profileOk: profileOk(key),
        score: playerScore(key, settings)
      };
    });

    const score = members.reduce((sum, m) => sum + m.score, 0);
    const size = Number(team.size) || settings.sizes[team.mode] || 0;
    const reasons = [];

    if (members.length < size) {
      reasons.push('Team is not full yet: ' + members.length + ' of ' + size + ' players.');
    }
    members.forEach((m) => {
      const who = m.isYou ? 'You' : m.name;
      const be = m.isYou ? ' are' : ' is';
      if (!m.registered) reasons.push(who + be + ' not a registered PLAYTA player.');
      else if (m.banned) reasons.push(who + be + ' banned from PLAYTA.');
      if (m.blocked) reasons.push(who + be + ' blocked from teams by the admin.');
      if (!m.profileOk) {
        reasons.push(m.isYou
          ? 'You have not saved your Free Fire UID and name yet (Profile tab).'
          : who + ' has not saved a Free Fire UID and name.');
      }
    });
    if (settings.maxTeamScore > 0 && score > settings.maxTeamScore) {
      reasons.push('Team score ' + score + ' is above the allowed limit of ' + settings.maxTeamScore + '.');
    }

    return { team, members, score, size, reasons, eligible: reasons.length === 0 };
  }

  /* ───────────────────────────────
     ADMIN FUNCTIONS  (called by admin/teams-admin.js, which asks for the
     admin password + a reason and writes the audit log before calling these)
  ─────────────────────────────── */
  function findActiveRaw(list, teamId) {
    return list.find((t) => t && t.id === teamId && t.status === 'active') || null;
  }

  function adminDisband(teamId, actor, reason) {
    const list = readTeamsRaw();
    const team = findActiveRaw(list, teamId);
    if (!team) return fail('Team not found or already disbanded.');
    const now = Date.now();
    team.status = 'disbanded';
    team.disbandedAt = now;
    team.disbandedBy = 'admin:' + String(actor || 'admin');
    team.disbandReason = String(reason || '');
    team.updatedAt = now;
    if (!Store.write(KEY.teams, list)) return fail('Could not save the change. Please try again.');
    announce('disbanded', { teamId });
    return { ok: true };
  }

  function adminRename(teamId, newName, actor) {
    const list = readTeamsRaw();
    const team = findActiveRaw(list, teamId);
    if (!team) return fail('Team not found or already disbanded.');
    if (team.mode === 'solo') return fail('A Solo entry uses the player\'s own name and cannot be renamed.');
    const v = validateName(newName, getSettings(), teamId);
    if (!v.ok) return v;
    team.name = v.name;
    team.renamedBy = 'admin:' + String(actor || 'admin');
    team.updatedAt = Date.now();
    if (!Store.write(KEY.teams, list)) return fail('Could not save the change. Please try again.');
    announce('renamed', { teamId });
    return { ok: true, name: v.name };
  }

  function adminRemoveMember(teamId, memberKey, actor) {
    const key = normKey(memberKey);
    const list = readTeamsRaw();
    const team = findActiveRaw(list, teamId);
    if (!team) return fail('Team not found or already disbanded.');
    if (key === team.leader) return fail('The leader cannot be removed. Disband the team instead.');
    const idx = team.members.indexOf(key);
    if (idx < 0) return fail('That player is not in this team.');
    team.members.splice(idx, 1);
    team.updatedAt = Date.now();
    team.lastChangeBy = 'admin:' + String(actor || 'admin');
    if (!Store.write(KEY.teams, list)) return fail('Could not save the change. Please try again.');
    announce('member-removed', { teamId, key });
    return { ok: true };
  }

  /* Adds (or removes, with a negative number) points on top of the player's
     automatic score. Every change is kept in a short history. */
  function setScoreAdjust(rawKey, delta, reason, actor) {
    const key = normKey(rawKey);
    if (!key || !findUser(key)) return fail('No registered player with that username.');
    const d = (delta === '' || delta === null || delta === undefined) ? NaN : Number(delta);
    if (!Number.isInteger(d) || d === 0 || Math.abs(d) > 100000) {
      return fail('Points must be a whole number (not 0) between -100000 and 100000.');
    }
    const why = String(reason || '').trim();
    if (!why) return fail('A reason is required.');

    const map = getAdjustMap();
    const entry = isPlainObject(map[key]) ? map[key] : { points: 0, history: [] };
    const total = Math.max(-100000, Math.min(100000, (Number(entry.points) || 0) + d));
    const history = Array.isArray(entry.history) ? entry.history : [];
    history.unshift({ points: d, reason: why, by: String(actor || 'admin'), at: Date.now() });
    map[key] = { points: total, history: history.slice(0, 20), updatedAt: Date.now() };
    if (!Store.write(KEY.adjust, map)) return fail('Could not save the change. Please try again.');
    announce('score', { key });
    return { ok: true, total };
  }

  function blockUser(rawKey, reason, actor) {
    const key = normKey(rawKey);
    if (!key || !findUser(key)) return fail('No registered player with that username.');
    if (isBlocked(key)) return fail('That player is already blocked.');
    const why = String(reason || '').trim();
    if (!why) return fail('A reason is required.');
    const map = getBlockedMap();
    map[key] = { reason: why, by: String(actor || 'admin'), at: Date.now() };
    if (!Store.write(KEY.blocked, map)) return fail('Could not save the change. Please try again.');
    announce('blocked', { key });
    return { ok: true };
  }

  function unblockUser(rawKey) {
    const key = normKey(rawKey);
    const map = getBlockedMap();
    if (!map[key]) return fail('That player is not blocked.');
    delete map[key];
    if (!Store.write(KEY.blocked, map)) return fail('Could not save the change. Please try again.');
    announce('unblocked', { key });
    return { ok: true };
  }

  /* ───────────────────────────────
     UI  (renders into #teamBoxBody inside the banner box)
  ─────────────────────────────── */
  const ui = { mode: 'squad', confirmDisband: false };

  function noticeHtml(msg) {
    return '<div class="team-empty"><div class="team-empty-sub">' + esc(msg) + '</div></div>';
  }

  function modeSizeText(settings, mode) {
    const n = settings.sizes[mode];
    return n + (n === 1 ? ' player' : ' players');
  }

  function createViewHtml(settings) {
    const enabled = MODES.filter((m) => settings.modes[m]);
    if (!enabled.length) return noticeHtml('No team type is available right now. Please check back later.');
    if (!enabled.includes(ui.mode)) ui.mode = enabled.includes('squad') ? 'squad' : enabled[0];
    const isSolo = ui.mode === 'solo';

    const buttons = enabled.map((m) =>
      '<button type="button" class="team-mode-btn' + (ui.mode === m ? ' is-on' : '') + '"' +
      ' data-mode="' + m + '" role="radio" aria-checked="' + (ui.mode === m ? 'true' : 'false') + '">' +
      '<span class="team-mode-name">' + esc(MODE_LABEL[m]) + '</span>' +
      '<span class="team-mode-size">' + modeSizeText(settings, m) + '</span></button>'
    ).join('');

    return '' +
      '<div class="team-empty">' +
        '<div class="team-empty-title">You are not in a team yet</div>' +
        '<div class="team-empty-sub">Play Solo, or create a Duo / Squad and invite registered PLAYTA players. Only people with a PLAYTA account can join your team.</div>' +
      '</div>' +
      '<div class="profile-label">Team type</div>' +
      '<div class="team-mode" role="radiogroup" aria-label="Team type" style="grid-template-columns:repeat(' + enabled.length + ',1fr)">' + buttons + '</div>' +
      '<div id="teamNameGroup" style="' + (isSolo ? 'display:none' : '') + '">' +
        '<label class="profile-label" for="teamNameInput">Team name</label>' +
        '<input class="profile-input" id="teamNameInput" type="text" maxlength="40" autocomplete="off" placeholder="e.g. Apex Squad">' +
        '<div class="team-hint">' + settings.nameMin + '-' + settings.nameMax + ' characters. Letters, numbers, space, _ and - only.</div>' +
      '</div>' +
      '<div class="team-hint" id="teamSoloNote" style="' + (isSolo ? '' : 'display:none') + '">You play alone. Your in-game name is used for this entry.</div>' +
      '<div class="field-err" id="teamCreateErr"></div>' +
      '<button type="button" class="modal-close-btn team-create-btn" data-action="create">' + (isSolo ? 'Register Solo Entry' : 'Create Team') + '</button>';
  }

  function teamViewHtml(ev, me) {
    const t = ev.team;
    const isSolo = t.mode === 'solo';
    const modeLabel = MODE_LABEL[t.mode] || 'Team';

    const rows = ev.members.map((m) =>
      '<div class="modal-player-row">' +
        '<div class="modal-player-avatar">' + esc(Array.from(m.name)[0] ? Array.from(m.name)[0].toUpperCase() : '?') + '</div>' +
        '<div class="modal-player-name">' + esc(m.name) + '</div>' +
        (m.isLeader && !isSolo ? '<span class="team-tag">LEADER</span>' : '') +
        '<span class="team-pscore">' + m.score + '</span>' +
      '</div>'
    );
    for (let i = ev.members.length; i < ev.size; i++) {
      rows.push(
        '<div class="modal-player-row team-slot-open">' +
          '<div class="modal-player-avatar team-avatar-empty"></div>' +
          '<div class="modal-player-name">Open slot</div>' +
        '</div>'
      );
    }

    const ok = ev.eligible;
    const reasons = ev.reasons.length
      ? '<ul class="team-reasons">' + ev.reasons.map((r) => '<li>' + esc(r) + '</li>').join('') + '</ul>'
      : '';

    let leaderTools = '';
    if (t.leader === me.key) {
      leaderTools = ui.confirmDisband
        ? '<div class="team-confirm">' +
            '<div class="team-confirm-text">' +
              (isSolo
                ? 'Remove your solo entry? You can create a Duo or Squad team afterwards.'
                : 'Disband <b>' + esc(t.name) + '</b>? This cannot be undone.') +
            '</div>' +
            '<div class="team-confirm-row">' +
              '<button type="button" class="team-danger-btn" data-action="disband-yes">' + (isSolo ? 'Yes, remove' : 'Yes, disband') + '</button>' +
              '<button type="button" class="team-ghost-btn" data-action="disband-no">Cancel</button>' +
            '</div>' +
          '</div>'
        : '<button type="button" class="team-danger-btn team-disband-ask" data-action="disband-ask">' + (isSolo ? 'Remove solo entry' : 'Disband team') + '</button>';
    }

    return '' +
      '<div class="team-head">' +
        '<div class="team-name">' + esc(t.name) + '</div>' +
        '<div class="team-meta">' + modeLabel + ' &middot; ' + ev.members.length + '/' + ev.size + (ev.size === 1 ? ' player' : ' players') + '</div>' +
      '</div>' +
      '<div class="modal-score">' +
        '<div class="modal-score-label">Current team score</div>' +
        '<div class="modal-score-value">' + ev.score + '</div>' +
      '</div>' +
      '<div class="modal-players">' + rows.join('') + '</div>' +
      '<div class="modal-status ' + (ok ? 'is-ok' : 'is-bad') + '">' +
        '<div class="modal-status-icon">' + (ok ? '&#10003;' : '&#10005;') + '</div>' +
        '<div class="modal-status-text">' + (ok ? 'ELIGIBLE' : 'NOT ELIGIBLE') + '</div>' +
        '<div class="modal-status-sub">' + (ok ? 'Team is eligible to join' : 'Fix the points below to become eligible') + '</div>' +
      '</div>' +
      reasons +
      leaderTools;
  }

  function setFormClass(on) {
    const modal = document.getElementById('eligibilityModal');
    if (modal) modal.classList.toggle('has-team-form', !!on);
  }

  function render() {
    const host = document.getElementById('teamBoxBody');
    if (!host) return;
    bindOnce(host);

    const settings = getSettings();
    const me = sessionUser();
    let html;
    let formOn = false;

    if (!me) {
      html = noticeHtml('Please log in to create or view your team.');
    } else if (!settings.teamsEnabled) {
      html = noticeHtml('Teams are switched off right now. Please check back later.');
    } else {
      const team = teamOf(me.key);
      if (team) {
        html = teamViewHtml(evaluate(team, me.key), me);
      } else {
        html = createViewHtml(settings);
        formOn = true;
      }
    }

    host.innerHTML = html;
    setFormClass(formOn);
  }

  function setMode(mode) {
    if (!MODES.includes(mode)) return;
    ui.mode = mode;
    document.querySelectorAll('#teamBoxBody .team-mode-btn').forEach((btn) => {
      const on = btn.getAttribute('data-mode') === mode;
      btn.classList.toggle('is-on', on);
      btn.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    const isSolo = mode === 'solo';
    const nameGroup = document.getElementById('teamNameGroup');
    const soloNote = document.getElementById('teamSoloNote');
    const createBtn = document.querySelector('#teamBoxBody .team-create-btn');
    const err = document.getElementById('teamCreateErr');
    if (nameGroup) nameGroup.style.display = isSolo ? 'none' : '';
    if (soloNote) soloNote.style.display = isSolo ? '' : 'none';
    if (createBtn) createBtn.textContent = isSolo ? 'Register Solo Entry' : 'Create Team';
    if (err) err.textContent = '';
  }

  function onCreate() {
    const input = document.getElementById('teamNameInput');
    const err = document.getElementById('teamCreateErr');
    const res = createTeam({ name: input ? input.value : '', mode: ui.mode });
    if (!res.ok) {
      if (err) err.textContent = res.error;
      return;
    }
    ui.confirmDisband = false;
    toast(res.team.mode === 'solo' ? 'Solo entry created' : 'Team created');
    render();
  }

  function onDisband() {
    const me = sessionUser();
    const team = me ? teamOf(me.key) : null;
    ui.confirmDisband = false;
    if (!team) { render(); return; }
    const wasSolo = team.mode === 'solo';
    const res = disbandTeam(team.id);
    toast(res.ok ? (wasSolo ? 'Solo entry removed' : 'Team disbanded') : res.error);
    render();
  }

  function onClick(e) {
    const target = e.target;
    if (!target || typeof target.closest !== 'function') return;

    const modeBtn = target.closest('[data-mode]');
    if (modeBtn) { setMode(modeBtn.getAttribute('data-mode')); return; }

    const act = target.closest('[data-action]');
    if (!act) return;
    const a = act.getAttribute('data-action');
    if (a === 'create') onCreate();
    else if (a === 'disband-ask') { ui.confirmDisband = true; render(); }
    else if (a === 'disband-no') { ui.confirmDisband = false; render(); }
    else if (a === 'disband-yes') onDisband();
  }

  function bindOnce(host) {
    if (host.dataset.teamsBound === '1') return;
    host.dataset.teamsBound = '1';
    host.addEventListener('click', onClick);
    host.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target && e.target.id === 'teamNameInput') {
        e.preventDefault();
        onCreate();
      }
    });
  }

  /* Called by app.js each time the banner box opens. */
  function open() {
    ui.confirmDisband = false;
    render();
  }

  /* ───────────────────────────────
     PUBLIC API
  ─────────────────────────────── */
  window.PlaytaTeams = {
    MODES, MODE_LABEL,
    /* player app */
    open, render,
    createTeam, disbandTeam,
    saveProfile, loadProfileInto,
    /* shared engine (app + admin) */
    getTeams, teamOf, evaluate,
    getSettings, validateSettings,
    playerStats, playerBaseScore, playerScore, adjustPoints,
    sessionUser, findUser, ensureRegistered, displayName,
    getProfile, profileOk, isBlocked, getBlockedMap, getAdjustMap,
    /* admin only */
    validateTeamName: (raw, ignoreTeamId) => validateName(raw, getSettings(), ignoreTeamId),
    saveSettings, adminDisband, adminRename, adminRemoveMember,
    setScoreAdjust, blockUser, unblockUser,
    Store, KEY
  };
}());
