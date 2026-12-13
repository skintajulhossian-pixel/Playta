/* ═══════════════════════════════════════════════════════════
   PLAYTA Admin — Teams
   admin/teams-admin.js

   Fills the "Teams" section of admin/index.html. Needs, in this order:
     admin.js            (gives window.PlaytaAdmin: password dialog, audit log, toast)
     ../js/teams.js      (the shared engine: window.PlaytaTeams)
     teams-admin.js      (this file)

   Four tabs:
     Teams     all Solo / Duo / Squad teams, details, rename, remove member, disband
     Settings  team types and sizes, name length, score weights, score limit, on/off
     Players   look up a player, change their score, block / unblock from teams
     Requests  team invites: list, cancel a pending one, clear finished ones

   Every change that matters asks for the admin password AND a written
   reason, then writes a line in the audit log (Settings -> Audit Logs).
   Nothing here is hidden: the same data is also what players see.

   NOTE: data lives in this browser's localStorage, like the rest of the
   admin panel today. Real protection arrives with Firebase.
═══════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  var T = window.PlaytaTeams;
  var A = window.PlaytaAdmin;
  var root = document.getElementById('section-teams');

  if (!T || !A || !root) {
    if (window.console) console.warn('[Teams admin] needs admin.js, ../js/teams.js and the Teams section in index.html.');
    return;
  }

  var state = { search: '', mode: 'all', status: 'active', player: '', reqSearch: '', reqStatus: 'all' };

  var ICON_EYE   = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
  var ICON_BAN   = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="4.9" y1="4.9" x2="19.1" y2="19.1"/></svg>';
  var ICON_CLOSE = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';

  /* ───────────────────────────────
     SMALL HELPERS
  ─────────────────────────────── */
  function $(id) { return document.getElementById(id); }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function setText(id, v) { var el = $(id); if (el) el.textContent = String(v); }

  function fmtDate(ms) {
    if (!ms) return '—';
    return new Date(ms).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  function actor() { var s = A.session() || {}; return s.email || 'admin'; }
  function toast(msg, type) { A.toast(msg, type || 'success'); }
  function audit(action, details) { A.audit(action, details, true); }

  /* Password + written reason, then run fn(reason). */
  function risky(message, fn) { A.confirmDanger(message, fn, { askReason: true }); }

  function showErr(id, msg) { var el = $(id); if (el) { el.textContent = msg; el.classList.remove('hidden'); } }
  function hideErr(id) { var el = $(id); if (el) el.classList.add('hidden'); }

  function modeBadge(mode) {
    var cls = mode === 'solo' ? 'badge-solo' : mode === 'duo' ? 'badge-duo' : 'badge-squad';
    return '<span class="badge ' + cls + '">' + esc(T.MODE_LABEL[mode] || mode) + '</span>';
  }

  function findTeam(id) {
    return T.getTeams().filter(function (t) { return t.id === id; })[0] || null;
  }

  function signed(n) { return (n > 0 ? '+' : '') + n; }

  /* ───────────────────────────────
     STAT CARDS
  ─────────────────────────────── */
  function renderStats() {
    var active = T.getTeams().filter(function (t) { return t.status === 'active'; });
    var eligible = 0;
    active.forEach(function (t) { if (T.evaluate(t).eligible) eligible++; });
    setText('tmActive', active.length);
    setText('tmEligible', eligible);
    setText('tmNotEligible', active.length - eligible);
    setText('tmBlockedCount', Object.keys(T.getBlockedMap()).length);
  }

  /* ───────────────────────────────
     TEAMS TAB
  ─────────────────────────────── */
  function memberSearchText(team) {
    return team.members.map(function (k) { return k + ' ' + T.displayName(k); }).join(' ').toLowerCase();
  }

  function teamRowHtml(t) {
    var active = t.status === 'active';
    var ev = active ? T.evaluate(t) : null;
    var size = Number(t.size) || T.getSettings().sizes[t.mode] || 0;
    var status = !active
      ? '<span class="badge badge-paid">Disbanded</span>'
      : ev.eligible
        ? '<span class="badge badge-active">Eligible</span>'
        : '<span class="badge badge-banned" title="' + esc(ev.reasons[0] || '') + '">Not eligible</span>';

    return '<tr>' +
      '<td><div class="tm-name">' + esc(t.name) + '</div><div class="tm-sub">' + esc(t.id) + '</div></td>' +
      '<td>' + modeBadge(t.mode) + '</td>' +
      '<td>@' + esc(t.leader) + '</td>' +
      '<td>' + t.members.length + '/' + size + '</td>' +
      '<td>' + (ev ? ev.score : '—') + '</td>' +
      '<td>' + status + '</td>' +
      '<td><div class="action-btns">' +
        '<button class="action-btn" data-tm-action="view" data-id="' + esc(t.id) + '" title="View">' + ICON_EYE + '</button>' +
        (active ? '<button class="action-btn danger" data-tm-action="disband" data-id="' + esc(t.id) + '" title="Disband">' + ICON_BAN + '</button>' : '') +
      '</div></td>' +
    '</tr>';
  }

  function renderTeamsTable() {
    var tbody = $('tmTeamsBody');
    if (!tbody) return;
    var q = state.search.trim().toLowerCase();

    var list = T.getTeams().slice()
      .sort(function (a, b) { return (b.createdAt || 0) - (a.createdAt || 0); })
      .filter(function (t) {
        if (state.status !== 'all' && t.status !== state.status) return false;
        if (state.mode !== 'all' && t.mode !== state.mode) return false;
        if (!q) return true;
        return String(t.name).toLowerCase().indexOf(q) >= 0 ||
               String(t.id).toLowerCase().indexOf(q) >= 0 ||
               memberSearchText(t).indexOf(q) >= 0;
      });

    setText('tmCountBadge', list.length + (list.length === 1 ? ' team' : ' teams'));
    var empty = $('tmNoTeams');
    if (!list.length) {
      tbody.innerHTML = '';
      if (empty) empty.classList.remove('hidden');
      return;
    }
    if (empty) empty.classList.add('hidden');
    tbody.innerHTML = list.map(teamRowHtml).join('');
  }

  /* ── team detail window ── */
  function closeTeamModal() {
    var m = $('teamAdminModal');
    if (m) m.remove();
  }

  function openTeamModal(id) {
    closeTeamModal();
    var team = findTeam(id);
    if (!team) return;

    var active = team.status === 'active';
    var isSolo = team.mode === 'solo';
    var ev = T.evaluate(team);

    var memberRows = ev.members.map(function (m) {
      var flags = [];
      if (m.isLeader && !isSolo) flags.push('<span class="tm-flag good">LEADER</span>');
      if (!m.registered) flags.push('<span class="tm-flag bad">NOT REGISTERED</span>');
      if (m.banned)      flags.push('<span class="tm-flag bad">BANNED</span>');
      if (m.blocked)     flags.push('<span class="tm-flag bad">BLOCKED</span>');
      flags.push(m.profileOk ? '<span class="tm-flag good">UID SAVED</span>' : '<span class="tm-flag bad">NO UID</span>');
      return '<div class="tm-memrow">' +
        '<div><div class="tm-name">' + esc(m.name) + '</div><div class="tm-sub">@' + esc(m.key) + '</div>' +
          '<div class="tm-flags">' + flags.join('') + '</div></div>' +
        '<div style="display:flex;align-items:center;gap:10px"><b>' + m.score + '</b>' +
          (active && !m.isLeader
            ? '<button class="action-btn danger" data-tm-action="remove" data-id="' + esc(team.id) + '" data-key="' + esc(m.key) + '" title="Remove from team">' + ICON_BAN + '</button>'
            : '') +
        '</div></div>';
    }).join('');

    var eligibility = !active
      ? '<span class="badge badge-paid">Disbanded</span>'
      : ev.eligible ? '<span class="badge badge-active">Eligible</span>' : '<span class="badge badge-banned">Not eligible</span>';

    var reasons = active && ev.reasons.length
      ? '<ul class="tm-reasons">' + ev.reasons.map(function (r) { return '<li>' + esc(r) + '</li>'; }).join('') + '</ul>'
      : '';

    var disbandInfo = !active
      ? '<div class="tm-kv"><span>Disbanded</span><span>' + esc(fmtDate(team.disbandedAt)) + '</span></div>' +
        '<div class="tm-kv"><span>Disbanded by</span><span>' + esc(team.disbandedBy || '—') + '</span></div>' +
        (team.disbandReason ? '<div class="tm-kv"><span>Reason</span><span style="text-align:right">' + esc(team.disbandReason) + '</span></div>' : '')
      : '';

    var rename = active && !isSolo
      ? '<div class="mf-group full" style="margin-top:14px"><label>Rename team</label>' +
          '<div class="tm-inline"><input type="text" class="mf-input" id="tmRenameInput" maxlength="40" value="' + esc(team.name) + '">' +
          '<button class="btn-primary-sm" data-tm-action="rename" data-id="' + esc(team.id) + '">Rename</button></div>' +
          '<div id="tmRenameErr" class="login-error hidden" style="margin:8px 0 0"></div></div>'
      : '';

    var size = Number(team.size) || ev.size;
    var html =
      '<div id="teamAdminModal" class="modal-overlay">' +
        '<div class="modal-card" style="max-width:520px">' +
          '<div class="modal-header"><h3>' + esc(team.name) + '</h3>' +
            '<button class="modal-close" data-tm-action="close">' + ICON_CLOSE + '</button></div>' +
          '<div class="modal-body">' +
            '<div class="tm-kv"><span>Type</span><span>' + modeBadge(team.mode) + '</span></div>' +
            '<div class="tm-kv"><span>Team ID</span><span class="tm-sub">' + esc(team.id) + '</span></div>' +
            '<div class="tm-kv"><span>Created</span><span>' + esc(fmtDate(team.createdAt)) + '</span></div>' +
            '<div class="tm-kv"><span>Team score</span><span><b>' + ev.score + '</b></span></div>' +
            '<div class="tm-kv"><span>Eligibility</span><span>' + eligibility + '</span></div>' +
            disbandInfo + reasons +
            '<div class="tm-name" style="margin:16px 0 4px">Players (' + team.members.length + '/' + size + ')</div>' +
            memberRows + rename +
          '</div>' +
          '<div class="modal-footer">' +
            '<button class="btn-cancel" data-tm-action="close">Close</button>' +
            (active ? '<button class="btn-primary-sm" data-tm-action="disband" data-id="' + esc(team.id) + '" style="background:var(--red);box-shadow:0 0 15px rgba(255,76,76,0.3)">Disband team</button>' : '') +
          '</div>' +
        '</div>' +
      '</div>';

    var holder = document.createElement('div');
    holder.innerHTML = html;
    document.body.appendChild(holder.firstElementChild);
  }

  /* ── team actions (password + reason, then audit) ── */
  function doDisband(id) {
    var team = findTeam(id);
    if (!team || team.status !== 'active') { toast('Team not found or already disbanded', 'error'); renderAll(); return; }
    risky('Disband "' + team.name + '" (' + T.MODE_LABEL[team.mode] + ')? Its players become free to create or join another team.', function (reason) {
      var r = T.adminDisband(id, actor(), reason);
      if (!r.ok) { toast(r.error, 'error'); return; }
      audit('TEAM_DISBANDED', 'Team "' + team.name + '" (' + id + ') disbanded. Reason: ' + reason);
      toast('Team disbanded');
      closeTeamModal();
      renderAll();
    });
  }

  function doRemove(id, key) {
    var team = findTeam(id);
    if (!team) return;
    risky('Remove @' + key + ' from "' + team.name + '"? The team may become not eligible.', function (reason) {
      var r = T.adminRemoveMember(id, key, actor());
      if (!r.ok) { toast(r.error, 'error'); return; }
      audit('TEAM_MEMBER_REMOVED', '@' + key + ' removed from "' + team.name + '" (' + id + '). Reason: ' + reason);
      toast('Player removed');
      openTeamModal(id);
      renderAll();
    });
  }

  function doRename(id) {
    var team = findTeam(id);
    var input = $('tmRenameInput');
    if (!team || !input) return;
    hideErr('tmRenameErr');
    var v = T.validateTeamName(input.value, id);
    if (!v.ok) { showErr('tmRenameErr', v.error); return; }
    if (v.name === team.name) { showErr('tmRenameErr', 'That is already the team name.'); return; }
    risky('Rename "' + team.name + '" to "' + v.name + '"?', function (reason) {
      var r = T.adminRename(id, input.value, actor());
      if (!r.ok) { toast(r.error, 'error'); return; }
      audit('TEAM_RENAMED', 'Team "' + team.name + '" (' + id + ') renamed to "' + r.name + '". Reason: ' + reason);
      toast('Team renamed');
      openTeamModal(id);
      renderAll();
    });
  }

  /* ───────────────────────────────
     SETTINGS TAB
  ─────────────────────────────── */
  function fillSettings() {
    var s = T.getSettings();
    var set = function (id, key, val) { var el = $(id); if (el) el[key] = val; };
    set('tmsEnabled', 'checked', s.teamsEnabled);
    set('tmsModeSolo', 'checked', s.modes.solo);
    set('tmsModeDuo', 'checked', s.modes.duo);
    set('tmsModeSquad', 'checked', s.modes.squad);
    set('tmsSizeDuo', 'value', s.sizes.duo);
    set('tmsSizeSquad', 'value', s.sizes.squad);
    set('tmsNameMin', 'value', s.nameMin);
    set('tmsNameMax', 'value', s.nameMax);
    set('tmsWKill', 'value', s.weights.kill);
    set('tmsWTournament', 'value', s.weights.tournament);
    set('tmsWWin', 'value', s.weights.win);
    set('tmsMaxScore', 'value', s.maxTeamScore);
    set('tmsExpiry', 'value', s.requestExpiryHours);
    hideErr('tmsError');
  }

  function readSettingsForm() {
    var v = function (id) { var el = $(id); return el ? el.value : ''; };
    var c = function (id) { var el = $(id); return !!(el && el.checked); };
    return {
      teamsEnabled: c('tmsEnabled'),
      modes: { solo: c('tmsModeSolo'), duo: c('tmsModeDuo'), squad: c('tmsModeSquad') },
      sizes: { duo: v('tmsSizeDuo'), squad: v('tmsSizeSquad') },
      nameMin: v('tmsNameMin'),
      nameMax: v('tmsNameMax'),
      weights: { kill: v('tmsWKill'), tournament: v('tmsWTournament'), win: v('tmsWWin') },
      maxTeamScore: v('tmsMaxScore'),
      requestExpiryHours: v('tmsExpiry')
    };
  }

  /* Plain-words list of what changed, used for the confirm text and audit log. */
  function describeChanges(before, after) {
    var onOff = function (b) { return b ? 'on' : 'off'; };
    var rows = [
      ['Teams feature', onOff(before.teamsEnabled), onOff(after.teamsEnabled)],
      ['Solo', onOff(before.modes.solo), onOff(after.modes.solo)],
      ['Duo', onOff(before.modes.duo), onOff(after.modes.duo)],
      ['Squad', onOff(before.modes.squad), onOff(after.modes.squad)],
      ['Duo size', before.sizes.duo, after.sizes.duo],
      ['Squad size', before.sizes.squad, after.sizes.squad],
      ['Shortest name', before.nameMin, after.nameMin],
      ['Longest name', before.nameMax, after.nameMax],
      ['Points per kill', before.weights.kill, after.weights.kill],
      ['Points per tournament', before.weights.tournament, after.weights.tournament],
      ['Points per win', before.weights.win, after.weights.win],
      ['Max team score', before.maxTeamScore, after.maxTeamScore],
      ['Invite expiry (hours)', before.requestExpiryHours, after.requestExpiryHours]
    ];
    return rows.filter(function (r) { return String(r[1]) !== String(r[2]); })
               .map(function (r) { return r[0] + ' ' + r[1] + ' -> ' + r[2]; });
  }

  function doSaveSettings() {
    var patch = readSettingsForm();
    var v = T.validateSettings(patch);
    if (!v.ok) { showErr('tmsError', v.error); return; }
    hideErr('tmsError');

    var changes = describeChanges(T.getSettings(), v.settings);
    if (!changes.length) { toast('Nothing changed', 'error'); return; }

    risky('Save these team settings for all players? ' + changes.join('; ') + '.', function (reason) {
      var r = T.saveSettings(patch);
      if (!r.ok) { showErr('tmsError', r.error); return; }
      audit('TEAM_SETTINGS_CHANGED', changes.join('; ') + '. Reason: ' + reason);
      toast('Team settings saved');
      fillSettings();
      renderAll();
    });
  }

  /* ───────────────────────────────
     PLAYERS TAB
  ─────────────────────────────── */
  function renderPlayerCard() {
    var box = $('tmPlayerCard');
    if (!box) return;
    var key = state.player;
    if (!key) { box.innerHTML = ''; return; }

    var user = T.findUser(key);
    if (!user) {
      box.innerHTML = '<p class="tm-note" style="margin-top:12px">No registered player with that username.</p>';
      return;
    }

    var settings = T.getSettings();
    var stats = T.playerStats(key);
    var base = T.playerBaseScore(key, settings);
    var adj = T.adjustPoints(key);
    var finalScore = T.playerScore(key, settings);
    var team = T.teamOf(key);
    var blocked = T.getBlockedMap()[key];
    var prof = T.getProfile(key);
    var history = (T.getAdjustMap()[key] || {}).history || [];

    var badges = [];
    if (user.status === 'banned') badges.push('<span class="badge badge-banned">Banned</span>');
    if (blocked) badges.push('<span class="badge badge-banned">Blocked from teams</span>');
    if (!badges.length) badges.push('<span class="badge badge-active">Active</span>');

    var historyHtml = history.length
      ? '<ul class="tm-history">' + history.slice(0, 5).map(function (h) {
          return '<li>' + esc(signed(h.points)) + ' &mdash; ' + esc(h.reason) + ' <span class="tm-sub">(' + esc(h.by) + ', ' + esc(fmtDate(h.at)) + ')</span></li>';
        }).join('') + '</ul>'
      : '';

    box.innerHTML =
      '<div style="margin-top:16px;padding-top:14px;border-top:1px solid var(--border)">' +
        '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px">' +
          '<div><div class="tm-name">' + esc(user.name || key) + '</div><div class="tm-sub">@' + esc(key) + '</div></div>' +
          '<div>' + badges.join(' ') + '</div>' +
        '</div>' +
        '<div class="tm-statgrid">' +
          '<div class="tm-stat"><b>' + stats.kills + '</b><span>Kills</span></div>' +
          '<div class="tm-stat"><b>' + stats.tournaments + '</b><span>Tournaments</span></div>' +
          '<div class="tm-stat"><b>' + stats.wins + '</b><span>Wins</span></div>' +
          '<div class="tm-stat"><b>' + base + '</b><span>Auto score</span></div>' +
          '<div class="tm-stat"><b>' + esc(signed(adj)) + '</b><span>Admin change</span></div>' +
          '<div class="tm-stat"><b>' + finalScore + '</b><span>Final score</span></div>' +
        '</div>' +
        '<div class="tm-kv"><span>Free Fire UID</span><span>' + esc(prof.ffUid || 'not saved') + '</span></div>' +
        '<div class="tm-kv"><span>In-game name</span><span>' + esc(prof.ffName || 'not saved') + '</span></div>' +
        '<div class="tm-kv"><span>Team</span><span>' + (team ? esc(team.name) + ' (' + esc(T.MODE_LABEL[team.mode] || '') + ')' : 'No team') + '</span></div>' +
        (blocked ? '<div class="tm-kv"><span>Blocked because</span><span style="text-align:right">' + esc(blocked.reason) + '</span></div>' : '') +
        '<div class="mf-group full" style="margin-top:14px"><label>Change score (points to add or remove)</label>' +
          '<div class="tm-inline"><input type="number" step="1" class="mf-input" id="tmAdjPoints" placeholder="+20 or -10">' +
          '<button class="btn-primary-sm" data-tm-action="adjust" data-key="' + esc(key) + '">Apply</button></div>' +
          historyHtml +
        '</div>' +
        '<div id="tmPlayerErr" class="login-error hidden"></div>' +
        '<div class="tm-actions">' +
          (blocked
            ? '<button class="btn-export" data-tm-action="unblock" data-key="' + esc(key) + '">Unblock from teams</button>'
            : '<button class="btn-primary-sm" data-tm-action="block" data-key="' + esc(key) + '" style="background:var(--red);box-shadow:0 0 15px rgba(255,76,76,0.3)">Block from teams</button>') +
        '</div>' +
      '</div>';
  }

  function renderBlockedTable() {
    var map = T.getBlockedMap();
    var keys = Object.keys(map).sort();
    setText('tmBlockedBadge', keys.length);
    var tbody = $('tmBlockedBody');
    var empty = $('tmNoBlocked');
    if (!tbody) return;
    if (!keys.length) { tbody.innerHTML = ''; if (empty) empty.classList.remove('hidden'); return; }
    if (empty) empty.classList.add('hidden');
    tbody.innerHTML = keys.map(function (k) {
      var b = map[k] || {};
      return '<tr>' +
        '<td><div class="tm-name">' + esc(T.displayName(k)) + '</div><div class="tm-sub">@' + esc(k) + '</div></td>' +
        '<td>' + esc(b.reason || '') + '</td>' +
        '<td>' + esc(b.by || '') + '</td>' +
        '<td>' + esc(fmtDate(b.at)) + '</td>' +
        '<td><button class="btn-export" data-tm-action="unblock" data-key="' + esc(k) + '">Unblock</button></td>' +
      '</tr>';
    }).join('');
  }

  function renderAdjustTable() {
    var map = T.getAdjustMap();
    var keys = Object.keys(map).sort(function (a, b) { return ((map[b] || {}).updatedAt || 0) - ((map[a] || {}).updatedAt || 0); });
    setText('tmAdjustBadge', keys.length);
    var tbody = $('tmAdjustBody');
    var empty = $('tmNoAdjust');
    if (!tbody) return;
    if (!keys.length) { tbody.innerHTML = ''; if (empty) empty.classList.remove('hidden'); return; }
    if (empty) empty.classList.add('hidden');
    tbody.innerHTML = keys.map(function (k) {
      var e = map[k] || {};
      var last = (Array.isArray(e.history) && e.history[0]) || {};
      return '<tr>' +
        '<td><button class="btn-export" data-tm-action="lookup-player" data-key="' + esc(k) + '">@' + esc(k) + '</button></td>' +
        '<td><b>' + esc(signed(Number(e.points) || 0)) + '</b></td>' +
        '<td>' + esc(last.reason || '') + '</td>' +
        '<td>' + esc(last.by || '') + '</td>' +
        '<td>' + esc(fmtDate(e.updatedAt)) + '</td>' +
      '</tr>';
    }).join('');
  }

  function lookupPlayer(raw) {
    state.player = String(raw || '').trim().toLowerCase();
    var input = $('tmPlayerSearch');
    if (input && input.value.trim().toLowerCase() !== state.player) input.value = state.player;
    renderPlayerCard();
  }

  function doAdjust(key) {
    var input = $('tmAdjPoints');
    var raw = input ? input.value.trim() : '';
    var pts = raw === '' ? NaN : Number(raw);
    hideErr('tmPlayerErr');
    if (!Number.isInteger(pts) || pts === 0 || Math.abs(pts) > 100000) {
      showErr('tmPlayerErr', 'Enter a whole number such as 20 or -10 (not 0).');
      return;
    }
    risky('Change the score of @' + key + ' by ' + signed(pts) + ' points?', function (reason) {
      var r = T.setScoreAdjust(key, pts, reason, actor());
      if (!r.ok) { toast(r.error, 'error'); return; }
      audit('TEAM_SCORE_ADJUSTED', '@' + key + ': ' + signed(pts) + ' points (admin change now ' + signed(r.total) + '). Reason: ' + reason);
      toast('Score updated');
      renderPlayerCard();
      renderAll();
    });
  }

  function doBlock(key) {
    risky('Block @' + key + ' from teams? They cannot create a team, and a team they are in becomes not eligible.', function (reason) {
      var r = T.blockUser(key, reason, actor());
      if (!r.ok) { toast(r.error, 'error'); return; }
      audit('TEAM_PLAYER_BLOCKED', '@' + key + ' blocked from teams. Reason: ' + reason);
      toast('Player blocked from teams');
      renderPlayerCard();
      renderAll();
    });
  }

  function doUnblock(key) {
    risky('Unblock @' + key + ' so they can use teams again?', function (reason) {
      var r = T.unblockUser(key);
      if (!r.ok) { toast(r.error, 'error'); return; }
      audit('TEAM_PLAYER_UNBLOCKED', '@' + key + ' unblocked. Reason: ' + reason);
      toast('Player unblocked');
      renderPlayerCard();
      renderAll();
    });
  }

  /* ───────────────────────────────
     REQUESTS TAB  (team invites)
  ─────────────────────────────── */
  var REQ_BADGE = { pending: 'badge-soon', accepted: 'badge-active', declined: 'badge-paid', cancelled: 'badge-banned', expired: 'badge-free' };
  var REQ_LABEL = { pending: 'Pending', accepted: 'Accepted', declined: 'Declined', cancelled: 'Cancelled', expired: 'Expired' };

  function findRequest(id) {
    return T.getRequests().filter(function (r) { return r.id === id; })[0] || null;
  }

  function reqRowHtml(r) {
    var pending = r.status === 'pending';
    var closed = pending ? 'Expires ' + fmtDate(r.expiresAt) : fmtDate(r.resolvedAt) + (r.resolvedBy ? ' by ' + r.resolvedBy : '');
    return '<tr>' +
      '<td><div class="tm-name">' + esc(r.teamName) + '</div><div class="tm-sub">' + esc(r.id) + '</div></td>' +
      '<td>@' + esc(r.from) + '</td>' +
      '<td>@' + esc(r.to) + '</td>' +
      '<td><span class="badge ' + (REQ_BADGE[r.status] || 'badge-paid') + '">' + esc(REQ_LABEL[r.status] || r.status) + '</span></td>' +
      '<td>' + esc(fmtDate(r.createdAt)) + '</td>' +
      '<td>' + esc(closed) + '</td>' +
      '<td>' + (pending
        ? '<button class="action-btn danger" data-tm-action="req-cancel" data-id="' + esc(r.id) + '" title="Cancel invite">' + ICON_BAN + '</button>'
        : '') + '</td>' +
    '</tr>';
  }

  function renderRequestsTable() {
    var tbody = $('tmReqBody');
    if (!tbody) return;
    T.sweepExpired();
    var q = state.reqSearch.trim().toLowerCase();
    var list = T.getRequests().slice()
      .sort(function (a, b) { return (b.createdAt || 0) - (a.createdAt || 0); })
      .filter(function (r) {
        if (state.reqStatus !== 'all' && r.status !== state.reqStatus) return false;
        if (!q) return true;
        return (String(r.teamName) + ' ' + r.from + ' ' + r.to + ' ' + r.id).toLowerCase().indexOf(q) >= 0;
      });
    setText('tmReqCount', list.length + (list.length === 1 ? ' invite' : ' invites'));
    var empty = $('tmNoReq');
    if (!list.length) { tbody.innerHTML = ''; if (empty) empty.classList.remove('hidden'); return; }
    if (empty) empty.classList.add('hidden');
    tbody.innerHTML = list.map(reqRowHtml).join('');
  }

  function doCancelRequest(id) {
    var r = findRequest(id);
    if (!r || r.status !== 'pending') { toast('Only pending invites can be cancelled', 'error'); renderAll(); return; }
    risky('Cancel the invite from "' + r.teamName + '" to @' + r.to + '?', function (reason) {
      var res = T.adminCancelRequest(id, actor(), reason);
      if (!res.ok) { toast(res.error, 'error'); renderAll(); return; }
      audit('TEAM_INVITE_CANCELLED', 'Invite ' + id + ' (team "' + r.teamName + '", @' + r.from + ' -> @' + r.to + ') cancelled. Reason: ' + reason);
      toast('Invite cancelled');
      renderAll();
    });
  }

  function doClearFinished() {
    T.sweepExpired();
    var n = T.getRequests().filter(function (r) { return r.status !== 'pending'; }).length;
    if (!n) { toast('No finished invites to clear', 'error'); return; }
    risky('Delete ' + n + ' finished invite' + (n === 1 ? '' : 's') + ' (accepted, declined, cancelled, expired) from the list? Pending invites stay.', function (reason) {
      var res = T.adminClearFinished();
      if (!res.ok) { toast(res.error, 'error'); return; }
      audit('TEAM_REQUESTS_CLEARED', res.removed + ' finished invites removed. Reason: ' + reason);
      toast('Finished invites cleared');
      renderAll();
    });
  }

  /* ───────────────────────────────
     RENDER + EVENTS
  ─────────────────────────────── */
  function renderAll() {
    try {
      renderStats();
      renderTeamsTable();
      fillSettings();
      renderBlockedTable();
      renderAdjustTable();
      renderPlayerCard();
      renderRequestsTable();
    } catch (err) {
      if (window.console) console.error('[Teams admin] could not draw the screen:', err);
    }
  }

  function onAction(action, btn) {
    var id = btn.getAttribute('data-id');
    var key = btn.getAttribute('data-key');
    if (action === 'view') openTeamModal(id);
    else if (action === 'close') closeTeamModal();
    else if (action === 'disband') doDisband(id);
    else if (action === 'remove') doRemove(id, key);
    else if (action === 'rename') doRename(id);
    else if (action === 'adjust') doAdjust(key);
    else if (action === 'block') doBlock(key);
    else if (action === 'unblock') doUnblock(key);
    else if (action === 'lookup-player') lookupPlayer(key);
    else if (action === 'req-cancel') doCancelRequest(id);
    else if (action === 'req-clear') doClearFinished();
  }

  document.addEventListener('click', function (e) {
    var t = e.target;
    if (!t || typeof t.closest !== 'function') return;

    if (t.id === 'teamAdminModal') { closeTeamModal(); return; }

    /* Opening the Teams page: draw it (a short wait lets the admin panel switch pages first). */
    if (t.closest('.nav-item[data-section="teams"]')) { setTimeout(renderAll, 50); return; }

    var btn = t.closest('[data-tm-action]');
    if (btn) { onAction(btn.getAttribute('data-tm-action'), btn); return; }

    if (t.closest('#tmsSaveBtn')) { doSaveSettings(); return; }
    if (t.closest('#tmsResetBtn')) { fillSettings(); return; }
    if (t.closest('#tmPlayerLookup')) { lookupPlayer(($('tmPlayerSearch') || {}).value); return; }
  });

  document.addEventListener('input', function (e) {
    if (e.target && e.target.id === 'tmSearch') { state.search = e.target.value; renderTeamsTable(); }
    if (e.target && e.target.id === 'tmReqSearch') { state.reqSearch = e.target.value; renderRequestsTable(); }
  });

  document.addEventListener('change', function (e) {
    if (!e.target) return;
    if (e.target.id === 'tmModeFilter') { state.mode = e.target.value; renderTeamsTable(); }
    if (e.target.id === 'tmStatusFilter') { state.status = e.target.value; renderTeamsTable(); }
    if (e.target.id === 'tmReqStatusFilter') { state.reqStatus = e.target.value; renderRequestsTable(); }
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && e.target && e.target.id === 'tmPlayerSearch') {
      e.preventDefault();
      lookupPlayer(e.target.value);
    }
  });

  /* Teams change from the player app in another tab: keep the open page fresh. */
  window.addEventListener('storage', function (e) {
    if (!e.key || e.key.indexOf('playta_') !== 0) return;
    if (root.classList.contains('active')) renderAll();
  });

  /* A first draw, in case the Teams page is already the one showing. */
  if (root.classList.contains('active')) renderAll();
}());
