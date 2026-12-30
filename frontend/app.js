/* Smart Canteen Hub — Unified Student & Admin Frontend (Offline-Ready) */

const API = "";
const STORAGE_TOKEN = "sch_token";
const STORAGE_USER = "sch_user";
const STORAGE_CART = "sch_cart";
const STORAGE_LITE = "sch_lite";

function safeParseJson(raw, fallback) {
  try {
    return raw ? JSON.parse(raw) : fallback;
  } catch (_) {
    return fallback;
  }
}

let authToken = localStorage.getItem(STORAGE_TOKEN) || "";
let currentUser = safeParseJson(localStorage.getItem(STORAGE_USER), null);
let cart = safeParseJson(localStorage.getItem(STORAGE_CART), { canteenId: null, canteenName: "", items: {} });

let canteens = safeParseJson(localStorage.getItem("sch_canteens"), []);
let selectedCanteenId = canteens.length ? canteens[0].id : null;
let selectedCategory = "All";
let vegOnly = false;
let rescueOnly = false;
let budgetMax = 0;
let activeGroup = null;
let allMenuCache = safeParseJson(localStorage.getItem("sch_menu"), []);
let menuItems = [];
let myOrders = safeParseJson(localStorage.getItem("sch_orders"), []);
let lastKnownStatuses = {};
let soundEnabled = true;
let qrBlobCache = {};
let flippedCards = new Set();

// Admin state
let editingItemId = null;
let adminAnalytics = null;
let chartMetric = "revenue";
let adminOrdersCache = [];

// ---------------------------------------------------------------------------
// Utilities & Offline SVGs
// ---------------------------------------------------------------------------

function showToast(msg) {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => el.classList.remove("show"), 3000);
}

async function apiFetch(path, options = {}) {
  const headers = Object.assign({ "Content-Type": "application/json" }, options.headers || {});
  if (authToken) headers["Authorization"] = `Bearer ${authToken}`;
  const res = await fetch(`${API}${path}`, { ...options, headers });
  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      detail = data.detail || detail;
    } catch (_) {}
    if (res.status === 401 && detail.includes("Old session cleared")) {
      clearSession();
      if (document.body.dataset.page === "student") {
        updateAuthButton();
        applyStudentGateVisibility();
      }
    }
    throw new Error(detail);
  }
  const ctype = res.headers.get("content-type") || "";
  if (ctype.includes("application/json")) return res.json();
  return res;
}

function getItemImage(item) {
  if (item.image_url) return item.image_url;
  const n = (item.name || "").toLowerCase();
  if (n.includes("idli")) return "/static/assets/items/idli.jpg";
  if (n.includes("parota") || n.includes("paratha")) return "/static/assets/items/parota.jpg";
  if (n.includes("vada")) return "/static/assets/items/vada.jpg";
  if (n.includes("bonda")) return "/static/assets/items/bonda.jpg";
  if (n.includes("chapati") || n.includes("roti")) return "/static/assets/items/chapati.jpg";
  if (n.includes("non-veg meals") || n.includes("non veg meals")) return "/static/assets/items/nonveg_meals.jpg";
  if (n.includes("meals") || n.includes("thali")) return "/static/assets/items/meals.jpg";
  if (n.includes("puff")) return "/static/assets/items/puff.jpg";
  if (n.includes("samosa")) return "/static/assets/items/samosa.jpg";
  if (n.includes("roll")) return "/static/assets/items/roll.jpg";
  if (n.includes("cake") || n.includes("pastry")) return "/static/assets/items/cake.jpg";
  if (n.includes("chocolate")) return "/static/assets/items/chocolate.jpg";
  if (n.includes("cool drink") || n.includes("soda") || n.includes("cola")) return "/static/assets/items/cooldrink.jpg";
  if (n.includes("ice cream") || n.includes("icecream")) return "/static/assets/items/icecream.jpg";
  if (n.includes("fried rice") || n.includes("rice")) return "/static/assets/items/fried_rice.jpg";
  if (n.includes("noodles")) return "/static/assets/items/noodles.jpg";
  if (n.includes("mango")) return "/static/assets/items/mango_shake.jpg";
  if (n.includes("milkshake") || n.includes("shake")) return "/static/assets/items/milkshake.jpg";
  if (n.includes("juice")) return "/static/assets/items/juice.jpg";
  if (n.includes("biscuit")) return "/static/assets/items/biscuits.jpg";
  if (n.includes("stationary") || n.includes("pen") || n.includes("book")) return "/static/assets/items/stationary.jpg";
  if (n.includes("veg biryani")) return "/static/assets/items/veg_biryani.jpg";
  if (n.includes("biryani")) return "/static/assets/items/biryani.jpg";
  if (n.includes("manchuria")) return "/static/assets/items/manchuria.jpg";

  const cat = (item.category || "").toLowerCase();
  if (cat === "tiffins") return "/static/assets/items/idli.jpg";
  if (cat === "meals") return "/static/assets/items/meals.jpg";
  if (cat === "biryani") return "/static/assets/items/biryani.jpg";
  if (cat === "juice") return "/static/assets/items/juice.jpg";
  if (cat === "fast foods") return "/static/assets/items/noodles.jpg";
  if (cat === "snacks") return "/static/assets/items/samosa.jpg";
  return null;
}

function categorySvg(category) {
  const colors = {
    Snacks: "#d97706",
    Tiffins: "#059669",
    Juice: "#0284c7",
    Meals: "#7c3aed",
    "Fast Foods": "#dc2626",
    Biryani: "#b45309",
  };
  const c = colors[category] || "#141413";
  return `<svg width="44" height="44" viewBox="0 0 48 48" fill="none" aria-hidden="true">
    <circle cx="24" cy="24" r="20" fill="${c}18" stroke="${c}" stroke-width="2"/>
    <path d="M15 27h18a8 8 0 0 1-16 0Z" fill="${c}33" stroke="${c}" stroke-width="2"/>
    <path d="M18 19c0-2 2-3 2-5M24 18c0-2 2-3 2-5M30 19c0-2 2-3 2-5" stroke="${c}" stroke-width="2" stroke-linecap="round"/>
  </svg>`;
}

function playReadyChime() {
  if (!soundEnabled) return;
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.16);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.36);
  } catch (_) {}
}

