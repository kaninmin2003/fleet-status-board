import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.1/firebase-app.js";
import {
  getFirestore, collection, addDoc, updateDoc, deleteDoc, setDoc, getDoc, doc,
  onSnapshot, serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.0.1/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);

const SESSION_KEY = "fleet_session_v1";

const VEHICLE_LABELS = {
  available: "ว่าง",
  maintenance: "จอดซ่อม",
  site: "นอกพื้นที่ (ไซต์งาน)",
  borrowed: "ถูกยืม"
};

const DRIVER_LABELS = {
  available: "ว่างงาน",
  busy: "ติดงาน",
  leave: "ลาหยุด"
};

const ROLE_LABELS = {
  admin: "Admin",
  planner: "Planner",
  viewer: "Viewer"
};

const DOC_TYPE_LABELS = {
  job: "ใบงาน",
  clear: "ใบเคลียร์"
};

const getDocType = (item = {}) => (item.docType === "clear" ? "clear" : "job");
const getDocTypeLabel = (item = {}) => DOC_TYPE_LABELS[getDocType(item)];
const getDocNo = (item = {}) => String(item.docNo || item.documentNo || item.jobCode || item.job || "").trim();

let currentSession = null;
let currentRole = "viewer";
let showAllDispatches = false;
let vehicleFilter = "all";
let vehicleSearch = "";
let driverSearch = "";
let driverFilter = "all";

let dispatches = [];
let vehicles = [];
let drivers = [];
let usersList = [];

let masterJobs = [];
let masterLocations = [];
let masterTrailers = [];

const esc = (v = "") => String(v)
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;").replaceAll('"', "&quot;");

const canOperate = () => ["planner", "admin"].includes(currentRole);

function refreshIcons() {
  if (window.lucide && typeof window.lucide.createIcons === "function") {
    window.lucide.createIcons();
  }
}

// ---------------------------------------------------------------------------
// 1) Pastel UI Helpers: Toast, Choice Dialog & Form Modal
// ---------------------------------------------------------------------------
function showToast(message, { type = "info", description = "", duration = 2800 } = {}) {
  let stack = document.getElementById("fleetToastStack");
  if (!stack) {
    stack = document.createElement("div");
    stack.id = "fleetToastStack";
    stack.className = "fixed bottom-4 right-4 z-[110] flex flex-col gap-2 w-[min(350px,92vw)] pointer-events-none";
    document.body.appendChild(stack);
  }

  const palette = {
    success: "border-emerald-200/90 dark:border-emerald-400/30 bg-emerald-50/95 dark:bg-slate-900/95 text-emerald-900 dark:text-emerald-200",
    error:   "border-rose-200/90 dark:border-rose-400/30 bg-rose-50/95 dark:bg-slate-900/95 text-rose-900 dark:text-rose-200",
    warning: "border-amber-200/90 dark:border-amber-400/30 bg-amber-50/95 dark:bg-slate-900/95 text-amber-900 dark:text-amber-200",
    info:    "border-sky-200/90 dark:border-sky-400/30 bg-sky-50/95 dark:bg-slate-900/95 text-sky-900 dark:text-sky-200"
  };

  const el = document.createElement("div");
  el.className = `pointer-events-auto rounded-3xl border px-4 py-3.5 shadow-lg backdrop-blur transition-all duration-200 ${palette[type] || palette.info}`;
  el.innerHTML = `
    <div class="flex items-start justify-between gap-3">
      <div class="text-sm font-bold leading-snug">${esc(message)}</div>
      <button type="button" class="w-6 h-6 rounded-full bg-white/70 dark:bg-slate-800 text-xs flex items-center justify-center shrink-0" aria-label="ปิด">✕</button>
    </div>
    ${description ? `<div class="mt-1 text-xs opacity-85">${esc(description)}</div>` : ""}
  `;

  const remove = () => {
    el.classList.add("opacity-0", "translate-y-2");
    setTimeout(() => el.remove(), 180);
  };
  el.querySelector("button").onclick = remove;
  stack.appendChild(el);
  if (duration > 0) setTimeout(remove, duration);
}

function openChoiceDialog({
  title,
  message = "",
  badge = "",
  choices = [
    { value: "cancel", label: "ยกเลิก", variant: "ghost" },
    { value: "confirm", label: "ยืนยัน", variant: "primary" }
  ]
}) {
  return new Promise((resolve) => {
    const backdrop = document.createElement("div");
    backdrop.className = "fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/55 backdrop-blur-sm p-4";

    const variantClass = {
      primary: "bg-teal-600 hover:bg-teal-500 text-white",
      danger:  "bg-rose-500 hover:bg-rose-400 text-white",
      warning: "bg-amber-200 hover:bg-amber-300 text-amber-950",
      ghost:   "bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-100"
    };

    backdrop.innerHTML = `
      <div class="w-full max-w-md rounded-[32px] border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 p-6 shadow-2xl space-y-4">
        <div class="flex items-start justify-between gap-3">
          <div>
            ${badge ? `<span class="inline-block mb-1.5 rounded-full bg-indigo-100/90 dark:bg-indigo-500/20 px-3 py-0.5 text-xs font-bold text-indigo-700 dark:text-indigo-200">${esc(badge)}</span>` : ""}
            <h3 class="text-lg font-extrabold leading-snug">${esc(title)}</h3>
          </div>
          <button type="button" data-close-dialog class="w-9 h-9 rounded-2xl bg-slate-100 dark:bg-slate-800 text-sm flex items-center justify-center">✕</button>
        </div>
        ${message ? `<p class="text-sm leading-relaxed text-slate-600 dark:text-slate-300">${esc(message)}</p>` : ""}
        <div class="flex flex-wrap justify-end gap-2 pt-2">
          ${choices.map((c, i) => `
            <button type="button" data-choice="${esc(c.value)}" class="px-4 py-2.5 rounded-2xl text-sm font-semibold transition ${variantClass[c.variant || (i === choices.length - 1 ? "primary" : "ghost")]}">
              ${esc(c.label)}
            </button>
          `).join("")}
        </div>
      </div>
    `;

    const cleanup = (val) => {
      document.removeEventListener("keydown", onKey);
      backdrop.remove();
      resolve(val);
    };
    const onKey = (e) => { if (e.key === "Escape") cleanup(null); };

    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop || e.target.closest("[data-close-dialog]")) cleanup(null);
      const btn = e.target.closest("[data-choice]");
      if (btn) cleanup(btn.dataset.choice);
    });
    document.addEventListener("keydown", onKey);
    document.body.appendChild(backdrop);
  });
}

function openFormModal({ title, badge = "แก้ไขข้อมูล", fields = [], submitLabel = "บันทึก" }) {
  return new Promise((resolve) => {
    const backdrop = document.createElement("div");
    backdrop.className = "fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/55 backdrop-blur-sm p-4";

    backdrop.innerHTML = `
      <form class="w-full max-w-md rounded-[32px] border border-indigo-100 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 p-6 shadow-2xl space-y-4">
        <div class="flex items-start justify-between gap-3">
          <div>
            <span class="inline-block rounded-full bg-indigo-100/90 dark:bg-indigo-500/20 px-3 py-0.5 text-xs font-bold text-indigo-700 dark:text-indigo-200">${esc(badge)}</span>
            <h3 class="text-xl font-extrabold mt-1.5">${esc(title)}</h3>
          </div>
          <button type="button" data-cancel-form class="w-9 h-9 rounded-2xl bg-slate-100 dark:bg-slate-800 text-sm flex items-center justify-center">✕</button>
        </div>

        <div class="space-y-3">
          ${fields.map((f) => `
            <div>
              <label class="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">${esc(f.label)}</label>
              <input name="${esc(f.name)}" value="${esc(f.value || "")}" placeholder="${esc(f.placeholder || "")}" ${f.required ? "required" : ""} class="field-input w-full rounded-2xl px-4 py-2.5 text-sm">
            </div>
          `).join("")}
        </div>

        <div class="flex justify-end gap-2 pt-2">
          <button type="button" data-cancel-form class="px-4 py-2.5 rounded-2xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-sm font-semibold">ยกเลิก</button>
          <button type="submit" class="px-5 py-2.5 rounded-2xl bg-teal-600 hover:bg-teal-500 text-white text-sm font-semibold shadow-sm">${esc(submitLabel)}</button>
        </div>
      </form>
    `;

    const form = backdrop.querySelector("form");
    const cleanup = (val) => {
      document.removeEventListener("keydown", onKey);
      backdrop.remove();
      resolve(val);
    };
    const onKey = (e) => { if (e.key === "Escape") cleanup(null); };

    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop || e.target.closest("[data-cancel-form]")) cleanup(null);
    });
    form.onsubmit = (e) => {
      e.preventDefault();
      const data = {};
      fields.forEach((f) => {
        data[f.name] = form.elements[f.name]?.value.trim() || "";
      });
      cleanup(data);
    };
    document.addEventListener("keydown", onKey);
    document.body.appendChild(backdrop);
    form.querySelector("input")?.focus();
  });
}

// ---------------------------------------------------------------------------
// 2) Auth & Formatting
// ---------------------------------------------------------------------------
async function sha256(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(text)));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function formatThaiDate(input) {
  if (!input) return "-";
  const d = input?.toDate ? input.toDate() : new Date(input);
  if (Number.isNaN(d.getTime())) return String(input);
  const days = ["อาทิตย์", "จันทร์", "อังคาร", "พุธ", "พฤหัสบดี", "ศุกร์", "เสาร์"];
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yyyy = d.getFullYear() + 543;
  return `${days[d.getDay()]} ${dd}/${mm}/${yyyy}`;
}

function formatMoney(val) {
  if (val === undefined || val === null || String(val).trim() === "") return "-";
  const num = Number(String(val).replaceAll(",", ""));
  if (Number.isNaN(num)) return String(val);
  return `${num.toLocaleString("th-TH")} บาท`;
}

function updateClock() {
  const now = new Date();
  const dateEl = document.getElementById("liveDateText");
  const timeEl = document.getElementById("liveTimeText");
  if (dateEl) dateEl.textContent = formatThaiDate(now);
  if (timeEl) timeEl.textContent = `${now.toLocaleTimeString("th-TH", { hour12: false })} น.`;
}
setInterval(updateClock, 1000);
updateClock();

