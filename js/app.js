/* ═══════════════════════════════════════════
   PLAYTA — UI LOGIC (app.js)
   Handles: splash screen, game switcher,
   toast notifications, bottom nav, basic
   header interactions.
   Backend (Firebase / Payments) wired in later.
   ═══════════════════════════════════════════ */

document.addEventListener('DOMContentLoaded', () => {
  loadUserSession();        /* ← Load session data into profile UI */
  restoreSavedProfile();    /* ← Bring back the saved Free Fire UID / name (needs js/teams.js) */
  initSplashScreen();
  applyAdminBanners();      /* ← extra Home slides from Admin → Content → Banners */
  initHeroCarousel();
  applyAdminGames();        /* ← Build game tiles from Admin Panel → Games (falls back to static tiles) */
  initGameSwitcher();
  initBottomNav();
  initHeaderActions();
  initEligibilityModal();
  initWalletAndProfileActions();
  initTournamentListView();
  initMyMatches();
  initProfileRequiredPopup();
  initUnitStore();
  initPaymentSheet();
  initUpiPaymentModal();
  syncWalletUI();
  renderHomeTournaments();
  startGlobalTicker();
});

/* ─────────────────────────────────────────
   AUTH — Session & Logout
   Reads playta_user_sess set by auth/auth.js
   and populates the profile header.
   ───────────────────────────────────────── */

function loadUserSession() {
  try {
    const raw  = localStorage.getItem('playta_user_sess');
    if (!raw) return;
    const sess = JSON.parse(raw);
    if (!sess) return;

    /* Profile header */
    const nameEl   = document.getElementById('profileDisplayName');
    const emailEl  = document.getElementById('profileDisplayEmail');
    const avatarEl = document.getElementById('profileAvatarInitial');

    const displayName = sess.inGameName || sess.email?.split('@')[0] || 'Gamer';
    const initial     = displayName.charAt(0).toUpperCase();

    if (nameEl)   nameEl.textContent  = displayName;
    if (emailEl)  emailEl.textContent = sess.email  || '';
    if (avatarEl) avatarEl.textContent = initial;

    /* Top bar "Hello, Gamer!" text if present */
    const helloEl = document.querySelector('.hello-name, .user-name, #helloName');
    if (helloEl) helloEl.textContent = displayName;

  } catch (err) {
    console.warn('Session load error:', err);
  }
}

function handleLogout() {
  /* Clear user session */
  localStorage.removeItem('playta_user_sess');
  /* Redirect to auth page */
  window.location.replace('auth/');
}

/* ───────────────────────────────
   SPLASH SCREEN
   Shows for exactly 3 seconds, then
   fades out (opacity 1 → 0) and reveals
   the main dashboard underneath.
─────────────────────────────── */
function initSplashScreen() {
  const splash = document.getElementById('splash');
  const app = document.getElementById('app');

  window.setTimeout(() => {
    splash.classList.add('fade-out');
    app.classList.add('ready');

    // Remove splash from layout once the fade transition finishes
    // (transition duration is set in CSS: 0.6s)
    window.setTimeout(() => {
      splash.style.display = 'none';
    }, 600);
  }, 3000);
}

/* ───────────────────────────────
   GAME CATEGORY SWITCHER
   Free Fire is active by default.
   Locked games show a "Coming Soon" toast
   instead of loading empty content.
─────────────────────────────── */
/* ───────────────────────────────
   ADMIN-MANAGED GAME TILES
   The Admin Panel -> Games section saves its list in localStorage
   ('playta_games'). When that list exists, the home-page game grid is
   rebuilt from it using the same tile markup as index.html. If the list
   is missing or unreadable, the static tiles in index.html stay exactly
   as they are.

   Tile states
     LIVE         -> class "active" (full colour, opens tournaments)
     COMING_SOON  -> no "active"    (dimmed, red ribbon)
     disabled     -> not shown at all
─────────────────────────────── */
const GAMES_STORAGE_KEY = 'playta_games';

/* Existing tournaments carry no gameId yet - all of them are Free Fire
   Max. Only these admin game IDs open the tournament list; any other
   LIVE game shows a "not open yet" toast instead of wrongly listing
   Free Fire matches. */
const GAMES_WITH_TOURNAMENTS = ['GAME-FF'];

/* A game opens its tournament list when it is Free Fire (old matches have
   no gameId) or when the admin has created at least one match for it. */
function gameHasTournaments(gameId) {
  if (GAMES_WITH_TOURNAMENTS.includes(gameId)) return true;
  try {
    return getAllTournaments().some((t) => t.gameId === gameId);
  } catch (e) {
    return false;
  }
}

/* Total players a match holds. Matches made by the admin carry the format
   they were created with; old ones keep the classic numbers. */
function matchCapacity(t) {
  const size = Number(t.teamSize), slots = Number(t.slotCount);
  if (size >= 1 && slots >= 1) return size * slots;
  return t.type === 'Squad' ? 48 : 50;
}

/* Which game's tournament list is open (Free Fire unless a tile says otherwise) */
let currentListGameId = 'GAME-FF';

const GAME_ICON_FALLBACK = 'data:image/svg+xml,' + encodeURIComponent(
  "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='#8B949E' " +
  "stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'>" +
  "<rect x='2' y='6' width='20' height='12' rx='3'/><path d='M7 12h4M9 10v4'/>" +
  "<circle cx='15.5' cy='11' r='0.7'/><circle cx='17.5' cy='13' r='0.7'/></svg>"
);

/* The admin page lives in /admin/, so it stores logo paths like
   "../images/ff-icon.png". On the home page (site root) that must
   become "images/ff-icon.png". Only http(s) and data:image URLs are
   allowed through; any other scheme (javascript:, file:) is blocked. */
function resolveGameLogo(url) {
  if (!url || typeof url !== 'string') return GAME_ICON_FALLBACK;
  const u = url.trim();
  if (!u) return GAME_ICON_FALLBACK;
  if (/^(https?:)?\/\//i.test(u) || /^data:image\//i.test(u)) return u;
  if (/^[a-z][a-z0-9+.-]*:/i.test(u)) return GAME_ICON_FALLBACK;
  return u.replace(/^(\.\.\/)+/, '').replace(/^\.\//, '');
}

/* Returns the admin's game list, or null when there is nothing usable
   (missing key, broken JSON, not an array) so the caller keeps the
   static tiles. */
function readAdminGames() {
  try {
    const raw = localStorage.getItem(GAMES_STORAGE_KEY);
    if (!raw) return null;
    const list = JSON.parse(raw);
    if (!Array.isArray(list)) return null;
    return list.filter((g) => g && typeof g === 'object' && typeof g.name === 'string' && g.name.trim());
  } catch (e) {
    return null;
  }
}

/* Same markup as the static tiles in index.html, built with DOM calls
   (textContent) so a game name can never inject HTML. */
function buildGameTile(game) {
  const isLive = game.status === 'LIVE';
  const customBadge = typeof game.badgeText === 'string' ? game.badgeText.trim() : '';
  const badge = customBadge || (isLive ? '' : 'SOON');

  const tile = document.createElement('button');
  tile.className = 'game-tile' + (isLive ? ' active' : '');
  tile.dataset.game = String(game.slug || game.id || game.name).replace(/[^a-z0-9_-]/gi, '').toLowerCase();
  if (game.id) tile.dataset.gameId = String(game.id);
  tile.dataset.hasTournaments = gameHasTournaments(game.id) ? 'true' : 'false';

  if (badge) {
    const ribbon = document.createElement('span');
    ribbon.className = 'soon-ribbon';
    ribbon.textContent = badge;
    if (customBadge && /^#[0-9a-f]{6}$/i.test(game.badgeColor || '')) {
      ribbon.style.background = game.badgeColor;
    }
    tile.appendChild(ribbon);
  }

  const img = document.createElement('img');
  img.className = 'game-tile-icon';
  img.alt = game.name;
  img.src = resolveGameLogo(game.logoUrl);
  img.addEventListener('error', () => { img.src = GAME_ICON_FALLBACK; }, { once: true });
  tile.appendChild(img);

  const name = document.createElement('span');
  name.className = 'game-tile-name';
  name.textContent = game.name;
  tile.appendChild(name);

  return tile;
}

function applyAdminGames() {
  const grid = document.querySelector('.game-grid');
  const games = readAdminGames();
  if (!grid || !games) return;   /* nothing from admin -> keep static tiles */

  const visible = games
    .filter((g) => g.enabled !== false)
    .sort((a, b) => ((a.order || 0) - (b.order || 0)) || ((a.createdAt || 0) - (b.createdAt || 0)));

  grid.textContent = '';
  visible.forEach((g) => grid.appendChild(buildGameTile(g)));
}

function initGameSwitcher() {
  const tiles = document.querySelectorAll('.game-tile');

  const gameNames = {
    freefire: 'Free Fire Max',
    bgmi: 'BGMI',
    codm: 'COD Mobile',
    valorant: 'Valorant'
  };

  tiles.forEach((tile) => {
    tile.addEventListener('click', () => {
      const game = tile.dataset.game;
      const nameEl = tile.querySelector('.game-tile-name');
      const displayName = (nameEl && nameEl.textContent.trim()) || gameNames[game] || 'This game';

      /* "active" means the game is launched (full colour). It is NOT a
         "currently selected" marker, so it is never moved between tiles -
         that would dim other live games once the admin has more than one. */
      if (!tile.classList.contains('active')) {
        showToast(`Coming Soon! We are launching ${displayName} tournaments very soon. Stay tuned!`);
        return;
      }

      /* Launched game added from the admin that has no tournaments yet */
      if (tile.dataset.hasTournaments === 'false') {
        showToast(`${displayName} tournaments are not open yet. Stay tuned!`);
        return;
      }

      openTournamentListView(tile.dataset.gameId || 'GAME-FF');
    });
  });
}

/* ───────────────────────────────
   BOTTOM NAVIGATION
   Visual active state only for now;
   page routing wires in with backend step.
─────────────────────────────── */
function initBottomNav() {
  const navButtons = document.querySelectorAll('.nav-btn');

  navButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetPage = btn.dataset.page; // e.g. "home", "matches", "leaderboard"
      switchToPage(targetPage);

      navButtons.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
    });
  });
}