function fmtTime(iso) {
  if (!iso) return "—";
  const d = new Date(iso + (iso.endsWith("Z") ? "" : "Z"));
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function statusPillClass(st) {
  return `pill pill-${st.toLowerCase()} ${st === "Ready" ? "pill-pulse" : ""}`;
}

function saveSession(authRes) {
  authToken = authRes.access_token;
  currentUser = authRes.user;
  localStorage.setItem(STORAGE_TOKEN, authToken);
  localStorage.setItem(STORAGE_USER, JSON.stringify(currentUser));
  if (currentUser?.role === "student") {
    document.documentElement.classList.add("has-student-session");
  }
}

function clearSession() {
  authToken = "";
  currentUser = null;
  myOrders = [];
  localStorage.removeItem(STORAGE_TOKEN);
  localStorage.removeItem(STORAGE_USER);
  localStorage.removeItem("sch_orders");
  document.documentElement.classList.remove("has-student-session");
}

// ---------------------------------------------------------------------------
// People-Free Cinematic Motion Reel
// ---------------------------------------------------------------------------

const CANTEEN_MEDIA = {
  1: {
    photos: [
      "/static/assets/canteens/annapurna_main.jpg",
      "/static/assets/canteens/annapurna_sign.jpg",
      "/static/assets/canteens/annapurna_pavilion.jpg",
    ],
  },
  2: {
    photos: [
      "/static/assets/canteens/dharithri_main.jpg",
      "/static/assets/canteens/dharithri_counter.jpg",
    ],
  },
  3: {
    photos: [
      "/static/assets/canteens/foodbites_main.jpg",
    ],
  },
};

const cineState = {
  initialized: false,
  photoIdx: 0,
  timer: null,
};

function initCampus3D() {
  if (cineState.initialized) return;
  const nextBtn = document.getElementById("switch-angle-btn");

  if (nextBtn) {
    nextBtn.addEventListener("click", () => {
      const media = CANTEEN_MEDIA[selectedCanteenId];
      if (!media || !media.photos.length) return;
      cineState.photoIdx = (cineState.photoIdx + 1) % media.photos.length;
      update3DAccentForCanteen();
    });
  }

  cineState.timer = setInterval(() => {
    const media = CANTEEN_MEDIA[selectedCanteenId];
    if (media && media.photos.length > 1) {
      cineState.photoIdx = (cineState.photoIdx + 1) % media.photos.length;
      update3DAccentForCanteen();
    }
  }, 6000);

  cineState.initialized = true;
  update3DAccentForCanteen();
}

function update3DAccentForCanteen() {
  const active = canteens.find((c) => c.id === selectedCanteenId);
  const cap = document.getElementById("hero-3d-canteen-name");
  const photoEl = document.getElementById("canteen-photo");
  const phEl = document.getElementById("canteen-placeholder");
  const nextBtn = document.getElementById("switch-angle-btn");

  if (cap && active) cap.textContent = active.name.toUpperCase();
  if (!photoEl || !phEl) return;

  const media = CANTEEN_MEDIA[selectedCanteenId];
  if (!media || !media.photos.length) {
    photoEl.classList.add("hidden");
    phEl.classList.remove("hidden");
    phEl.innerHTML = `<div><strong>${active ? active.name : "Canteen"}</strong><div style="opacity:0.7;margin-top:4px;font-size:12px;">Send photos for this canteen to feature here</div></div>`;
    if (nextBtn) nextBtn.classList.add("hidden");
    return;
  }

  phEl.classList.add("hidden");
  photoEl.classList.remove("hidden");

  const idx = cineState.photoIdx % media.photos.length;
  photoEl.style.opacity = "0.35";
  setTimeout(() => {
    photoEl.src = media.photos[idx];
    photoEl.style.opacity = "1";
  }, 180);
  if (nextBtn) {
    nextBtn.classList.toggle("hidden", media.photos.length <= 1);
    nextBtn.textContent = "Next Angle";
  }
}

// ---------------------------------------------------------------------------
// Student App Logic
// ---------------------------------------------------------------------------

async function initStudentPage() {
  const splash = document.getElementById("intro-splash");
  const isOAuthReturn = (window.location.hash + window.location.search).includes("access_token=") || (window.location.hash + window.location.search).includes("error=");
  const hasExistingSession = Boolean(authToken && currentUser?.role === "student");
  if (splash) {
    if (isOAuthReturn || hasExistingSession) {
      splash.remove();
    } else {
      setTimeout(() => {
        splash.classList.add("done");
        setTimeout(() => splash.remove(), 700);
      }, 1500);
    }
  }

  if (localStorage.getItem(STORAGE_LITE) === "1") {
    document.body.classList.add("lite-mode");
  }
  update3DToggleLabel();
  updateAuthButton();
  setupFrontGate();
  if (canteens.length) renderCanteenStrip();
  if (allMenuCache.length && selectedCanteenId) renderFilteredMenu();
  const dataPromise = Promise.all([loadCanteens(), loadMenu(true)]);
  if (isOAuthReturn) {
    await handleGoogleOAuthCallback();
    document.documentElement.classList.remove("oauth-completing");
  }
  applyStudentGateVisibility();
  await dataPromise;
  if (!menuItems.length && allMenuCache.length && selectedCanteenId) {
    renderFilteredMenu();
    renderPastOrderSuggestions();
  }
  initCampus3D();
  renderCartBar();
  if (authToken && currentUser?.role === "student") {
    if (myOrders.length) renderOrdersTracker();
    loadMyOrders();
  }

  document.getElementById("toggle-3d-btn").addEventListener("click", () => {
    document.body.classList.toggle("lite-mode");
    localStorage.setItem(STORAGE_LITE, document.body.classList.contains("lite-mode") ? "1" : "0");
    update3DToggleLabel();
    if (!document.body.classList.contains("lite-mode")) initCampus3D();
  });

  document.getElementById("toggle-sound-btn").addEventListener("click", (e) => {
    soundEnabled = !soundEnabled;
    e.target.textContent = soundEnabled ? "Chime: ON" : "Chime: OFF";
  });

  // Topbar Navigation & Profile Tabs
  document.getElementById("nav-menu-btn")?.addEventListener("click", () => switchTab("menu"));
  document.getElementById("nav-orders-btn")?.addEventListener("click", () => switchTab("profile", "orders"));
  setupPlanMyBreak();
  document.getElementById("profile-logout-btn")?.addEventListener("click", () => {
    clearSession();
    updateAuthButton();
    applyStudentGateVisibility();
    myOrders = [];
    renderOrdersTracker();
    renderPastOrderSuggestions();
    showToast("Signed out");
  });
  document.querySelectorAll(".profile-nav-item").forEach((btn) => {
    btn.addEventListener("click", () => switchProfileSubtab(btn.dataset.ptab));
  });

  // Filters
  document.getElementById("search-input").addEventListener("input", loadMenu);
  document.getElementById("veg-only-btn").addEventListener("click", (e) => {
    vegOnly = !vegOnly;
    e.currentTarget.classList.toggle("active", vegOnly);
    loadMenu();
  });
  document.getElementById("rescue-only-btn").addEventListener("click", (e) => {
    rescueOnly = !rescueOnly;
    e.currentTarget.classList.toggle("active", rescueOnly);
    loadMenu();
  });
  document.getElementById("budget-filter")?.addEventListener("change", (e) => {
    budgetMax = Number(e.target.value || 0);
    loadMenu();
  });
  updateBreakCountdown();
  setInterval(updateBreakCountdown, 30000);
  setupGroupOrdering();
  document.querySelectorAll("#category-chips .chip[data-cat]").forEach((chip) => {
    chip.addEventListener("click", () => {
      document.querySelectorAll("#category-chips .chip[data-cat]").forEach((c) => c.classList.remove("active"));
      chip.classList.add("active");
      selectedCategory = chip.dataset.cat;
      loadMenu();
    });
  });

  // Cart drawer
  document.getElementById("open-cart-btn").addEventListener("click", () => {
    renderCartDrawer();
    document.getElementById("cart-drawer-backdrop").classList.add("open");
  });
  document.getElementById("close-cart-btn").addEventListener("click", () => {
    document.getElementById("cart-drawer-backdrop").classList.remove("open");
  });
  document.getElementById("place-order-btn").addEventListener("click", placeOrder);
  document.getElementById("reorder-btn").addEventListener("click", reorderLastMeal);

  // Auth modal
  setupAuthModal();

  // Live 8-second polling (skips when tab is hidden)
  setInterval(async () => {
    if (document.hidden || !authToken || currentUser?.role !== "student") return;
    await Promise.all([loadCanteens(), loadMyOrders(true)]);
  }, 8000);
}

function applyStudentGateVisibility() {
  const gate = document.getElementById("front-gate");
  const shell = document.getElementById("student-app-shell");
  if (!gate || !shell) return;
  const loggedInStudent = Boolean(authToken && currentUser?.role === "student");
  gate.classList.toggle("hidden", loggedInStudent);
  shell.classList.toggle("hidden", !loggedInStudent);
  document.body.style.paddingBottom = loggedInStudent ? "88px" : "0";
}

async function handleGoogleOAuthCallback() {
  const raw = window.location.hash || window.location.search || "";
  if (!raw.includes("access_token=") && !raw.includes("error=")) return;
  const params = new URLSearchParams(raw.replace(/^[#?]/, ""));
  const errDesc = params.get("error_description") || params.get("error");
  if (errDesc) {
    history.replaceState(null, "", window.location.pathname);
    if (!authToken || currentUser?.role !== "student") {
      const friendly = errDesc.includes("state") ? "Google Sign-In expired — please tap Continue with Google again" : `Google Sign-In error: ${errDesc}`;
      showToast(friendly);
    }
    return;
  }
  const supaToken = params.get("access_token");
  if (!supaToken) return;
  history.replaceState(null, "", window.location.pathname);
  try {
    const res = await apiFetch("/api/auth/google", {
      method: "POST",
      body: JSON.stringify({ access_token: supaToken }),
    });
    saveSession(res);
    updateAuthButton();
    showToast(`Welcome, ${res.user.name}`);
  } catch (err) {
    showToast(err.message);
  }
}

function setupFrontGate() {
  const gate = document.getElementById("front-gate");
  if (!gate) return;
  let isReg = false;

  const nameWrap = document.getElementById("front-name-wrap");
  const submitBtn = document.getElementById("front-submit-btn");
  const heading = document.getElementById("front-heading");
  const regBtn = document.getElementById("front-toggle-reg-btn");

  const syncFormUI = () => {
    nameWrap.classList.toggle("hidden", !isReg);
    heading.textContent = isReg ? "Create student account" : "Welcome back";
    submitBtn.innerHTML = isReg ? "Create account &rarr;" : "Sign in &rarr;";
    regBtn.textContent = isReg ? "Already have an account? Sign in" : "New student? Create account";
  };

  regBtn.addEventListener("click", () => { isReg = !isReg; syncFormUI(); });

  const toggleFrontPw = document.getElementById("toggle-front-pw");
  const frontPw = document.getElementById("front-password");
  if (toggleFrontPw && frontPw) {
    toggleFrontPw.addEventListener("click", () => {
      const show = frontPw.type === "password";
      frontPw.type = show ? "text" : "password";
      toggleFrontPw.textContent = show ? "Hide" : "Show";
    });
  }

  const googleBtn = document.getElementById("front-google-btn");
  googleBtn?.addEventListener("click", async () => {
    googleBtn.disabled = true;
    const origHtml = googleBtn.innerHTML;
    googleBtn.textContent = "Redirecting to Google...";
    try {
      const cfg = await apiFetch("/api/config/supabase");
      const redirectTo = encodeURIComponent(window.location.origin + "/");
      window.location.href = `${cfg.supabase_url}/auth/v1/authorize?provider=google&prompt=select_account&redirect_to=${redirectTo}`;
    } catch (err) {
      googleBtn.disabled = false;
      googleBtn.innerHTML = origHtml;
      showToast("Could not start Google sign-in");
    }
  });

  document.getElementById("front-auth-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = document.getElementById("front-email").value.trim();
    const password = document.getElementById("front-password").value;
    const name = document.getElementById("front-name").value.trim();
    submitBtn.disabled = true;
    submitBtn.textContent = isReg ? "Creating account..." : "Signing in...";
    try {
      const endpoint = isReg ? "/api/auth/register" : "/api/auth/login";
      const body = isReg ? { name, email, password } : { email, password };
      const res = await apiFetch(endpoint, { method: "POST", body: JSON.stringify(body) });
      if (res.user.role !== "student") {
        throw new Error("Please sign in with a Student account");
      }
      saveSession(res);
      updateAuthButton();
      applyStudentGateVisibility();
      showToast(`Welcome, ${res.user.name}`);
      loadMyOrders();
    } catch (err) {
      showToast(err.message);
    } finally {
      submitBtn.disabled = false;
      syncFormUI();
    }
  });
}

function update3DToggleLabel() {
  const btn = document.getElementById("toggle-3d-btn");
  if (btn) btn.textContent = document.body.classList.contains("lite-mode") ? "3D: LITE" : "3D: ON";
}

function setupPlanMyBreak() {
  const modal = document.getElementById("plan-break-modal");
  if (!modal) return;
  const open = () => {
    modal.classList.add("open");
    document.getElementById("pb-result").innerHTML = "";
  };
  document.getElementById("plan-break-nav-btn")?.addEventListener("click", open);
  document.getElementById("plan-break-banner-btn")?.addEventListener("click", open);
  document.getElementById("close-plan-break-btn")?.addEventListener("click", () => modal.classList.remove("open"));

  document.getElementById("pb-generate-btn")?.addEventListener("click", async () => {
    const resEl = document.getElementById("pb-result");
    const slot = document.getElementById("pb-slot").value;
    const maxMins = Number(document.getElementById("pb-mins").value || 20);
    const budget = Number(document.getElementById("pb-budget").value || 100);
    const veg = document.getElementById("pb-veg").checked;

    if (!allMenuCache.length) {
      allMenuCache = await apiFetch("/api/menu");
    }

    const candidates = canteens
      .filter((c) => c.is_open && c.estimated_wait_mins <= maxMins)
      .sort((a, b) => a.estimated_wait_mins - b.estimated_wait_mins);

    const chosenCanteen = candidates[0] || canteens.find((c) => c.is_open);
    if (!chosenCanteen) {
      resEl.innerHTML = `<div style="color:var(--red);font-size:13px;">No canteens are currently open.</div>`;
      return;
    }

    const pool = allMenuCache
      .filter((m) => m.canteen_id === chosenCanteen.id && m.is_available && m.stock_qty > 0 && (!veg || m.is_veg))
      .sort((a, b) => (a.effective_price ?? a.price) - (b.effective_price ?? b.price));

    if (!pool.length) {
      resEl.innerHTML = `<div style="color:var(--muted);font-size:13px;">No matching in-stock items in ${chosenCanteen.name} yet. Add items from Admin Console first.</div>`;
      return;
    }

    const picked = [];
    let spent = 0;
    const main = pool.find((m) => ["Meals", "Biryani", "Tiffins", "Fast Foods", "Snacks"].includes(m.category) && (m.effective_price ?? m.price) <= budget) || pool[0];
    if (main && (main.effective_price ?? main.price) <= budget) {
      picked.push(main);
      spent += main.effective_price ?? main.price;
    }
    const drink = pool.find((m) => m.id !== main?.id && m.category === "Juice" && spent + (m.effective_price ?? m.price) <= budget);
    if (drink) {
      picked.push(drink);
      spent += drink.effective_price ?? drink.price;
    }

    if (!picked.length) {
      resEl.innerHTML = `<div style="color:var(--muted);font-size:13px;">No items under ₹${budget} in ${chosenCanteen.name}. Try increasing your budget.</div>`;
      return;
    }

    window._plannedBreak = { canteen: chosenCanteen, slot, items: picked };
    resEl.innerHTML = `<div class="panel" style="margin:0;background:var(--surface-alt);">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
        <strong>${chosenCanteen.name}</strong>
        <span class="pill pill-ready">~${chosenCanteen.estimated_wait_mins}m wait</span>
      </div>
      <div style="font-size:12.5px;margin-bottom:8px;">
        ${picked.map((p) => `<div>• <strong>${p.name}</strong> (₹${(p.effective_price ?? p.price).toFixed(0)})</div>`).join("")}
      </div>
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <span class="mono" style="font-weight:800;">Total: ₹${spent.toFixed(0)} · ${slot}</span>
        <button class="btn btn-sm btn-primary" type="button" onclick="applyBreakPlan()">Load into Tray &rarr;</button>
      </div>
    </div>`;
  });
}

window.applyBreakPlan = async function () {
  const plan = window._plannedBreak;
  if (!plan) return;
  await selectCanteen(plan.canteen.id);
  cart = { canteenId: plan.canteen.id, canteenName: plan.canteen.name, items: {} };
  for (const it of plan.items) {
    cart.items[it.id] = { qty: 1, item: it };
  }
  localStorage.setItem(STORAGE_CART, JSON.stringify(cart));
  const slotSel = document.getElementById("pickup-slot-select");
  if (slotSel) {
    const opt = Array.from(slotSel.options).find((o) => o.value === plan.slot && !o.disabled);
    if (opt) slotSel.value = plan.slot;
  }
  document.getElementById("plan-break-modal").classList.remove("open");
  renderMenuGrid();
  renderCartBar();
  renderCartDrawer();
  document.getElementById("cart-drawer-backdrop").classList.add("open");
  showToast(`Break plan loaded for ${plan.canteen.name}!`);
};

function switchTab(tab, profileSub = "orders") {
  const isMenu = tab === "menu";
  document.getElementById("nav-menu-btn")?.classList.toggle("active", isMenu);
  document.getElementById("nav-orders-btn")?.classList.toggle("active", !isMenu);
  document.getElementById("canteens-section")?.classList.toggle("hidden", !isMenu);
  document.getElementById("view-menu")?.classList.toggle("hidden", !isMenu);
  document.getElementById("view-profile")?.classList.toggle("hidden", isMenu);
  if (!isMenu) {
    updateProfileHeader();
    switchProfileSubtab(profileSub);
    if (authToken && currentUser?.role === "student") loadMyOrders();
  }
}

function updateProfileHeader() {
  const pn = document.getElementById("profile-name");
  const pe = document.getElementById("profile-email");
  if (pn && currentUser) pn.textContent = currentUser.name;
  if (pe && currentUser) pe.textContent = currentUser.email;
}

function switchProfileSubtab(sub) {
  document.querySelectorAll(".profile-nav-item").forEach((b) => {
    b.classList.toggle("active", b.dataset.ptab === sub);
  });
  ["orders", "favourites", "payments", "settings"].forEach((id) => {
    document.getElementById(`ptab-${id}`)?.classList.toggle("hidden", id !== sub);
  });
  if (sub === "favourites") renderFavourites();
  if (sub === "payments") renderPaymentsSummary();
}

function updateBreakCountdown() {
  const el = document.getElementById("break-countdown-text");
  if (!el) return;
  const now = new Date();
  const minsNow = now.getHours() * 60 + now.getMinutes();
  const slots = [
    { label: "10:15 AM Break", mins: 10 * 60 + 15 },
    { label: "1:00 PM Lunch", mins: 13 * 60 },
    { label: "3:15 PM Break", mins: 15 * 60 + 15 },
  ];

  // Disable past break slots in cart selector
  const sel = document.getElementById("pickup-slot-select");
  if (sel) {
    Array.from(sel.options).forEach((opt) => {
      if (!opt.dataset.hour) return;
      const slotMins = Number(opt.dataset.hour) * 60 + Number(opt.dataset.min);
      const passed = minsNow >= slotMins;
      opt.disabled = passed;
      opt.textContent = passed ? `${opt.value} (Passed)` : `${opt.value} (Pre-book)`;
    });
  }

  const next = slots.find((s) => s.mins > minsNow);
  if (next) {
    const diff = next.mins - minsNow;
    const h = Math.floor(diff / 60);
    const m = diff % 60;
    el.textContent = `Next Break (${next.label}) in ${h > 0 ? `${h}h ` : ""}${m}m — Pre-book now so kitchen preps your batch before bell`;
  } else {
    el.textContent = "All today's break slots passed — Order ASAP or pre-book for tomorrow's 10:15 AM Break";
  }
}

function renderPaymentsSummary() {
  const el = document.getElementById("payments-summary");
  if (!el) return;
  const totalSpend = myOrders.reduce((s, o) => s + o.total_amount, 0);
  const rescueSaved = myOrders.length * 15;
  el.innerHTML = `
    <div class="stat-box"><div class="stat-label">Total Campus Spend</div><div class="stat-val">₹${totalSpend.toFixed(0)}</div></div>
    <div class="stat-box"><div class="stat-label">Orders Placed</div><div class="stat-val">${myOrders.length}</div></div>
    <div class="stat-box"><div class="stat-label">Est. Queue &amp; Rescue Savings</div><div class="stat-val" style="color:var(--green);">₹${rescueSaved}</div></div>
  `;
}

async function loadCanteens() {
  try {
    canteens = await apiFetch("/api/canteens");
    localStorage.setItem("sch_canteens", JSON.stringify(canteens));
    if (!selectedCanteenId && canteens.length) {
      selectedCanteenId = canteens[0].id;
    }
    renderCanteenStrip();
    if (allMenuCache.length && selectedCanteenId) {
      renderFilteredMenu();
    renderPastOrderSuggestions();
    }
    const openCanteens = canteens.filter((c) => c.is_open);
    const fastest = openCanteens.sort((a, b) => a.estimated_wait_mins - b.estimated_wait_mins)[0];
    const fastestPill = document.getElementById("fastest-canteen-pill");
    if (fastestPill && fastest) {
      fastestPill.textContent = `Fastest: ${fastest.name} (~${fastest.estimated_wait_mins}m)`;
    }
    const active = canteens.find((c) => c.id === selectedCanteenId);
    const selBadge = document.getElementById("selected-canteen-badge");
    if (active && selBadge) {
      selBadge.textContent = `${active.name} · ~${active.estimated_wait_mins}m wait`;
    }
    if (active) update3DAccentForCanteen();
  } catch (err) {
    showToast(err.message);
  }
}

function renderCanteenStrip() {
  const strip = document.getElementById("canteen-strip");
  if (!strip) return;
  const fastestId = [...canteens].filter((c) => c.is_open).sort((a, b) => a.estimated_wait_mins - b.estimated_wait_mins)[0]?.id;
  strip.innerHTML = canteens
    .map((c) => {
      const media = CANTEEN_MEDIA[c.id];
      const photo = media?.photos?.[0];
      const isSel = c.id === selectedCanteenId;
      return `<button class="swiggy-canteen-card ${isSel ? "active" : ""}" data-cid="${c.id}" type="button">
        <div class="swiggy-photo-box">
          ${photo ? `<img src="${photo}" alt="${c.name}" decoding="async" />` : `<div class="swiggy-photo-fallback">${c.name}</div>`}
          <div class="swiggy-photo-overlay">
            <span>${c.id === fastestId ? "FASTEST QUEUE" : c.is_open ? "OPEN NOW" : "CLOSED"}</span>
            <span>${c.available_items} ITEMS</span>
          </div>
        </div>
        <div class="swiggy-card-title">${c.name}</div>
        <div class="swiggy-card-rating">
          <span class="star-dot">★</span>
          <span>~${c.estimated_wait_mins} mins · ${c.active_orders} in queue · ${c.active_orders >= 6 ? "Peak Rush" : c.active_orders >= 3 ? "Busy" : "Normal"}</span>
        </div>
        <div class="swiggy-card-sub">${c.location}</div>
      </button>`;
    })
    .join("");
  strip.querySelectorAll(".swiggy-canteen-card").forEach((btn) => {
    btn.addEventListener("click", () => selectCanteen(Number(btn.dataset.cid)));
  });
}

async function selectCanteen(cid) {
  if (cid === selectedCanteenId) return;
  selectedCanteenId = cid;
  renderCanteenStrip();
  const active = canteens.find((c) => c.id === selectedCanteenId);
  const selBadge = document.getElementById("selected-canteen-badge");
  if (active && selBadge) {
    selBadge.textContent = `${active.name} · ~${active.estimated_wait_mins}m wait`;
  }
  if (active) update3DAccentForCanteen();
  await loadMenu();
}

function renderFilteredMenu() {
  if (!selectedCanteenId || !allMenuCache.length) return;
  const q = (document.getElementById("search-input")?.value || "").trim().toLowerCase();
  menuItems = allMenuCache.filter((m) => {
    if (m.canteen_id !== selectedCanteenId) return false;
    if (selectedCategory !== "All" && m.category !== selectedCategory) return false;
    if (vegOnly && !m.is_veg) return false;
    if (rescueOnly && !m.is_rescue) return false;
    if (budgetMax > 0 && (m.effective_price ?? m.price) > budgetMax) return false;
    if (q && !m.name.toLowerCase().includes(q)) return false;
    return true;
  });
  renderMenuGrid();
}

function reconcileCartWithMenu() {
  if (!allMenuCache.length || !cart?.items) return;
  const byId = new Map(allMenuCache.map((m) => [m.id, m]));
  const nextItems = {};
  let changed = false;
  for (const [rawId, entry] of Object.entries(cart.items)) {
    const idNum = Number(rawId);
    let fresh = byId.get(idNum);
    if (!fresh && entry?.item?.name) {
      fresh = allMenuCache.find(
        (m) => m.name === entry.item.name && (!cart.canteenId || m.canteen_id === cart.canteenId)
      );
      if (fresh) changed = true;
    }
    if (fresh) {
      nextItems[fresh.id] = { qty: entry.qty, item: fresh };
      if (fresh.id !== idNum) changed = true;
    } else {
      changed = true;
    }
  }
  if (changed) {
    cart.items = nextItems;
    if (!Object.keys(nextItems).length) {
      cart.canteenId = null;
      cart.canteenName = "";
    }
    localStorage.setItem(STORAGE_CART, JSON.stringify(cart));
    renderCartBar();
  }
}

async function loadMenu(forceFetch = false) {
  try {
    if (forceFetch || !allMenuCache.length) {
      allMenuCache = await apiFetch("/api/menu");
      localStorage.setItem("sch_menu", JSON.stringify(allMenuCache));
      reconcileCartWithMenu();
    }
    renderFilteredMenu();
    renderPastOrderSuggestions();
  } catch (err) {
    showToast(err.message);
  }
}

function renderMenuGrid() {
  const grid = document.getElementById("menu-grid");
  if (!grid) return;
  if (!menuItems.length) {
    grid.innerHTML = `<div class="panel" style="grid-column:1/-1;text-align:center;color:var(--muted);">No matching items in this canteen.</div>`;
    return;
  }

  grid.innerHTML = menuItems
    .map((item) => {
      const inCartQty = cart.canteenId === item.canteen_id ? (cart.items[item.id]?.qty || 0) : 0;
      const soldOut = !item.is_available || item.stock_qty <= 0;
      return `<article class="menu-card">
        <div class="menu-thumb">
          ${(() => {
            const img = getItemImage(item);
            return img ? `<img src="${img}" alt="${item.name}" loading="lazy" />` : categorySvg(item.category);
          })()}
        </div>
        <div class="menu-body">
          <div class="menu-title-row" style="justify-content:space-between;">
            <span style="display:flex;align-items:center;gap:6px;min-width:0;">
              <span class="veg-badge ${item.is_veg ? "" : "non-veg"}" title="${item.is_veg ? "Veg" : "Non-Veg"}"></span>
              <span>${item.name}</span>
            </span>
            <button class="fav-btn" type="button" onclick="toggleFavourite(${item.id})" title="Save to Favourites">${favouriteIds.has(item.id) ? "❤️" : "🤍"}</button>
          </div>
          <div class="menu-sub-row">
            <span>${item.category} · ${item.canteen_name}</span>
            <span class="mono">${soldOut ? "Sold Out" : `${item.stock_qty} left`}</span>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            ${item.is_rescue ? `<span class="pill pill-ready">Food Rescue Deal</span>` : ""}
            ${item.is_quick_grab ? `<span class="pill pill-ready">Quick Grab</span>` : ""}
            ${/biryani|dosa|samosa|cold coffee|watermelon/i.test(item.name) ? `<span class="pill pill-placed">Campus Hit</span>` : ""}
            ${item.stock_qty > 0 && item.stock_qty <= 5 ? `<span class="pill pill-placed">Low Stock</span>` : ""}
            ${item.allergens ? `<span class="pill pill-completed" title="Allergens">${item.allergens}</span>` : ""}
          </div>
          <div class="menu-foot">
            <span class="price-tag">
              ₹${item.effective_price.toFixed(0)}
              ${item.is_rescue && item.effective_price < item.price ? `<s style="font-size:11px;color:var(--muted);margin-left:4px;">₹${item.price.toFixed(0)}</s>` : ""}
            </span>
            ${
              soldOut
                ? (() => {
                    const alt = (allMenuCache.length ? allMenuCache : menuItems).find(
                      (m) => m.canteen_id === item.canteen_id && m.id !== item.id && m.is_available && m.stock_qty > 0 && m.category === item.category
                    );
                    return alt
                      ? `<button class="btn btn-sm btn-ghost" type="button" onclick="updateCartItem(${alt.id}, 1)" title="Out of stock — try ${alt.name}">Try: ${alt.name.split(" ")[0]}</button>`
                      : `<button class="btn btn-sm" disabled>Sold Out</button>`;
                  })()
                : activeGroup
                ? `<button class="btn btn-sm btn-accent" type="button" onclick="addToGroupOrder(${item.id})">+ Group</button>`
                : inCartQty > 0
                ? `<div class="qty-stepper">
                    <button type="button" onclick="updateCartItem(${item.id}, -1)">−</button>
                    <span>${inCartQty}</span>
                    <button type="button" onclick="updateCartItem(${item.id}, 1)">+</button>
                  </div>`
                : `<button class="btn btn-sm btn-primary" type="button" onclick="updateCartItem(${item.id}, 1)">+ Add</button>`
            }
          </div>
        </div>
      </article>`;
    })
    .join("");
}

window.updateCartItem = function (itemId, delta) {
  const item = menuItems.find((m) => m.id === itemId) || cart.items[itemId]?.item;
  if (!item) return;

  if (cart.canteenId && cart.canteenId !== item.canteen_id && Object.keys(cart.items).length > 0) {
    const ok = confirm(
      `Your cart has items from ${cart.canteenName}. Switching to ${item.canteen_name} will clear your current cart. Continue?`
    );
    if (!ok) return;
    cart = { canteenId: item.canteen_id, canteenName: item.canteen_name, items: {} };
  }

  if (!cart.canteenId) {
    cart.canteenId = item.canteen_id;
    cart.canteenName = item.canteen_name;
  }

  const currentQty = cart.items[itemId]?.qty || 0;
  const nextQty = currentQty + delta;
  if (nextQty <= 0) {
    delete cart.items[itemId];
    if (Object.keys(cart.items).length === 0) {
      cart.canteenId = null;
      cart.canteenName = "";
    }
  } else {
    if (nextQty > item.stock_qty) {
      showToast(`Only ${item.stock_qty} left in stock`);
      return;
    }
    cart.items[itemId] = { qty: nextQty, item };
  }

  localStorage.setItem(STORAGE_CART, JSON.stringify(cart));
  renderMenuGrid();
  renderCartBar();
  renderCartDrawer();
};

function renderCartBar() {
  const bar = document.getElementById("cart-bar");
  const entries = Object.values(cart.items);
  const totalQty = entries.reduce((s, e) => s + e.qty, 0);
  const totalPrice = entries.reduce((s, e) => s + e.qty * (e.item.effective_price ?? e.item.price), 0);

  if (totalQty === 0) {
    bar.classList.add("hidden");
    return;
  }
  bar.classList.remove("hidden");
  bar.classList.remove("pop");
  void bar.offsetWidth;
  bar.classList.add("pop");
  document.getElementById("cart-bar-count").textContent = `${totalQty} item${totalQty > 1 ? "s" : ""}`;
  document.getElementById("cart-bar-total").textContent = `₹${totalPrice.toFixed(0)}`;
}

function renderCartDrawer() {
  const list = document.getElementById("cart-items-list");
  const entries = Object.values(cart.items);
  document.getElementById("cart-canteen-name").textContent = cart.canteenName
    ? `Ordering from: ${cart.canteenName}`
    : "Your tray is empty";

  if (!entries.length) {
    list.innerHTML = `<div style="color:var(--muted);font-size:13px;">Add items from any canteen menu to get started.</div>`;
    document.getElementById("cart-drawer-total").textContent = "₹0.00";
    document.getElementById("upsell-box").classList.add("hidden");
    return;
  }

  list.innerHTML = entries
    .map(
      ({ qty, item }) => `<div style="display:flex;justify-content:space-between;align-items:center;border:1px solid var(--border);border-radius:10px;padding:10px;background:var(--surface);">
        <div>
          <strong style="font-size:13px;">${item.name}</strong>
          <div class="mono" style="font-size:12px;color:var(--muted);">₹${item.price} × ${qty} = ₹${(item.price * qty).toFixed(0)}</div>
        </div>
        <div class="qty-stepper">
          <button type="button" onclick="updateCartItem(${item.id}, -1)">−</button>
          <span>${qty}</span>
          <button type="button" onclick="updateCartItem(${item.id}, 1)">+</button>
        </div>
      </div>`
    )
    .join("");

  const total = entries.reduce((s, e) => s + e.qty * (e.item.effective_price ?? e.item.price), 0);
  document.getElementById("cart-drawer-total").textContent = `₹${total.toFixed(2)}`;

  // Smart Food Pairing Engine (Biryani -> Cooldrink/Juice, Juice -> Snacks, etc.)
  const PAIRING_MAP = {
    Biryani: { cats: ["Juice", "Meals"], label: "Pairs great with Biryani" },
    "Fast Foods": { cats: ["Juice", "Snacks"], label: "Cool down your Fast Food" },
    Meals: { cats: ["Juice", "Snacks"], label: "Complete your Meal" },
    Tiffins: { cats: ["Juice", "Snacks"], label: "Add a drink or snack with Tiffins" },
    Snacks: { cats: ["Juice"], label: "Add a refreshing drink" },
    Juice: { cats: ["Snacks", "Fast Foods"], label: "Grab a crispy bite with your drink" },
  };

  const upsellBox = document.getElementById("upsell-box");
  const upsellTitle = document.getElementById("upsell-title");
  const upsellList = document.getElementById("upsell-list");
  const primaryEntry = entries.find((e) => PAIRING_MAP[e.item.category]);
  const rule = primaryEntry ? PAIRING_MAP[primaryEntry.item.category] : null;
  const pool = allMenuCache.length ? allMenuCache : menuItems;

  if (rule && upsellBox && upsellList) {
    const candidates = pool
      .filter(
        (m) =>
          m.canteen_id === cart.canteenId &&
          rule.cats.includes(m.category) &&
          m.is_available &&
          m.stock_qty > 0 &&
          !cart.items[m.id]
      )
      .slice(0, 2);

    if (candidates.length) {
      upsellBox.classList.remove("hidden");
      if (upsellTitle) upsellTitle.textContent = rule.label;
      upsellList.innerHTML = candidates
        .map(
          (c) => `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:8px 10px;">
            <div>
              <strong style="font-size:13px;">${c.name}</strong>
              <span style="display:block;font-size:11px;color:var(--muted);">${c.category} · ₹${(c.effective_price ?? c.price).toFixed(0)}</span>
            </div>
            <button class="btn btn-sm btn-primary" type="button" onclick="updateCartItem(${c.id}, 1)">+ Add</button>
          </div>`
        )
        .join("");
      return;
    }
  }
  if (upsellBox) upsellBox.classList.add("hidden");
}

let isSubmittingOrder = false;
async function placeOrder() {
  if (isSubmittingOrder) return;
  const entries = Object.values(cart.items);

  if (!entries.length) {
    showToast("Your cart is empty");
    return;
  }
  if (!authToken || currentUser?.role !== "student") {
    document.getElementById("cart-drawer-backdrop").classList.remove("open");
    applyStudentGateVisibility();
    showToast("Please sign in to place an order");
    return;
  }

  const btn = document.getElementById("place-order-btn");
  isSubmittingOrder = true;
  btn.disabled = true;
  btn.textContent = "Placing Order...";

  const requestId = `req-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const rawSlot = document.getElementById("pickup-slot-select")?.value || "ASAP (Immediate)";
  const orderTag = document.getElementById("order-tag-select")?.value || "";
  const pickupSlot = orderTag ? `${rawSlot} · ${orderTag}` : rawSlot;
  try {
    const order = await apiFetch("/api/orders", {
      method: "POST",
      body: JSON.stringify({
        canteen_id: cart.canteenId,
        pickup_slot: pickupSlot,
        request_id: requestId,
        items: entries.map((e) => ({ menu_item_id: e.item.id, quantity: e.qty })),
      }),
    });
    cart = { canteenId: null, canteenName: "", items: {} };
    localStorage.setItem(STORAGE_CART, JSON.stringify(cart));
    renderCartBar();
    renderCartDrawer();
    document.getElementById("cart-drawer-backdrop").classList.remove("open");
    showToast(`Order placed! Token: ${order.token_code}${order.pickup_otp ? ` · OTP: ${order.pickup_otp}` : ""} (${(order.orders_ahead || 0) === 0 ? "Next in line" : `${order.orders_ahead} ahead`})`);
    await loadMenu(true);
    await loadMyOrders();
    switchTab("profile", "orders");
  } catch (err) {
    showToast(err.message);
  } finally {
    isSubmittingOrder = false;
    btn.disabled = false;
    btn.textContent = "Place Order & Generate QR";
  }
}

async function reorderLastMeal() {
  if (!myOrders.length) return;
  const last = myOrders[0];
  await selectCanteen(last.canteen_id);
  cart = { canteenId: last.canteen_id, canteenName: last.canteen_name, items: {} };
  for (const oi of last.items) {
    const found = menuItems.find((m) => m.id === oi.menu_item_id && m.is_available && m.stock_qty >= oi.quantity);
    if (found) {
      cart.items[found.id] = { qty: oi.quantity, item: found };
    }
  }
  localStorage.setItem(STORAGE_CART, JSON.stringify(cart));
  renderMenuGrid();
  renderCartBar();
  renderCartDrawer();
  document.getElementById("cart-drawer-backdrop").classList.add("open");
}

async function loadMyOrders(isPoll = false) {
  try {
    myOrders = await apiFetch("/api/orders/my", { skipAuthReset: isPoll });
    localStorage.setItem("sch_orders", JSON.stringify(myOrders));
    document.getElementById("tracker-count").textContent = `(${myOrders.length})`;

    // Ready alert chime check
    let anyReady = false;
    for (const o of myOrders) {
      if (o.status === "Ready") anyReady = true;
      const prev = lastKnownStatuses[o.id];
      if (isPoll && prev && prev !== "Ready" && o.status === "Ready") {
        playReadyChime();
        showToast(`Token ${o.token_code} is READY at ${o.canteen_name}!`);
      }
      lastKnownStatuses[o.id] = o.status;
    }
    document.getElementById("ready-alert-banner").classList.toggle("hidden", !anyReady);

    // Reorder banner
    const rb = document.getElementById("reorder-banner");
    if (myOrders.length) {
      rb.classList.remove("hidden");
      const last = myOrders[0];
      document.getElementById("reorder-summary").textContent =
        `Last: ${last.items.map((i) => `${i.quantity}× ${i.item_name}`).join(", ")} (${last.canteen_name})`;
    } else {
      rb.classList.add("hidden");
    }

    renderOrdersTracker();
    renderPastOrderSuggestions();
  } catch (err) {
    if (!isPoll) showToast(err.message);
  }
}

async function fetchQrBlobUrl(orderId) {
  if (qrBlobCache[orderId]) return qrBlobCache[orderId];
  const res = await fetch(`${API}/api/orders/${orderId}/qr`, {
    headers: { Authorization: `Bearer ${authToken}` },
  });
  if (!res.ok) return "";
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  qrBlobCache[orderId] = url;
  return url;
}

window.toggleFlipPass = function (orderId) {
  if (flippedCards.has(orderId)) flippedCards.delete(orderId);
  else flippedCards.add(orderId);
  const el = document.getElementById(`pass-card-${orderId}`);
  if (el) el.classList.toggle("flipped", flippedCards.has(orderId));
};

window.downloadQrPass = async function (orderId, tokenCode) {
  const url = await fetchQrBlobUrl(orderId);
  if (!url) return showToast("Could not download QR");
  const a = document.createElement("a");
  a.href = url;
  a.download = `SmartCanteen_${tokenCode}.png`;
  a.click();
};

function renderPastOrderSuggestions() {
  const bar = document.getElementById("past-recs-bar");
  const list = document.getElementById("past-recs-list");
  if (!bar || !list) return;
  if (!myOrders.length || !allMenuCache.length) {
    bar.classList.add("hidden");
    return;
  }

  const itemCounts = new Map();
  const catCounts = new Map();
  for (const ord of myOrders) {
    for (const oi of ord.items || []) {
      itemCounts.set(oi.menu_item_id, (itemCounts.get(oi.menu_item_id) || 0) + oi.quantity);
      if (oi.category) catCounts.set(oi.category, (catCounts.get(oi.category) || 0) + oi.quantity);
    }
  }

  const scored = allMenuCache
    .filter((m) => m.is_available && m.stock_qty > 0 && (!selectedCanteenId || m.canteen_id === selectedCanteenId))
    .map((m) => {
      const exact = itemCounts.get(m.id) || 0;
      const catScore = catCounts.get(m.category) || 0;
      return { item: m, score: exact * 10 + catScore, exact };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4);

  if (!scored.length) {
    bar.classList.add("hidden");
    return;
  }

  bar.classList.remove("hidden");
  list.innerHTML = scored
    .map(({ item, exact }) => {
      const img = getItemImage(item);
      const tag = exact > 0 ? "Ordered before" : `Likes ${item.category}`;
      return `<div style="flex:0 0 auto;min-width:210px;display:flex;align-items:center;gap:10px;background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:8px 10px;">
        ${img ? `<img src="${img}" alt="${item.name}" style="width:44px;height:44px;border-radius:8px;object-fit:cover;flex-shrink:0;" />` : ""}
        <div style="min-width:0;flex:1;">
          <div style="font-size:12.5px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${item.name}</div>
          <div style="font-size:11px;color:var(--muted);">${tag} · ₹${(item.effective_price ?? item.price).toFixed(0)}</div>
        </div>
        <button class="btn btn-sm btn-primary" type="button" onclick="updateCartItem(${item.id}, 1)">+ Add</button>
      </div>`;
    })
    .join("");
}

function renderOrdersTracker() {
  const wrap = document.getElementById("orders-list");
  if (!wrap) return;
  if (!authToken || currentUser?.role !== "student") {
    wrap.innerHTML = `<div class="panel" style="text-align:center;">Please login as a Student to track your live orders and QR passes.</div>`;
    return;
  }
  if (!myOrders.length) {
    wrap.innerHTML = `<div class="panel" style="text-align:center;color:var(--muted);">No orders yet. Browse a canteen menu to place your first order!</div>`;
    return;
  }

  wrap.innerHTML = myOrders
    .map((o) => {
      const steps = ["Placed", "Preparing", "Ready", "Completed"];
      const idx = steps.indexOf(o.status);
      const isFlipped = flippedCards.has(o.id);
      return `<div class="panel">
        <div class="pass-scene">
          <div id="pass-card-${o.id}" class="pass-card ${isFlipped ? "flipped" : ""}" onclick="toggleFlipPass(${o.id})">
            <div class="pass-face ${o.status === "Ready" ? "ready-glow" : ""}">
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <span style="font-size:12px;font-weight:700;color:var(--muted);">${o.canteen_name} · ${o.pickup_slot || "ASAP"}</span>
                <span class="${statusPillClass(o.status)}">${o.status}${
                  o.status === "Ready" && o.ready_at
                    ? ` · ${Math.max(0, Math.floor((Date.now() - new Date(o.ready_at + (o.ready_at.endsWith("Z") ? "" : "Z")).getTime()) / 60000))}m`
                    : ""
                }</span>
              </div>
              <div style="text-align:center;margin:8px 0;">
                <div style="font-size:11px;color:var(--muted);text-transform:uppercase;">Pickup Token</div>
                <div class="token-big">${o.token_code}</div>
                ${
                  o.pickup_otp && (o.status === "Placed" || o.status === "Preparing" || o.status === "Ready")
                    ? `<div style="margin-top:4px;"><span class="pill pill-placed mono" style="font-size:12px;letter-spacing:0.06em;">Pickup OTP: ${o.pickup_otp}</span></div>`
                    : ""
                }
                ${
                  o.status === "Placed" || o.status === "Preparing"
                    ? `<div style="margin-top:4px;font-size:11.5px;font-weight:700;color:${(o.orders_ahead || 0) === 0 ? "var(--green)" : "var(--amber)"};">
                        ${(o.orders_ahead || 0) === 0 ? "You're next in line! (0 ahead)" : `${o.orders_ahead} order${o.orders_ahead > 1 ? "s" : ""} in front of you · #${o.orders_ahead + 1} in line`}
                      </div>`
                    : ""
                }
              </div>
              <div style="font-size:12px;color:var(--muted);display:flex;justify-content:space-between;align-items:center;">
                <span>${o.items.map((i) => `${i.quantity}× ${i.item_name}`).join(", ")}</span>
                <strong class="mono" style="color:var(--ink);">₹${o.total_amount.toFixed(0)}</strong>
              </div>
              <div style="text-align:center;font-size:11px;font-weight:700;color:var(--accent);margin-top:6px;">
                Tap pass to flip for QR Code &rarr;
              </div>
            </div>
            <div class="pass-face pass-back ${o.status === "Ready" ? "ready-glow" : ""}">
              <strong class="mono" style="font-size:14px;">${o.token_code} · ${o.canteen_name}</strong>
              <div class="qr-frame">
                <img id="qr-img-${o.id}" alt="Order QR Code" />
              </div>
              <div style="display:flex;gap:8px;">
                <button class="btn btn-sm btn-primary" type="button" onclick="event.stopPropagation(); downloadQrPass(${o.id}, '${o.token_code}')">Download QR Pass</button>
                <button class="btn btn-sm btn-ghost" type="button" onclick="event.stopPropagation(); toggleFlipPass(${o.id})">Flip Back</button>
              </div>
            </div>
          </div>
        </div>
        <div class="pipeline">
          <div class="pipe-step ${idx >= 0 ? "done" : ""}">Placed<span class="pipe-time">${fmtTime(o.created_at)}</span></div>
          <div class="pipe-step ${idx >= 1 ? "done" : ""}">Preparing<span class="pipe-time">${fmtTime(o.preparing_at)}</span></div>
          <div class="pipe-step ${o.status === "Ready" ? "ready-step" : idx >= 2 ? "done" : ""}">Ready<span class="pipe-time">${fmtTime(o.ready_at)}</span></div>
          <div class="pipe-step ${idx >= 3 ? "done" : ""}">Completed<span class="pipe-time">${fmtTime(o.completed_at)}</span></div>
        </div>
      </div>`;
    })
    .join("");

  // Load authenticated QR blobs
  myOrders.forEach(async (o) => {
    const img = document.getElementById(`qr-img-${o.id}`);
    if (img) {
      const url = await fetchQrBlobUrl(o.id);
      if (url) img.src = url;
    }
  });
}

// Auth Modal & Profile Button
let favouriteIds = new Set(JSON.parse(localStorage.getItem("sch_favs") || "[]"));

window.toggleFavourite = function (itemId) {
  if (favouriteIds.has(itemId)) favouriteIds.delete(itemId);
  else favouriteIds.add(itemId);
  localStorage.setItem("sch_favs", JSON.stringify([...favouriteIds]));
  renderMenuGrid();
  renderFavourites();
};

function renderFavourites() {
  const el = document.getElementById("favourites-list");
  if (!el) return;
  const favItems = allMenuCache.filter((m) => favouriteIds.has(m.id));
  if (!favItems.length) {
    el.innerHTML = `<div style="color:var(--muted);font-size:13px;">Tap ♥ on any food item to save it here for quick access.</div>`;
    return;
  }
  el.innerHTML = favItems
    .map(
      (item) => `<div class="menu-card">
        <div class="menu-body">
          <div class="menu-title-row">
            <span class="veg-badge ${item.is_veg ? "" : "non-veg"}"></span>
            <span>${item.name}</span>
          </div>
          <div class="menu-sub-row"><span>${item.canteen_name}</span><span class="mono">₹${item.effective_price.toFixed(0)}</span></div>
          <div class="menu-foot">
            <button class="btn btn-sm btn-primary" type="button" onclick="selectCanteen(${item.canteen_id}); switchTab('menu'); updateCartItem(${item.id}, 1);">+ Add to Tray</button>
            <button class="fav-btn" type="button" onclick="toggleFavourite(${item.id})">❤️</button>
          </div>
        </div>
      </div>`
    )
    .join("");
}

function updateAuthButton() {
  const btn = document.getElementById("auth-btn");
  if (btn) {
    if (authToken && currentUser?.role === "student") {
      btn.textContent = `👤 ${currentUser.name.split(" ")[0]}`;
    } else {
      btn.textContent = "Student Login";
    }
  }
  updateProfileHeader();
}

function setupAuthModal() {
  const authBtn = document.getElementById("auth-btn");
  if (!authBtn) return;
  authBtn.addEventListener("click", () => {
    if (authToken && currentUser?.role === "student") {
      switchTab("profile", "orders");
    } else {
      applyStudentGateVisibility();
    }
  });
}

// ---------------------------------------------------------------------------
// Admin Console Logic
// ---------------------------------------------------------------------------

async function initAdminPage() {
  const toggleAdminPw = document.getElementById("toggle-admin-pw");
  const adminPw = document.getElementById("admin-password");
  if (toggleAdminPw && adminPw) {
    toggleAdminPw.addEventListener("click", () => {
      const show = adminPw.type === "password";
      adminPw.type = show ? "text" : "password";
      toggleAdminPw.textContent = show ? "Hide" : "Show";
    });
  }

  document.querySelectorAll(".demo-admin-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.getElementById("admin-email").value = btn.dataset.email;
      document.getElementById("admin-password").value = "admin123";
    });
  });

  document.getElementById("admin-login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("admin-login-error");
    const btn = document.getElementById("admin-login-submit");
    if (errEl) errEl.classList.add("hidden");
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Signing in...";
    }
    try {
      const res = await apiFetch("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({
          email: document.getElementById("admin-email").value.trim().toLowerCase(),
          password: document.getElementById("admin-password").value.trim(),
        }),
      });
      if (res.user.role !== "canteen_admin") {
        throw new Error("Please sign in with a Canteen Admin account");
      }
      saveSession(res);
      enterAdminDashboard();
    } catch (err) {
      if (errEl) {
        errEl.textContent = err.message;
        errEl.classList.remove("hidden");
      }
      showToast(err.message);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = "Sign In to Console &rarr;";
      }
    }
  });

  document.getElementById("admin-logout-btn").addEventListener("click", () => {
    clearSession();
    location.reload();
  });

  document.getElementById("token-lookup-input").addEventListener("input", loadAdminOrders);
  document.getElementById("order-status-filter").addEventListener("change", loadAdminOrders);

  document.getElementById("chart-metric-rev").addEventListener("click", () => {
    chartMetric = "revenue";
    renderWeeklyChart();
  });
  document.getElementById("chart-metric-ord").addEventListener("click", () => {
    chartMetric = "orders";
    renderWeeklyChart();
  });

  document.getElementById("export-csv-btn").addEventListener("click", async () => {
    const res = await fetch(`${API}/api/admin/analytics/export`, {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    if (!res.ok) return showToast("Export failed");
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "canteen_weekly_report.csv";
    a.click();
  });

  document.getElementById("admin-menu-form").addEventListener("submit", saveAdminMenuItem);
  document.getElementById("reset-menu-form-btn").addEventListener("click", resetMenuForm);
  setupAdminQrScanner();
  setupHandoverOtpModal();

  const switchAdminTab = (tab) => {
    ["queue", "menu", "analytics"].forEach((t) => {
      document.getElementById(`atab-btn-${t}`)?.classList.toggle("active", t === tab);
      document.getElementById(`atab-${t}`)?.classList.toggle("hidden", t !== tab);
    });
  };
  document.getElementById("atab-btn-queue")?.addEventListener("click", () => switchAdminTab("queue"));
  document.getElementById("atab-btn-menu")?.addEventListener("click", () => switchAdminTab("menu"));
  document.getElementById("atab-btn-analytics")?.addEventListener("click", () => switchAdminTab("analytics"));

  if (authToken && currentUser?.role === "canteen_admin") {
    enterAdminDashboard();
  }
}

async function enterAdminDashboard() {
  document.getElementById("admin-login-section").classList.add("hidden");
  document.getElementById("admin-dashboard").classList.remove("hidden");
  document.getElementById("admin-logout-btn").classList.remove("hidden");
  const tvBtn = document.getElementById("admin-tv-btn");
  if (tvBtn) {
    tvBtn.href = `/display?canteen_id=${currentUser.canteen_id}`;
    tvBtn.classList.remove("hidden");
  }
  document.getElementById("admin-canteen-sub").textContent =
    `${currentUser.canteen_name} · ${currentUser.name}`;
  document.getElementById("form-canteen-locked").value = currentUser.canteen_name;

  await refreshAdminData();
  setInterval(refreshAdminData, 8000);
}

async function refreshAdminData() {
  if (!authToken || currentUser?.role !== "canteen_admin") return;
  await Promise.all([loadAdminAnalytics(), loadAdminOrders(), loadAdminInventory(), loadAdminBatchPrep()]);
}

async function loadAdminBatchPrep() {
  const el = document.getElementById("admin-batch-prep");
  if (!el) return;
  try {
    const batches = await apiFetch("/api/admin/batch-prep");
    if (!batches.length) {
      el.innerHTML = `<div style="color:var(--muted);font-size:13px;">No active pre-booked batches right now.</div>`;
      return;
    }
    el.innerHTML = batches
      .map(
        (b) => `<div style="border:1px solid var(--border);border-radius:12px;padding:12px;background:var(--bg);">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <strong style="font-size:13px;">${b.pickup_slot}</strong>
            <span class="pill pill-preparing">${b.orders_count} order${b.orders_count > 1 ? "s" : ""}</span>
          </div>
          <div style="font-size:12px;color:var(--ink);display:flex;flex-direction:column;gap:3px;">
            ${b.items.map((it) => `<span><strong class="mono">${it.qty}×</strong> ${it.name}</span>`).join("")}
          </div>
        </div>`
      )
      .join("");
  } catch (_) {}
}

async function loadAdminAnalytics() {
  try {
    adminAnalytics = await apiFetch("/api/admin/analytics");
    document.getElementById("stat-today-orders").textContent = adminAnalytics.today_orders;
    document.getElementById("stat-today-rev").textContent = `₹${adminAnalytics.today_revenue.toFixed(0)}`;
    document.getElementById("stat-week-rev").textContent = `₹${adminAnalytics.weekly_revenue.toFixed(0)}`;
    document.getElementById("stat-top-cat").textContent = adminAnalytics.top_category;
    document.getElementById("stat-avg-prep").textContent = `${adminAnalytics.avg_prep_mins}m`;
    document.getElementById("stat-low-stock").textContent = adminAnalytics.low_stock_items.length;

    const ticker = document.getElementById("ready-ticker-list");
    ticker.innerHTML = adminAnalytics.ready_tokens.length
      ? adminAnalytics.ready_tokens.map((t) => `<span class="ticker-token">${t}</span>`).join("")
      : `<span style="opacity:0.75;font-size:12px;">No tokens waiting at counter</span>`;

    renderWeeklyChart();
    renderDemandAdvisor();
  } catch (err) {
    showToast(err.message);
  }
}

function renderWeeklyChart() {
  if (!adminAnalytics) return;
  const chart = document.getElementById("weekly-chart");
  const pts = adminAnalytics.weekly_trend;
  const maxVal = Math.max(
    1,
    ...pts.map((p) => (chartMetric === "revenue" ? p.revenue : p.orders_count))
  );

  document.getElementById("chart-metric-rev").classList.toggle("btn-primary", chartMetric === "revenue");
  document.getElementById("chart-metric-ord").classList.toggle("btn-primary", chartMetric === "orders");

  chart.innerHTML = pts
    .map((p) => {
      const val = chartMetric === "revenue" ? p.revenue : p.orders_count;
      const pct = Math.max(6, Math.round((val / maxVal) * 100));
      const label = chartMetric === "revenue" ? `₹${val.toFixed(0)}` : `${val}`;
      return `<div class="chart-col">
        <span class="chart-val">${label}</span>
        <div class="chart-bar" style="height:${pct}%"></div>
        <span class="chart-lbl">${p.date_label}</span>
      </div>`;
    })
    .join("");
}

function renderDemandAdvisor() {
  const el = document.getElementById("demand-advisor-list");
  if (!adminAnalytics.demand_advisor.length) {
    el.innerHTML = `<div style="color:var(--muted);">Stock and demand are well balanced today.</div>`;
    return;
  }
  el.innerHTML = adminAnalytics.demand_advisor
    .map(
      (d) => `<div style="border:1px solid var(--border);border-radius:10px;padding:8px 10px;display:flex;justify-content:space-between;align-items:center;gap:8px;">
        <div>
          <strong>${d.name}</strong> <span class="mono" style="color:var(--muted);">(${d.sold_today} sold · ${d.stock_qty} left)</span>
          <div style="color:var(--muted);">${d.advice}</div>
        </div>
        <span class="pill ${d.flag === "High Demand" ? "pill-ready" : "pill-placed"}">${d.flag}</span>
      </div>`
    )
    .join("");
}

async function loadAdminOrders() {
  const tok = encodeURIComponent(document.getElementById("token-lookup-input").value.trim());
  const st = encodeURIComponent(document.getElementById("order-status-filter").value);
  try {
    adminOrdersCache = await apiFetch(`/api/admin/orders?status_filter=${st}&token_code=${tok}`);
    renderAdminOrders();
  } catch (err) {
    showToast(err.message);
  }
}

let pendingHandoverOrderId = null;
function setupHandoverOtpModal() {
  const modal = document.getElementById("otp-handover-modal");
  const form = document.getElementById("otp-handover-form");
  const closeBtn = document.getElementById("close-otp-handover-btn");
  if (!modal || !form) return;
  closeBtn?.addEventListener("click", () => modal.classList.remove("open"));
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const otp = document.getElementById("handover-otp-input").value.trim();
    const errEl = document.getElementById("otp-handover-error");
    const btn = document.getElementById("otp-handover-submit");
    if (errEl) errEl.classList.add("hidden");
    if (btn) { btn.disabled = true; btn.textContent = "Verifying..."; }
    try {
      await apiFetch(`/api/admin/orders/${pendingHandoverOrderId}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status: "Completed", otp }),
      });
      modal.classList.remove("open");
      showToast("OTP verified — Handover completed!");
      await refreshAdminData();
    } catch (err) {
      if (errEl) {
        errEl.textContent = err.message;
        errEl.classList.remove("hidden");
      }
      showToast(err.message);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = "Verify & Complete Handover"; }
    }
  });
}

window.openHandoverOtpModal = function (orderId, tokenCode) {
  pendingHandoverOrderId = orderId;
  const sub = document.getElementById("otp-handover-sub");
  const input = document.getElementById("handover-otp-input");
  const errEl = document.getElementById("otp-handover-error");
  if (sub) sub.textContent = `Ask the student for the 4-digit Pickup OTP shown on token ${tokenCode}.`;
  if (input) input.value = "";
  if (errEl) errEl.classList.add("hidden");
  document.getElementById("otp-handover-modal")?.classList.add("open");
  setTimeout(() => input?.focus(), 60);
};

window.advanceOrderStatus = async function (orderId, nextStatus, extra = {}) {
  try {
    await apiFetch(`/api/admin/orders/${orderId}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status: nextStatus, ...extra }),
    });
    showToast(`Order updated to ${nextStatus}`);
    await refreshAdminData();
  } catch (err) {
    showToast(err.message);
  }
};