// ---------------------------------------------------------------------------
// 3) Theme Switcher (Realtime System Support)
// ---------------------------------------------------------------------------
const systemThemeMedia = window.matchMedia("(prefers-color-scheme: dark)");

function applyTheme(mode) {
  localStorage.setItem("fleet_theme", mode);
  const isDark = mode === "dark" || (mode === "system" && systemThemeMedia.matches);
  document.documentElement.classList.toggle("dark", isDark);
  document.querySelectorAll(".theme-btn").forEach((btn) => {
    const active = btn.dataset.theme === mode;
    btn.classList.toggle("bg-teal-600", active);
    btn.classList.toggle("text-white", active);
  });
}

const handleSystemThemeChange = () => {
  if ((localStorage.getItem("fleet_theme") || "system") === "system") applyTheme("system");
};

if (systemThemeMedia.addEventListener) systemThemeMedia.addEventListener("change", handleSystemThemeChange);
else if (systemThemeMedia.addListener) systemThemeMedia.addListener(handleSystemThemeChange);

document.querySelectorAll(".theme-btn").forEach((btn) => {
  btn.onclick = () => applyTheme(btn.dataset.theme);
});
applyTheme(localStorage.getItem("fleet_theme") || "system");

// ---------------------------------------------------------------------------
// 4) Layout Controls & Animated Mobile Drawer
// ---------------------------------------------------------------------------
const VIEW_KEY = "fleet_view_mode";
const btnDesktop = document.getElementById("btnViewDesktop");
const btnMobile = document.getElementById("btnViewMobile");
const drawerViewDesktop = document.getElementById("drawerViewDesktop");
const drawerViewMobile = document.getElementById("drawerViewMobile");
const mobileDrawer = document.getElementById("mobileDrawer");

function openMobileDrawer() {
  mobileDrawer.classList.remove("hidden");
  requestAnimationFrame(() => mobileDrawer.classList.add("is-open"));
}

function closeMobileDrawer() {
  mobileDrawer.classList.remove("is-open");
  setTimeout(() => {
    if (!mobileDrawer.classList.contains("is-open")) mobileDrawer.classList.add("hidden");
  }, 280);
}

function applyViewMode(mode) {
  localStorage.setItem(VIEW_KEY, mode);
  document.body.classList.remove("force-desktop", "force-mobile");
  if (mode === "desktop") document.body.classList.add("force-desktop");
  if (mode === "mobile") document.body.classList.add("force-mobile");

  btnDesktop.className = mode === "desktop" ? "px-3 py-1.5 rounded-xl bg-teal-600 text-white whitespace-nowrap" : "px-3 py-1.5 rounded-xl whitespace-nowrap";
  btnMobile.className = mode === "mobile" ? "px-3 py-1.5 rounded-xl bg-teal-600 text-white whitespace-nowrap" : "px-3 py-1.5 rounded-xl whitespace-nowrap";
  drawerViewDesktop.className = mode === "desktop" ? "py-2 rounded-xl bg-teal-600 text-white" : "py-2 rounded-xl";
  drawerViewMobile.className = mode === "mobile" ? "py-2 rounded-xl bg-teal-600 text-white" : "py-2 rounded-xl";
}

btnDesktop.onclick = () => applyViewMode("desktop");
btnMobile.onclick = () => applyViewMode("mobile");
drawerViewDesktop.onclick = () => { applyViewMode("desktop"); closeMobileDrawer(); };
drawerViewMobile.onclick = () => { applyViewMode("mobile"); closeMobileDrawer(); };

const savedViewMode = localStorage.getItem(VIEW_KEY);
if (savedViewMode === "desktop" || savedViewMode === "mobile") applyViewMode(savedViewMode);

function activateTab(tabName) {
  document.querySelectorAll(".nav-tab").forEach((t) => {
    const isMatch = t.dataset.tab === tabName;
    t.classList.toggle("active", isMatch);
    if (t.classList.contains("drawer-nav-tab")) {
      t.className = isMatch
        ? "nav-tab drawer-nav-tab active w-full text-left px-4 py-3 rounded-2xl"
        : "nav-tab drawer-nav-tab surface-subtle w-full text-left px-4 py-3 rounded-2xl";
    } else {
      t.classList.toggle("surface-subtle", !isMatch);
    }
  });
  document.querySelectorAll(".tab-panel").forEach((p) => p.classList.add("hidden"));
  document.getElementById(`tab-${tabName}`)?.classList.remove("hidden");
  closeMobileDrawer();
}

document.querySelectorAll(".nav-tab").forEach((tab) => {
  tab.onclick = () => activateTab(tab.dataset.tab);
});

document.getElementById("btnOpenMobileDrawer").onclick = openMobileDrawer;
mobileDrawer.addEventListener("click", (e) => {
  if (e.target === mobileDrawer) closeMobileDrawer();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && mobileDrawer.classList.contains("is-open")) closeMobileDrawer();
});

document.querySelectorAll(".master-subtab").forEach((btn) => {
  btn.onclick = () => {
    const target = btn.dataset.msub;
    document.querySelectorAll(".master-subtab").forEach((b) => {
      b.className = b === btn
        ? "master-subtab px-4 py-2 rounded-xl bg-teal-600 text-white"
        : "master-subtab px-4 py-2 rounded-xl text-muted hover:text-[var(--text-main)]";
    });
    document.querySelectorAll(".master-panel").forEach((p) => p.classList.add("hidden"));
    document.getElementById(`msub-${target}`)?.classList.remove("hidden");
  };
});

document.querySelectorAll("[data-close]").forEach((btn) => {
  btn.onclick = () => {
    const targetId = btn.dataset.close;
    if (targetId === "mobileDrawer") closeMobileDrawer();
    else document.getElementById(targetId)?.classList.add("hidden");
  };
});

function openDispatchModal(existingItem = null) {
  if (!canOperate()) {
    showToast("ไม่มีสิทธิ์ใช้งาน", { type: "warning", description: "เฉพาะ Planner หรือ Admin เท่านั้น" });
    return;
  }
  const form = document.getElementById("dispatchForm");
  form.reset();
  document.getElementById("dpEditId").value = existingItem?.id || "";
  document.getElementById("dispatchModalTitle").textContent = existingItem
    ? `แก้ไข${getDocTypeLabel(existingItem)}: ${getDocNo(existingItem) || existingItem.jobCode || ""}`
    : "บันทึกการสั่งงาน";

  if (existingItem) {
    document.getElementById("dpWorkDate").value = (existingItem.workDate || existingItem.date || "").slice(0, 10);
    document.getElementById("dpDocType").value = getDocType(existingItem);
    document.getElementById("dpDocNo").value = existingItem.docNo || existingItem.documentNo || "";
    document.getElementById("dpJobCode").value = existingItem.jobCode || existingItem.job || "";
    document.getElementById("dpCargoSummary").value = existingItem.cargo || existingItem.note || "";
    document.getElementById("dpSyncStatus").checked = false;

    const wrap = document.getElementById("dispatchUnitsWrap");
    wrap.innerHTML = "";
    getDispatchUnits(existingItem).forEach((u) => {
      addDispatchUnitRow({
        ...u,
        fuelRate: u.fuelRate ?? existingItem.fuelRate ?? "",
        jobMoney: u.jobMoney ?? existingItem.jobMoney ?? ""
      });
    });
  } else {
    document.getElementById("dpWorkDate").value = new Date().toISOString().slice(0, 10);
    document.getElementById("dpDocType").value = "job";
    document.getElementById("dpDocNo").value = "";
    document.getElementById("dpSyncStatus").checked = true;
    resetDispatchUnits();
  }
  document.getElementById("dispatchModal").classList.remove("hidden");
}

document.getElementById("btnOpenDispatch").onclick = () => openDispatchModal(null);
document.getElementById("btnMobileQuickDispatch").onclick = () => openDispatchModal(null);

const openAdminUsersModal = () => {
  if (currentRole === "admin") {
    closeMobileDrawer();
    document.getElementById("adminUsersModal").classList.remove("hidden");
  }
};
document.getElementById("btnOpenAdminUsers").onclick = openAdminUsersModal;
document.getElementById("drawerOpenAdminUsers").onclick = openAdminUsersModal;

// ---------------------------------------------------------------------------
// 5) Session & Realtime Listeners
// ---------------------------------------------------------------------------
let unsubs = [];
function clearSubscriptions() {
  unsubs.forEach((fn) => fn());
  unsubs = [];
}

function applySession(session, showToastNotice = false) {
  clearSubscriptions();
  currentSession = session;

  if (!session) {
    currentRole = "viewer";
    sessionStorage.removeItem(SESSION_KEY);
    document.body.classList.add("app-locked");
    document.getElementById("loginOverlay").classList.remove("hidden");
    return;
  }

  const rawRole = String(session.role || "viewer").toLowerCase();
  currentRole = ["admin", "planner", "viewer"].includes(rawRole) ? rawRole : "viewer";
  sessionStorage.setItem(SESSION_KEY, JSON.stringify({ username: session.username, role: currentRole }));

  const badgeText = `${session.username} • Role: ${ROLE_LABELS[currentRole]}`;
  document.body.classList.remove("app-locked");
  document.getElementById("loginOverlay").classList.add("hidden");
  document.getElementById("sessionBadge").textContent = badgeText;
  document.getElementById("drawerSessionBadge").textContent = badgeText;
  document.getElementById("btnOpenDispatch").classList.toggle("hidden", !canOperate());
  document.getElementById("btnMobileQuickDispatch").classList.toggle("hidden", !canOperate());
  document.getElementById("btnOpenAdminUsers").classList.toggle("hidden", currentRole !== "admin");
  document.getElementById("drawerOpenAdminUsers").classList.toggle("hidden", currentRole !== "admin");

  startRealtimeListeners(currentRole === "admin");
  renderDispatches();
  renderVehicles();
  renderDriversStatus();
  renderFleet();
  renderMasterJobs();
  renderMasterLocations();
  renderMasterTrailers();
  refreshIcons();

  if (showToastNotice) {
    showToast("เข้าสู่ระบบแล้ว", { type: "success", description: badgeText });
  }
}