/* ───────────────────────────────
   PAGE / TAB SWITCHING
   Hides every .page-section, then shows
   only the one matching the clicked tab.
   The .active class triggers the CSS
   fade-in animation defined in style.css.
─────────────────────────────── */
function switchToPage(pageName) {
  const sections = document.querySelectorAll('.page-section');

  sections.forEach((section) => {
    section.classList.remove('active');
  });

  const target = document.getElementById(`${pageName}-section`);
  if (target) {
    target.classList.add('active');
  }

  // Scroll back to top so the new tab doesn't open mid-scroll
  document.querySelector('.scroll-area').scrollTo({ top: 0, behavior: 'instant' });
}

/* ───────────────────────────────
   HEADER ACTIONS
   Wallet pill / add-money button / bell icon
─────────────────────────────── */
function initHeaderActions() {
  const walletBtn = document.getElementById('walletBtn');
  const walletAddBtn = document.getElementById('walletAddBtn');
  const bellBtn = document.getElementById('bellBtn');

  walletBtn.addEventListener('click', (e) => {
    if (e.target.closest('#walletAddBtn')) return; // handled separately
    switchToPage('wallet');
    document.querySelectorAll('.nav-btn').forEach((b) => b.classList.remove('active'));
    document.querySelector('.nav-btn[data-page="wallet"]').classList.add('active');
  });

  walletAddBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    showToast('Add Money flow connects here.');
  });

  bellBtn.addEventListener('click', () => {
    /* Inbox (team invites): Received / Sent. Empty state says "No new notifications." */
    if (window.PlaytaTeams && typeof window.PlaytaTeams.openInbox === 'function') {
      window.PlaytaTeams.openInbox();
    } else {
      showToast('No new notifications.');
    }
  });
}

/* ───────────────────────────────
   WALLET & PROFILE ACTIONS
   Placeholder handlers until the
   payment/backend integration is wired in.
─────────────────────────────── */
function initWalletAndProfileActions() {
  const addMoneyBtn = document.getElementById('addMoneyBtn');
  const withdrawBtn = document.getElementById('withdrawBtn');
  const profileSaveBtn = document.getElementById('profileSaveBtn');

  if (addMoneyBtn) {
    addMoneyBtn.addEventListener('click', () => {
      setWalletToggle('add');
      openUnitStore();
    });
  }

  if (withdrawBtn) {
    withdrawBtn.addEventListener('click', () => {
      setWalletToggle('withdraw');
      showToast('Withdraw flow connects here.');
    });
  }

  if (profileSaveBtn) {
    profileSaveBtn.addEventListener('click', () => {
      const uid = document.getElementById('ffUidInput').value.trim();
      const name = document.getElementById('ffNameInput').value.trim();
      const country = document.getElementById('countrySelect').value;
      const state = document.getElementById('stateSelect').value;

      if (!uid || !name) {
        showToast('Please enter both UID and in-game name.');
        return;
      }

      playerProfile.ffUid = uid;
      playerProfile.ffName = name;
      playerProfile.country = country;
      playerProfile.state = state;
      if (window.PlaytaTeams) window.PlaytaTeams.saveProfile(playerProfile);   /* keep it after a refresh */

      showToast('Profile saved!', 'ok');
    });
  }
}

/* Swaps which wallet tab ('add' or 'withdraw') shows the
   neon green active style. CSS transition handles the fade. */
function setWalletToggle(mode) {
  const addMoneyBtn = document.getElementById('addMoneyBtn');
  const withdrawBtn = document.getElementById('withdrawBtn');
  if (!addMoneyBtn || !withdrawBtn) return;

  if (mode === 'withdraw') {
    addMoneyBtn.classList.remove('primary');
    addMoneyBtn.classList.add('secondary');
    withdrawBtn.classList.remove('secondary');
    withdrawBtn.classList.add('primary');
  } else {
    withdrawBtn.classList.remove('primary');
    withdrawBtn.classList.add('secondary');
    addMoneyBtn.classList.remove('secondary');
    addMoneyBtn.classList.add('primary');
  }
}

/* ───────────────────────────────
   FEATURED TOURNAMENT CAROUSEL
   Auto-advances every 4s, pauses briefly
   after the user manually swipes, and
   keeps the dots in sync either way.
─────────────────────────────── */
function initHeroCarousel() {
  const track = document.getElementById('heroTrack');
  const dots = document.querySelectorAll('.hero-dot');
  if (!track || dots.length === 0) return;

  const slideCount = dots.length;
  let currentIndex = 0;
  let autoTimer = null;

  function goToSlide(index) {
    currentIndex = (index + slideCount) % slideCount;
    track.scrollTo({
      left: track.clientWidth * currentIndex,
      behavior: 'smooth'
    });
    updateDots();
  }

  function updateDots() {
    dots.forEach((dot, i) => dot.classList.toggle('active', i === currentIndex));
  }

  function startAutoSlide() {
    clearInterval(autoTimer);
    autoTimer = setInterval(() => {
      goToSlide(currentIndex + 1);
    }, 4000);
  }

  // Keep dots in sync when the user swipes by hand
  let scrollDebounce = null;
  track.addEventListener('scroll', () => {
    clearTimeout(scrollDebounce);
    scrollDebounce = setTimeout(() => {
      const newIndex = Math.round(track.scrollLeft / track.clientWidth);
      if (newIndex !== currentIndex) {
        currentIndex = newIndex;
        updateDots();
      }
    }, 100);
  });

  // Restart the auto-slide timer after any manual interaction
  ['touchstart', 'mousedown'].forEach((evt) => {
    track.addEventListener(evt, startAutoSlide);
  });

  startAutoSlide();
}

/* ───────────────────────────────
   TOURNAMENT CARDS
   "Join Match" placeholder until
   backend/auth is wired in.
─────────────────────────────── */
/* ───────────────────────────────
   ELIGIBILITY POPUP MODAL
   Clicking the featured banner (#heroBanner)
   opens the modal. Closes via the X icon,
   the Close button, or clicking the overlay.
─────────────────────────────── */
function initEligibilityModal() {
  const modal = document.getElementById('eligibilityModal');
  const closeX = document.getElementById('eligibilityCloseX');
  const closeBtn = document.getElementById('eligibilityCloseBtn');

  function openModal() {
    modal.classList.add('show');
    /* Draw the player's real team (or the create-team form) inside the box.
       Does nothing if js/teams.js is not loaded. */
    if (window.PlaytaTeams) window.PlaytaTeams.open();
  }

  function closeModal() {
    modal.classList.remove('show');
  }

  /* EVERY banner slide opens the box (before, only the first one did).
     A swipe between slides must not open it, so a click only counts when
     the finger / mouse barely moved since it went down. */
  let downX = null;
  const heroTrack = document.getElementById('heroTrack');
  if (heroTrack) {
    heroTrack.addEventListener('pointerdown', (e) => { downX = e.clientX; });
    Array.from(heroTrack.children).filter((slide) => !slide.dataset.adminBanner).forEach((slide) => {
      slide.addEventListener('click', (e) => {
        if (downX !== null && Math.abs(e.clientX - downX) > 10) return;
        openModal();
      });
    });
  }
  closeX.addEventListener('click', closeModal);
  closeBtn.addEventListener('click', closeModal);

  // Clicking the dark overlay (outside the box) also closes it
  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeModal();
  });
}

/* ───────────────────────────────
   PROFILE REQUIRED POPUP
   Shown when a user without a saved Free Fire
   UID / In-Game Name tries to join a match.
   Lets them fill in both fields right here and
   resumes the match registration immediately —
   no need to leave the Tournament List screen.
─────────────────────────────── */
function showProfileRequiredPopup() {
  const modal = document.getElementById('profileRequiredModal');
  if (!modal) return;

  // Pre-fill with anything already saved, so re-opening isn't a blank slate
  document.getElementById('prUidInput').value = playerProfile.ffUid;
  document.getElementById('prNameInput').value = playerProfile.ffName;
  document.getElementById('prErr').textContent = '';

  modal.classList.add('show');
}

function hideProfileRequiredPopup() {
  const modal = document.getElementById('profileRequiredModal');
  if (modal) modal.classList.remove('show');
  pendingMatchToJoin = null;
}