function renderAdminOrders() {
  const el = document.getElementById("admin-orders-list");
  if (!adminOrdersCache.length) {
    el.innerHTML = `<div style="color:var(--muted);font-size:13px;">No orders match the current filter.</div>`;
    return;
  }
  el.innerHTML = adminOrdersCache
    .map((o) => {
      let actionBtn = "";
      if (o.status === "Placed") {
        actionBtn = `<button class="btn btn-sm btn-primary" type="button" onclick="advanceOrderStatus(${o.id}, 'Preparing')">Start Preparing</button>`;
      } else if (o.status === "Preparing") {
        actionBtn = `<button class="btn btn-sm btn-accent" type="button" onclick="advanceOrderStatus(${o.id}, 'Ready')">Mark Ready</button>`;
      } else if (o.status === "Ready") {
        actionBtn = `<button class="btn btn-sm btn-primary" type="button" onclick="openHandoverOtpModal(${o.id}, '${o.token_code}')">Complete Handover (OTP)</button>`;
      }
      return `<div style="border:1px solid var(--border);border-radius:12px;padding:12px;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
        <div>
          <div style="display:flex;align-items:center;gap:8px;margin-bottom:4px;">
            <strong class="mono" style="font-size:16px;">${o.token_code}</strong>
            <span class="${statusPillClass(o.status)}">${o.status}</span>
            <span class="mono" style="font-size:12px;color:var(--muted);">${fmtTime(o.created_at)}</span>
          </div>
          <div style="font-size:13px;">${o.items.map((i) => `${i.quantity}× ${i.item_name}`).join(", ")}</div>
          <div style="font-size:11px;color:var(--muted);">${o.student_name} · <strong class="mono">₹${o.total_amount.toFixed(0)}</strong> · <span class="pill pill-completed">${o.pickup_slot || "ASAP"}</span></div>
        </div>
        <div>${actionBtn}</div>
      </div>`;
    })
    .join("");
}