document.getElementById("loginForm").onsubmit = async (e) => {
  e.preventDefault();
  const username = document.getElementById("loginUsername").value.trim().toLowerCase();
  const password = document.getElementById("loginPassword").value;

  try {
    const snap = await getDoc(doc(db, "users", username));
    if (!snap.exists()) return showToast("เข้าสู่ระบบไม่สำเร็จ", { type: "error", description: "ไม่พบ Username นี้" });
    const u = snap.data();
    const isActive = u.active === false || String(u.active).toLowerCase() === "false" ? false : true;
    if (!isActive) return showToast("บัญชีถูกระงับ", { type: "warning" });

    const inputHash = await sha256(password);
    const validHash = u.passwordHash && u.passwordHash === inputHash;
    const validPlain = !u.passwordHash && u.password && String(u.password) === password;
    if (!validHash && !validPlain) return showToast("เข้าสู่ระบบไม่สำเร็จ", { type: "error", description: "รหัสผ่านไม่ถูกต้อง" });

    if (validPlain) {
      await setDoc(doc(db, "users", username), { passwordHash: inputHash, password: null, active: true }, { merge: true });
    }
    e.target.reset();
    applySession({ username: u.username || username, role: u.role || "viewer" }, true);
  } catch (err) {
    showToast("เชื่อมต่อฐานข้อมูลไม่ได้", { type: "error", description: err.message });
  }
};

const handleLogout = async () => {
  closeMobileDrawer();
  const choice = await openChoiceDialog({
    badge: "ยืนยันการทำรายการ",
    title: "ออกจากระบบหรือไม่?",
    message: "เซสชันปัจจุบันจะถูกปิดและต้องล็อกอินใหม่เพื่อเข้าใช้งาน",
    choices: [
      { value: "stay", label: "อยู่ต่อ", variant: "ghost" },
      { value: "logout", label: "ออกจากระบบ", variant: "danger" }
    ]
  });
  if (choice !== "logout") return;
  applySession(null, false);
  showToast("ออกจากระบบแล้ว", { type: "info" });
};
document.getElementById("btnLogout").onclick = handleLogout;
document.getElementById("drawerLogout").onclick = handleLogout;

function startRealtimeListeners(isAdmin) {
  unsubs.push(
    onSnapshot(collection(db, "dispatches"), (snap) => {
      dispatches = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => {
          const ta = a.createdAt?.toMillis ? a.createdAt.toMillis() : Date.parse(a.orderDate || a.date || 0) || 0;
          const tb = b.createdAt?.toMillis ? b.createdAt.toMillis() : Date.parse(b.orderDate || b.date || 0) || 0;
          return tb - ta;
        });
      renderDispatches();
    })
  );
  unsubs.push(
    onSnapshot(collection(db, "vehicles"), (snap) => {
      vehicles = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderVehicles();
      renderKPIs();
      syncDispatchDatalists();
    })
  );
  unsubs.push(
    onSnapshot(collection(db, "drivers"), (snap) => {
      drivers = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderDriversStatus();
      renderFleet();
      renderKPIs();
      syncDriverFilter();
      syncDispatchDatalists();
    })
  );
  unsubs.push(
    onSnapshot(collection(db, "master_jobs"), (snap) => {
      masterJobs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderMasterJobs();
      syncDispatchDatalists();
    })
  );
  unsubs.push(
    onSnapshot(collection(db, "master_locations"), (snap) => {
      masterLocations = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderMasterLocations();
      syncDispatchDatalists();
    })
  );
  unsubs.push(
    onSnapshot(collection(db, "master_trailers"), (snap) => {
      masterTrailers = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderMasterTrailers();
      syncDispatchDatalists();
    })
  );
  if (isAdmin) {
    unsubs.push(
      onSnapshot(collection(db, "users"), (snap) => {
        usersList = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        renderUsersRoleList();
      })
    );
  }
}

function renderKPIs() {
  const vAvail = vehicles.filter((v) => v.status === "available").length;
  const vOther = vehicles.length - vAvail;
  const dAvail = drivers.filter((d) => (d.status || "available") === "available").length;
  const dBusy = drivers.length - dAvail;
  document.getElementById("kpiVehicleAvail").textContent = vAvail;
  document.getElementById("kpiVehicleOther").textContent = vOther;
  document.getElementById("kpiDriverAvail").textContent = dAvail;
  document.getElementById("kpiDriverBusy").textContent = dBusy;
}

function syncDriverFilter() {
  const sel = document.getElementById("dispatchDriverFilter");
  const cur = sel.value;
  sel.innerHTML = `<option value="">พนักงานขับรถทั้งหมด</option>` + drivers
    .map((d) => `<option value="${esc(d.name)}">${esc(d.name)}</option>`).join("");
  sel.value = cur;
}

function ensureDatalist(id) {
  let el = document.getElementById(id);
  if (!el) {
    el = document.createElement("datalist");
    el.id = id;
    document.body.appendChild(el);
  }
  return el;
}

function syncDispatchDatalists() {
  ensureDatalist("fleetDriverDatalist").innerHTML = drivers
    .map((d) => `<option value="${esc(d.name)}" label="${esc(d.plate || "")}"></option>`).join("");
  ensureDatalist("fleetJobDatalist").innerHTML = masterJobs
    .map((j) => `<option value="${esc(j.code)}" label="${esc(j.defaultLocation || "")}"></option>`).join("");
  ensureDatalist("fleetLocationDatalist").innerHTML = masterLocations
    .map((l) => `<option value="${esc(l.name)}" label="${esc(l.note || "")}"></option>`).join("");
  ensureDatalist("fleetTrailerDatalist").innerHTML = masterTrailers
    .map((t) => `<option value="${esc(t.plate)}" label="${esc(t.type || "")}"></option>`).join("");
}

function findDriverByInput(raw) {
  const q = String(raw || "").trim().toLowerCase();
  if (!q) return null;
  return drivers.find((d) => String(d.name || "").trim().toLowerCase() === q) || null;
}

// ---------------------------------------------------------------------------
// 6) Multi-unit Dispatch Form (Mobile-Safe Width)
// ---------------------------------------------------------------------------
function resetDispatchUnits() {
  const wrap = document.getElementById("dispatchUnitsWrap");
  wrap.innerHTML = "";
  addDispatchUnitRow();
}

function addDispatchUnitRow(prefill = {}) {
  syncDispatchDatalists();
  const wrap = document.getElementById("dispatchUnitsWrap");
  const idx = wrap.children.length + 1;
  const plateOpts = vehicles.map((v) =>
    `<option value="${esc(v.plate)}">${esc(v.plate)}</option>`
  ).join("");

  const card = document.createElement("div");
  card.className = "dispatch-unit surface-subtle rounded-3xl p-3.5 sm:p-4 space-y-3 min-w-0";
  card.innerHTML = `
    <div class="flex items-center justify-between text-[13px] font-semibold">
      <span class="px-2.5 py-0.5 rounded-full bg-teal-100/90 dark:bg-teal-500/20 text-teal-800 dark:text-teal-200">คันที่ ${idx}</span>
      ${idx > 1 ? `<button type="button" class="btn-remove-unit text-rose-500 hover:underline">ลบคันนี้</button>` : ""}
    </div>

    <div class="grid grid-cols-1 md:grid-cols-4 gap-3 min-w-0">
      <div class="min-w-0">
        <label class="block text-xs text-muted mb-1">พนักงานขับรถ (พิมพ์ค้นหาได้)</label>
        <div class="flex gap-1.5 min-w-0">
          <input type="text" list="fleetDriverDatalist" autocomplete="off" class="unit-driver field-input flex-1 rounded-2xl px-3 py-2 text-[13.5px]" placeholder="พิมพ์ชื่อ..." value="${esc(prefill.driver || "")}" required>
          <button type="button" class="btn-clear-driver px-2.5 py-1.5 rounded-2xl border border-[var(--border-soft)] text-xs shrink-0">✕</button>
        </div>
      </div>
      <div class="min-w-0">
        <label class="block text-xs text-muted mb-1">ทะเบียนหัวลาก</label>
        <div class="flex gap-1.5 min-w-0">
          <select class="unit-plate field-input flex-1 rounded-2xl px-3 py-2 text-[13.5px]" disabled required>
            <option value="">-- ทะเบียน --</option>
            ${plateOpts}
          </select>
          <button type="button" class="btn-swap-plate px-2.5 py-1.5 rounded-2xl border border-[var(--border-soft)] text-xs whitespace-nowrap shrink-0">เปลี่ยนคัน</button>
        </div>
      </div>
      <div class="min-w-0">
        <label class="block text-xs text-muted mb-1">ทะเบียนหาง</label>
        <input list="fleetTrailerDatalist" autocomplete="off" class="unit-trailer field-input w-full rounded-2xl px-3 py-2 text-[13.5px]" placeholder="" value="${esc(prefill.trailer || "")}">
      </div>
      <div class="min-w-0">
        <label class="block text-xs text-muted mb-1">สินค้าที่ขนส่ง</label>
        <input class="unit-cargo field-input w-full rounded-2xl px-3 py-2 text-[13.5px]" placeholder="" value="${esc(prefill.cargo || "")}">
      </div>
    </div>

    <div class="grid grid-cols-1 md:grid-cols-4 gap-3 min-w-0">
      <div class="min-w-0">
        <label class="block text-xs text-muted mb-1">ที่ขึ้นสินค้า</label>
        <input list="fleetLocationDatalist" autocomplete="off" class="unit-pickup field-input w-full rounded-2xl px-3 py-2 text-[13.5px]" placeholder="" value="${esc(prefill.pickup || "")}">
      </div>
      <div class="min-w-0">
        <label class="block text-xs text-muted mb-1">ที่ลงสินค้า</label>
        <input list="fleetLocationDatalist" autocomplete="off" class="unit-dropoff field-input w-full rounded-2xl px-3 py-2 text-[13.5px]" placeholder="" value="${esc(prefill.dropoff || "")}">
      </div>
      <div class="min-w-0">
        <label class="block text-xs text-muted mb-1">เรทน้ำมัน</label>
        <input class="unit-fuel field-input w-full rounded-2xl px-3 py-2 text-[13.5px]" placeholder="" value="${esc(prefill.fuelRate || "")}">
      </div>
      <div class="min-w-0">
        <label class="block text-xs text-muted mb-1">เงินเดินทาง</label>
        <input class="unit-money field-input w-full rounded-2xl px-3 py-2 text-[13.5px]" placeholder="" value="${esc(prefill.jobMoney || "")}">
      </div>
    </div>
  `;

  const inpDriver = card.querySelector(".unit-driver");
  const btnClearDriver = card.querySelector(".btn-clear-driver");
  const selPlate = card.querySelector(".unit-plate");
  const btnSwap = card.querySelector(".btn-swap-plate");
  const btnRemove = card.querySelector(".btn-remove-unit");

  const applyDriverPlate = () => {
    const matched = findDriverByInput(inpDriver.value);
    if (!matched) return;
    inpDriver.value = matched.name;
    if (matched.plate) {
      if (![...selPlate.options].some((o) => o.value === matched.plate)) {
        const extra = document.createElement("option");
        extra.value = matched.plate;
        extra.textContent = matched.plate;
        selPlate.appendChild(extra);
      }
      selPlate.value = matched.plate;
    }
    selPlate.disabled = true;
    btnSwap.textContent = "เปลี่ยนคัน";
  };

  inpDriver.addEventListener("change", applyDriverPlate);
  inpDriver.addEventListener("input", () => {
    const matched = findDriverByInput(inpDriver.value);
    if (matched && matched.plate && selPlate.disabled) selPlate.value = matched.plate;
  });
  btnClearDriver.onclick = () => {
    inpDriver.value = "";
    selPlate.value = "";
    selPlate.disabled = true;
    btnSwap.textContent = "เปลี่ยนคัน";
    inpDriver.focus();
  };
  btnSwap.onclick = () => {
    selPlate.disabled = !selPlate.disabled;
    btnSwap.textContent = selPlate.disabled ? "เปลี่ยนคัน" : "ล็อกคัน";
    if (!selPlate.disabled) selPlate.focus();
  };
  if (btnRemove) btnRemove.onclick = () => card.remove();

  if (prefill.plate) {
    if (![...selPlate.options].some((o) => o.value === prefill.plate)) {
      const extra = document.createElement("option");
      extra.value = prefill.plate;
      extra.textContent = prefill.plate;
      selPlate.appendChild(extra);
    }
    selPlate.value = prefill.plate;
    selPlate.disabled = true;
  } else if (prefill.driver) {
    applyDriverPlate();
  }
  wrap.appendChild(card);
}