function initProfileRequiredPopup() {
  const modal = document.getElementById('profileRequiredModal');
  const closeX = document.getElementById('profileRequiredCloseX');
  const saveBtn = document.getElementById('profileRequiredGoBtn');
  const errEl = document.getElementById('prErr');
  if (!modal) return;

  closeX.addEventListener('click', hideProfileRequiredPopup);

  saveBtn.addEventListener('click', () => {
    const uid = document.getElementById('prUidInput').value.trim();
    const name = document.getElementById('prNameInput').value.trim();

    if (!uid || !name) {
      errEl.textContent = 'Please enter both UID and in-game name.';
      return;
    }
    errEl.textContent = '';

    // Save to the same global profile the Profile tab reads/writes
    playerProfile.ffUid = uid;
    playerProfile.ffName = name;
    if (window.PlaytaTeams) window.PlaytaTeams.saveProfile(playerProfile);   /* keep it after a refresh */

    // Keep the Profile page's own inputs in sync, in case it's
    // re-opened later — single source of truth either way.
    const profileUidInput = document.getElementById('ffUidInput');
    const profileNameInput = document.getElementById('ffNameInput');
    if (profileUidInput) profileUidInput.value = uid;
    if (profileNameInput) profileNameInput.value = name;

    modal.classList.remove('show');

    // Resume the match the user was originally trying to join
    const match = pendingMatchToJoin;
    pendingMatchToJoin = null;

    if (match) {
      const success = payAndRegister(match);
      if (success) {
        renderPaidTournaments();
        renderHomeTournaments();
        renderMyMatches();
      }
    }
  });

  modal.addEventListener('click', (e) => {
    if (e.target === modal) hideProfileRequiredPopup();
  });
}

/* ───────────────────────────────
   TOAST UTILITY
   Single reusable toast queue.
─────────────────────────────── */
let toastTimer = null;

function showToast(message, type = '', duration = 2800) {
  const toast = document.getElementById('toast');
  toast.textContent = message;
  toast.className = type ? `toast show ${type}` : 'toast show';

  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.classList.remove('show');
  }, duration);
}

/* ───────────────────────────────
   PLAYER PROFILE STATE
   Tracks the user's saved Free Fire identity.
   payAndRegister() checks this before allowing
   anyone to join a match.
─────────────────────────────── */
const playerProfile = {
  name: '',
  ffUid: '',
  ffName: '',
  country: '',
  state: ''
};

/* Brings back the Free Fire UID / in-game name saved on this device, so the
   profile no longer resets on every refresh (the team eligibility check needs
   it). Needs js/teams.js, which keeps the saved copy; does nothing without it. */
function restoreSavedProfile() {
  if (!window.PlaytaTeams) return;
  window.PlaytaTeams.loadProfileInto(playerProfile);
  [
    ['ffUidInput', playerProfile.ffUid],
    ['ffNameInput', playerProfile.ffName],
    ['countrySelect', playerProfile.country],
    ['stateSelect', playerProfile.state]
  ].forEach(([id, value]) => {
    const el = document.getElementById(id);
    if (el && value) el.value = value;
  });
}

function isProfileComplete() {
  return playerProfile.ffUid.trim() !== '' && playerProfile.ffName.trim() !== '';
}

// Remembers which match the user was trying to join when the
// Profile Required popup interrupted them, so we can resume
// registration the instant they save their UID/IGN.
let pendingMatchToJoin = null;

/* ───────────────────────────────
   CURRENCY: UNITS
   Playta's in-app currency. Conversion is always 1:1 with INR
   (₹50 = 50 Units) — Units are just how that value is displayed
   everywhere instead of the ₹ symbol.

   formatUnits(amount) returns the icon + number as an HTML
   string, e.g. <img ...> 1,250 — used anywhere a balance,
   prize, or fee is shown instead of writing "₹${amount}" by hand.
─────────────────────────────── */
function formatUnits(amount) {
  return `<img src="assets/unit-icon.png" class="unit-icon" alt="Units">${amount.toLocaleString('en-IN')}`;
}

/* ───────────────────────────────
   UNIT STORE
   Predefined top-up bundles. Elite and Champion packs credit
   real bonus Units on top of the face value (5% and 10%
   respectively) — everything else is exactly 1 INR = 1 Unit.
   All purchases land in depositBalance (spend-only, not
   withdrawable), same as a real-money top-up would.
─────────────────────────────── */
const unitBundles = [
  { id: 'starter', name: 'Starter Pack', baseUnits: 10, price: 10, bonusPercent: 0, ribbon: null, icons: 1 },
  { id: 'basic', name: 'Basic Pack', baseUnits: 50, price: 50, bonusPercent: 0, ribbon: null, icons: 1 },
  { id: 'pro', name: 'Pro Pack', baseUnits: 100, price: 100, bonusPercent: 0, ribbon: null, icons: 2 },
  { id: 'elite', name: 'Elite Pack', baseUnits: 300, price: 300, bonusPercent: 5, ribbon: '5% Extra', icons: 2 },
  { id: 'master', name: 'Master Pack', baseUnits: 500, price: 500, bonusPercent: 0, ribbon: 'Most Popular', icons: 3 },
  { id: 'champion', name: 'Champion Pack', baseUnits: 1000, price: 1000, bonusPercent: 10, ribbon: '10% Extra Bonus', icons: 3 }
];

function totalUnitsForBundle(bundle) {
  return Math.round(bundle.baseUnits * (1 + bundle.bonusPercent / 100));
}

function renderUnitStore() {
  const grid = document.getElementById('storeGrid');
  if (!grid) return;

  grid.innerHTML = unitBundles.map((b) => {
    const total = totalUnitsForBundle(b);
    const iconsHtml = Array.from({ length: b.icons })
      .map((_, i) => `<img src="assets/unit-icon.png" class="unit-icon ${b.icons > 1 ? 'small' : ''}" alt="Units">`)
      .join('');
    const ribbonHtml = b.ribbon
      ? `<span class="store-ribbon">${b.ribbon}</span>`
      : '';

    return `
      <div class="store-card" data-bundle-id="${b.id}">
        ${ribbonHtml}
        <div class="store-card-icon-row">${iconsHtml}</div>
        <div class="store-card-units">${total.toLocaleString('en-IN')} UNITS</div>
        <button type="button" class="store-card-buy-btn" data-bundle-id="${b.id}">₹${b.price}</button>
      </div>
    `;
  }).join('');

  grid.querySelectorAll('.store-card-buy-btn').forEach((btn) => {
    btn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();

      const bundle = unitBundles.find((b) => b.id === btn.dataset.bundleId);
      if (bundle) openPaymentSheet(bundle);
    });
  });
}

function openUnitStore() {
  const view = document.getElementById('unitStoreView');
  if (!view) return;
  renderUnitStore();
  view.classList.add('show');
}

function closeUnitStore() {
  const view = document.getElementById('unitStoreView');
  if (view) view.classList.remove('show');
}

function initUnitStore() {
  const backBtn = document.getElementById('storeBackBtn');
  if (backBtn) backBtn.addEventListener('click', closeUnitStore);
}

/* ───────────────────────────────
   UPI PAYMENT MODAL
   Bottom-sheet style picker for GPay / PhonePe / Paytm.
   initiateUPIPayment() is the single hook to wire up a real
   Razorpay/UPI-intent flow later — everything else here is UI.
─────────────────────────────── */
let activeBundle = null;
let selectedUpiApp = null;

/* ───────────────────────────────
   PAYMENT BOTTOM SHEET
   First step after tapping "Buy" on a store card — shows the
   bundle summary and lets the user pick a payment method.
   Choosing "Pay with UPI" hands off to the existing UPI app-list
   modal (openUpiPaymentModal); the sheet itself never charges
   anything directly.
─────────────────────────────── */
function openPaymentSheet(bundle) {
  activeBundle = bundle;

  const total = totalUnitsForBundle(bundle);
  document.getElementById('sheetBundleName').textContent = `${total.toLocaleString('en-IN')}-Units Bundle`;
  document.getElementById('sheetAmount').textContent = `₹${bundle.price.toFixed(2)}`;

  const overlay = document.getElementById('paymentSheetOverlay');
  if (!overlay) return;

  // Switch display:none → flex first, then wait two animation
  // frames before adding .show. This guarantees the browser has
  // painted the "closed" state (opacity:0, translateY(100%))
  // before the transition to the "open" state begins — without
  // this, the two states can collapse into the same frame and
  // the slide-up/fade-in appear to "pop" instead of animate.
  overlay.style.display = 'flex';
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      overlay.classList.add('show');
    });
  });
}

function closePaymentSheet() {
  const overlay = document.getElementById('paymentSheetOverlay');
  if (!overlay) return;

  overlay.classList.remove('show');

  // Wait for the slide-down/fade-out transition to finish before
  // hiding the element, so the close animation is visible too.
  setTimeout(() => {
    overlay.style.display = 'none';
  }, 350);
}

function initPaymentSheet() {
  const overlay = document.getElementById('paymentSheetOverlay');
  const sheet = document.getElementById('paymentSheet');
  const dragHandle = document.getElementById('sheetDragHandle');
  const upiOption = document.getElementById('sheetUpiOption');
  const otherOption = document.getElementById('sheetOtherMethodsOption');
  const continueBtn = document.getElementById('sheetContinueBtn');
  if (!overlay) return;

  // Tapping the dark backdrop closes the sheet
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closePaymentSheet();
  });

  // "Pay with UPI" hands off to the existing UPI app-list modal
  upiOption.addEventListener('click', () => {
    closePaymentSheet();
    if (activeBundle) openUpiPaymentModal(activeBundle);
  });

  // Other payment methods aren't wired up yet — just acknowledge the tap
  otherOption.addEventListener('click', () => {
    showToast('More payment methods coming soon.');
  });

  continueBtn.addEventListener('click', () => {
    showToast('Choose a payment method above to continue.');
  });

  initSheetSwipeToClose(sheet, dragHandle);
}

/* Lets the user drag the sheet down (via the handle) to dismiss
   it, like a native bottom sheet. Pure pointer-event tracking —
   no extra libraries needed. */
