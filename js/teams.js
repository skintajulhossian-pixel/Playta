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
     PlaytaTeams.openInbox()        when the bell button is tapped (Inbox: Received / Sent)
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
     playta_team_requests   team invites (Step 2): pending / accepted / declined / cancelled / expired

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
    requests: 'playta_team_requests',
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
    maxTeamScore: 0,                     /* 0 = no limit */
    requestExpiryHours: 24               /* invites expire after this many hours (1-168) */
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
      maxTeamScore: clampNum(o.maxTeamScore, DEFAULTS.maxTeamScore, 0, 10000000),
      requestExpiryHours: Math.round(clampNum(o.requestExpiryHours, DEFAULTS.requestExpiryHours, 1, 168))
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
      maxTeamScore: num(p.maxTeamScore, cur.maxTeamScore),
      requestExpiryHours: num(p.requestExpiryHours, cur.requestExpiryHours)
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
    if (!isInt(next.requestExpiryHours, 1, 168)) return fail('Invite expiry must be a whole number of hours from 1 to 168.');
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

    /* the player now has a team: invites sent to them earlier are void */
    const reqs = readRequestsRaw();
    if (cancelPendingWhere(reqs, (r) => r.to === me.key, 'player created own team')) Store.write(KEY.requests, reqs);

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
    cancelTeamInvites(teamId, 'team disbanded');
    announce('disbanded', { teamId });
    return { ok: true };
  }

  /* ───────────────────────────────
     INVITES  (Step 2)
     A Duo / Squad leader invites a registered player by username.
     The invited player answers in the Inbox (the bell button).
       status:  pending -> accepted | declined | cancelled | expired
     Saved in playta_team_requests. The expiry time is an admin setting
     (Admin -> Teams -> Settings -> "Invite expires after").
     NOTE: with localStorage an invite can only reach a player who uses the
     SAME phone / browser. Reaching other phones needs Firebase (Step 4).
  ─────────────────────────────── */
  function readRequestsRaw() {
    const r = Store.read(KEY.requests, []);
    return Array.isArray(r) ? r : [];
  }

  function getRequests() {
    return readRequestsRaw().filter((r) => r && typeof r === 'object' && r.type === 'invite' && typeof r.id === 'string');
  }

  function newRequestId() {
    return 'REQ-' + Date.now().toString(36).toUpperCase() + '-' + Math.random().toString(36).slice(2, 6).toUpperCase();
  }

  function resolveRequest(r, status, by, why) {
    const now = Date.now();
    r.status = status;
    r.resolvedAt = now;
    r.updatedAt = now;
    if (by) r.resolvedBy = String(by);
    if (why) r.resolveReason = String(why);
  }

  /* Cancels every pending request that matches `test`. Returns how many.
     The caller saves the list. */
  function cancelPendingWhere(list, test, why) {
    let n = 0;
    list.forEach((r) => {
      if (r && r.status === 'pending' && test(r)) {
        resolveRequest(r, 'cancelled', null, why);
        n += 1;
      }
    });
    return n;
  }

  function cancelTeamInvites(teamId, why) {
    const list = readRequestsRaw();
    const n = cancelPendingWhere(list, (r) => r.teamId === teamId, why);
    if (n) Store.write(KEY.requests, list);
    return n;
  }

  /* Pending invites past their time become "expired" (and stay in the list
     as history). Cheap to call: it only writes when something changed. */
  function sweepExpired() {
    const list = readRequestsRaw();
    const now = Date.now();
    let changed = false;
    list.forEach((r) => {
      if (r && r.status === 'pending' && Number(r.expiresAt) <= now) {
        resolveRequest(r, 'expired', null, 'not answered in time');
        changed = true;
      }
    });
    if (changed) Store.write(KEY.requests, list);
    return changed;
  }

  function pendingInvitesTo(key) {
    sweepExpired();
    return getRequests().filter((r) => r.status === 'pending' && r.to === key);
  }

  function pendingInvitesFor(teamId) {
    sweepExpired();
    return getRequests().filter((r) => r.status === 'pending' && r.teamId === teamId);
  }

  /* free slots = size - members - pending invites */
  function freeSlots(team) {
    const size = Number(team.size) || 0;
    return Math.max(0, size - team.members.length - pendingInvitesFor(team.id).length);
  }

  function inviteKey(raw) {
    return normKey(String(raw == null ? '' : raw).replace(/^\s*@/, ''));
  }

  /* Can this username be invited into `team` by `me`? Used for the live hint
     while typing AND again when the invite is really sent. */
  function checkInviteTarget(raw, team, me) {
    const key = inviteKey(raw);
    if (!key) return fail('Enter a username.');
    if (key === me.key) return fail('You cannot invite yourself.');
    const user = findUser(key);
    if (!user) return fail('No registered player with that username.');
    if (user.status === 'banned' || isBlocked(key)) return fail('@' + key + ' cannot be invited.');
    if (teamOf(key)) return fail('@' + key + ' is already in a team.');
    const dup = pendingInvitesFor(team.id).some((r) => r.to === key);
    if (dup) return fail('You already invited @' + key + '. Wait for the answer.');
    return { ok: true, key, user, name: displayName(key) };
  }

  /* Common checks for a logged-in player who wants to use teams. */
  function guardPlayer(me, settings) {
    if (!settings.teamsEnabled) return fail('Teams are switched off right now.');
    if (!me) return fail('Please log in first.');
    if (!ensureRegistered(me)) return fail('Could not save your player record. Please try again.');
    const user = findUser(me.key);
    if (user && user.status === 'banned') return fail('Your account is not allowed to use teams.');
    if (isBlocked(me.key)) return fail('You are not allowed to use teams. Please contact support.');
    return null;
  }

  function sendInvite(toRaw) {
    sweepExpired();
    const settings = getSettings();
    const me = sessionUser();
    const bad = guardPlayer(me, settings);
    if (bad) return bad;

    const team = teamOf(me.key);
    if (!team) return fail('Create a Duo or Squad team first.');
    if (team.mode === 'solo') return fail('A Solo entry cannot invite players.');
    if (team.leader !== me.key) return fail('Only the team leader can invite players.');
    if (!settings.modes[team.mode]) return fail('This team type is not available right now.');

    const target = checkInviteTarget(toRaw, team, me);
    if (!target.ok) return target;

    const size = Number(team.size) || 0;
    if (team.members.length >= size) return fail('Your team is already full.');
    if (freeSlots(team) < 1) return fail('Every open slot already has a pending invite. Cancel one first.');

    const now = Date.now();
    const req = {
      id: newRequestId(),
      type: 'invite',
      teamId: team.id,
      teamName: team.name,
      teamMode: team.mode,
      from: me.key,
      to: target.key,
      status: 'pending',
      createdAt: now,
      expiresAt: now + settings.requestExpiryHours * 3600000,
      updatedAt: now
    };
    const list = readRequestsRaw();
    list.push(req);
    if (!Store.write(KEY.requests, list)) return fail('Could not save the invite (device storage may be full).');

    announce('invite-sent', { teamId: team.id, to: target.key });
    return { ok: true, request: req };
  }

  /* The team leader cancels a pending invite. */
  function cancelInvite(id) {
    sweepExpired();
    const me = sessionUser();
    if (!me) return fail('Please log in first.');
    const list = readRequestsRaw();
    const r = list.find((x) => x && x.id === id && x.type === 'invite');
    if (!r) return fail('Invite not found.');
    if (r.status !== 'pending') return fail('This invite is no longer pending.');
    const team = activeTeams().find((t) => t.id === r.teamId);
    if (!team || team.leader !== me.key) return fail('Only the team leader can cancel this invite.');
    resolveRequest(r, 'cancelled', me.key, 'cancelled by the leader');
    if (!Store.write(KEY.requests, list)) return fail('Could not save the change. Please try again.');
    announce('invite-cancelled', { teamId: r.teamId });
    return { ok: true };
  }

  /* The invited player accepts (true) or declines (false). */
  function respondInvite(id, accept) {
    sweepExpired();
    const me = sessionUser();
    if (!me) return fail('Please log in first.');

    const reqs = readRequestsRaw();
    const r = reqs.find((x) => x && x.id === id && x.type === 'invite');
    if (!r) return fail('Invite not found.');
    if (r.to !== me.key) return fail('This invite is not for you.');
    if (r.status === 'expired') return fail('This invite has expired.');
    if (r.status !== 'pending') return fail('This invite is no longer available.');

    if (!accept) {
      resolveRequest(r, 'declined', me.key);
      if (!Store.write(KEY.requests, reqs)) return fail('Could not save the change. Please try again.');
      announce('invite-declined', { teamId: r.teamId });
      return { ok: true };
    }

    const settings = getSettings();
    const bad = guardPlayer(me, settings);
    if (bad) return bad;
    if (teamOf(me.key)) return fail('You are already in a team. Leave it first.');
    if (!profileOk(me.key)) return fail('Save your Free Fire UID and in-game name (Profile tab) before you accept.');

    const teams = readTeamsRaw();
    const team = findActiveRaw(teams, r.teamId);
    if (!team) {
      resolveRequest(r, 'cancelled', null, 'team no longer exists');
      Store.write(KEY.requests, reqs);
      return fail('This team no longer exists.');
    }
    const size = Number(team.size) || 0;
    if (team.members.length >= size) {
      resolveRequest(r, 'cancelled', null, 'team is full');
      Store.write(KEY.requests, reqs);
      return fail('This team is already full.');
    }

    const teamsBackup = JSON.stringify(teams);
    team.members.push(me.key);
    team.updatedAt = Date.now();
    resolveRequest(r, 'accepted', me.key);
    /* the player now has a team: their other pending invites are void */
    cancelPendingWhere(reqs, (x) => x !== r && x.to === me.key, 'player joined another team');
    /* a full team takes no more invites */
    if (team.members.length >= size) {
      cancelPendingWhere(reqs, (x) => x !== r && x.teamId === team.id, 'team is full');
    }

    if (!Store.write(KEY.teams, teams)) return fail('Could not save the change. Please try again.');
    if (!Store.write(KEY.requests, reqs)) {
      Store.write(KEY.teams, JSON.parse(teamsBackup));      /* undo, so nothing is half-saved */
      return fail('Could not save the change. Please try again.');
    }
    announce('member-joined', { teamId: team.id, key: me.key });
    return { ok: true, team };
  }

  /* ── members leaving / being removed / leadership ── */
  function leaveTeam(teamId) {
    const me = sessionUser();
    if (!me) return fail('Please log in first.');
    const list = readTeamsRaw();
    const team = findActiveRaw(list, teamId);
    if (!team) return fail('Team not found.');
    if (team.mode === 'solo') return fail('Use "Remove solo entry" for a Solo entry.');
    if (!team.members.includes(me.key)) return fail('You are not in this team.');
    if (team.leader === me.key) {
      return fail(team.members.length > 1
        ? 'Hand over the leadership to another player first, or disband the team.'
        : 'You are the only player. Disband the team instead.');
    }
    team.members = team.members.filter((k) => k !== me.key);
    team.updatedAt = Date.now();
    team.lastChangeBy = 'self:' + me.key;
    if (!Store.write(KEY.teams, list)) return fail('Could not save the change. Please try again.');
    announce('member-left', { teamId, key: me.key });
    return { ok: true };
  }

  function leaderGuard(teamId, memberKey) {
    const me = sessionUser();
    if (!me) return fail('Please log in first.');
    const list = readTeamsRaw();
    const team = findActiveRaw(list, teamId);
    if (!team) return fail('Team not found.');
    if (team.mode === 'solo') return fail('Not available for a Solo entry.');
    if (team.leader !== me.key) return fail('Only the team leader can do this.');
    const key = normKey(memberKey);
    if (key === me.key) return fail('Choose another player.');
    if (!team.members.includes(key)) return fail('That player is not in this team.');
    return { ok: true, me, list, team, key };
  }

  function removeMember(teamId, memberKey) {
    const g = leaderGuard(teamId, memberKey);
    if (!g.ok) return g;
    g.team.members = g.team.members.filter((k) => k !== g.key);
    g.team.updatedAt = Date.now();
    g.team.lastChangeBy = 'leader:' + g.me.key;
    if (!Store.write(KEY.teams, g.list)) return fail('Could not save the change. Please try again.');
    announce('member-removed', { teamId, key: g.key });
    return { ok: true };
  }

  function transferLeader(teamId, memberKey) {
    const g = leaderGuard(teamId, memberKey);
    if (!g.ok) return g;
    g.team.leader = g.key;
    g.team.updatedAt = Date.now();
    g.team.lastChangeBy = 'leader:' + g.me.key;
    if (!Store.write(KEY.teams, g.list)) return fail('Could not save the change. Please try again.');
    announce('leader-changed', { teamId, key: g.key });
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
    cancelTeamInvites(teamId, 'team disbanded');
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

  /* Admin: cancel one pending invite. */
  function adminCancelRequest(id, actor, reason) {
    sweepExpired();
    const list = readRequestsRaw();
    const r = list.find((x) => x && x.id === id && x.type === 'invite');
    if (!r) return fail('Invite not found.');
    if (r.status !== 'pending') return fail('Only pending invites can be cancelled.');
    resolveRequest(r, 'cancelled', 'admin:' + String(actor || 'admin'), String(reason || 'cancelled by admin'));
    if (!Store.write(KEY.requests, list)) return fail('Could not save the change. Please try again.');
    announce('invite-cancelled', { teamId: r.teamId });
    return { ok: true };
  }

  /* Admin: remove all finished invites (accepted / declined / cancelled /
     expired) from the list. Pending invites stay. */
  function adminClearFinished() {
    sweepExpired();
    const list = readRequestsRaw();
    const keep = list.filter((r) => r && r.status === 'pending');
    const removed = list.length - keep.length;
    if (!removed) return { ok: true, removed: 0 };
    if (!Store.write(KEY.requests, keep)) return fail('Could not save the change. Please try again.');
    announce('requests-cleared');
    return { ok: true, removed };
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
     UI  (renders into #teamBoxBody inside the banner box, plus the Inbox)
  ─────────────────────────────── */
  const ui = { mode: 'squad', confirm: null, sel: null, inboxTab: 'received' };

  function $id(id) { return document.getElementById(id); }

  function noticeHtml(msg) {
    return '<div class="team-empty"><div class="team-empty-sub">' + esc(msg) + '</div></div>';
  }

  function modeSizeText(settings, mode) {
    const n = settings.sizes[mode];
    return n + (n === 1 ? ' player' : ' players');
  }

  function timeLeft(ms) {
    const s = Math.max(0, Math.floor((Number(ms) - Date.now()) / 1000));
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    if (d > 0) return d + 'd ' + h + 'h';
    if (h > 0) return h + 'h ' + m + 'm';
    return Math.max(1, m) + 'm';
  }

  function confirmBox(text, yesAction, yesLabel) {
    return '<div class="team-confirm">' +
      '<div class="team-confirm-text">' + text + '</div>' +
      '<div class="team-confirm-row">' +
        '<button type="button" class="team-danger-btn" data-action="' + yesAction + '">' + esc(yesLabel) + '</button>' +
        '<button type="button" class="team-ghost-btn" data-action="cancel-ask">Cancel</button>' +
      '</div></div>';
  }

  function inviteBannerHtml(me) {
    const n = pendingInvitesTo(me.key).length;
    if (!n) return '';
    return '<div class="team-invite-banner"><span>You have ' + n + (n === 1 ? ' invite' : ' invites') + '</span>' +
      '<button type="button" class="team-link-btn" data-action="open-inbox">Open inbox</button></div>';
  }

  function createViewHtml(settings, me) {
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

    return inviteBannerHtml(me) +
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

  function inviteSectionHtml(team) {
    const size = Number(team.size) || 0;
    const pend = pendingInvitesFor(team.id);
    const free = freeSlots(team);
    let html = '<div class="team-section"><div class="profile-label">Invite a player</div>';

    if (team.members.length >= size) {
      html += '<div class="team-hint">Your team is full.</div>';
    } else if (free < 1) {
      html += '<div class="team-hint">Every open slot has a pending invite. Cancel one below to invite someone else.</div>';
    } else {
      html +=
        '<input class="profile-input" id="teamInviteInput" type="text" maxlength="40" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="Player username, e.g. arjun1000">' +
        '<div class="team-hint team-invite-hint" id="teamInviteHint"></div>' +
        '<div class="field-err" id="teamInviteErr"></div>' +
        '<button type="button" class="modal-close-btn team-create-btn" data-action="invite-send">Send Invite (' + free + ' free ' + (free === 1 ? 'slot' : 'slots') + ')</button>';
    }

    if (pend.length) {
      html += '<div class="profile-label team-pending-label">Pending invites (' + pend.length + ')</div><div class="team-pending">' +
        pend.map((r) =>
          '<div class="team-pending-row">' +
            '<div class="team-pending-who">' +
              '<div class="team-pending-name">' + esc(displayName(r.to)) + '</div>' +
              '<div class="team-pending-sub">@' + esc(r.to) + ' &middot; expires in ' + esc(timeLeft(r.expiresAt)) + '</div>' +
            '</div>' +
            '<button type="button" class="team-ghost-btn team-mini" data-action="invite-cancel" data-id="' + esc(r.id) + '">Cancel</button>' +
          '</div>'
        ).join('') + '</div>';
    }
    return html + '</div>';
  }

  function teamViewHtml(ev, me) {
    const t = ev.team;
    const isSolo = t.mode === 'solo';
    const isLeader = t.leader === me.key;
    const canManage = isLeader && !isSolo;
    const modeLabel = MODE_LABEL[t.mode] || 'Team';

    /* keep the little "selected player / confirm" state honest */
    if (ui.sel && !(canManage && t.members.includes(ui.sel) && ui.sel !== me.key)) {
      ui.sel = null;
      if (ui.confirm === 'remove' || ui.confirm === 'leader') ui.confirm = null;
    }
    if (ui.confirm === 'disband' && !isLeader) ui.confirm = null;
    if (ui.confirm === 'leave' && (isLeader || isSolo)) ui.confirm = null;

    const rows = ev.members.map((m) => {
      const pick = canManage && !m.isYou;
      return '<div class="modal-player-row' + (pick ? ' team-pick' : '') + (pick && ui.sel === m.key ? ' is-sel' : '') + '"' +
          (pick ? ' data-member="' + esc(m.key) + '" role="button" tabindex="0"' : '') + '>' +
        '<div class="modal-player-avatar">' + esc(Array.from(m.name)[0] ? Array.from(m.name)[0].toUpperCase() : '?') + '</div>' +
        '<div class="modal-player-name">' + esc(m.name) + '</div>' +
        (m.isLeader && !isSolo ? '<span class="team-tag">LEADER</span>' : '') +
        '<span class="team-pscore">' + m.score + '</span>' +
      '</div>';
    });
    for (let i = ev.members.length; i < ev.size; i++) {
      rows.push(
        '<div class="modal-player-row team-slot-open">' +
          '<div class="modal-player-avatar team-avatar-empty"></div>' +
          '<div class="modal-player-name">Open slot</div>' +
        '</div>'
      );
    }

    let panel = '';
    if (canManage && ui.sel) {
      const m = ev.members.find((x) => x.key === ui.sel);
      const nm = esc(m ? m.name : ui.sel);
      if (ui.confirm === 'remove') {
        panel = confirmBox('Remove <b>' + nm + '</b> from the team? You can invite them again later.', 'do-remove', 'Yes, remove');
      } else if (ui.confirm === 'leader') {
        panel = confirmBox('Make <b>' + nm + '</b> the new leader? You become a normal member.', 'do-leader', 'Yes, hand over');
      } else {
        panel = '<div class="team-panel">' +
          '<div class="team-panel-title">' + nm + ' <span>@' + esc(ui.sel) + '</span></div>' +
          '<div class="team-confirm-row">' +
            '<button type="button" class="team-ghost-btn" data-action="ask-leader">Make leader</button>' +
            '<button type="button" class="team-danger-btn" data-action="ask-remove">Remove</button>' +
          '</div></div>';
      }
    } else if (canManage && ev.members.length > 1) {
      panel = '<div class="team-hint team-pick-hint">Tap a player to hand over leadership or remove them.</div>';
    }

    const ok = ev.eligible;
    const reasons = ev.reasons.length
      ? '<ul class="team-reasons">' + ev.reasons.map((r) => '<li>' + esc(r) + '</li>').join('') + '</ul>'
      : '';

    let tools = '';
    if (isLeader) {
      tools = ui.confirm === 'disband'
        ? confirmBox(isSolo
            ? 'Remove your solo entry? You can create a Duo or Squad team afterwards.'
            : 'Disband <b>' + esc(t.name) + '</b>? Pending invites are cancelled. This cannot be undone.',
            'disband-yes', isSolo ? 'Yes, remove' : 'Yes, disband')
        : '<button type="button" class="team-danger-btn team-disband-ask" data-action="disband-ask">' + (isSolo ? 'Remove solo entry' : 'Disband team') + '</button>';
    } else {
      tools = ui.confirm === 'leave'
        ? confirmBox('Leave <b>' + esc(t.name) + '</b>? The leader can invite you again later.', 'leave-yes', 'Yes, leave')
        : '<button type="button" class="team-danger-btn team-disband-ask" data-action="leave-ask">Leave team</button>';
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
      panel +
      '<div class="modal-status ' + (ok ? 'is-ok' : 'is-bad') + '">' +
        '<div class="modal-status-icon">' + (ok ? '&#10003;' : '&#10005;') + '</div>' +
        '<div class="modal-status-text">' + (ok ? 'ELIGIBLE' : 'NOT ELIGIBLE') + '</div>' +
        '<div class="modal-status-sub">' + (ok ? 'Team is eligible to join' : 'Fix the points below to become eligible') + '</div>' +
      '</div>' +
      reasons +
      (canManage ? inviteSectionHtml(t) : '') +
      tools;
  }

  function setFormClass(on) {
    const modal = $id('eligibilityModal');
    if (modal) modal.classList.toggle('has-team-form', !!on);
  }

  /* Keep what the player has typed when the box is drawn again. */
  function captureInputs(host) {
    const out = [];
    ['teamNameInput', 'teamInviteInput'].forEach((id) => {
      const el = host.querySelector('#' + id);
      if (el) out.push({ id, value: el.value, focus: document.activeElement === el });
    });
    return out;
  }

  function restoreInputs(host, saved) {
    saved.forEach((s) => {
      const el = host.querySelector('#' + s.id);
      if (!el) return;
      el.value = s.value;
      if (s.focus) { try { el.focus(); } catch (e) { /* ignore */ } }
    });
    if (host.querySelector('#teamInviteInput')) onInviteInput();
  }

  function render() {
    const host = $id('teamBoxBody');
    if (!host) return;
    bindOnce(host);
    const keep = captureInputs(host);

    const settings = getSettings();
    const me = sessionUser();
    let html;

    if (!me) {
      html = noticeHtml('Please log in to create or view your team.');
    } else if (!settings.teamsEnabled) {
      html = noticeHtml('Teams are switched off right now. Please check back later.');
    } else {
      sweepExpired();
      const team = teamOf(me.key);
      html = team ? teamViewHtml(evaluate(team, me.key), me) : createViewHtml(settings, me);
    }

    host.innerHTML = html;
    restoreInputs(host, keep);
    setFormClass(!!host.querySelector('[data-action="create"], [data-action="invite-send"]'));
    refreshBadge();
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
    const nameGroup = $id('teamNameGroup');
    const soloNote = $id('teamSoloNote');
    const createBtn = document.querySelector('#teamBoxBody .team-create-btn');
    const err = $id('teamCreateErr');
    if (nameGroup) nameGroup.style.display = isSolo ? 'none' : '';
    if (soloNote) soloNote.style.display = isSolo ? '' : 'none';
    if (createBtn) createBtn.textContent = isSolo ? 'Register Solo Entry' : 'Create Team';
    if (err) err.textContent = '';
  }

  function onCreate() {
    const input = $id('teamNameInput');
    const err = $id('teamCreateErr');
    const res = createTeam({ name: input ? input.value : '', mode: ui.mode });
    if (!res.ok) {
      if (err) err.textContent = res.error;
      return;
    }
    ui.confirm = null; ui.sel = null;
    toast(res.team.mode === 'solo' ? 'Solo entry created' : 'Team created');
    render();
  }

  function myTeamNow() {
    const me = sessionUser();
    return me ? teamOf(me.key) : null;
  }

  function onDisband() {
    const team = myTeamNow();
    ui.confirm = null; ui.sel = null;
    if (!team) { render(); return; }
    const wasSolo = team.mode === 'solo';
    const res = disbandTeam(team.id);
    toast(res.ok ? (wasSolo ? 'Solo entry removed' : 'Team disbanded') : res.error);
    render();
  }

  function onLeave() {
    const team = myTeamNow();
    ui.confirm = null; ui.sel = null;
    if (!team) { render(); return; }
    const res = leaveTeam(team.id);
    toast(res.ok ? 'You left the team' : res.error);
    render();
  }

  function onRemoveSelected() {
    const team = myTeamNow();
    const key = ui.sel;
    ui.confirm = null; ui.sel = null;
    if (!team || !key) { render(); return; }
    const res = removeMember(team.id, key);
    toast(res.ok ? 'Player removed' : res.error);
    render();
  }

  function onLeaderSelected() {
    const team = myTeamNow();
    const key = ui.sel;
    ui.confirm = null; ui.sel = null;
    if (!team || !key) { render(); return; }
    const res = transferLeader(team.id, key);
    toast(res.ok ? 'Leadership handed over' : res.error);
    render();
  }

  /* live hint while the leader types a username */
  function onInviteInput() {
    const input = $id('teamInviteInput');
    const hint = $id('teamInviteHint');
    const err = $id('teamInviteErr');
    if (!input || !hint) return;
    if (err) err.textContent = '';
    hint.className = 'team-hint team-invite-hint';
    const v = input.value.trim();
    if (!v) { hint.textContent = ''; return; }
    const me = sessionUser();
    const team = me ? teamOf(me.key) : null;
    if (!team) { hint.textContent = ''; return; }
    const c = checkInviteTarget(v, team, me);
    if (c.ok) {
      hint.textContent = 'Found: ' + c.name + ' (@' + c.key + ')';
      hint.classList.add('is-ok');
    } else {
      hint.textContent = c.error;
      hint.classList.add('is-bad');
    }
  }

  function onSendInvite() {
    const input = $id('teamInviteInput');
    const err = $id('teamInviteErr');
    const res = sendInvite(input ? input.value : '');
    if (!res.ok) {
      if (err) err.textContent = res.error;
      return;
    }
    if (input) input.value = '';
    toast('Invite sent to @' + res.request.to);
    render();
  }

  function onCancelInvite(id) {
    const res = cancelInvite(id);
    toast(res.ok ? 'Invite cancelled' : res.error);
    render();
  }

  function onClick(e) {
    const target = e.target;
    if (!target || typeof target.closest !== 'function') return;

    const modeBtn = target.closest('[data-mode]');
    if (modeBtn) { setMode(modeBtn.getAttribute('data-mode')); return; }

    const act = target.closest('[data-action]');
    if (!act) {
      const row = target.closest('[data-member]');
      if (row) {
        const k = row.getAttribute('data-member');
        ui.sel = ui.sel === k ? null : k;
        ui.confirm = null;
        render();
      }
      return;
    }
    const a = act.getAttribute('data-action');
    if (a === 'create') onCreate();
    else if (a === 'disband-ask') { ui.confirm = 'disband'; render(); }
    else if (a === 'disband-yes') onDisband();
    else if (a === 'leave-ask') { ui.confirm = 'leave'; render(); }
    else if (a === 'leave-yes') onLeave();
    else if (a === 'ask-remove') { ui.confirm = 'remove'; render(); }
    else if (a === 'ask-leader') { ui.confirm = 'leader'; render(); }
    else if (a === 'do-remove') onRemoveSelected();
    else if (a === 'do-leader') onLeaderSelected();
    else if (a === 'cancel-ask' || a === 'disband-no') { ui.confirm = null; render(); }
    else if (a === 'invite-send') onSendInvite();
    else if (a === 'invite-cancel') onCancelInvite(act.getAttribute('data-id'));
    else if (a === 'open-inbox') openInbox('received');
  }

  function bindOnce(host) {
    if (host.dataset.teamsBound === '1') return;
    host.dataset.teamsBound = '1';
    host.addEventListener('click', onClick);
    host.addEventListener('input', (e) => {
      if (e.target && e.target.id === 'teamInviteInput') onInviteInput();
    });
    host.addEventListener('keydown', (e) => {
      const t = e.target;
      if (!t) return;
      if (e.key === 'Enter' && t.id === 'teamNameInput') { e.preventDefault(); onCreate(); }
      else if (e.key === 'Enter' && t.id === 'teamInviteInput') { e.preventDefault(); onSendInvite(); }
      else if ((e.key === 'Enter' || e.key === ' ') && t.getAttribute && t.getAttribute('data-member')) {
        e.preventDefault();
        const k = t.getAttribute('data-member');
        ui.sel = ui.sel === k ? null : k;
        ui.confirm = null;
        render();
      }
    });
  }

  /* Called by app.js each time the banner box opens. */
  function open() {
    ui.confirm = null;
    ui.sel = null;
    const host = $id('teamBoxBody');
    if (host) host.innerHTML = '';      /* fresh start: nothing typed last time comes back */
    render();
  }

  /* ───────────────────────────────
     INBOX  (the bell button)  Received / Sent
  ─────────────────────────────── */
  const STATUS_LABEL = { pending: 'Pending', accepted: 'Accepted', declined: 'Declined', cancelled: 'Cancelled', expired: 'Expired' };

  function ensureInbox() {
    let m = $id('inboxModal');
    if (m) return m;
    m = document.createElement('div');
    m.className = 'modal-overlay';
    m.id = 'inboxModal';
    m.innerHTML =
      '<div class="modal-box">' +
        '<button type="button" class="modal-close-x" id="inboxCloseX" aria-label="Close">&times;</button>' +
        '<h2 class="modal-title">Inbox</h2>' +
        '<div class="inbox-tabs" role="tablist">' +
          '<button type="button" class="inbox-tab is-on" data-inbox-tab="received" role="tab">Received <span class="inbox-tab-count" id="inboxRecvCount"></span></button>' +
          '<button type="button" class="inbox-tab" data-inbox-tab="sent" role="tab">Sent</button>' +
        '</div>' +
        '<div id="inboxBody"></div>' +
        '<div class="field-err" id="inboxErr"></div>' +
        '<button type="button" class="modal-close-btn" id="inboxCloseBtn">Close</button>' +
      '</div>';
    document.body.appendChild(m);

    m.addEventListener('click', (e) => {
      const t = e.target;
      if (t === m || (t.closest && (t.closest('#inboxCloseX') || t.closest('#inboxCloseBtn')))) { closeInbox(); return; }
      const tab = t.closest && t.closest('[data-inbox-tab]');
      if (tab) { ui.inboxTab = tab.getAttribute('data-inbox-tab'); setInboxErr(''); renderInbox(); return; }
      const act = t.closest && t.closest('[data-inbox-action]');
      if (act) onInboxAction(act.getAttribute('data-inbox-action'), act.getAttribute('data-id'));
    });
    return m;
  }

  function setInboxErr(msg) {
    const el = $id('inboxErr');
    if (el) el.textContent = msg || '';
  }

  function liveTeamName(r) {
    const t = activeTeams().find((x) => x.id === r.teamId);
    return t ? t.name : r.teamName;
  }

  function inboxItemHtml(r, kind, myTeam, me) {
    const pending = r.status === 'pending';
    const mode = MODE_LABEL[r.teamMode] || '';
    let sub;
    let actions = '';
    let title;

    if (kind === 'received') {
      title = esc(liveTeamName(r)) + (mode ? ' <span class="inbox-mode">' + esc(mode) + '</span>' : '');
      sub = 'Invited by ' + esc(displayName(r.from)) + ' (@' + esc(r.from) + ')';
      if (pending) {
        sub += ' &middot; expires in ' + esc(timeLeft(r.expiresAt));
        actions = '<div class="inbox-actions">' +
          '<button type="button" class="inbox-btn is-yes" data-inbox-action="accept" data-id="' + esc(r.id) + '">Accept</button>' +
          '<button type="button" class="inbox-btn is-no" data-inbox-action="decline" data-id="' + esc(r.id) + '">Decline</button>' +
        '</div>';
      }
    } else {
      title = esc(displayName(r.to)) + ' <span class="inbox-mode">@' + esc(r.to) + '</span>';
      sub = 'Team ' + esc(liveTeamName(r)) + (mode ? ' &middot; ' + esc(mode) : '');
      if (pending) {
        sub += ' &middot; expires in ' + esc(timeLeft(r.expiresAt));
        if (myTeam && myTeam.leader === me.key && myTeam.id === r.teamId) {
          actions = '<div class="inbox-actions is-one">' +
            '<button type="button" class="inbox-btn is-no" data-inbox-action="cancel" data-id="' + esc(r.id) + '">Cancel invite</button>' +
          '</div>';
        }
      }
    }

    return '<div class="inbox-item ' + (pending ? 'is-pending' : 'is-done') + '">' +
      '<div class="inbox-head"><div class="inbox-title">' + title + '</div>' +
        '<span class="inbox-status is-' + esc(r.status) + '">' + esc(STATUS_LABEL[r.status] || r.status) + '</span></div>' +
      '<div class="inbox-sub">' + sub + '</div>' + actions +
    '</div>';
  }

  function renderInbox() {
    const host = $id('inboxBody');
    if (!host) return;
    sweepExpired();
    const me = sessionUser();
    const tabs = document.querySelectorAll('#inboxModal [data-inbox-tab]');
    tabs.forEach((b) => b.classList.toggle('is-on', b.getAttribute('data-inbox-tab') === ui.inboxTab));

    if (!me) { host.innerHTML = noticeHtml('Please log in to see your inbox.'); return; }

    const all = getRequests().slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    const myTeam = teamOf(me.key);
    const received = all.filter((r) => r.to === me.key);
    const sent = all.filter((r) => r.from === me.key || (myTeam && myTeam.leader === me.key && r.teamId === myTeam.id));

    const cnt = $id('inboxRecvCount');
    const pendingN = received.filter((r) => r.status === 'pending').length;
    if (cnt) cnt.textContent = pendingN ? '(' + pendingN + ')' : '';

    const kind = ui.inboxTab === 'sent' ? 'sent' : 'received';
    const list = (kind === 'sent' ? sent : received);
    /* every pending one, then the newest finished ones */
    const ordered = list.filter((r) => r.status === 'pending')
      .concat(list.filter((r) => r.status !== 'pending').slice(0, 15));

    host.innerHTML = ordered.length
      ? ordered.map((r) => inboxItemHtml(r, kind, myTeam, me)).join('')
      : noticeHtml(kind === 'sent' ? 'You have not sent any invites.' : 'No new notifications.');
  }

  function onInboxAction(action, id) {
    let res;
    if (action === 'accept') {
      res = respondInvite(id, true);
      if (res.ok) toast('You joined ' + res.team.name);
    } else if (action === 'decline') {
      res = respondInvite(id, false);
      if (res.ok) toast('Invite declined');
    } else if (action === 'cancel') {
      res = cancelInvite(id);
      if (res.ok) toast('Invite cancelled');
    } else {
      return;
    }
    setInboxErr(res && !res.ok ? res.error : '');
    if (res && !res.ok) toast(res.error);
    renderInbox();
    refreshAll();
  }

  function openInbox(tab) {
    const m = ensureInbox();
    ui.inboxTab = tab === 'sent' ? 'sent' : 'received';
    setInboxErr('');
    renderInbox();
    m.classList.add('show');
  }

  function closeInbox() {
    const m = $id('inboxModal');
    if (m) m.classList.remove('show');
  }

  /* ───────────────────────────────
     BELL BADGE + AUTO REFRESH
     Count badge (#mailCount) on the bell = pending invites for the player.
     Refreshed on every teams change, on `storage` events (other tab) and
     every 30 seconds. The team box is NOT redrawn while someone is typing.
  ─────────────────────────────── */
  function ensureBadge() {
    const bell = $id('bellBtn');
    if (!bell) return null;
    let b = $id('mailCount');
    if (!b) {
      b = document.createElement('span');
      b.id = 'mailCount';
      b.className = 'mail-count';
      bell.appendChild(b);
    }
    return b;
  }

  function refreshBadge() {
    sweepExpired();
    const b = ensureBadge();
    if (!b) return 0;
    const bell = $id('bellBtn');
    const me = sessionUser();
    const n = me ? pendingInvitesTo(me.key).length : 0;
    b.textContent = n > 99 ? '99+' : String(n);
    b.classList.toggle('is-on', n > 0);
    bell.classList.toggle('has-mail', n > 0);
    bell.setAttribute('aria-label', n > 0 ? 'Notifications, ' + n + ' new' : 'Notifications');
    return n;
  }

  function isTyping() {
    const host = $id('teamBoxBody');
    if (!host) return false;
    const a = document.activeElement;
    if (a && host.contains(a) && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA')) return true;
    return Array.from(host.querySelectorAll('input, textarea')).some((i) => String(i.value || '').trim() !== '');
  }

  function refreshAll() {
    refreshBadge();
    const box = $id('eligibilityModal');
    if (box && box.classList.contains('show') && !isTyping()) render();
    const inbox = $id('inboxModal');
    if (inbox && inbox.classList.contains('show')) renderInbox();
  }

  function initWatchers() {
    refreshBadge();
    document.addEventListener('playta:teams-changed', () => refreshAll());
    window.addEventListener('storage', (e) => {
      if (!e.key || e.key.indexOf('playta_') === 0) refreshAll();
    });
    setInterval(refreshAll, 30000);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initWatchers);
  else initWatchers();

  /* ───────────────────────────────
     PUBLIC API
  ─────────────────────────────── */
  window.PlaytaTeams = {
    MODES, MODE_LABEL,
    /* player app */
    open, render, openInbox, closeInbox, refreshBadge,
    createTeam, disbandTeam,
    sendInvite, cancelInvite, respondInvite, checkInviteTarget,
    leaveTeam, removeMember, transferLeader,
    saveProfile, loadProfileInto,
    /* shared engine (app + admin) */
    getTeams, teamOf, evaluate,
    getRequests, sweepExpired, pendingInvitesTo, pendingInvitesFor, freeSlots,
    getSettings, validateSettings,
    playerStats, playerBaseScore, playerScore, adjustPoints,
    sessionUser, findUser, ensureRegistered, displayName,
    getProfile, profileOk, isBlocked, getBlockedMap, getAdjustMap,
    /* admin only */
    validateTeamName: (raw, ignoreTeamId) => validateName(raw, getSettings(), ignoreTeamId),
    saveSettings, adminDisband, adminRename, adminRemoveMember,
    adminCancelRequest, adminClearFinished,
    setScoreAdjust, blockUser, unblockUser,
    Store, KEY
  };
}());