document.getElementById("btnAddDispatchUnit").onclick = () => addDispatchUnitRow();

// ---------------------------------------------------------------------------
// 7) TAB 1: Dispatches & Detail Modal
// ---------------------------------------------------------------------------
document.getElementById("dispatchSearch").oninput = renderDispatches;
document.getElementById("dispatchDriverFilter").onchange = renderDispatches;
document.getElementById("btnToggleShowAllDispatches").onclick = (e) => {
  showAllDispatches = !showAllDispatches;
  e.target.textContent = showAllDispatches ? "แสดง 10 ล่าสุด" : "แสดงทั้งหมด";
  renderDispatches();
};

function getDispatchUnits(item) {
  if (Array.isArray(item.units) && item.units.length) return item.units;
  return [{
    driver: item.driver || "-",
    plate: item.plate || item.vehiclePlate || "-",
    trailer: item.trailer || "-",
    cargo: item.cargo || item.note || "-",
    pickup: item.pickup || "-",
    dropoff: item.dropoff || "-",
    fuelRate: item.fuelRate || "-",
    jobMoney: item.jobMoney || "-"
  }];
}

function renderDocBadge(item) {
  const isClear = getDocType(item) === "clear";
  const label = getDocTypeLabel(item);
  return isClear
    ? `<span class="inline-flex px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-200">${esc(label)}</span>`
    : `<span class="inline-flex px-2.5 py-0.5 rounded-full text-xs font-semibold bg-teal-100 dark:bg-teal-500/20 text-teal-700 dark:text-teal-200">${esc(label)}</span>`;
}

function renderDispatches() {
  const kw = document.getElementById("dispatchSearch").value.trim().toLowerCase();
  const drv = document.getElementById("dispatchDriverFilter").value;
  const allowEdit = canOperate();

  let list = dispatches.filter((item) => {
    const units = getDispatchUnits(item);
    const driversText = units.map((u) => u.driver).join(" ");
    const placesText = units.map((u) => `${u.pickup || ""} ${u.dropoff || ""}`).join(" ");
    const platesText = units.map((u) => `${u.plate} ${u.trailer || ""}`).join(" ");
    const docLabel = getDocTypeLabel(item);
    const docNo = getDocNo(item);
    const matchDriver = !drv || driversText.includes(drv);
    const matchKw = !kw || [docNo, item.jobCode, item.job, docLabel, driversText, platesText, placesText, item.cargo]
      .some((x) => String(x || "").toLowerCase().includes(kw));
    return matchDriver && matchKw;
  });

  if (!showAllDispatches) list = list.slice(0, 10);

  document.getElementById("dispatchesBody").innerHTML = list.map((item, idx) => {
    const units = getDispatchUnits(item);
    const docNo = getDocNo(item);
    const driverSummary = units.length > 1
      ? `${esc(units[0].driver)} <span class="text-xs text-teal-600 dark:text-teal-300">(+${units.length - 1} คัน)</span>`
      : esc(units[0].driver);
    const plateSummary = units.length > 1
      ? `${esc(units[0].plate)} <span class="text-xs text-muted">(หลายคัน)</span>`
      : esc(units[0].plate);

    return `
      <tr>
        <td class="px-3.5 py-3.5 font-medium">${idx + 1}</td>
        <td class="px-3.5 py-3.5 whitespace-nowrap">${esc(formatThaiDate(item.createdAt || item.orderDate || item.date))}</td>
        <td class="px-3.5 py-3.5 whitespace-nowrap">${esc(formatThaiDate(item.workDate || item.date))}</td>
        <td class="px-3.5 py-3.5 whitespace-nowrap">${renderDocBadge(item)}</td>
        <td class="px-3.5 py-3.5 font-semibold text-teal-600 dark:text-teal-300">
          <div>${esc(docNo || "-")}</div>
          ${item.jobCode && item.jobCode !== docNo ? `<div class="text-[11px] font-normal text-muted">Job: ${esc(item.jobCode)}</div>` : ""}
        </td>
        <td class="px-3.5 py-3.5">${driverSummary}</td>
        <td class="px-3.5 py-3.5">${plateSummary}</td>
        <td class="px-3.5 py-3.5 text-right whitespace-nowrap space-x-1">
          <button onclick="openDispatchDetail('${esc(item.id)}')" class="px-3 py-1.5 rounded-xl surface-subtle hover:bg-teal-500/15 text-xs font-medium">เปิดดู</button>
          ${allowEdit ? `
            <button onclick="editDispatchById('${esc(item.id)}')" class="px-2.5 py-1.5 rounded-xl bg-amber-100/90 dark:bg-amber-500/20 text-amber-800 dark:text-amber-200 text-xs font-medium">แก้ไข</button>
            <button onclick="deleteDispatchById('${esc(item.id)}')" class="px-2.5 py-1.5 rounded-xl bg-rose-100/90 dark:bg-rose-500/20 text-rose-700 dark:text-rose-200 text-xs font-medium">ลบ</button>
          ` : ""}
        </td>
      </tr>
    `;
  }).join("") || `<tr><td colspan="8" class="px-3.5 py-7 text-center text-muted">ไม่พบรายการสั่งงาน</td></tr>`;

  document.getElementById("dispatchesCards").innerHTML = list.map((item, idx) => {
    const units = getDispatchUnits(item);
    const docNo = getDocNo(item);
    return `
      <div class="surface-subtle rounded-3xl p-4 space-y-2 text-xs">
        <div class="flex items-center justify-between gap-2 font-semibold">
          <span>#${idx + 1} • ${esc(docNo || "-")}</span>
          <div class="flex items-center gap-1.5">
            ${renderDocBadge(item)}
            <span class="text-teal-600 dark:text-teal-300">${esc(units.map((u) => u.plate).join(", "))}</span>
          </div>
        </div>
        ${item.jobCode && item.jobCode !== docNo ? `<p class="text-muted">Job: ${esc(item.jobCode)}</p>` : ""}
        <p class="text-muted">สั่งงาน: ${esc(formatThaiDate(item.createdAt || item.orderDate || item.date))}</p>
        <p class="text-muted">วันงาน: ${esc(formatThaiDate(item.workDate || item.date))}</p>
        <p>คนขับ: ${esc(units.map((u) => u.driver).join(", "))}</p>
        <div class="flex gap-2">
          <button onclick="openDispatchDetail('${esc(item.id)}')" class="flex-1 py-2 rounded-2xl bg-teal-600 text-white font-medium">เปิดดูรายละเอียด</button>
          ${allowEdit ? `
            <button onclick="editDispatchById('${esc(item.id)}')" class="px-3 py-2 rounded-2xl bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-200 font-medium">แก้ไข</button>
            <button onclick="deleteDispatchById('${esc(item.id)}')" class="px-3 py-2 rounded-2xl bg-rose-100 dark:bg-rose-500/20 text-rose-700 dark:text-rose-200 font-medium">ลบ</button>
          ` : ""}
        </div>
      </div>
    `;
  }).join("");
}

window.editDispatchById = (id) => {
  if (!canOperate()) return;
  const item = dispatches.find((d) => d.id === id);
  if (item) openDispatchModal(item);
};