async function loadAdminInventory() {
  try {
    const items = await apiFetch(`/api/menu?canteen_id=${currentUser.canteen_id}&include_unavailable=true`);
    const tbody = document.getElementById("admin-inventory-tbody");
    tbody.innerHTML = items
      .map(
        (i) => `<tr>
          <td>
            <span class="veg-badge ${i.is_veg ? "" : "non-veg"}" style="margin-right:6px;"></span>
            <strong>${i.name}</strong>
          </td>
          <td>${i.category}</td>
          <td class="mono">₹${i.price.toFixed(0)}</td>
          <td>
            <div class="qty-stepper">
              <button type="button" onclick="quickStock(${i.id}, ${Math.max(0, i.stock_qty - 1)})">−</button>
              <span>${i.stock_qty}</span>
              <button type="button" onclick="quickStock(${i.id}, ${i.stock_qty + 1})">+</button>
            </div>
          </td>
          <td>
            <button class="pill ${i.is_available ? "pill-ready" : "pill-cancelled"}" style="cursor:pointer;" type="button" onclick="toggleAvail(${i.id}, ${!i.is_available})">
              ${i.is_available ? "Available" : "Sold Out"}
            </button>
          </td>
          <td>
            <button class="btn btn-sm btn-ghost" type="button" onclick='startEditItem(${JSON.stringify(i)})'>Edit</button>
          </td>
        </tr>`
      )
      .join("");
  } catch (err) {
    showToast(err.message);
  }
}

