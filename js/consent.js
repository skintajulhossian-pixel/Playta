/* ═══════════════════════════════════════════════════════════
   PLAYTA — Consent (Privacy Policy -> Terms & Fair Play)
   js/consent.js

   Shared by:
     index.html          calls PlaytaConsent.guard('auth/consent.html') in <head>
     auth/consent.html   shows the 2 steps, then calls PlaytaConsent.accept()

   Saved per player in localStorage key  playta_consent :
     { "<username>": { version, privacyAt, termsAt, acceptedAt } }

   RE-ASK EVERYONE: change VERSION below (for example '1' -> '2') after you
   edit the Privacy Policy or Terms. Players who accepted an older version
   see the 2 steps again at their next visit.

   NOTE: today this lives in the browser (localStorage). When Firebase is
   connected, only the read / write inside this file has to move to the server.
═══════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  var VERSION = '1';
  var KEY = 'playta_consent';

  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }

  function session() {
    try {
      var s = JSON.parse(lsGet('playta_user_sess') || 'null');
      return s && s.loggedIn ? s : null;
    } catch (e) { return null; }
  }

  function who() {
    var s = session();
    return s ? String(s.username || s.name || s.email || '').trim().toLowerCase() : '';
  }

  function readMap(storage) {
    try {
      var m = JSON.parse(storage.getItem(KEY) || '{}');
      return m && typeof m === 'object' && !Array.isArray(m) ? m : {};
    } catch (e) { return {}; }
  }

  function okEntry(m, k) {
    var e = m[k];
    return !!(e && typeof e === 'object' && e.version === VERSION);
  }

  /* Has the logged-in player accepted the CURRENT version? */
  function has() {
    var k = who();
    if (!k) return false;
    var inSession = {};
    try { inSession = readMap(window.sessionStorage); } catch (e) { /* ignore */ }
    return okEntry(readMap(window.localStorage || {}), k) || okEntry(inSession, k);
  }

  /* Save the acceptance. If the phone blocks localStorage (private mode),
     fall back to sessionStorage so the player is not stuck in a loop. */
  function accept(times) {
    var k = who();
    if (!k) return false;
    var now = Date.now();
    var t = times || {};
    var entry = { version: VERSION, privacyAt: t.privacyAt || now, termsAt: t.termsAt || now, acceptedAt: now };
    var stores = [];
    try { stores.push(window.localStorage); } catch (e) { /* ignore */ }
    try { stores.push(window.sessionStorage); } catch (e) { /* ignore */ }
    for (var i = 0; i < stores.length; i++) {
      try {
        var m = readMap(stores[i]);
        m[k] = entry;
        stores[i].setItem(KEY, JSON.stringify(m));
        return true;
      } catch (e) { /* try the next one */ }
    }
    return false;
  }

  /* Forget this player's acceptance (they will be asked again). */
  function reset() {
    var k = who();
    if (!k) return;
    [window.localStorage, window.sessionStorage].forEach(function (st) {
      try {
        var m = readMap(st);
        delete m[k];
        st.setItem(KEY, JSON.stringify(m));
      } catch (e) { /* ignore */ }
    });
  }

  function go(url) { window.location.replace(url); }

  /* For protected pages: a logged-in player who has not accepted goes to the
     consent page. (Not logged in? The page's own login guard handles that.) */
  function guard(consentUrl) {
    if (session() && !has()) PlaytaConsent.go(consentUrl);
  }

  window.PlaytaConsent = { VERSION: VERSION, has: has, accept: accept, reset: reset, guard: guard, who: who, session: session, go: go };
}());