window.deleteDispatchById = async (id) => {
  if (!canOperate()) return;
  const item = dispatches.find((d) => d.id === id);
  const label = getDocNo(item) || item?.jobCode || item?.job || id;
  const action = await openChoiceDialog({
    badge: "ลบใบสั่งงาน",
    title: `ยืนยันการลบ ${label}?`,
    message: "เลือกวิธีดำเนินการหลังลบใบงานออกจากระบบ",
    choices: [
      { value: "cancel", label: "ยกเลิก", variant: "ghost" },
      { value: "delete_only", label: "ลบอย่างเดียว", variant: "warning" },
      { value: "delete_release", label: "ลบและคืนสถานะว่าง", variant: "danger" }
    ]
  });
  if (!action || action === "cancel") return;

  await deleteDoc(doc(db, "dispatches", id));
  if (action === "delete_release" && item) {
    const units = getDispatchUnits(item);
    const tasks = [];
    units.forEach((u) => {
      const drv = drivers.find((d) => d.name === u.driver);
      if (drv) tasks.push(updateDoc(doc(db, "drivers", drv.id), { status: "available", note: "" }));
      const veh = vehicles.find((v) => v.plate === u.plate);
      if (veh) tasks.push(updateDoc(doc(db, "vehicles", veh.id), { status: "available" }));
    });
    await Promise.allSettled(tasks);
  }
  showToast("ลบใบสั่งงานแล้ว", { type: "success" });
};

window.openDispatchDetail = (id) => {
  const item = dispatches.find((d) => d.id === id);
  if (!item) return;
  const units = getDispatchUnits(item);
  const jobCode = esc(item.jobCode || item.job || "-");
  const docNoRaw = getDocNo(item);
  const docNo = esc(docNoRaw || "-");
  const docLabel = esc(getDocTypeLabel(item));

  const unitCards = units.map((u, i) => `
    <div class="rounded-3xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/90 p-4 space-y-2.5">
      <div class="flex items-center gap-2 text-sm font-bold text-teal-700 dark:text-teal-300">
        <span class="px-2.5 py-0.5 rounded-full bg-teal-100 dark:bg-teal-500/20 text-xs">คันที่ ${i + 1}</span>
        <span>${esc(u.driver || "-")}</span>
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[13px]">
        <div class="rounded-2xl bg-slate-100 dark:bg-slate-800 px-3 py-2">หัวลาก: <strong>${esc(u.plate || "-")}</strong></div>
        <div class="rounded-2xl bg-slate-100 dark:bg-slate-800 px-3 py-2">หาง: <strong>${esc(u.trailer || "-")}</strong></div>
        <div class="rounded-2xl bg-slate-100 dark:bg-slate-800 px-3 py-2">ที่ขึ้นสินค้า: <strong>${esc(u.pickup || "-")}</strong></div>
        <div class="rounded-2xl bg-slate-100 dark:bg-slate-800 px-3 py-2">ที่ลงสินค้า: <strong>${esc(u.dropoff || "-")}</strong></div>
        <div class="rounded-2xl bg-slate-100 dark:bg-slate-800 px-3 py-2">เรทน้ำมัน: <strong>${esc(u.fuelRate || "-")}</strong></div>
        <div class="rounded-2xl bg-emerald-50 dark:bg-emerald-500/15 px-3 py-2 text-emerald-700 dark:text-emerald-200">เงินติดใบงาน: <strong>${esc(formatMoney(u.jobMoney))}</strong></div>
      </div>
      <div class="rounded-2xl bg-slate-50 dark:bg-slate-800/60 px-3 py-2 text-[13px]">สินค้า: <strong>${esc(u.cargo || "-")}</strong></div>
    </div>
  `).join("");

  const backdrop = document.createElement("div");
  backdrop.className = "fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/55 backdrop-blur-sm p-4";
  backdrop.innerHTML = `
    <div class="w-full max-w-2xl rounded-[32px] border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 p-6 shadow-2xl space-y-4">
      <div class="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-700">
        <div>
          <p class="text-xs font-bold uppercase tracking-wider text-teal-600 dark:text-teal-400">รายละเอียด${docLabel}</p>
          <h3 class="text-2xl font-extrabold mt-0.5">Job: ${jobCode}</h3>
        </div>
        <div class="flex items-center gap-2">
          ${renderDocBadge(item)}
          <span class="px-3 py-1 rounded-full text-xs font-bold bg-teal-100 dark:bg-teal-500/20 text-teal-700 dark:text-teal-200">${units.length} คัน</span>
          <button type="button" data-close-detail class="w-9 h-9 rounded-2xl bg-slate-200/70 dark:bg-slate-800 text-sm flex items-center justify-center">✕</button>
        </div>
      </div>

      <div class="rounded-3xl bg-gradient-to-r from-amber-100/95 via-amber-50 to-indigo-50 dark:from-amber-400/20 dark:via-amber-500/10 dark:to-indigo-500/15 border border-amber-300/80 dark:border-amber-400/35 px-5 py-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div class="text-[11px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300">เลขที่${docLabel}</div>
          <div class="text-2xl sm:text-3xl font-black tracking-wide text-slate-900 dark:text-white mt-0.5">${docNo}</div>
        </div>
        <button type="button" data-copy-docno class="px-3.5 py-2 rounded-2xl bg-white/90 hover:bg-white dark:bg-slate-800 dark:hover:bg-slate-700 border border-amber-300/70 dark:border-slate-600 text-xs font-bold text-slate-800 dark:text-slate-100 shadow-sm">
          คัดลอกเลขที่
        </button>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
        <div class="rounded-2xl bg-white dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700 p-3.5">
          <div class="text-xs text-slate-500 dark:text-slate-400">วันที่สั่งงาน</div>
          <div class="text-base font-bold mt-0.5">${esc(formatThaiDate(item.createdAt || item.orderDate || item.date))}</div>
        </div>
        <div class="rounded-2xl bg-white dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700 p-3.5">
          <div class="text-xs text-slate-500 dark:text-slate-400">วันที่ของงาน</div>
          <div class="text-base font-bold mt-0.5">${esc(formatThaiDate(item.workDate || item.date))}</div>
        </div>
      </div>

      <div class="rounded-2xl bg-teal-50 dark:bg-teal-500/15 border border-teal-200/80 dark:border-teal-500/25 px-4 py-3">
        <div class="text-xs font-semibold text-teal-700 dark:text-teal-300">สินค้าที่ขนส่ง (สรุปรวม)</div>
        <div class="text-base font-bold mt-0.5">${esc(item.cargo || item.note || "-")}</div>
      </div>

      <div class="space-y-2.5 max-h-[38vh] overflow-y-auto pr-1">${unitCards}</div>

      <div class="flex flex-wrap justify-end gap-2 pt-2">
        ${canOperate() ? `
          <button type="button" data-action="edit" class="px-4 py-2.5 rounded-2xl bg-amber-200 hover:bg-amber-300 text-amber-950 text-sm font-semibold">แก้ไขใบงาน</button>
          <button type="button" data-action="delete" class="px-4 py-2.5 rounded-2xl bg-rose-500 hover:bg-rose-400 text-white text-sm font-semibold">ลบใบงาน</button>
        ` : ""}
        <button type="button" data-close-detail class="px-5 py-2.5 rounded-2xl bg-slate-200 hover:bg-slate-300 text-slate-800 dark:bg-slate-700 dark:hover:bg-slate-600 dark:text-slate-100 text-sm font-semibold">ปิดหน้าต่าง</button>
      </div>
    </div>
  `;

  const closeDetail = () => { document.removeEventListener("keydown", onKey); backdrop.remove(); };
  const onKey = (e) => { if (e.key === "Escape") closeDetail(); };

  backdrop.addEventListener("click", async (e) => {
    if (e.target.closest("[data-copy-docno]")) {
      if (!docNoRaw) return showToast("ไม่มีเลขที่เอกสารให้คัดลอก", { type: "warning" });
      try {
        await navigator.clipboard.writeText(docNoRaw);
        showToast("คัดลอกเลขที่เอกสารแล้ว", { type: "success", description: docNoRaw });
      } catch (_) {
        showToast("คัดลอกไม่สำเร็จ", { type: "warning" });
      }
      return;
    }
    if (e.target === backdrop || e.target.closest("[data-close-detail]")) return closeDetail();
    const actBtn = e.target.closest("[data-action]");
    if (!actBtn) return;
    const act = actBtn.dataset.action;
    closeDetail();
    if (act === "edit") openDispatchModal(item);
    if (act === "delete") await deleteDispatchById(id);
  });
  document.addEventListener("keydown", onKey);
  document.body.appendChild(backdrop);
};

document.getElementById("dispatchForm").onsubmit = async (e) => {
  e.preventDefault();
  if (!canOperate()) return;

  const editId = document.getElementById("dpEditId").value.trim();
  const units = [...document.querySelectorAll(".dispatch-unit")].map((row) => {
    const matchedDriver = findDriverByInput(row.querySelector(".unit-driver").value);
    return {
      driver: matchedDriver ? matchedDriver.name : "",
      plate: row.querySelector(".unit-plate").value,
      trailer: row.querySelector(".unit-trailer").value.trim(),
      cargo: row.querySelector(".unit-cargo").value.trim(),
      pickup: row.querySelector(".unit-pickup").value.trim(),
      dropoff: row.querySelector(".unit-dropoff").value.trim(),
      fuelRate: row.querySelector(".unit-fuel").value.trim(),
      jobMoney: row.querySelector(".unit-money").value.trim()
    };
  });

  if (!units.length || units.some((u) => !u.driver || !u.plate)) {
    return showToast("ข้อมูลไม่ครบหรือชื่อไม่ตรง", {
      type: "warning",
      description: "กรุณาเลือกชื่อพนักงานจากรายการค้นหาและระบุทะเบียนให้ครบทุกคัน"
    });
  }

  const dupDrivers = units.map((u) => u.driver).filter((v, i, a) => a.indexOf(v) !== i);
  if (dupDrivers.length) {
    return showToast("เลือกพนักงานซ้ำ", { type: "warning", description: `มีพนักงานซ้ำ: ${dupDrivers.join(", ")}` });
  }

  const cargoSummary = document.getElementById("dpCargoSummary").value.trim()
    || units.map((u) => u.cargo).filter(Boolean).join(" / ");
  const docType = document.getElementById("dpDocType").value === "clear" ? "clear" : "job";
  const docNo = document.getElementById("dpDocNo").value.trim();
  const jobCode = document.getElementById("dpJobCode").value.trim();

  const payload = {
    workDate: document.getElementById("dpWorkDate").value,
    docType,
    docNo,
    jobCode,
    cargo: cargoSummary,
    driver: units[0].driver,
    plate: units[0].plate,
    units,
    updatedBy: currentSession?.username || "",
    updatedAt: serverTimestamp()
  };

  if (editId) await updateDoc(doc(db, "dispatches", editId), payload);
  else {
    await addDoc(collection(db, "dispatches"), {
      ...payload,
      orderDate: new Date().toISOString().slice(0, 10),
      createdBy: currentSession?.username || "",
      createdAt: serverTimestamp()
    });
  }

  if (document.getElementById("dpSyncStatus").checked) {
    const syncTasks = [];
    const docLabel = DOC_TYPE_LABELS[docType];
    const refNo = docNo || jobCode;
    units.forEach((u) => {
      const drv = drivers.find((d) => d.name === u.driver);
      if (drv) syncTasks.push(updateDoc(doc(db, "drivers", drv.id), { status: "busy", note: `${docLabel}: ${refNo}` }));
      const veh = vehicles.find((v) => v.plate === u.plate);
      if (veh) syncTasks.push(updateDoc(doc(db, "vehicles", veh.id), { status: "site" }));
    });
    await Promise.allSettled(syncTasks);
  }

  e.target.reset();
  document.getElementById("dispatchModal").classList.add("hidden");
  showToast(editId ? "อัปเดตใบสั่งงานแล้ว" : "บันทึกสั่งงานเรียบร้อย", { type: "success" });
};