function initSheetSwipeToClose(sheet, dragHandle) {
  let startY = 0;
  let currentY = 0;
  let dragging = false;

  function onDragStart(clientY) {
    dragging = true;
    startY = clientY;
    currentY = 0;
    sheet.classList.add('dragging');
  }

  function onDragMove(clientY) {
    if (!dragging) return;
    currentY = Math.max(0, clientY - startY);
    sheet.style.transform = `translateY(${currentY}px)`;
  }

  function onDragEnd() {
    if (!dragging) return;
    dragging = false;
    sheet.classList.remove('dragging');
    sheet.style.transform = '';

    // Dragged down far enough → close, otherwise snap back open
    if (currentY > 100) {
      closePaymentSheet();
    }
  }

  dragHandle.addEventListener('touchstart', (e) => onDragStart(e.touches[0].clientY), { passive: true });
  dragHandle.addEventListener('touchmove', (e) => onDragMove(e.touches[0].clientY), { passive: true });
  dragHandle.addEventListener('touchend', onDragEnd);

  dragHandle.addEventListener('mousedown', (e) => onDragStart(e.clientY));
  window.addEventListener('mousemove', (e) => onDragMove(e.clientY));
  window.addEventListener('mouseup', onDragEnd);
}

function openUpiPaymentModal(bundle) {
  activeBundle = bundle;
  selectedUpiApp = null;

  const total = totalUnitsForBundle(bundle);
  document.getElementById('upiSummaryText').textContent = `${total.toLocaleString('en-IN')} Units — ₹${bundle.price}`;

  document.querySelectorAll('.upi-app-btn').forEach((b) => b.classList.remove('selected'));

  const modal = document.getElementById('upiPaymentModal');
  if (modal) modal.classList.add('show');
}

function closeUpiPaymentModal() {
  const modal = document.getElementById('upiPaymentModal');
  if (modal) modal.classList.remove('show');
  activeBundle = null;
  selectedUpiApp = null;
}

/* Hook point for the real payment integration. For now it just
   logs what would be charged, then simulates a successful
   top-up so the rest of the wallet flow can be tested end to end. */
function initiateUPIPayment(amount, unitCount) {
  console.log('initiateUPIPayment called:', { amount, unitCount, upiApp: selectedUpiApp });

  // Demo only — credits Units immediately. Replace this block
  // with the real Razorpay/UPI intent result handling later.
  depositBalance += unitCount;
  syncWalletUI();
  closeUpiPaymentModal();
  showToast(`${unitCount.toLocaleString('en-IN')} Units added to your wallet!`, 'ok');
}

function initUpiPaymentModal() {
  const modal = document.getElementById('upiPaymentModal');
  const closeX = document.getElementById('upiCloseX');
  const payBtn = document.getElementById('upiPaySimulateBtn');
  if (!modal) return;

  closeX.addEventListener('click', closeUpiPaymentModal);

  modal.querySelectorAll('.upi-app-btn').forEach((appBtn) => {
    appBtn.addEventListener('click', () => {
      modal.querySelectorAll('.upi-app-btn').forEach((b) => b.classList.remove('selected'));
      appBtn.classList.add('selected');
      selectedUpiApp = appBtn.dataset.app;
    });
  });

  payBtn.addEventListener('click', () => {
    if (!activeBundle) return;
    if (!selectedUpiApp) {
      showToast('Please choose a UPI app first.');
      return;
    }
    const total = totalUnitsForBundle(activeBundle);
    initiateUPIPayment(activeBundle.price, total);
  });

  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeUpiPaymentModal();
  });
}

/* ───────────────────────────────
   WALLET SYSTEM
   Three Units buckets + sync. 1 INR = 1 Unit throughout.

   depositBalance  — Units the user added via Razorpay.
                      Spendable on entry fees only — not withdrawable.
   winningBalance  — Units earned from tournament wins.
                      100% withdrawable to bank/UPI.
   bonusBalance    — Units from signup/referral bonuses.
                      Never withdrawable; capped at MAX_BONUS_PERCENT
                      of any single entry fee.
   totalBalance    — always recalculated, never edited directly
─────────────────────────────── */
let depositBalance = 0;
let winningBalance = 0;
let bonusBalance = 10;   // 10 signup bonus Units, matches the existing UI default
let totalBalance = depositBalance + winningBalance + bonusBalance;

const MAX_BONUS_PERCENT = 0.10; // WinZO/Dream11-style cap: max 10% of entry fee from bonus

function syncWalletUI() {
  totalBalance = depositBalance + winningBalance + bonusBalance;

  const totalEl = document.getElementById('walletTotalValue');
  const depositEl = document.getElementById('depositValue');
  const winningEl = document.getElementById('winningValue');
  const bonusEl = document.getElementById('bonusValue');
  const navBalEl = document.getElementById('walletBalance');
  const navBonusEl = document.getElementById('walletBonus');

  if (totalEl) totalEl.innerHTML = formatUnits(totalBalance);
  if (depositEl) depositEl.innerHTML = formatUnits(depositBalance);
  if (winningEl) winningEl.innerHTML = formatUnits(winningBalance);
  if (bonusEl) bonusEl.innerHTML = formatUnits(bonusBalance);

  // Tiny navbar pill: Deposit + Winnings Units, kept in sync with the wallet page
  if (navBalEl) navBalEl.innerHTML = formatUnits(depositBalance + winningBalance);
  if (navBonusEl) navBonusEl.innerHTML = formatUnits(bonusBalance);
}

/* Smart deduction: max 10% of the entry fee can come from
   bonusBalance, the rest must come from real cash (deposit
   first, then winnings). Returns true on success, false
   (with a toast) if real cash is insufficient. */
function deductEntryFee(entryFee) {
  const maxBonusUsable = Math.floor(entryFee * MAX_BONUS_PERCENT);
  const bonusToUse = Math.min(bonusBalance, maxBonusUsable);
  const remainingFromCash = entryFee - bonusToUse;
  const realCashAvailable = depositBalance + winningBalance;

  if (realCashAvailable < remainingFromCash) {
    showToast('Not enough real cash. Only 10% bonus can be used per match. Please Add Money!');
    return false;
  }

  // Deduct bonus portion
  bonusBalance -= bonusToUse;

  // Deduct the rest from deposit first, then winnings
  let fromDeposit = Math.min(depositBalance, remainingFromCash);
  depositBalance -= fromDeposit;
  let stillOwed = remainingFromCash - fromDeposit;
  if (stillOwed > 0) {
    winningBalance -= stillOwed;
  }

  syncWalletUI();
  return true;
}

/* Called when the user taps "Pay & Register" on a match. */
function payAndRegister(match) {
  if (match.isJoined) return false;

  if (!isProfileComplete()) {
    pendingMatchToJoin = match;
    showProfileRequiredPopup();
    return false;
  }

  const paid = deductEntryFee(match.entryFee);
  if (!paid) return false;

  match.isJoined = true;
  match.joinedSlots = Math.min(match.totalSlots, match.joinedSlots + 1);
  showToast(`Registered for Match ${match.matchId}! ${match.entryFee} Units deducted.`, 'ok');
  return true;
}

/* ───────────────────────────────
   TOURNAMENT LIST VIEW
   Dynamic data + render + open/close.
   Replace the `tournaments` array below
   with live data from the backend later —
   the render function doesn't need to change.
─────────────────────────────── */