window.quickStock = async function (id, nextQty) {
  try {
    await apiFetch(`/api/admin/menu/${id}`, {
      method: "PUT",
      body: JSON.stringify({ stock_qty: nextQty }),
    });
    await refreshAdminData();
  } catch (err) {
    showToast(err.message);
  }
};

window.toggleAvail = async function (id, nextAvail) {
  try {
    await apiFetch(`/api/admin/menu/${id}`, {
      method: "PUT",
      body: JSON.stringify({ is_available: nextAvail }),
    });
    await refreshAdminData();
  } catch (err) {
    showToast(err.message);
  }
};

window.startEditItem = function (item) {
  editingItemId = item.id;
  document.getElementById("menu-form-title").textContent = `Edit: ${item.name}`;
  document.getElementById("reset-menu-form-btn").classList.remove("hidden");
  document.getElementById("form-item-name").value = item.name;
  document.getElementById("form-item-cat").value = item.category;
  document.getElementById("form-item-price").value = item.price;
  document.getElementById("form-item-stock").value = item.stock_qty;
  document.getElementById("form-item-img").value = item.image_url || "";
  document.getElementById("form-item-allergens").value = item.allergens || "";
  document.getElementById("form-item-rescue-price").value = item.rescue_price || "";
  document.getElementById("form-item-veg").checked = item.is_veg;
  document.getElementById("form-item-avail").checked = item.is_available;
  document.getElementById("form-item-rescue").checked = Boolean(item.is_rescue);
  window.scrollTo({ top: document.getElementById("admin-menu-form").offsetTop - 90, behavior: "smooth" });
};