// ---------------------------------------------------------------------------
// 8) TAB 2: Vehicles
// ---------------------------------------------------------------------------
document.getElementById("vehiclePlateSearch").oninput = (e) => {
  vehicleSearch = e.target.value.trim().toLowerCase();
  renderVehicles();
};

document.querySelectorAll(".vfilter-btn").forEach((btn) => {
  btn.onclick = () => {
    vehicleFilter = btn.dataset.vfilter;
    document.querySelectorAll(".vfilter-btn").forEach((b) => {
      b.className = b === btn ? "vfilter-btn px-3.5 py-2 rounded-2xl bg-teal-600 text-white" : "vfilter-btn px-3.5 py-2 rounded-2xl surface-subtle";
    });
    renderVehicles();
  };
});

function renderVehicles() {
  const list = vehicles.filter((v) => {
    const matchFilter = vehicleFilter === "all" || v.status === vehicleFilter;
    const matchSearch = !vehicleSearch || [v.plate, v.brand, v.driverName]
      .some((x) => String(x || "").toLowerCase().includes(vehicleSearch));
    return matchFilter && matchSearch;
  });

  document.getElementById("vehiclesGrid").innerHTML = list.map((v) => `
    <div class="surface-subtle rounded-3xl p-4 space-y-3">
      <div class="flex items-center justify-between gap-2">
        <div>
          <p class="font-bold text-base">${esc(v.plate)}</p>
          <p class="text-xs text-muted">${esc(v.brand || "-")} • คนขับ: ${esc(v.driverName || "-")}</p>
        </div>
        <span class="px-2.5 py-1 rounded-full text-xs font-semibold bg-teal-100 dark:bg-teal-500/20 text-teal-700 dark:text-teal-200">
          ${VEHICLE_LABELS[v.status] || "ว่าง"}
        </span>
      </div>
      ${canOperate() ? `
        <select onchange="updateVehicleStatus('${esc(v.id)}', this.value)" class="field-input w-full rounded-2xl px-3 py-2 text-xs">
          ${Object.entries(VEHICLE_LABELS).map(([k, label]) => `<option value="${k}" ${v.status === k ? "selected" : ""}>${label}</option>`).join("")}
        </select>
        <div class="flex gap-2">
          <button onclick="editVehicle('${esc(v.id)}')" class="flex-1 py-1.5 rounded-2xl border border-[var(--border-soft)] text-xs font-medium">แก้ไขรถ</button>
          <button onclick="deleteVehicle('${esc(v.id)}')" class="px-3 py-1.5 rounded-2xl bg-rose-100 dark:bg-rose-500/20 text-rose-700 dark:text-rose-200 text-xs font-medium">ลบรถ</button>
        </div>
      ` : ""}
    </div>
  `).join("") || `<p class="text-sm text-muted col-span-full text-center py-6">ไม่พบข้อมูลรถ</p>`;
}

window.updateVehicleStatus = async (id, status) => {
  if (!canOperate()) return;
  await updateDoc(doc(db, "vehicles", id), { status });
  showToast("อัปเดตสถานะรถแล้ว", { type: "success" });
};

window.editVehicle = async (id) => {
  if (!canOperate()) return;
  const v = vehicles.find((x) => x.id === id);
  if (!v) return;
  const formValues = await openFormModal({
    title: "แก้ไขข้อมูลรถ",
    badge: "ทะเบียน & รถ",
    fields: [
      { name: "plate", label: "ทะเบียน", value: v.plate || "", required: true },
      { name: "brand", label: "ยี่ห้อ", value: v.brand || "" },
      { name: "driverName", label: "ผู้รับผิดชอบ", value: v.driverName || "" }
    ]
  });
  if (!formValues?.plate) return;
  await updateDoc(doc(db, "vehicles", id), formValues);
  showToast("อัปเดตข้อมูลรถแล้ว", { type: "success" });
};

window.deleteVehicle = async (id) => {
  if (!canOperate()) return;
  const choice = await openChoiceDialog({
    badge: "ลบข้อมูลรถ",
    title: "ยืนยันการลบรถคันนี้?",
    choices: [
      { value: "cancel", label: "ยกเลิก", variant: "ghost" },
      { value: "delete", label: "ลบรถ", variant: "danger" }
    ]
  });
  if (choice !== "delete") return;
  await deleteDoc(doc(db, "vehicles", id));
  showToast("ลบรถเรียบร้อย", { type: "success" });
};

// ---------------------------------------------------------------------------
// 9) TAB 3: Drivers Status
// ---------------------------------------------------------------------------
document.querySelectorAll(".dfilter-btn").forEach((btn) => {
  btn.onclick = () => {
    driverFilter = btn.dataset.dfilter;
    document.querySelectorAll(".dfilter-btn").forEach((b) => {
      b.className = b === btn ? "dfilter-btn px-3.5 py-2 rounded-2xl bg-teal-600 text-white" : "dfilter-btn px-3.5 py-2 rounded-2xl surface-subtle";
    });
    renderDriversStatus();
  };
});

const driverSearchInput = document.getElementById("driverSearchInput");
const btnClearDriverSearch = document.getElementById("btnClearDriverSearch");
driverSearchInput.oninput = (e) => {
  driverSearch = e.target.value.trim().toLowerCase();
  btnClearDriverSearch.classList.toggle("hidden", !driverSearch);
  renderDriversStatus();
};
btnClearDriverSearch.onclick = () => {
  driverSearchInput.value = "";
  driverSearch = "";
  btnClearDriverSearch.classList.add("hidden");
  renderDriversStatus();
  driverSearchInput.focus();
};

function renderDriversStatus() {
  const list = drivers.filter((d) => {
    const matchFilter = driverFilter === "all" || (d.status || "available") === driverFilter;
    const matchSearch = !driverSearch || [d.name, d.brand, d.plate, d.phone, d.note]
      .some((x) => String(x || "").toLowerCase().includes(driverSearch));
    return matchFilter && matchSearch;
  });

  document.getElementById("driversStatusBody").innerHTML = list.map((d) => `
    <tr>
      <td class="px-3.5 py-3.5 font-medium">${esc(d.name)}</td>
      <td class="px-3.5 py-3.5">${esc(d.brand || "-")}</td>
      <td class="px-3.5 py-3.5">${esc(d.plate || "-")}</td>
      <td class="px-3.5 py-3.5">${esc(d.phone || "-")}</td>
      <td class="px-3.5 py-3.5">
        <span class="px-2.5 py-1 rounded-full text-xs font-semibold bg-indigo-100 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-200">
          ${DRIVER_LABELS[d.status || "available"]}
        </span>
      </td>
      <td class="px-3.5 py-3.5">${esc(d.note || "-")}</td>
      <td class="px-3.5 py-3.5 text-right">
        ${canOperate() ? `<button onclick="openDriverManage('${esc(d.id)}')" class="px-3 py-1.5 rounded-xl bg-teal-600 text-white text-xs font-medium">จัดการ</button>` : "-"}
      </td>
    </tr>
  `).join("") || `<tr><td colspan="7" class="px-3.5 py-7 text-center text-muted">ไม่พบข้อมูลพนักงานขับรถ</td></tr>`;

  document.getElementById("driversStatusCards").innerHTML = list.map((d) => `
    <div class="surface-subtle rounded-3xl p-4 space-y-2 text-xs">
      <div class="flex justify-between font-bold">
        <span>${esc(d.name)}</span>
        <span class="text-indigo-600 dark:text-indigo-300">${DRIVER_LABELS[d.status || "available"]}</span>
      </div>
      <p class="text-muted">${esc(d.brand || "-")} • ${esc(d.plate || "-")} • ${esc(d.phone || "-")}</p>
      <p>หมายเหตุ: ${esc(d.note || "-")}</p>
      ${canOperate() ? `<button onclick="openDriverManage('${esc(d.id)}')" class="w-full py-2 rounded-2xl bg-teal-600 text-white font-medium">จัดการ</button>` : ""}
    </div>
  `).join("");
}

window.openDriverManage = (id) => {
  if (!canOperate()) return;
  const d = drivers.find((x) => x.id === id);
  if (!d) return;
  document.getElementById("dmDriverId").value = d.id;
  document.getElementById("dmDriverName").textContent = `${d.name} • ทะเบียน ${d.plate || "-"}`;
  document.getElementById("dmStatus").value = d.status || "available";
  document.getElementById("dmNote").value = d.note || "";
  document.getElementById("driverManageModal").classList.remove("hidden");
};

document.getElementById("driverManageForm").onsubmit = async (e) => {
  e.preventDefault();
  if (!canOperate()) return;
  await updateDoc(doc(db, "drivers", document.getElementById("dmDriverId").value), {
    status: document.getElementById("dmStatus").value,
    note: document.getElementById("dmNote").value.trim()
  });
  document.getElementById("driverManageModal").classList.add("hidden");
  showToast("อัปเดตสถานะเรียบร้อย", { type: "success" });
};