const tournaments = [
  {
    matchId: '#271797',
    type: 'Squad',
    matchTitle: 'SQUAD - Bermuda Map | Ryden BAN | Screen Recording Mandatory',
    time: '22/06/2026 09:50 am',
    startsAt: Date.now() + 20 * 1000,        // demo: starts in 20s
    totalPrizePool: 310,
    perKillPrize: 6,
    entryFee: 5,
    totalSlots: 48,
    joinedSlots: 24,
    isJoined: false,
    roomId: '9876543',
    roomPassword: 'playta123'
  },
  {
    matchId: '#271812',
    type: 'Solo',
    matchTitle: 'SOLO - Bermuda Map | Ryden BAN | Level 40+',
    time: '22/06/2026 10:30 am',
    startsAt: Date.now() + 45 * 60 * 1000,   // demo: starts in 45 min
    totalPrizePool: 480,
    perKillPrize: 8,
    entryFee: 10,
    totalSlots: 50,
    joinedSlots: 50,
    isJoined: false,
    roomId: '9876544',
    roomPassword: 'playta456'
  },
  {
    matchId: '#271845',
    type: 'Duo',
    matchTitle: 'DUO - Purgatory Map | Auto Headshot OFF | Full Map',
    time: '22/06/2026 11:15 am',
    startsAt: Date.now() + 90 * 60 * 1000,
    totalPrizePool: 760,
    perKillPrize: 12,
    entryFee: 20,
    totalSlots: 50,
    joinedSlots: 31,
    isJoined: false,
    roomId: '9876545',
    roomPassword: 'playta789'
  },
  {
    matchId: '#271903',
    type: 'Squad',
    matchTitle: 'SQUAD - Kalahari Full Map | M79 &amp; Vector Banned',
    time: '22/06/2026 01:00 pm',
    startsAt: Date.now() + 3 * 60 * 60 * 1000,
    totalPrizePool: 1900,
    perKillPrize: 20,
    entryFee: 50,
    totalSlots: 48,
    joinedSlots: 9,
    isJoined: false,
    roomId: '9876546',
    roomPassword: 'playta101'
  },
  {
    matchId: '#271958',
    type: 'Solo',
    matchTitle: 'SOLO - Bermuda Remastered | No Vehicle | Screen Recording Mandatory',
    time: '22/06/2026 03:30 pm',
    startsAt: Date.now() + 5 * 60 * 60 * 1000,
    totalPrizePool: 3800,
    perKillPrize: 35,
    entryFee: 100,
    totalSlots: 50,
    joinedSlots: 44,
    isJoined: false,
    roomId: '9876547',
    roomPassword: 'playta202'
  },
  {
    matchId: '#272014',
    type: 'Squad',
    matchTitle: 'SQUAD - Kalahari Map | Sniper Only | Ryden &amp; M82B Banned',
    time: '22/06/2026 06:00 pm',
    startsAt: Date.now() + 8 * 60 * 60 * 1000,
    totalPrizePool: 19000,
    perKillPrize: 150,
    entryFee: 500,
    totalSlots: 48,
    joinedSlots: 17,
    isJoined: false,
    roomId: '9876548',
    roomPassword: 'playta303'
  },
  {
    matchId: '#272077',
    type: 'Duo',
    matchTitle: 'DUO - Purgatory Map | Pro Players Only | Screen Recording Mandatory',
    time: '22/06/2026 08:30 pm',
    startsAt: Date.now() + 10 * 60 * 60 * 1000,
    totalPrizePool: 38000,
    perKillPrize: 280,
    entryFee: 1000,
    totalSlots: 50,
    joinedSlots: 5,
    isJoined: false,
    roomId: '9876549',
    roomPassword: 'playta404'
  },
  {
    matchId: '#272150',
    type: 'Solo',
    matchTitle: 'SOLO - Bermuda Map | Free Weekly Championship | Level 30+',
    time: '23/06/2026 06:30 pm',
    startsAt: Date.now() + 90 * 60 * 1000,
    totalPrizePool: 5000,
    perKillPrize: 15,
    entryFee: 0,
    totalSlots: 50,
    joinedSlots: 38,
    isJoined: false,
    roomId: '9876550',
    roomPassword: 'playta505'
  },
  {
    matchId: '#272188',
    type: 'Squad',
    matchTitle: 'SQUAD - Purgatory Map | Free Entry | Screen Recording Mandatory',
    time: '24/06/2026 07:00 pm',
    startsAt: Date.now() + 2 * 60 * 60 * 1000,
    totalPrizePool: 12000,
    perKillPrize: 25,
    entryFee: 0,
    totalSlots: 48,
    joinedSlots: 24,
    isJoined: false,
    roomId: '9876551',
    roomPassword: 'playta606'
  }
];

/* ── Load admin-created matches from localStorage ──
   Admin panel saves matches to 'upcoming_matches'.
   This converts them to the same format as the
   hardcoded tournaments array so render functions
   work without any changes.
   ─────────────────────────────────────────────── */
function loadAdminMatches() {
  try {
    const raw = localStorage.getItem('upcoming_matches');
    if (!raw) return [];
    const adminMatches = JSON.parse(raw) || [];
    return adminMatches.map((m) => ({
      matchId:        m.id,
      type:           m.matchType || 'Solo',
      matchTitle:     (m.rules || (m.matchType + ' - ' + (m.map || 'Bermuda') + ' Map')),
      time:           new Date(m.date || Date.now()).toLocaleString('en-IN'),
      startsAt:       m.date || (Date.now() + 3600000),
      totalPrizePool: m.prizePool  || 0,
      perKillPrize:   m.perKill    || 0,
      entryFee:       m.entryFee   || 0,
      totalSlots:     m.totalSlots || 48,
      joinedSlots:    m.joinedSlots|| 0,
      isJoined:       false,
      category:       m.category   || 'daily',
      roomId:         m.roomId     || '',
      roomPassword:   m.roomPass   || '',
      roomRevealMins: Number(m.roomRevealMins) || 0,
      gameId:         m.gameId     || 'GAME-FF',
      gameName:       m.gameName   || '',
      teamSize:       m.teamSize   || 0,
      slotCount:      m.slotCount  || 0
    }));
  } catch (e) {
    console.warn('Admin matches load error:', e);
    return [];
  }
}

/* ── Merged tournament list ──
   Combines hardcoded demo matches + admin-created matches.
   All render functions use this instead of raw `tournaments`.
   ─────────────────────────────────────────────────────── */
function getAllTournaments() {
  const regs = readRegistrations();
  const me = currentUsername();
  return [...tournaments, ...loadAdminMatches()].map((t) => {
    const forMatch = regs.filter((r) => r.matchId === t.matchId);
    if (!forMatch.length) return t;
    const mine = !!me && forMatch.some((r) => r.username === me);
    const players = forMatch.reduce((n, r) => n + (Array.isArray(r.players) ? r.players.length : 1), 0);
    /* a copy: the real joined / not joined state comes from the saved registrations */
    return Object.assign({}, t, { isJoined: !!t.isJoined || mine, joinedSlots: (t.joinedSlots || 0) + players });
  });
}

/* Registrations saved by join.html (playta_registrations):
   { id, username, matchId, gameId, gameName, matchType, slot, teamName, players, createdAt } */
function readRegistrations() {
  try {
    const r = JSON.parse(localStorage.getItem('playta_registrations') || '[]');
    return Array.isArray(r) ? r.filter((x) => x && typeof x === 'object' && x.matchId) : [];
  } catch (e) {
    return [];
  }
}

function currentUsername() {
  try {
    const s = JSON.parse(localStorage.getItem('playta_user_sess') || 'null');
    return s && s.loggedIn ? String(s.username || s.name || '').trim() : '';
  } catch (e) {
    return '';
  }
}