function resetMenuForm() {
  editingItemId = null;
  document.getElementById("menu-form-title").textContent = "Add Menu Item";
  document.getElementById("reset-menu-form-btn").classList.add("hidden");
  document.getElementById("admin-menu-form").reset();
  document.getElementById("form-canteen-locked").value = currentUser?.canteen_name || "";
  document.getElementById("form-item-veg").checked = true;
  document.getElementById("form-item-avail").checked = true;
  document.getElementById("form-item-rescue").checked = false;
}

async function saveAdminMenuItem(e) {
  e.preventDefault();
  const rescueRaw = document.getElementById("form-item-rescue-price").value;
  const payload = {
    name: document.getElementById("form-item-name").value.trim(),
    category: document.getElementById("form-item-cat").value,
    price: Number(document.getElementById("form-item-price").value),
    stock_qty: Number(document.getElementById("form-item-stock").value),
    image_url: document.getElementById("form-item-img").value.trim() || null,
    allergens: document.getElementById("form-item-allergens").value.trim() || null,
    is_veg: document.getElementById("form-item-veg").checked,
    is_available: document.getElementById("form-item-avail").checked,
    is_rescue: document.getElementById("form-item-rescue").checked,
    rescue_price: rescueRaw ? Number(rescueRaw) : null,
  };
  try {
    if (editingItemId) {
      await apiFetch(`/api/admin/menu/${editingItemId}`, { method: "PUT", body: JSON.stringify(payload) });
      showToast("Menu item updated");
    } else {
      await apiFetch("/api/admin/menu", { method: "POST", body: JSON.stringify(payload) });
      showToast("Menu item added");
    }
    resetMenuForm();
    await refreshAdminData();
  } catch (err) {
    showToast(err.message);
  }
}