// ---------------------------------------------------------------------------
// 10) TAB 4: Fleet Registry
// ---------------------------------------------------------------------------
document.getElementById("addFleetForm").onsubmit = async (e) => {
  e.preventDefault();
  if (!canOperate()) return showToast("ไม่มีสิทธิ์", { type: "warning" });
  const name = document.getElementById("fleetName").value.trim();
  const phone = document.getElementById("fleetPhone").value.trim();
  const brand = document.getElementById("fleetBrand").value.trim();
  const plate = document.getElementById("fleetPlate").value.trim();

  const dRef = await addDoc(collection(db, "drivers"), { name, phone, brand, plate, note: "", status: "available" });
  await addDoc(collection(db, "vehicles"), { plate, brand, driverName: name, driverId: dRef.id, status: "available" });

  e.target.reset();
  showToast("เพิ่มรายชื่อเรียบร้อย", { type: "success" });
};

function renderFleet() {
  document.getElementById("fleetBody").innerHTML = drivers.map((d) => `
    <tr>
      <td class="px-3.5 py-3.5 font-medium">${esc(d.name)}</td>
      <td class="px-3.5 py-3.5">${esc(d.phone || "-")}</td>
      <td class="px-3.5 py-3.5">${esc(d.brand || "-")}</td>
      <td class="px-3.5 py-3.5">${esc(d.plate || "-")}</td>
      <td class="px-3.5 py-3.5 text-right space-x-1 whitespace-nowrap">
        ${canOperate() ? `
          <button onclick="openFleetEdit('${esc(d.id)}')" class="px-2.5 py-1.5 rounded-xl bg-teal-100 dark:bg-teal-500/20 text-teal-700 dark:text-teal-200 text-xs font-medium">แก้ไข</button>
          <button onclick="deleteDriver('${esc(d.id)}')" class="px-2.5 py-1.5 rounded-xl bg-rose-100 dark:bg-rose-500/20 text-rose-700 dark:text-rose-200 text-xs font-medium">ลบ</button>
        ` : "-"}
      </td>
    </tr>
  `).join("") || `<tr><td colspan="5" class="px-3.5 py-7 text-center text-muted">ยังไม่มีข้อมูล</td></tr>`;

  document.getElementById("fleetCards").innerHTML = drivers.map((d) => `
    <div class="surface-subtle rounded-3xl p-4 space-y-2 text-xs">
      <p class="font-bold text-sm">${esc(d.name)} (${esc(d.plate || "-")})</p>
      <p class="text-muted">โทร: ${esc(d.phone || "-")} • หัวลาก: ${esc(d.brand || "-")}</p>
      ${canOperate() ? `
        <div class="flex gap-2">
          <button onclick="openFleetEdit('${esc(d.id)}')" class="flex-1 py-2 rounded-2xl bg-teal-600 text-white">แก้ไข</button>
          <button onclick="deleteDriver('${esc(d.id)}')" class="px-4 py-2 rounded-2xl bg-rose-500 text-white">ลบ</button>
        </div>
      ` : ""}
    </div>
  `).join("");
}

window.openFleetEdit = (id) => {
  if (!canOperate()) return;
  const d = drivers.find((x) => x.id === id);
  if (!d) return;
  document.getElementById("feDriverId").value = d.id;
  document.getElementById("feName").value = d.name || "";
  document.getElementById("fePhone").value = d.phone || "";
  document.getElementById("feBrand").value = d.brand || "";
  document.getElementById("fePlate").value = d.plate || "";
  document.getElementById("fleetEditModal").classList.remove("hidden");
};

document.getElementById("fleetEditForm").onsubmit = async (e) => {
  e.preventDefault();
  if (!canOperate()) return;
  const id = document.getElementById("feDriverId").value;
  const payload = {
    name: document.getElementById("feName").value.trim(),
    phone: document.getElementById("fePhone").value.trim(),
    brand: document.getElementById("feBrand").value.trim(),
    plate: document.getElementById("fePlate").value.trim()
  };
  await updateDoc(doc(db, "drivers", id), payload);
  await Promise.allSettled(
    vehicles.filter((v) => v.driverId === id).map((v) => updateDoc(doc(db, "vehicles", v.id), {
      driverName: payload.name, brand: payload.brand, plate: payload.plate
    }))
  );
  document.getElementById("fleetEditModal").classList.add("hidden");
  showToast("แก้ไขข้อมูลเรียบร้อย", { type: "success" });
};

window.deleteDriver = async (id) => {
  if (!canOperate()) return;
  const choice = await openChoiceDialog({
    badge: "ลบรายชื่อ",
    title: "ยืนยันการลบรายชื่อนี้?",
    choices: [
      { value: "cancel", label: "ยกเลิก", variant: "ghost" },
      { value: "delete", label: "ลบรายชื่อ", variant: "danger" }
    ]
  });
  if (choice !== "delete") return;
  await deleteDoc(doc(db, "drivers", id));
  showToast("ลบเรียบร้อย", { type: "success" });
};

// ---------------------------------------------------------------------------
// 11) TAB 5: Master Data
// ---------------------------------------------------------------------------
document.getElementById("addMasterJobForm").onsubmit = async (e) => {
  e.preventDefault();
  if (!canOperate()) return showToast("ไม่มีสิทธิ์", { type: "warning" });
  await addDoc(collection(db, "master_jobs"), {
    code: document.getElementById("mjCode").value.trim(),
    defaultLocation: document.getElementById("mjDefaultLoc").value.trim(),
    createdAt: serverTimestamp()
  });
  e.target.reset();
  showToast("เพิ่ม Job Code แล้ว", { type: "success" });
};

function renderMasterJobs() {
  document.getElementById("masterJobsBody").innerHTML = masterJobs.map((j) => `
    <tr>
      <td class="px-4 py-3.5 font-semibold text-teal-600 dark:text-teal-300">${esc(j.code)}</td>
      <td class="px-4 py-3.5">${esc(j.defaultLocation || "-")}</td>
      <td class="px-4 py-3.5 text-right space-x-1.5 whitespace-nowrap">
        ${canOperate() ? `
          <button onclick="editMasterItem('master_jobs','${esc(j.id)}')" class="px-3 py-1.5 rounded-xl bg-teal-100 dark:bg-teal-500/20 text-teal-700 dark:text-teal-200 text-xs font-semibold">แก้ไข</button>
          <button onclick="deleteMasterItem('master_jobs','${esc(j.id)}')" class="px-3 py-1.5 rounded-xl bg-rose-100 dark:bg-rose-500/20 text-rose-700 dark:text-rose-200 text-xs font-semibold">ลบ</button>
        ` : "-"}
      </td>
    </tr>
  `).join("") || `<tr><td colspan="3" class="px-4 py-7 text-center text-muted">ยังไม่มีข้อมูล Job Code</td></tr>`;
}

document.getElementById("addMasterLocationForm").onsubmit = async (e) => {
  e.preventDefault();
  if (!canOperate()) return showToast("ไม่มีสิทธิ์", { type: "warning" });
  await addDoc(collection(db, "master_locations"), {
    name: document.getElementById("mlName").value.trim(),
    note: document.getElementById("mlNote").value.trim(),
    createdAt: serverTimestamp()
  });
  e.target.reset();
  showToast("เพิ่มสถานที่แล้ว", { type: "success" });
};

function renderMasterLocations() {
  document.getElementById("masterLocationsBody").innerHTML = masterLocations.map((l) => `
    <tr>
      <td class="px-4 py-3.5 font-semibold">${esc(l.name)}</td>
      <td class="px-4 py-3.5">${esc(l.note || "-")}</td>
      <td class="px-4 py-3.5 text-right space-x-1.5 whitespace-nowrap">
        ${canOperate() ? `
          <button onclick="editMasterItem('master_locations','${esc(l.id)}')" class="px-3 py-1.5 rounded-xl bg-teal-100 dark:bg-teal-500/20 text-teal-700 dark:text-teal-200 text-xs font-semibold">แก้ไข</button>
          <button onclick="deleteMasterItem('master_locations','${esc(l.id)}')" class="px-3 py-1.5 rounded-xl bg-rose-100 dark:bg-rose-500/20 text-rose-700 dark:text-rose-200 text-xs font-semibold">ลบ</button>
        ` : "-"}
      </td>
    </tr>
  `).join("") || `<tr><td colspan="3" class="px-4 py-7 text-center text-muted">ยังไม่มีข้อมูลสถานที่</td></tr>`;
}

document.getElementById("addMasterTrailerForm").onsubmit = async (e) => {
  e.preventDefault();
  if (!canOperate()) return showToast("ไม่มีสิทธิ์", { type: "warning" });
  await addDoc(collection(db, "master_trailers"), {
    plate: document.getElementById("mtPlate").value.trim(),
    type: document.getElementById("mtType").value.trim(),
    note: document.getElementById("mtNote").value.trim(),
    createdAt: serverTimestamp()
  });
  e.target.reset();
  showToast("เพิ่มข้อมูลหางแล้ว", { type: "success" });
};

function renderMasterTrailers() {
  document.getElementById("masterTrailersBody").innerHTML = masterTrailers.map((t) => `
    <tr>
      <td class="px-4 py-3.5 font-semibold">${esc(t.plate)}</td>
      <td class="px-4 py-3.5">${esc(t.type || "-")}</td>
      <td class="px-4 py-3.5">${esc(t.note || "-")}</td>
      <td class="px-4 py-3.5 text-right space-x-1.5 whitespace-nowrap">
        ${canOperate() ? `
          <button onclick="editMasterItem('master_trailers','${esc(t.id)}')" class="px-3 py-1.5 rounded-xl bg-teal-100 dark:bg-teal-500/20 text-teal-700 dark:text-teal-200 text-xs font-semibold">แก้ไข</button>
          <button onclick="deleteMasterItem('master_trailers','${esc(t.id)}')" class="px-3 py-1.5 rounded-xl bg-rose-100 dark:bg-rose-500/20 text-rose-700 dark:text-rose-200 text-xs font-semibold">ลบ</button>
        ` : "-"}
      </td>
    </tr>
  `).join("") || `<tr><td colspan="4" class="px-4 py-7 text-center text-muted">ยังไม่มีข้อมูลหาง</td></tr>`;
}