function escHtml(str) {
  return String(str == null ? '' : str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/* game of a match (admin list) + its name and icon for the cards */
function gameOfMatch(t) {
  const id = t.gameId || 'GAME-FF';
  return (readAdminGames() || []).find((g) => g.id === id) || null;
}
function matchGameName(t) {
  return t.gameName || (gameOfMatch(t) || {}).name || 'Free Fire Max';
}
function matchGameLogo(t) {
  const g = gameOfMatch(t);
  return g && g.logoUrl ? resolveGameLogo(g.logoUrl) : 'images/ff-icon.png';
}

/* Formats milliseconds remaining as "02h 15m 30s", or "LIVE"
   once the match has started. Used by both card types. */
function formatCountdown(msRemaining) {
  if (msRemaining <= 0) return 'LIVE';
  const totalSeconds = Math.floor(msRemaining / 1000);
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(h)}h ${pad(m)}m ${pad(s)}s`;
}

function formatMatchDate(timestamp) {
  const d = new Date(timestamp);
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

/* Maps a match's entry fee to the "Per Kill" amount shown on the
   card (a display-only mapping — not the same as the perKillPrize
   field stored on the tournament object). Falls back to the raw
   entry fee if a value isn't in the table, so new fee tiers don't
   silently show nothing. */
const ENTRY_FEE_TO_PER_KILL = {
  5: 4,
  10: 8,
  20: 18,
  50: 55,
  100: 110,
  500: 510,
  1000: 1100
};

function getDisplayPerKill(entryFee) {
  return ENTRY_FEE_TO_PER_KILL[entryFee] ?? entryFee;
}

function getJoinButtonState(t, capacity, isFull) {
  if (t.isJoined) return { label: 'Joined', cls: 'registered', disabled: 'disabled' };
  if (isFull) return { label: 'MATCH FULL', cls: 'full', disabled: 'disabled' };
  return { label: 'Join Match', cls: '', disabled: '' };
}

/* ── Home page card: Free/Mega matches ──
   Bold big prize number, Free entry badge, live countdown
   instead of a static time, small right-aligned button. */
function buildFreeMatchCard(t) {
  const capacity = matchCapacity(t);
  const isFull = t.joinedSlots >= capacity;
  const spotsLeft = Math.max(0, capacity - t.joinedSlots);
  const fillPercent = Math.min(100, Math.round((t.joinedSlots / capacity) * 100));
  const btn = getJoinButtonState(t, capacity, isFull);
  const msRemaining = t.startsAt - Date.now();

  return `
      <article class="match-card" data-match-id="${t.matchId}" data-starts-at="${t.startsAt}">
        <div class="match-card-top">
          <div class="match-card-id">
            <img src="${escHtml(matchGameLogo(t))}" alt="" class="match-card-logo">
            <span class="match-card-name">${escHtml(matchGameName(t))} - Match ${escHtml(t.matchId)}</span>
          </div>
          <span class="match-type-tag">${t.type}</span>
        </div>

        <div class="free-card-grid">
          <div class="free-card-prize">
            <span class="free-card-prize-label">Prize Pool</span>
            <span class="free-card-prize-value">${formatUnits(t.totalPrizePool)}</span>
          </div>
          <span class="free-card-entry-badge">Free Entry</span>
        </div>

        <div class="free-card-datetime">
          <div class="free-card-dt-col">
            <span class="free-card-dt-label">Date</span>
            <span class="free-card-dt-value">${formatMatchDate(t.startsAt)}</span>
          </div>
          <div class="free-card-dt-col align-right">
            <span class="free-card-dt-label">Starts In</span>
            <span class="free-card-dt-value js-countdown" data-starts-at="${t.startsAt}">${formatCountdown(msRemaining)}</span>
          </div>
        </div>

        <div class="match-card-bottom-row">
          <div class="match-progress-wrap flex-grow">
            <div class="match-progress-labels">
              <span>${t.joinedSlots}/${capacity} joined</span>
              <span class="match-spots-left">${spotsLeft} spots left</span>
            </div>
            <div class="match-progress-track">
              <div class="match-progress-fill" style="width:${fillPercent}%"></div>
            </div>
          </div>
          <button class="match-join-btn-small ${btn.cls}" ${btn.disabled}>
            ${btn.label}
          </button>
        </div>

        <button type="button" class="match-rules-btn" data-match-id="${escHtml(t.matchId)}">Match Rules</button>

        ${renderRoomBox(t)}
      </article>
    `;
}

/* ── Tournament List card: Paid matches ──
   Cyan rules box, full 2x2 data grid (Date, Live Timer,
   Prize Pool, Entry Fee), small right-aligned button,
   Room ID/Password security box underneath. */
function buildPaidMatchCard(t) {
  const capacity = matchCapacity(t);
  const isFull = t.joinedSlots >= capacity;
  const spotsLeft = Math.max(0, capacity - t.joinedSlots);
  const fillPercent = Math.min(100, Math.round((t.joinedSlots / capacity) * 100));
  const btn = getJoinButtonState(t, capacity, isFull);
  const msRemaining = t.startsAt - Date.now();

  return `
      <article class="match-card" data-match-id="${t.matchId}" data-starts-at="${t.startsAt}">
        <div class="match-card-top">
          <div class="match-card-id">
            <img src="${escHtml(matchGameLogo(t))}" alt="" class="match-card-logo">
            <span class="match-card-name">${escHtml(matchGameName(t))} - Match ${escHtml(t.matchId)}</span>
          </div>
          <span class="match-type-tag">${t.type}</span>
        </div>

        <div class="match-title-row">${t.matchTitle}</div>

        <div class="match-stats-grid">
          <div class="match-stat">
            <span class="match-stat-label">Date</span>
            <span class="match-stat-value">${formatMatchDate(t.startsAt)}</span>
          </div>
          <div class="match-stat">
            <span class="match-stat-label">Starts In</span>
            <span class="match-stat-value match-stat-timer js-countdown" data-starts-at="${t.startsAt}">${formatCountdown(msRemaining)}</span>
          </div>
          <div class="match-stat">
            <span class="match-stat-label">Prize Pool</span>
            <span class="match-stat-value neon">${formatUnits(t.totalPrizePool)}</span>
          </div>
          <div class="match-stat">
            <span class="match-stat-label">Per Kill</span>
            <span class="match-stat-value neon">${formatUnits(getDisplayPerKill(t.entryFee))}</span>
          </div>
        </div>

        <div class="match-card-bottom-row">
          <div class="match-progress-wrap flex-grow">
            <div class="match-progress-labels">
              <span>${t.joinedSlots}/${capacity} joined</span>
              <span class="match-spots-left">${spotsLeft} spots left</span>
            </div>
            <div class="match-progress-track">
              <div class="match-progress-fill" style="width:${fillPercent}%"></div>
            </div>
          </div>
          <button class="match-join-btn-small ${btn.cls}" ${btn.disabled}>
            <span class="join-btn-fee">${formatUnits(t.entryFee)}</span><span class="join-btn-sep">|</span>${btn.label}
          </button>
        </div>

        <button type="button" class="match-rules-btn" data-match-id="${escHtml(t.matchId)}">Match Rules</button>

        ${renderRoomBox(t)}
      </article>
    `;
}

/* Wires up the "Join Match" buttons inside any container that was
   filled using buildMatchCardHtml (Home featured list or the
   full Tournament List). Re-renders both lists on success so
   they never fall out of sync. */
function bindMatchJoinButtons(container, onJoinedRerender) {
  container.querySelectorAll('.match-join-btn-small:not(.full):not(.registered)').forEach((btn) => {
    btn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();

      const card    = btn.closest('.match-card');
      const matchId = card.dataset.matchId;
      const match   = getAllTournaments().find((t) => t.matchId === matchId);
      if (!match) return;

      /* ── 1. Save selectedMatchId for join.html ── */
      localStorage.setItem('selectedMatchId', match.matchId);

      /* ── 2. Build match in format join.html expects ── */
      const matchForJoin = {
        id:         match.matchId,
        gameId:     match.gameId || 'GAME-FF',   /* old matches have no gameId = Free Fire */
        matchType:  match.type,
        title:      (match.gameName || gameNameById(match.gameId)) + ' - Match ' + match.matchId,
        gameName:   match.gameName || gameNameById(match.gameId),
        teamSize:   match.teamSize  || 0,
        slotCount:  match.slotCount || 0,
        entryFee:   match.entryFee,
        totalSlots: match.totalSlots,
        prizePool:  match.totalPrizePool,
        perKill:    match.perKillPrize,
        map:        match.matchTitle || '',
        category:   match.category || 'daily'
      };

      /* ── 3. Save to upcoming_matches localStorage ── */
      let upcoming = [];
      try { upcoming = JSON.parse(localStorage.getItem('upcoming_matches')) || []; } catch(e) {}
      const idx = upcoming.findIndex((m) => m.id === match.matchId);
      if (idx >= 0) upcoming[idx] = Object.assign({}, upcoming[idx], matchForJoin);   /* keep date, room, stream... */
      else upcoming.push(matchForJoin);
      localStorage.setItem('upcoming_matches', JSON.stringify(upcoming));

      /* ── 4. Navigate to slot selection page ── */
      localStorage.setItem('returnToList', '1');
      window.location.href = 'join.html';
    });
  });

  bindRoomBoxEvents(container);
}

/* name of a game from the admin list (Free Fire Max when unknown) */
function gameNameById(gameId) {
  const list = readAdminGames() || [];
  const g = list.find((x) => x.id === (gameId || 'GAME-FF'));
  return g ? g.name : 'Free Fire Max';
}

function renderPaidTournaments() {
  const scrollEl = document.getElementById('tlistScroll');
  if (!scrollEl) return;

  /* FREE FIRE LIST → Daily Tournaments only
     - Admin-created: category === 'daily'
     - Hardcoded (no category): entryFee > 0 fallback */
  const matches = getAllTournaments()
    .filter((t) => t.category ? t.category === 'daily' : t.entryFee > 0)
    .filter((t) => (t.gameId || 'GAME-FF') === currentListGameId);   /* only this game's matches */

  scrollEl.innerHTML = matches.length
    ? matches.map((t) => buildPaidMatchCard(t)).join('')
    : '<p style="color:#8B949E;text-align:center;padding:40px 20px;font-size:14px">No Daily Tournaments right now.<br>Check back soon!</p>';

  bindMatchJoinButtons(scrollEl, () => {
    renderPaidTournaments();
    renderHomeTournaments();
    renderMyMatches();
  });
}

/* Home page preview: only the top 2 free-entry tournaments
   (the soonest-starting, biggest draws), using the exact same
   card design as the Tournament List — including the Room
   ID/Password box, which only ever unlocks for matches the
   user has actually joined. */
function renderHomeTournaments() {
  const listEl = document.getElementById('homeFeaturedList');
  if (!listEl) return;

  /* HOME PAGE → Mega Tournaments only
     - Admin-created: category === 'mega'
     - Hardcoded (no category): entryFee === 0 fallback */
  const featured = getAllTournaments()
    .filter((t) => t.category ? t.category === 'mega' : t.entryFee === 0)
    .sort((a, b) => a.startsAt - b.startsAt)
    .slice(0, 10);

  listEl.innerHTML = featured.length
    ? featured.map((t) => buildFreeMatchCard(t)).join('')
    : '<p style="color:#8B949E;text-align:center;padding:40px 20px;font-size:14px">No Mega Tournaments right now.<br>Check back soon!</p>';

  bindMatchJoinButtons(listEl, () => {
    renderHomeTournaments();
    renderPaidTournaments();
    renderMyMatches();
  });
}

function openTournamentListView(gameId) {
  const view = document.getElementById('tournamentListView');
  if (!view) return;
  currentListGameId = gameId || 'GAME-FF';

  /* header shows the name + icon of the game that was tapped */
  const game = (readAdminGames() || []).find((g) => g.id === currentListGameId);
  const titleEl = view.querySelector('.tlist-header-title');
  const logoEl  = view.querySelector('.tlist-header-logo');
  if (titleEl) titleEl.textContent = game ? game.name : 'Free Fire Max';
  if (logoEl && game) logoEl.src = resolveGameLogo(game.logoUrl);
  renderPaidTournaments();
  view.classList.add('show');
}

function closeTournamentListView() {
  const view = document.getElementById('tournamentListView');
  if (!view) return;
  view.classList.remove('show');
}

function initTournamentListView() {
  const backBtn = document.getElementById('tlistBackBtn');
  if (backBtn) {
    backBtn.addEventListener('click', closeTournamentListView);
  }
}

/* ───────────────────────────────
   MY MATCHES
   Pulls registered matches straight from the shared
   `tournaments` array (isJoined === true) — one
   source of truth, no duplicate data to keep in sync.
─────────────────────────────── */

function formatMatchTime(timestamp) {
  const d = new Date(timestamp);
  return d.toLocaleString('en-IN', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: true
  });
}

/* ───────────────────────────────
   MATCH RESULTS (Results tab)
   Demo-driven for now: tapping "Simulate Match End" on a
   joined match generates a leaderboard (3 dummy players +
   the current user with a random kill count), credits ONLY
   the current user's winnings to the wallet, and moves the
   match into the Results list. Dummy players show their own
   calculated winnings for display only — the wallet never
   touches their numbers.
─────────────────────────────── */
const completedMatches = []; // { match, leaderboard: [{rank, name, kills, winnings, isUser}] }

const DUMMY_OPPONENTS = ['SniperAlpha', 'GhostRecon99', 'BlazeFury', 'NightHawk_X', 'ViperStrike', 'ShadowByte'];

/* Core rule requested: Total Winnings = Kills × Per-Kill Rate.
   This function itself only ever credits the wallet — callers
   decide whose kills get passed in, and only the logged-in
   user's kills should ever reach this function. */
function calculateAndAddWinnings(userKills, perKillRate) {
  const winnings = userKills * perKillRate;

  winningBalance += winnings;
  syncWalletUI();

  showToast(`Congratulations! ${formatUnits(winnings)} added to your Winnings Balance.`, 'ok');

  return winnings;
}

function simulateMatchEnd(match) {
  const userKills = Math.floor(Math.random() * 12) + 1; // 1–12 kills, demo only
  const userWinnings = calculateAndAddWinnings(userKills, getDisplayPerKill(match.entryFee));

  // 5 dummy opponents (plus the user = 6 total rows) so the
  // leaderboard looks like a real match. Kill counts are drawn
  // from distinct ranges so the top 3 clearly stand out from
  // the rest once everyone is ranked — their winnings are
  // calculated the same way for display only; they never touch
  // the wallet.
  const shuffled = DUMMY_OPPONENTS.slice().sort(() => Math.random() - 0.5).slice(0, 5);
  const killRanges = [
    [14, 18], // big standout play — likely to land in the top 3
    [10, 13],
    [7, 9],
    [3, 6],
    [0, 3]
  ];

  const opponents = shuffled.map((name, i) => {
    const [min, max] = killRanges[i];
    const kills = Math.floor(Math.random() * (max - min + 1)) + min;
    return { name, kills, winnings: kills * getDisplayPerKill(match.entryFee), isUser: false };
  });

  const players = [
    { name: playerProfile.ffName || 'You', kills: userKills, winnings: userWinnings, isUser: true },
    ...opponents
  ];

  // Rank by kills descending
  players.sort((a, b) => b.kills - a.kills);
  players.forEach((p, i) => { p.rank = i + 1; });

  completedMatches.unshift({ match, leaderboard: players });

  renderMyMatches();
}

function renderLeaderboardRow(p) {
  const rankClass = p.rank === 1 ? 'rank-gold' : p.rank === 2 ? 'rank-silver' : p.rank === 3 ? 'rank-bronze' : '';
  const medal = p.rank === 1 ? '👑' : p.rank === 2 ? '🥈' : p.rank === 3 ? '🥉' : p.rank;

  return `
    <div class="result-row ${rankClass} ${p.isUser ? 'result-row-user' : ''}">
      <span class="result-rank">${medal}</span>
      <span class="result-name">${p.name}${p.isUser ? ' <span class="result-you-tag">YOU</span>' : ''}</span>
      <span class="result-kills">${p.kills}</span>
      <span class="result-winnings">${formatUnits(p.winnings)}</span>
    </div>
  `;
}

function renderResultsTab() {
  const listEl = document.getElementById('mmResultsList');
  if (!listEl) return;

  if (completedMatches.length === 0) {
    listEl.innerHTML = '<p class="mm-empty">No results yet — your finished matches will show up here.</p>';
    return;
  }

  listEl.innerHTML = completedMatches.map(({ match, leaderboard }) => `
    <div class="result-card">
      <div class="result-card-header">
        <span class="result-card-title">Free Fire Max - Match ${match.matchId}</span>
        <span class="match-type-tag">${match.type}</span>
      </div>
      <div class="result-table">
        <div class="result-row result-header-row">
          <span class="result-rank">Rank</span>
          <span class="result-name">Player</span>
          <span class="result-kills">Kills</span>
          <span class="result-winnings">Winnings</span>
        </div>
        ${leaderboard.map(renderLeaderboardRow).join('')}
      </div>
    </div>
  `).join('');
}

/* Where this player's slot is: "Team 5 · Wolves" or "Solo slot #12" */
function myRegistrationLine(m) {
  const me = currentUsername();
  const reg = readRegistrations().find((r) => r.matchId === m.matchId && r.username === me);
  if (!reg || !reg.slot) return '';
  if (reg.slot.type === 'solo') return 'Solo slot #' + reg.slot.number;
  return 'Team ' + reg.slot.number + (reg.teamName ? ' · ' + reg.teamName : '');
}

const LIVE_WINDOW_MS = 3 * 60 * 60 * 1000;   /* after 3 h without a result: "Result pending" */

function myMatchCardHtml(m, state) {
  const isDemo = tournaments.some((t) => t.matchId === m.matchId);
  const slotLine = myRegistrationLine(m);
  const badge = state === 'live'
    ? ((Date.now() - m.startsAt) < LIVE_WINDOW_MS ? 'LIVE' : 'Result pending')
    : 'Registered';
  return `
      <article class="t-card" data-match-id="${escHtml(m.matchId)}">
        <div class="t-card-top">
          <div class="t-game-icon"><img src="${escHtml(matchGameLogo(m))}" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:inherit"></div>
          <div class="t-card-info">
            <div class="t-name">${escHtml(matchGameName(m))} - Match ${escHtml(m.matchId)}</div>
            <div class="t-time">${escHtml(formatMatchTime(m.startsAt))}</div>
          </div>
          <div class="t-mode">${escHtml(m.type)}</div>
        </div>

        <div class="mm-card-title-row">${escHtml(m.matchTitle)}</div>
        ${slotLine ? `<div class="mm-slot-line">${escHtml(slotLine)}</div>` : ''}

        <div class="t-stats">
          <div class="t-stat">
            <span class="t-stat-label">Prize Pool</span>
            <span class="t-stat-value prize">${formatUnits(m.totalPrizePool)}</span>
          </div>
          <div class="t-stat">
            <span class="t-stat-label">Per Kill</span>
            <span class="t-stat-value prize">${formatUnits(m.perKillPrize)}</span>
          </div>
        </div>

        <span class="mm-registered-badge ${state === 'live' ? 'is-live' : ''}">${escHtml(badge)}</span>
        <button type="button" class="match-rules-btn" data-match-id="${escHtml(m.matchId)}">Match Rules</button>

        ${renderRoomBox(m)}

        ${isDemo ? `<button class="mm-simulate-btn" data-match-id="${escHtml(m.matchId)}">Simulate Match End (Demo)</button>` : ''}
      </article>`;
}

function renderMyMatches() {
  const upEl = document.getElementById('mmUpcomingList');
  const liveEl = document.getElementById('mmLiveList');
  if (!upEl) return;

  const completedIds = completedMatches.map(({ match }) => match.matchId);
  const mine = getAllTournaments().filter((t) => t.isJoined && !completedIds.includes(t.matchId));
  const now = Date.now();
  const live = mine.filter((t) => t.startsAt <= now);
  const upcoming = mine.filter((t) => t.startsAt > now);

  upEl.innerHTML = upcoming.length
    ? upcoming.map((m) => myMatchCardHtml(m, 'upcoming')).join('')
    : '<p class="mm-empty">You haven\'t registered for any upcoming match yet. Pick a game on Home and join a tournament!</p>';
  if (liveEl) {
    liveEl.innerHTML = live.length
      ? live.map((m) => myMatchCardHtml(m, 'live')).join('')
      : '<p class="mm-empty">No match of yours is live right now.</p>';
  }

  [upEl, liveEl].forEach((listEl) => {
    if (!listEl) return;
    listEl.querySelectorAll('.mm-simulate-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const match = tournaments.find((t) => t.matchId === btn.dataset.matchId);
        if (match) simulateMatchEnd(match);
      });
    });
    bindRoomBoxEvents(listEl);
  });
  renderResultsTab();
}

/* ───────────────────────────────
   MATCH RULES  (the "Match Rules" button on every match card)
   Shows map, mode, entry, prize, the game's rules (Admin -> Games)
   and the fixed fair-play list. Built here, no markup needed in index.html.
─────────────────────────────── */
const FAIR_PLAY_RULES = [
  'No hacks, cheats, scripts or any unfair help.',
  'No team-ups with other squads, ghosting or stream sniping.',
  'Upload only real, unedited result screenshots.',
  'Do not share the room ID or password with anyone.',
  'Admin decisions on results and disputes are final.'
];

function ensureRulesModal() {
  let m = document.getElementById('rulesModal');
  if (m) return m;
  m = document.createElement('div');
  m.className = 'modal-overlay';
  m.id = 'rulesModal';
  m.innerHTML =
    '<div class="modal-box">' +
      '<button type="button" class="modal-close-x" id="rulesCloseX" aria-label="Close">&times;</button>' +
      '<h2 class="modal-title">Match Rules</h2>' +
      '<div id="rulesBody"></div>' +
      '<button type="button" class="modal-close-btn" id="rulesCloseBtn">Got it</button>' +
    '</div>';
  document.body.appendChild(m);
  m.addEventListener('click', (e) => {
    const t = e.target;
    if (t === m || (t.closest && (t.closest('#rulesCloseX') || t.closest('#rulesCloseBtn')))) m.classList.remove('show');
  });
  return m;
}

function openRulesModal(matchId) {
  const t = getAllTournaments().find((x) => x.matchId === matchId);
  if (!t) return;
  const GF = window.PlaytaGameFields;
  const game = gameOfMatch(t) || { id: t.gameId || 'GAME-FF' };
  const gameRules = GF ? GF.rulesFor(game) : [];

  const size = Number(t.teamSize), slots = Number(t.slotCount);
  const format = size >= 1 && slots >= 1
    ? (size === 1 ? slots + ' players' : slots + ' teams of ' + size)
    : '';
  const mapName = t.mapName || (String(t.matchTitle || '').match(/-\s*([A-Za-z ]+?)\s*Map/i) || [])[1] || '';

  const rows = [
    ['Game', matchGameName(t)],
    ['Mode', t.type + (format ? ' · ' + format : '')],
    ['Map', mapName || '—'],
    ['Entry fee', t.entryFee > 0 ? formatUnits(t.entryFee) + ' per player' : 'Free'],
    ['Prize pool', formatUnits(t.totalPrizePool)],
    ['Per kill', formatUnits(t.perKillPrize)]
  ].map(([k, v]) => '<div class="rules-row"><span>' + escHtml(k) + '</span><b>' + escHtml(v) + '</b></div>').join('');

  const matchNote = t.matchTitle ? '<div class="rules-note">' + escHtml(t.matchTitle) + '</div>' : '';
  const list = (items) => '<ul class="rules-list">' + items.map((i) => '<li>' + escHtml(i) + '</li>').join('') + '</ul>';

  const modal = ensureRulesModal();      /* creates the box the first time */
  document.getElementById('rulesBody').innerHTML =
    '<div class="rules-grid">' + rows + '</div>' + matchNote +
    '<div class="profile-label">Points &amp; tie-breaker</div>' + list(gameRules) +
    '<div class="profile-label">Fair play</div>' + list(FAIR_PLAY_RULES);
  modal.classList.add('show');
}

document.addEventListener('click', (e) => {
  const btn = e.target && e.target.closest ? e.target.closest('.match-rules-btn') : null;
  if (!btn) return;
  e.preventDefault();
  e.stopPropagation();
  openRulesModal(btn.getAttribute('data-match-id'));
});

/* ───────────────────────────────
   ADMIN BANNERS on the Home slider
   Admin -> Content -> Banners. Active ones are added after the 3 team
   banners. A tap opens the banner's link (https://... or #matches).
─────────────────────────────── */
function safeBannerImage(url) {
  const u = String(url || '').trim();
  if (!u) return '';
  if (/^data:image\/(webp|png|jpe?g|gif);base64,[a-z0-9+/=]+$/i.test(u)) return u;
  if (/^https:\/\//i.test(u) && !/[\s"'()<>\\]/.test(u)) return u;
  return '';
}

function applyAdminBanners() {
  const track = document.getElementById('heroTrack');
  const dots = document.getElementById('heroDots');
  if (!track || !dots) return;
  let list = [];
  try { list = JSON.parse(localStorage.getItem('playta_banners') || '[]'); } catch (e) { list = []; }
  if (!Array.isArray(list)) return;

  const today = new Date().toISOString().slice(0, 10);
  list
    .filter((b) => b && b.enabled && safeBannerImage(b.imageUrl) &&
      (!b.scheduledFrom || b.scheduledFrom <= today) && (!b.scheduledTo || b.scheduledTo >= today))
    .sort((x, y) => (x.order || 99) - (y.order || 99))
    .slice(0, 5)
    .forEach((b) => {
      const slide = document.createElement('div');
      slide.className = 'hero-slide';
      slide.dataset.adminBanner = '1';
      slide.style.backgroundImage = 'url("' + safeBannerImage(b.imageUrl) + '")';
      slide.setAttribute('role', 'link');
      slide.setAttribute('aria-label', String(b.title || 'Banner'));
      const dest = String(b.destination || '').trim();
      let downX = null;
      slide.addEventListener('pointerdown', (e) => { downX = e.clientX; });
      slide.addEventListener('click', (e) => {
        if (downX !== null && Math.abs(e.clientX - downX) > 10) return;   /* a swipe, not a tap */
        if (/^https:\/\//i.test(dest)) window.open(dest, '_blank', 'noopener');
        else if (/^#(home|matches|leaderboard|wallet|profile)$/i.test(dest)) {
          const nav = document.querySelector('.bottom-nav [data-page="' + dest.slice(1).toLowerCase() + '"]');
          if (nav) nav.click();
        }
      });
      track.appendChild(slide);
      const dot = document.createElement('span');
      dot.className = 'hero-dot';
      dots.appendChild(dot);
    });
}

/* ── Shared 3-state Room ID/Password box ──
   State 1 — not registered:        strictly locked, red/grey lock
   State 2 — registered, > 1 min:   locked, cyan/yellow lock + note
   State 3 — registered, <= 1 min:  unlocked, shows Room ID/Password + Copy
   Used both in the Tournament List view and My Matches. */
function renderRoomBox(m) {
  const roomKey = m.matchId.replace('#', '');

  if (!m.isJoined) {
    return `
      <div class="mm-room-box state-unjoined" data-match-id="${m.matchId}" data-starts-at="${m.startsAt}" data-joined="false">
        <div class="mm-room-locked">
          <span class="mm-room-lock-icon"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg></span>
          <span class="mm-room-locked-text">Join the match to unlock Room ID &amp; Password.</span>
        </div>
      </div>`;
  }

  /* How many minutes before the start the details appear (admin sets it per
     match; the demo matches keep the old 1 minute). */
  const revealMins = Number(m.roomRevealMins) > 0 ? Number(m.roomRevealMins) : 1;
  const revealText = revealMins === 1 ? 'exactly 1 minute' : revealMins + ' minutes';
  const hasRoom = !!(String(m.roomId || '').trim() || String(m.roomPassword || '').trim());

  /* the open part: values + Copy button, or a plain note while the admin has not added the room yet */
  const openPart = hasRoom
    ? `
        <div class="mm-room-row">
          <span class="mm-room-label">Room ID</span>
          <span class="mm-room-value">${escHtml(m.roomId || '—')}</span>
        </div>
        <div class="mm-room-row">
          <span class="mm-room-label">Password</span>
          <span class="mm-room-value">${escHtml(m.roomPassword || '—')}</span>
        </div>
        <button type="button" class="mm-copy-btn" data-room-id="${escHtml(m.roomId || '')}" data-room-password="${escHtml(m.roomPassword || '')}">Copy Room Details</button>`
    : `
        <div class="mm-room-note">Room ID &amp; Password are not added yet. The admin will add them soon. Check this page again in a few minutes.</div>`;

  return `
    <div class="mm-room-box state-joined" id="room-${roomKey}" data-match-id="${escHtml(m.matchId)}" data-starts-at="${m.startsAt}" data-reveal-ms="${revealMins * 60000}" data-joined="true">
      <div class="mm-room-locked">
        <span class="mm-room-lock-icon"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg></span>
        <span class="mm-room-locked-text">You are registered! Room details will be revealed ${revealText} before the match.</span>
      </div>
      <div class="mm-room-unlocked">${openPart}
      </div>
    </div>`;
}

function bindRoomBoxEvents(container) {
  container.querySelectorAll('.mm-copy-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const text = `Room ID: ${btn.dataset.roomId}\nPassword: ${btn.dataset.roomPassword}`;
      copyToClipboard(text);
    });
  });
}

function copyToClipboard(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text)
      .then(() => showToast('Room Details Copied!', 'ok'))
      .catch(() => showToast('Could not copy — try again.'));
  } else {
    // Fallback for older browsers without Clipboard API
    const temp = document.createElement('textarea');
    temp.value = text;
    document.body.appendChild(temp);
    temp.select();
    try {
      document.execCommand('copy');
      showToast('Room Details Copied!', 'ok');
    } catch (e) {
      showToast('Could not copy — try again.');
    }
    document.body.removeChild(temp);
  }
}

/* Runs every second. For each registered room box, flips
   to "unlocked" once we're inside the 1-minute window
   before the match start time. Unregistered boxes never
   unlock no matter how close the match gets. */
function checkRoomUnlocks() {
  document.querySelectorAll('.mm-room-box[data-joined="true"]').forEach((box) => {
    const startsAt = Number(box.dataset.startsAt);
    const timeLeft = startsAt - Date.now();
    const revealMs = Number(box.dataset.revealMs) || 60 * 1000;

    box.classList.toggle('unlocked', timeLeft <= revealMs);
  });
}

/* Updates every live countdown on screen (Home free-match cards
   and Tournament List paid-match cards) once a second. Switches
   to a "LIVE" pulsing style once the match has actually started,
   instead of showing a negative countdown. */
function tickAllCountdowns() {
  document.querySelectorAll('.js-countdown').forEach((el) => {
    const startsAt = Number(el.dataset.startsAt);
    const msRemaining = startsAt - Date.now();
    const isLive = msRemaining <= 0;

    el.textContent = isLive ? 'LIVE' : formatCountdown(msRemaining);
    el.classList.toggle('is-live', isLive);
  });
}

function initMyMatchesSubtabs() {
  const tabs = document.querySelectorAll('.mm-subtab');

  tabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      const target = tab.dataset.mmtab; // "upcoming" or "results"

      tabs.forEach((t) => t.classList.remove('active'));
      tab.classList.add('active');

      document.querySelectorAll('.mm-panel').forEach((panel) => {
        panel.classList.remove('active');
      });
      document.getElementById(`mm-${target}`).classList.add('active');
    });
  });
}

function initMyMatches() {
  renderMyMatches();
  initMyMatchesSubtabs();
  /* a match moves from Upcoming to Live by itself when its time comes */
  setInterval(renderMyMatches, 30000);
}

/* Single global heartbeat: ticks every visible countdown timer
   and re-checks room-unlock states once a second. Runs for the
   lifetime of the app — Home, Tournament List, and My Matches
   all read from the same clock. */
function startGlobalTicker() {
  checkRoomUnlocks();
  tickAllCountdowns();
  setInterval(() => {
    checkRoomUnlocks();
    tickAllCountdowns();
  }, 1000);
}