// ---------------------------------------------------------------------------
// Group Ordering & Admin QR Scanner Helpers
// ---------------------------------------------------------------------------

function setupGroupOrdering() {
  const modal = document.getElementById("group-modal");
  if (!modal) return;

  const openModal = () => {
    modal.classList.add("open");
    renderGroupModal();
  };
  document.getElementById("group-order-btn").addEventListener("click", openModal);
  document.getElementById("open-group-modal-btn").addEventListener("click", openModal);
  document.getElementById("close-group-btn").addEventListener("click", () => modal.classList.remove("open"));

  document.getElementById("leave-group-btn").addEventListener("click", () => {
    activeGroup = null;
    updateGroupBanner();
    renderMenuGrid();
  });

  document.getElementById("create-group-btn").addEventListener("click", async () => {
    if (!authToken || currentUser?.role !== "student") return showToast("Login as student first");
    try {
      activeGroup = await apiFetch("/api/groups", {
        method: "POST",
        body: JSON.stringify({ canteen_id: selectedCanteenId }),
      });
      showToast(`Group created: ${activeGroup.join_code}`);
      updateGroupBanner();
      renderGroupModal();
      renderMenuGrid();
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById("join-group-btn").addEventListener("click", async () => {
    const code = document.getElementById("join-group-input").value.trim().toUpperCase();
    if (!code) return;
    try {
      activeGroup = await apiFetch(`/api/groups/${encodeURIComponent(code)}`);
      if (activeGroup.canteen_id !== selectedCanteenId) {
        await selectCanteen(activeGroup.canteen_id);
      }
      showToast(`Joined group ${activeGroup.join_code}`);
      updateGroupBanner();
      renderGroupModal();
      renderMenuGrid();
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById("checkout-group-btn").addEventListener("click", async () => {
    if (!activeGroup) return;
    const slot = document.getElementById("group-pickup-slot").value;
    try {
      const order = await apiFetch(`/api/groups/${encodeURIComponent(activeGroup.join_code)}/checkout`, {
        method: "POST",
        body: JSON.stringify({ pickup_slot: slot }),
      });
      activeGroup = null;
      modal.classList.remove("open");
      updateGroupBanner();
      renderMenuGrid();
      showToast(`Group order placed! Token: ${order.token_code}`);
      await loadMyOrders();
      switchTab("profile", "orders");
    } catch (err) {
      showToast(err.message);
    }
  });
}

function updateGroupBanner() {
  const banner = document.getElementById("active-group-banner");
  if (!banner) return;
  if (!activeGroup) {
    banner.classList.add("hidden");
    return;
  }
  banner.classList.remove("hidden");
  document.getElementById("active-group-text").textContent =
    `Group ${activeGroup.join_code} (${activeGroup.items.length} items · ₹${activeGroup.total_amount.toFixed(0)}) — tap "+ Group" on items!`;
}

function renderGroupModal() {
  const box = document.getElementById("group-details-box");
  if (!box) return;
  if (!activeGroup) {
    box.classList.add("hidden");
    return;
  }
  box.classList.remove("hidden");
  document.getElementById("group-code-display").textContent = `Code: ${activeGroup.join_code}`;
  document.getElementById("group-canteen-display").textContent = activeGroup.canteen_name;
  const list = document.getElementById("group-items-list");
  list.innerHTML = activeGroup.items.length
    ? activeGroup.items
        .map(
          (i) => `<div style="display:flex;justify-content:space-between;font-size:12px;border:1px solid var(--border);padding:6px 8px;border-radius:8px;">
            <span><strong>${i.quantity}× ${i.item_name}</strong> <span style="color:var(--muted);">by ${i.added_by_name.split(" ")[0]}</span></span>
            <span class="mono">₹${(i.unit_price * i.quantity).toFixed(0)}</span>
          </div>`
        )
        .join("")
    : `<div style="font-size:12px;color:var(--muted);">No items yet — close and tap "+ Group" on menu items.</div>`;
  const splitBox = document.getElementById("group-split-box");
  if (splitBox) {
    const byPerson = {};
    for (const i of activeGroup.items) {
      const who = i.added_by_name.split(" ")[0];
      byPerson[who] = (byPerson[who] || 0) + i.unit_price * i.quantity;
    }
    const parts = Object.entries(byPerson).map(([who, amt]) => `<strong>${who}</strong>: ₹${amt.toFixed(0)}`);
    splitBox.innerHTML = parts.length ? `<strong>Bill Split:</strong> ${parts.join(" · ")}` : "Bill Split will appear as friends add items.";
  }
  document.getElementById("checkout-group-btn").textContent =
    `Checkout Combined Group Order (₹${activeGroup.total_amount.toFixed(0)})`;
}

window.addToGroupOrder = async function (itemId) {
  if (!activeGroup) return;
  try {
    activeGroup = await apiFetch(`/api/groups/${encodeURIComponent(activeGroup.join_code)}/items`, {
      method: "POST",
      body: JSON.stringify({ menu_item_id: itemId, quantity: 1 }),
    });
    updateGroupBanner();
    renderGroupModal();
    showToast("Added to group tray!");
  } catch (err) {
    showToast(err.message);
  }
};

function setupAdminQrScanner() {
  const modal = document.getElementById("qr-scan-modal");
  const openBtn = document.getElementById("open-qr-scan-btn");
  const closeBtn = document.getElementById("close-qr-scan-btn");
  const videoEl = document.getElementById("qr-cam-video");
  const form = document.getElementById("qr-verify-form");
  if (!modal || !openBtn) return;

  let camStream = null;
  let scanTimer = null;

  const stopCamera = () => {
    clearInterval(scanTimer);
    if (camStream) {
      camStream.getTracks().forEach((t) => t.stop());
      camStream = null;
    }
    videoEl.classList.add("hidden");
  };

  openBtn.addEventListener("click", async () => {
    modal.classList.add("open");
    document.getElementById("qr-verify-result").innerHTML = "";
    if (navigator.mediaDevices?.getUserMedia && "BarcodeDetector" in window) {
      try {
        camStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        videoEl.srcObject = camStream;
        videoEl.classList.remove("hidden");
        const detector = new window.BarcodeDetector({ formats: ["qr_code"] });
        scanTimer = setInterval(async () => {
          try {
            const codes = await detector.detect(videoEl);
            if (codes.length) {
              document.getElementById("qr-payload-input").value = codes[0].rawValue;
              stopCamera();
              form.requestSubmit();
            }
          } catch (_) {}
        }, 500);
      } catch (_) {
        document.getElementById("qr-cam-note").textContent = "Camera unavailable — paste/type token or QR payload below:";
      }
    }
  });

  closeBtn.addEventListener("click", () => {
    stopCamera();
    modal.classList.remove("open");
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const raw = document.getElementById("qr-payload-input").value.trim();
    const resEl = document.getElementById("qr-verify-result");
    try {
      const ord = await apiFetch("/api/admin/verify-qr", {
        method: "POST",
        body: JSON.stringify({ qr_payload: raw }),
      });
      resEl.innerHTML = `<div class="panel" style="margin:0;background:var(--green-bg);border-color:var(--green);">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
          <strong class="mono" style="font-size:17px;">VERIFIED: ${ord.token_code}</strong>
          <span class="${statusPillClass(ord.status)}">${ord.status}</span>
        </div>
        <div style="font-size:12px;margin-bottom:8px;">${ord.items.map((i) => `${i.quantity}× ${i.item_name}`).join(", ")} · ₹${ord.total_amount.toFixed(0)}</div>
        ${
          ord.status === "Ready"
            ? `<button class="btn btn-sm btn-primary" type="button" onclick="advanceOrderStatus(${ord.id}, 'Completed', { qr_verified: true }); document.getElementById('qr-scan-modal').classList.remove('open');">Complete Handover (QR Verified)</button>`
            : ord.status === "Preparing"
            ? `<button class="btn btn-sm btn-accent" type="button" onclick="advanceOrderStatus(${ord.id}, 'Ready'); document.getElementById('qr-scan-modal').classList.remove('open');">Mark Ready</button>`
            : ""
        }
      </div>`;
    } catch (err) {
      resEl.innerHTML = `<div style="color:var(--red);font-size:13px;font-weight:700;">${err.message}</div>`;
    }
  });
}

// ---------------------------------------------------------------------------
// Bootstrap
// ---------------------------------------------------------------------------

document.addEventListener("DOMContentLoaded", () => {
  const page = document.body.dataset.page;
  if (page === "student") initStudentPage();
  else if (page === "admin") initAdminPage();
});