window.editMasterItem = async (colName, id) => {
  if (!canOperate()) return;
  const pool = colName === "master_jobs" ? masterJobs : colName === "master_locations" ? masterLocations : masterTrailers;
  const cur = pool.find((x) => x.id === id);
  if (!cur) return;

  const isJob = colName === "master_jobs";
  const isLocation = colName === "master_locations";
  const fields = isJob
    ? [
        { name: "v1", label: "Job Code", value: cur.code || "", required: true },
        { name: "v2", label: "สถานที่อ้างอิง", value: cur.defaultLocation || "" }
      ]
    : isLocation
      ? [
          { name: "v1", label: "ชื่อสถานที่", value: cur.name || "", required: true },
          { name: "v2", label: "หมายเหตุ / จังหวัด", value: cur.note || "" }
        ]
      : [
          { name: "v1", label: "ทะเบียน/สเปกหาง", value: cur.plate || "", required: true },
          { name: "v2", label: "ประเภท", value: cur.type || "" },
          { name: "v3", label: "หมายเหตุ", value: cur.note || "" }
        ];

  const value = await openFormModal({
    title: "แก้ไขข้อมูล",
    badge: isJob ? "Job Code" : isLocation ? "ชื่อสถานที่" : "ข้อมูลหาง",
    fields
  });
  if (!value?.v1) return;

  const payload = isJob
    ? { code: value.v1, defaultLocation: value.v2 }
    : isLocation
      ? { name: value.v1, note: value.v2 }
      : { plate: value.v1, type: value.v2, note: value.v3 };

  await updateDoc(doc(db, colName, id), payload);
  showToast("อัปเดตข้อมูลแล้ว", { type: "success" });
};

window.deleteMasterItem = async (colName, id) => {
  if (!canOperate()) return;
  const choice = await openChoiceDialog({
    badge: "ลบข้อมูลตั้งต้น",
    title: "ยืนยันการลบรายการนี้?",
    choices: [
      { value: "cancel", label: "ยกเลิก", variant: "ghost" },
      { value: "delete", label: "ลบ", variant: "danger" }
    ]
  });
  if (choice !== "delete") return;
  await deleteDoc(doc(db, colName, id));
  showToast("ลบข้อมูลแล้ว", { type: "success" });
};

// ---------------------------------------------------------------------------
// 12) Admin User Role Management
// ---------------------------------------------------------------------------
document.getElementById("saveUserRoleForm").onsubmit = async (e) => {
  e.preventDefault();
  if (currentRole !== "admin") return;

  const username = document.getElementById("roleUsername").value.trim().toLowerCase();
  const password = document.getElementById("rolePassword").value;
  const role = document.getElementById("roleSelect").value;

  const ref = doc(db, "users", username);
  const existing = await getDoc(ref);
  const payload = { username, role, active: true };

  if (password) payload.passwordHash = await sha256(password);
  else if (!existing.exists()) return showToast("กรุณากรอกรหัสผ่าน", { type: "warning" });

  await setDoc(ref, payload, { merge: true });
  e.target.reset();
  showToast("บันทึกบัญชีและสิทธิ์แล้ว", { type: "success" });
};

function renderUsersRoleList() {
  document.getElementById("usersRoleList").innerHTML = usersList.map((u) => `
    <div class="surface-subtle rounded-2xl px-3 py-2 flex items-center justify-between gap-2">
      <div>
        <span class="font-semibold">${esc(u.username || u.id)}</span>
        <span class="text-muted">• ${u.active === false ? "ระงับ" : "ใช้งาน"}</span>
      </div>
      <div class="flex items-center gap-1.5">
        <span class="px-2 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-200 font-medium">${esc(u.role)}</span>
        ${(u.username || u.id) !== currentSession?.username ? `
          <button onclick="toggleUserActive('${esc(u.id)}', ${u.active === false})" class="px-2 py-0.5 rounded-xl border border-[var(--border-soft)]">
            ${u.active === false ? "เปิด" : "ระงับ"}
          </button>
        ` : ""}
      </div>
    </div>
  `).join("");
}

window.toggleUserActive = async (id, nextActive) => {
  if (currentRole !== "admin") return;
  await updateDoc(doc(db, "users", id), { active: nextActive });
  showToast(nextActive ? "เปิดใช้งานบัญชีแล้ว" : "ระงับบัญชีแล้ว", { type: "info" });
};

// ---------------------------------------------------------------------------
// 13) Export Excel
// ---------------------------------------------------------------------------
async function ensureXLSX() {
  if (typeof window.XLSX !== "undefined") return window.XLSX;
  const sources = [
    "https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js",
    "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js"
  ];
  for (const src of sources) {
    try {
      await new Promise((resolve, reject) => {
        const s = document.createElement("script");
        s.src = src; s.onload = resolve; s.onerror = reject;
        document.head.appendChild(s);
      });
      if (typeof window.XLSX !== "undefined") return window.XLSX;
    } catch (_) {}
  }
  return null;
}

function buildSheetWithCols(XLSX, rows, fallbackHeaders) {
  const safeRows = rows.length ? rows : [fallbackHeaders];
  const ws = XLSX.utils.json_to_sheet(safeRows);
  const keys = Object.keys(safeRows[0] || {});
  ws["!cols"] = keys.map((k) => ({ wch: Math.min(44, Math.max(14, k.length + 6)) }));
  return ws;
}

const handleExportExcel = async () => {
  closeMobileDrawer();
  try {
    const XLSX = await ensureXLSX();
    if (!XLSX) return showToast("ส่งออกไม่สำเร็จ", { type: "error", description: "โหลด SheetJS ไม่ได้" });

    const wb = XLSX.utils.book_new();

    const dispatchSummary = dispatches.map((d) => {
      const units = getDispatchUnits(d);
      return {
        DocType: getDocTypeLabel(d),
        DocNo: getDocNo(d),
        JobCode: d.jobCode || d.job || "",
        OrderDate: formatThaiDate(d.createdAt || d.orderDate || d.date),
        WorkDate: formatThaiDate(d.workDate || d.date),
        CargoSummary: d.cargo || d.note || "",
        UnitCount: units.length,
        Drivers: units.map((u) => u.driver).join(", "),
        Plates: units.map((u) => u.plate).join(", "),
        CreatedBy: d.createdBy || ""
      };
    });

    const dispatchUnits = dispatches.flatMap((d) => getDispatchUnits(d).map((u, idx) => ({
      DocType: getDocTypeLabel(d),
      DocNo: getDocNo(d),
      JobCode: d.jobCode || d.job || "",
      WorkDate: formatThaiDate(d.workDate || d.date),
      UnitNo: idx + 1,
      Driver: u.driver || "",
      Plate: u.plate || "",
      Trailer: u.trailer || "",
      Pickup: u.pickup || "",
      Dropoff: u.dropoff || "",
      FuelRate: u.fuelRate || "",
      JobMoney: u.jobMoney || "",
      Cargo: u.cargo || ""
    })));

    XLSX.utils.book_append_sheet(wb, buildSheetWithCols(XLSX, dispatchSummary, { DocType: "", DocNo: "", JobCode: "", OrderDate: "", WorkDate: "", CargoSummary: "", UnitCount: 0, Drivers: "", Plates: "", CreatedBy: "" }), "Dispatches_Summary");
    XLSX.utils.book_append_sheet(wb, buildSheetWithCols(XLSX, dispatchUnits, { DocType: "", DocNo: "", JobCode: "", WorkDate: "", UnitNo: "", Driver: "", Plate: "", Trailer: "", Pickup: "", Dropoff: "", FuelRate: "", JobMoney: "", Cargo: "" }), "Dispatch_Units");
    XLSX.utils.book_append_sheet(wb, buildSheetWithCols(XLSX, vehicles.map((v) => ({ Plate: v.plate || "", Brand: v.brand || "", DriverName: v.driverName || "", Status: VEHICLE_LABELS[v.status] || v.status || "available" })), { Plate: "", Brand: "", DriverName: "", Status: "" }), "Vehicles");
    XLSX.utils.book_append_sheet(wb, buildSheetWithCols(XLSX, drivers.map((d) => ({ Name: d.name || "", Phone: d.phone || "", Brand: d.brand || "", Plate: d.plate || "", Status: DRIVER_LABELS[d.status] || d.status || "available", Note: d.note || "" })), { Name: "", Phone: "", Brand: "", Plate: "", Status: "", Note: "" }), "Drivers");
    XLSX.utils.book_append_sheet(wb, buildSheetWithCols(XLSX, masterJobs.map((j) => ({ JobCode: j.code || "", DefaultLocation: j.defaultLocation || "" })), { JobCode: "", DefaultLocation: "" }), "Master_Jobs");
    XLSX.utils.book_append_sheet(wb, buildSheetWithCols(XLSX, masterLocations.map((l) => ({ Location: l.name || "", Note: l.note || "" })), { Location: "", Note: "" }), "Master_Locations");
    XLSX.utils.book_append_sheet(wb, buildSheetWithCols(XLSX, masterTrailers.map((t) => ({ Trailer: t.plate || "", Type: t.type || "", Note: t.note || "" })), { Trailer: "", Type: "", Note: "" }), "Master_Trailers");

    const filename = `fleet-report-${new Date().toISOString().slice(0, 10)}.xlsx`;
    XLSX.writeFile(wb, filename);
    showToast("ส่งออก Excel สำเร็จ", { type: "success", description: filename });
  } catch (err) {
    showToast("ส่งออก Excel ไม่สำเร็จ", { type: "error", description: err?.message || "เกิดข้อผิดพลาด" });
  }
};
document.getElementById("btnExportExcel").onclick = handleExportExcel;
document.getElementById("drawerExportExcel").onclick = handleExportExcel;

// ---------------------------------------------------------------------------
// 14) Boot
// ---------------------------------------------------------------------------
try {
  const saved = JSON.parse(sessionStorage.getItem(SESSION_KEY) || "null");
  if (saved?.username) applySession(saved, false);
  else applySession(null, false);
} catch (_) {
  applySession(null, false);
}

refreshIcons();