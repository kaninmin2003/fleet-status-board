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

const esc = (v = "") => String(v)
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;").replaceAll('"', "&quot;");

const canOperate = () => ["planner", "admin"].includes(currentRole);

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
  return `${days[d.getDay()]} [${dd}/${mm}/${yyyy}]`;
}

function formatMoney(val) {
  if (val === undefined || val === null || String(val).trim() === "") return "-";
  const num = Number(String(val).replaceAll(",", ""));
  if (Number.isNaN(num)) return String(val);
  return `${num.toLocaleString("th-TH")} บาท`;
}

function updateClock() {
  const now = new Date();
  const time = now.toLocaleTimeString("th-TH", { hour12: false });
  const el = document.getElementById("liveClock");
  if (el) el.textContent = `${formatThaiDate(now)} เวลา ${time} น.`;
}
setInterval(updateClock, 1000);
updateClock();

// Theme Switcher (รองรับ system แบบเรียลไทม์)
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
  if ((localStorage.getItem("fleet_theme") || "system") === "system") {
    applyTheme("system");
  }
};

if (systemThemeMedia.addEventListener) {
  systemThemeMedia.addEventListener("change", handleSystemThemeChange);
} else if (systemThemeMedia.addListener) {
  systemThemeMedia.addListener(handleSystemThemeChange);
}

document.querySelectorAll(".theme-btn").forEach((btn) => {
  btn.onclick = () => applyTheme(btn.dataset.theme);
});
applyTheme(localStorage.getItem("fleet_theme") || "system");

// Desktop / Mobile View
const btnDesktop = document.getElementById("btnViewDesktop");
const btnMobile = document.getElementById("btnViewMobile");
btnDesktop.onclick = () => {
  document.body.classList.remove("force-mobile");
  document.body.classList.add("force-desktop");
  btnDesktop.className = "px-2.5 py-1.5 rounded-lg bg-teal-600 text-white";
  btnMobile.className = "px-2.5 py-1.5 rounded-lg";
};
btnMobile.onclick = () => {
  document.body.classList.remove("force-desktop");
  document.body.classList.add("force-mobile");
  btnMobile.className = "px-2.5 py-1.5 rounded-lg bg-teal-600 text-white";
  btnDesktop.className = "px-2.5 py-1.5 rounded-lg";
};

// Tabs
document.querySelectorAll(".nav-tab").forEach((tab) => {
  tab.onclick = () => {
    document.querySelectorAll(".nav-tab").forEach((t) => {
      t.classList.remove("active");
      t.classList.add("surface-subtle");
    });
    tab.classList.add("active");
    tab.classList.remove("surface-subtle");
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.add("hidden"));
    document.getElementById(`tab-${tab.dataset.tab}`)?.classList.remove("hidden");
  };
});

// Modals
document.querySelectorAll("[data-close]").forEach((btn) => {
  btn.onclick = () => document.getElementById(btn.dataset.close)?.classList.add("hidden");
});

function openDispatchModal(existingItem = null) {
  if (!canOperate()) {
    Swal.fire("ไม่มีสิทธิ์", "เฉพาะผู้ใช้งานตำแหน่ง Planner หรือ Admin เท่านั้น", "warning");
    return;
  }
  const form = document.getElementById("dispatchForm");
  form.reset();
  document.getElementById("dpEditId").value = existingItem?.id || "";
  document.getElementById("dispatchModalTitle").textContent = existingItem
    ? `แก้ไขใบสั่งงาน: ${existingItem.jobCode || existingItem.job || ""}`
    : "บันทึกการสั่งงาน (Planner / Admin)";

  if (existingItem) {
    document.getElementById("dpWorkDate").value = (existingItem.workDate || existingItem.date || "").slice(0, 10);
    document.getElementById("dpJobCode").value = existingItem.jobCode || existingItem.job || "";
    document.getElementById("dpFuelRate").value = existingItem.fuelRate || "";
    document.getElementById("dpJobMoney").value = existingItem.jobMoney || "";
    document.getElementById("dpCargoSummary").value = existingItem.cargo || existingItem.note || "";
    document.getElementById("dpSyncStatus").checked = false;

    const wrap = document.getElementById("dispatchUnitsWrap");
    wrap.innerHTML = "";
    getDispatchUnits(existingItem).forEach((u) => addDispatchUnitRow(u));
  } else {
    document.getElementById("dpWorkDate").value = new Date().toISOString().slice(0, 10);
    document.getElementById("dpSyncStatus").checked = true;
    resetDispatchUnits();
  }
  document.getElementById("dispatchModal").classList.remove("hidden");
}

document.getElementById("btnOpenDispatch").onclick = () => openDispatchModal(null);

document.getElementById("btnOpenAdminUsers").onclick = () => {
  if (currentRole !== "admin") return;
  document.getElementById("adminUsersModal").classList.remove("hidden");
};

// Realtime Subscriptions
let unsubs = [];
function clearSubscriptions() {
  unsubs.forEach((fn) => fn());
  unsubs = [];
}

function applySession(session, showToast = false) {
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

  document.body.classList.remove("app-locked");
  document.getElementById("loginOverlay").classList.add("hidden");
  document.getElementById("sessionBadge").textContent = `${session.username} • Role: ${ROLE_LABELS[currentRole]}`;
  document.getElementById("btnOpenDispatch").classList.toggle("hidden", !canOperate());
  document.getElementById("btnOpenAdminUsers").classList.toggle("hidden", currentRole !== "admin");

  startRealtimeListeners(currentRole === "admin");
  renderDispatches();
  renderVehicles();
  renderDriversStatus();
  renderFleet();

  if (showToast) {
    Swal.fire({
      icon: "success",
      title: "เข้าสู่ระบบแล้ว",
      text: `${session.username} • ตำแหน่ง: ${ROLE_LABELS[currentRole]}`,
      timer: 1500,
      showConfirmButton: false
    });
  }
}

document.getElementById("loginForm").onsubmit = async (e) => {
  e.preventDefault();
  const username = document.getElementById("loginUsername").value.trim().toLowerCase();
  const password = document.getElementById("loginPassword").value;

  try {
    const snap = await getDoc(doc(db, "users", username));
    if (!snap.exists()) {
      Swal.fire("เข้าสู่ระบบไม่สำเร็จ", "ไม่พบ Username นี้ในระบบ", "error");
      return;
    }
    const u = snap.data();
    const isActive = u.active === false || String(u.active).toLowerCase() === "false" ? false : true;
    if (!isActive) {
      Swal.fire("บัญชีถูกระงับ", "กรุณาติดต่อผู้ดูแลระบบ", "warning");
      return;
    }

    const inputHash = await sha256(password);
    const validHash = u.passwordHash && u.passwordHash === inputHash;
    const validPlain = !u.passwordHash && u.password && String(u.password) === password;
    if (!validHash && !validPlain) {
      Swal.fire("เข้าสู่ระบบไม่สำเร็จ", "Username หรือรหัสผ่านไม่ถูกต้อง", "error");
      return;
    }

    if (validPlain) {
      await setDoc(doc(db, "users", username), { passwordHash: inputHash, password: null, active: true }, { merge: true });
    }

    e.target.reset();
    applySession({ username: u.username || username, role: u.role || "viewer" }, true);
  } catch (err) {
    Swal.fire("เชื่อมต่อฐานข้อมูลไม่ได้", err.message, "error");
  }
};

document.getElementById("btnLogout").onclick = () => {
  applySession(null, false);
  Swal.fire({ icon: "info", title: "ออกจากระบบแล้ว", timer: 1200, showConfirmButton: false });
};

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
    })
  );
  unsubs.push(
    onSnapshot(collection(db, "drivers"), (snap) => {
      drivers = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderDriversStatus();
      renderFleet();
      renderKPIs();
      syncDriverFilter();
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

function resetDispatchUnits() {
  const wrap = document.getElementById("dispatchUnitsWrap");
  wrap.innerHTML = "";
  addDispatchUnitRow();
}

function addDispatchUnitRow(prefill = {}) {
  const wrap = document.getElementById("dispatchUnitsWrap");
  const idx = wrap.children.length + 1;
  const driverOpts = drivers.map((d) =>
    `<option value="${esc(d.name)}" data-plate="${esc(d.plate || "")}" ${prefill.driver === d.name ? "selected" : ""}>${esc(d.name)}</option>`
  ).join("");
  const plateOpts = vehicles.map((v) =>
    `<option value="${esc(v.plate)}" ${prefill.plate === v.plate ? "selected" : ""}>${esc(v.plate)}</option>`
  ).join("");

  const card = document.createElement("div");
  card.className = "dispatch-unit surface-subtle rounded-2xl p-3.5 space-y-2.5";
  card.innerHTML = `
    <div class="flex items-center justify-between text-xs font-semibold">
      <span>คันที่ ${idx}</span>
      ${idx > 1 ? `<button type="button" class="btn-remove-unit text-rose-500 hover:underline">ลบคันนี้</button>` : ""}
    </div>
    <div class="grid grid-cols-1 md:grid-cols-4 gap-2.5">
      <div>
        <label class="block text-[11px] text-muted mb-1">พนักงานขับรถ</label>
        <select class="unit-driver surface-card w-full rounded-xl px-2.5 py-2 text-xs" required>
          <option value="">-- เลือกพนักงาน --</option>
          ${driverOpts}
        </select>
      </div>
      <div>
        <label class="block text-[11px] text-muted mb-1">ทะเบียนหัวลาก</label>
        <div class="flex gap-1.5">
          <select class="unit-plate surface-card w-full rounded-xl px-2.5 py-2 text-xs" disabled required>
            <option value="">-- ทะเบียน --</option>
            ${plateOpts}
          </select>
          <button type="button" class="btn-swap-plate px-2.5 py-1.5 rounded-xl border border-[var(--border-soft)] text-[11px] whitespace-nowrap">เปลี่ยนคัน</button>
        </div>
      </div>
      <div>
        <label class="block text-[11px] text-muted mb-1">ทะเบียนหาง</label>
        <input class="unit-trailer surface-card w-full rounded-xl px-2.5 py-2 text-xs" placeholder="เช่น หาง 70-5512" value="${esc(prefill.trailer || "")}">
      </div>
      <div>
        <label class="block text-[11px] text-muted mb-1">สินค้าที่ขนส่ง (คันนี้)</label>
        <input class="unit-cargo surface-card w-full rounded-xl px-2.5 py-2 text-xs" placeholder="เช่น เหล็กแผ่น / ตู้ 40 ฟุต" value="${esc(prefill.cargo || "")}">
      </div>
    </div>
  `;

  const selDriver = card.querySelector(".unit-driver");
  const selPlate = card.querySelector(".unit-plate");
  const btnSwap = card.querySelector(".btn-swap-plate");
  const btnRemove = card.querySelector(".btn-remove-unit");

  selDriver.onchange = () => {
    const opt = selDriver.selectedOptions[0];
    const defaultPlate = opt?.dataset?.plate || "";
    if (defaultPlate) {
      if (![...selPlate.options].some((o) => o.value === defaultPlate)) {
        const extra = document.createElement("option");
        extra.value = defaultPlate;
        extra.textContent = defaultPlate;
        selPlate.appendChild(extra);
      }
      selPlate.value = defaultPlate;
    }
    selPlate.disabled = true;
    btnSwap.textContent = "เปลี่ยนคัน";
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
  } else if (selDriver.value) {
    selDriver.onchange();
  }

  wrap.appendChild(card);
}

document.getElementById("btnAddDispatchUnit").onclick = () => addDispatchUnitRow();

// TAB 1: รายการสั่งงานล่าสุด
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
    cargo: item.cargo || item.note || "-"
  }];
}

function renderDispatches() {
  const kw = document.getElementById("dispatchSearch").value.trim().toLowerCase();
  const drv = document.getElementById("dispatchDriverFilter").value;
  const allowEdit = canOperate();

  let list = dispatches.filter((item) => {
    const units = getDispatchUnits(item);
    const driversText = units.map((u) => u.driver).join(" ");
    const platesText = units.map((u) => `${u.plate} ${u.trailer || ""}`).join(" ");
    const matchDriver = !drv || driversText.includes(drv);
    const matchKw = !kw || [item.jobCode, item.job, driversText, platesText, item.cargo]
      .some((x) => String(x || "").toLowerCase().includes(kw));
    return matchDriver && matchKw;
  });

  if (!showAllDispatches) list = list.slice(0, 10);

  document.getElementById("dispatchesBody").innerHTML = list.map((item, idx) => {
    const units = getDispatchUnits(item);
    const driverSummary = units.length > 1
      ? `${esc(units[0].driver)} <span class="text-xs text-teal-600 dark:text-teal-300">(+${units.length - 1} คัน)</span>`
      : esc(units[0].driver);
    const plateSummary = units.length > 1
      ? `${esc(units[0].plate)} <span class="text-xs text-muted">(หลายคัน)</span>`
      : esc(units[0].plate);

    return `
      <tr>
        <td class="px-3 py-3 font-medium">${idx + 1}</td>
        <td class="px-3 py-3 whitespace-nowrap">${esc(formatThaiDate(item.createdAt || item.orderDate || item.date))}</td>
        <td class="px-3 py-3 whitespace-nowrap">${esc(formatThaiDate(item.workDate || item.date))}</td>
        <td class="px-3 py-3 font-semibold text-teal-600 dark:text-teal-300">${esc(item.jobCode || item.job || "-")}</td>
        <td class="px-3 py-3">${driverSummary}</td>
        <td class="px-3 py-3">${plateSummary}</td>
        <td class="px-3 py-3 text-right whitespace-nowrap space-x-1">
          <button onclick="openDispatchDetail('${esc(item.id)}')" class="px-3 py-1.5 rounded-lg surface-subtle hover:bg-teal-500/15 text-xs font-medium">
            เปิดดู
          </button>
          ${allowEdit ? `
            <button onclick="editDispatchById('${esc(item.id)}')" class="px-2.5 py-1.5 rounded-lg bg-amber-500/15 text-amber-700 dark:text-amber-300 hover:bg-amber-500/25 text-xs font-medium">
              แก้ไข
            </button>
            <button onclick="deleteDispatchById('${esc(item.id)}')" class="px-2.5 py-1.5 rounded-lg bg-rose-500/15 text-rose-600 dark:text-rose-300 hover:bg-rose-500/25 text-xs font-medium">
              ลบ
            </button>
          ` : ""}
        </td>
      </tr>
    `;
  }).join("") || `<tr><td colspan="7" class="px-3 py-6 text-center text-muted">ไม่พบรายการสั่งงาน</td></tr>`;

  document.getElementById("dispatchesCards").innerHTML = list.map((item, idx) => {
    const units = getDispatchUnits(item);
    return `
      <div class="surface-subtle rounded-2xl p-4 space-y-2 text-xs">
        <div class="flex justify-between font-semibold">
          <span>#${idx + 1} • ${esc(item.jobCode || item.job || "-")}</span>
          <span class="text-teal-600 dark:text-teal-300">${esc(units.map((u) => u.plate).join(", "))}</span>
        </div>
        <p class="text-muted">สั่งงาน: ${esc(formatThaiDate(item.createdAt || item.orderDate || item.date))}</p>
        <p class="text-muted">วันงาน: ${esc(formatThaiDate(item.workDate || item.date))}</p>
        <p>คนขับ: ${esc(units.map((u) => u.driver).join(", "))}</p>
        <div class="flex gap-2">
          <button onclick="openDispatchDetail('${esc(item.id)}')" class="flex-1 py-2 rounded-xl bg-teal-600 text-white font-medium">เปิดดูรายละเอียด</button>
          ${allowEdit ? `
            <button onclick="editDispatchById('${esc(item.id)}')" class="px-3 py-2 rounded-xl bg-amber-500/20 text-amber-700 dark:text-amber-300 font-medium">แก้ไข</button>
            <button onclick="deleteDispatchById('${esc(item.id)}')" class="px-3 py-2 rounded-xl bg-rose-500/20 text-rose-600 dark:text-rose-300 font-medium">ลบ</button>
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
  const confirmDel = await Swal.fire({
    title: "ยืนยันการลบใบสั่งงานนี้?",
    text: item?.jobCode || item?.job || id,
    icon: "warning",
    showCancelButton: true,
    confirmButtonText: "ลบ",
    cancelButtonText: "ยกเลิก"
  });
  if (!confirmDel.isConfirmed) return;
  await deleteDoc(doc(db, "dispatches", id));
  Swal.fire({ icon: "success", title: "ลบใบสั่งงานแล้ว", timer: 1100, showConfirmButton: false });
};

window.openDispatchDetail = (id) => {
  const item = dispatches.find((d) => d.id === id);
  if (!item) return;
  const units = getDispatchUnits(item);
  const jobCode = esc(item.jobCode || item.job || "-");

  const unitCards = units.map((u, i) => `
    <div class="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/90 p-4 space-y-2 shadow-sm">
      <div class="flex items-center justify-between gap-2">
        <span class="inline-flex items-center gap-2 text-base font-bold text-teal-700 dark:text-teal-300">
          <span class="px-2.5 py-0.5 rounded-lg bg-teal-500/15 text-sm">คันที่ ${i + 1}</span>
          ${esc(u.driver || "-")}
        </span>
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm pt-1">
        <div class="rounded-xl bg-slate-100 dark:bg-slate-800/80 px-3 py-2">
          <span class="text-slate-500 dark:text-slate-400">ทะเบียนหัวลาก:</span>
          <strong class="ml-1 text-slate-900 dark:text-white">${esc(u.plate || "-")}</strong>
        </div>
        <div class="rounded-xl bg-slate-100 dark:bg-slate-800/80 px-3 py-2">
          <span class="text-slate-500 dark:text-slate-400">ทะเบียนหาง:</span>
          <strong class="ml-1 text-slate-900 dark:text-white">${esc(u.trailer || "-")}</strong>
        </div>
      </div>
      <div class="rounded-xl bg-slate-50 dark:bg-slate-800/50 px-3 py-2 text-sm">
        <span class="text-slate-500 dark:text-slate-400">สินค้าที่ขนส่ง:</span>
        <strong class="ml-1 text-slate-900 dark:text-slate-100">${esc(u.cargo || "-")}</strong>
      </div>
    </div>
  `).join("");

  Swal.fire({
    width: "min(760px, 95vw)",
    padding: "1.5rem",
    customClass: {
      popup: "rounded-3xl bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 shadow-2xl",
      title: "!text-left !m-0 !p-0",
      actions: "!mt-5 !gap-2.5 !flex-wrap !justify-end",
      confirmButton: "!px-5 !py-2.5 !rounded-xl !text-sm !font-semibold !bg-slate-200 !text-slate-800 dark:!bg-slate-700 dark:!text-slate-100",
      denyButton: "!px-5 !py-2.5 !rounded-xl !text-sm !font-semibold !bg-amber-500 !text-slate-950",
      cancelButton: "!px-5 !py-2.5 !rounded-xl !text-sm !font-semibold !bg-rose-600 !text-white"
    },
    title: `
      <div class="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-700">
        <div>
          <p class="text-xs font-semibold uppercase tracking-wider text-teal-600 dark:text-teal-400">รายละเอียดใบสั่งงาน</p>
          <h3 class="text-2xl font-extrabold text-slate-900 dark:text-white mt-0.5">${jobCode}</h3>
        </div>
        <span class="px-3 py-1 rounded-full text-xs font-bold bg-teal-500/15 text-teal-700 dark:text-teal-300">
          ${units.length} คัน
        </span>
      </div>
    `,
    showDenyButton: canOperate(),
    showCancelButton: canOperate(),
    confirmButtonText: "ปิดหน้าต่าง",
    denyButtonText: "แก้ไขใบงาน",
    cancelButtonText: "ลบใบงาน",
    html: `
      <div class="text-left space-y-4 pt-3">
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
          <div class="rounded-2xl bg-white dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700 p-3.5">
            <div class="text-xs text-slate-500 dark:text-slate-400">วันที่สั่งงาน</div>
            <div class="text-base font-bold mt-0.5">${esc(formatThaiDate(item.createdAt || item.orderDate || item.date))}</div>
          </div>
          <div class="rounded-2xl bg-white dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700 p-3.5">
            <div class="text-xs text-slate-500 dark:text-slate-400">วันที่ของงาน</div>
            <div class="text-base font-bold mt-0.5">${esc(formatThaiDate(item.workDate || item.date))}</div>
          </div>
          <div class="rounded-2xl bg-white dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700 p-3.5">
            <div class="text-xs text-slate-500 dark:text-slate-400">เรทน้ำมัน</div>
            <div class="text-base font-bold mt-0.5">${esc(item.fuelRate || "-")}</div>
          </div>
          <div class="rounded-2xl bg-white dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700 p-3.5">
            <div class="text-xs text-slate-500 dark:text-slate-400">เงินติดใบงาน</div>
            <div class="text-base font-bold text-emerald-700 dark:text-emerald-300 mt-0.5">${esc(formatMoney(item.jobMoney))}</div>
          </div>
        </div>

        <div class="rounded-2xl bg-teal-500/10 border border-teal-500/25 px-4 py-3">
          <div class="text-xs font-semibold text-teal-700 dark:text-teal-300">สินค้าที่ขนส่ง (สรุปรวม)</div>
          <div class="text-base font-bold text-slate-900 dark:text-white mt-0.5">${esc(item.cargo || item.note || "-")}</div>
        </div>

        <div class="space-y-2.5 max-h-[42vh] overflow-y-auto pr-1">
          ${unitCards}
        </div>
      </div>
    `
  }).then(async (res) => {
    if (res.isDenied && canOperate()) {
      openDispatchModal(item);
    } else if (res.isDismissed && res.dismiss === Swal.DismissReason.cancel && canOperate()) {
      await deleteDispatchById(id);
    }
  });
};

document.getElementById("dispatchForm").onsubmit = async (e) => {
  e.preventDefault();
  if (!canOperate()) return;

  const editId = document.getElementById("dpEditId").value.trim();
  const units = [...document.querySelectorAll(".dispatch-unit")].map((row) => ({
    driver: row.querySelector(".unit-driver").value,
    plate: row.querySelector(".unit-plate").value,
    trailer: row.querySelector(".unit-trailer").value.trim(),
    cargo: row.querySelector(".unit-cargo").value.trim()
  }));

  if (!units.length || units.some((u) => !u.driver || !u.plate)) {
    Swal.fire("ข้อมูลไม่ครบ", "กรุณาเลือกพนักงานขับรถและทะเบียนให้ครบทุกคัน", "warning");
    return;
  }

  const dupDrivers = units.map((u) => u.driver).filter((v, i, a) => a.indexOf(v) !== i);
  if (dupDrivers.length) {
    Swal.fire("เลือกพนักงานซ้ำ", `มีพนักงานซ้ำในใบงาน: ${dupDrivers.join(", ")}`, "warning");
    return;
  }

  const cargoSummary = document.getElementById("dpCargoSummary").value.trim()
    || units.map((u) => u.cargo).filter(Boolean).join(" / ");
  const jobCode = document.getElementById("dpJobCode").value.trim();

  const payload = {
    workDate: document.getElementById("dpWorkDate").value,
    jobCode,
    fuelRate: document.getElementById("dpFuelRate").value.trim(),
    jobMoney: document.getElementById("dpJobMoney").value.trim(),
    cargo: cargoSummary,
    driver: units[0].driver,
    plate: units[0].plate,
    units,
    updatedBy: currentSession?.username || "",
    updatedAt: serverTimestamp()
  };

  if (editId) {
    await updateDoc(doc(db, "dispatches", editId), payload);
  } else {
    await addDoc(collection(db, "dispatches"), {
      ...payload,
      orderDate: new Date().toISOString().slice(0, 10),
      createdBy: currentSession?.username || "",
      createdAt: serverTimestamp()
    });
  }

  if (document.getElementById("dpSyncStatus").checked) {
    const syncTasks = [];
    units.forEach((u) => {
      const drv = drivers.find((d) => d.name === u.driver);
      if (drv) {
        syncTasks.push(updateDoc(doc(db, "drivers", drv.id), { status: "busy", note: `Job: ${jobCode}` }));
      }
      const veh = vehicles.find((v) => v.plate === u.plate);
      if (veh) {
        syncTasks.push(updateDoc(doc(db, "vehicles", veh.id), { status: "site" }));
      }
    });
    await Promise.allSettled(syncTasks);
  }

  e.target.reset();
  document.getElementById("dispatchModal").classList.add("hidden");
  Swal.fire({ icon: "success", title: editId ? "อัปเดตใบสั่งงานแล้ว" : "บันทึกสั่งงานเรียบร้อย", timer: 1400, showConfirmButton: false });
};

// TAB 2: สถานะรถ
document.getElementById("vehiclePlateSearch").oninput = (e) => {
  vehicleSearch = e.target.value.trim().toLowerCase();
  renderVehicles();
};

document.querySelectorAll(".vfilter-btn").forEach((btn) => {
  btn.onclick = () => {
    vehicleFilter = btn.dataset.vfilter;
    document.querySelectorAll(".vfilter-btn").forEach((b) => {
      b.className = b === btn
        ? "vfilter-btn px-3 py-1.5 rounded-xl bg-teal-600 text-white"
        : "vfilter-btn px-3 py-1.5 rounded-xl surface-subtle";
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
    <div class="surface-subtle rounded-2xl p-4 space-y-3">
      <div class="flex items-center justify-between gap-2">
        <div>
          <p class="font-bold text-base">${esc(v.plate)}</p>
          <p class="text-xs text-muted">${esc(v.brand || "-")} • คนขับ: ${esc(v.driverName || "-")}</p>
        </div>
        <span class="px-2.5 py-1 rounded-full text-xs font-medium bg-teal-500/15 text-teal-700 dark:text-teal-300">
          ${VEHICLE_LABELS[v.status] || "ว่าง"}
        </span>
      </div>
      ${canOperate() ? `
        <select onchange="updateVehicleStatus('${esc(v.id)}', this.value)" class="surface-card w-full rounded-xl px-3 py-2 text-xs">
          ${Object.entries(VEHICLE_LABELS).map(([k, label]) =>
            `<option value="${k}" ${v.status === k ? "selected" : ""}>${label}</option>`
          ).join("")}
        </select>
        <div class="flex gap-2">
          <button onclick="editVehicle('${esc(v.id)}')" class="flex-1 py-1.5 rounded-xl border border-[var(--border-soft)] text-xs">แก้ไขรถ</button>
          <button onclick="deleteVehicle('${esc(v.id)}')" class="px-3 py-1.5 rounded-xl bg-rose-500/15 text-rose-600 text-xs">ลบรถ</button>
        </div>
      ` : ""}
    </div>
  `).join("") || `<p class="text-sm text-muted col-span-full text-center py-6">ไม่พบข้อมูลรถ</p>`;
}

window.updateVehicleStatus = async (id, status) => {
  if (!canOperate()) return;
  await updateDoc(doc(db, "vehicles", id), { status });
  Swal.fire({ icon: "success", title: "อัปเดตสถานะรถแล้ว", timer: 1100, showConfirmButton: false });
};

window.editVehicle = async (id) => {
  if (!canOperate()) return;
  const v = vehicles.find((x) => x.id === id);
  if (!v) return;
  const { value: formValues } = await Swal.fire({
    title: "แก้ไขข้อมูลรถ",
    html: `
      <input id="swPlate" class="swal2-input" placeholder="ทะเบียน" value="${esc(v.plate || "")}">
      <input id="swBrand" class="swal2-input" placeholder="ยี่ห้อ" value="${esc(v.brand || "")}">
      <input id="swDriver" class="swal2-input" placeholder="ผู้รับผิดชอบ" value="${esc(v.driverName || "")}">
    `,
    focusConfirm: false,
    showCancelButton: true,
    preConfirm: () => ({
      plate: document.getElementById("swPlate").value.trim(),
      brand: document.getElementById("swBrand").value.trim(),
      driverName: document.getElementById("swDriver").value.trim()
    })
  });
  if (!formValues || !formValues.plate) return;
  await updateDoc(doc(db, "vehicles", id), formValues);
  Swal.fire({ icon: "success", title: "อัปเดตข้อมูลรถแล้ว", timer: 1100, showConfirmButton: false });
};

window.deleteVehicle = async (id) => {
  if (!canOperate()) return;
  const res = await Swal.fire({
    title: "ยืนยันการลบรถ?",
    icon: "warning",
    showCancelButton: true,
    confirmButtonText: "ลบ",
    cancelButtonText: "ยกเลิก"
  });
  if (!res.isConfirmed) return;
  await deleteDoc(doc(db, "vehicles", id));
  Swal.fire({ icon: "success", title: "ลบรถเรียบร้อย", timer: 1100, showConfirmButton: false });
};

// TAB 3: สถานะพนักงานขับรถ
document.querySelectorAll(".dfilter-btn").forEach((btn) => {
  btn.onclick = () => {
    driverFilter = btn.dataset.dfilter;
    document.querySelectorAll(".dfilter-btn").forEach((b) => {
      b.className = b === btn
        ? "dfilter-btn px-3 py-1.5 rounded-xl bg-teal-600 text-white"
        : "dfilter-btn px-3 py-1.5 rounded-xl surface-subtle";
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
      <td class="px-3 py-3 font-medium">${esc(d.name)}</td>
      <td class="px-3 py-3">${esc(d.brand || "-")}</td>
      <td class="px-3 py-3">${esc(d.plate || "-")}</td>
      <td class="px-3 py-3">${esc(d.phone || "-")}</td>
      <td class="px-3 py-3">
        <span class="px-2.5 py-1 rounded-full text-xs font-medium bg-indigo-500/15 text-indigo-700 dark:text-indigo-300">
          ${DRIVER_LABELS[d.status || "available"]}
        </span>
      </td>
      <td class="px-3 py-3">${esc(d.note || "-")}</td>
      <td class="px-3 py-3 text-right">
        ${canOperate() ? `<button onclick="openDriverManage('${esc(d.id)}')" class="px-3 py-1.5 rounded-lg bg-teal-600 text-white text-xs font-medium">จัดการ</button>` : "-"}
      </td>
    </tr>
  `).join("") || `<tr><td colspan="7" class="px-3 py-6 text-center text-muted">ไม่พบข้อมูลพนักงานขับรถ</td></tr>`;

  document.getElementById("driversStatusCards").innerHTML = list.map((d) => `
    <div class="surface-subtle rounded-2xl p-4 space-y-2 text-xs">
      <div class="flex justify-between font-bold">
        <span>${esc(d.name)}</span>
        <span class="text-indigo-500">${DRIVER_LABELS[d.status || "available"]}</span>
      </div>
      <p class="text-muted">${esc(d.brand || "-")} • ${esc(d.plate || "-")} • ${esc(d.phone || "-")}</p>
      <p>หมายเหตุ: ${esc(d.note || "-")}</p>
      ${canOperate() ? `<button onclick="openDriverManage('${esc(d.id)}')" class="w-full py-2 rounded-xl bg-teal-600 text-white font-medium">จัดการ</button>` : ""}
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
  const id = document.getElementById("dmDriverId").value;
  await updateDoc(doc(db, "drivers", id), {
    status: document.getElementById("dmStatus").value,
    note: document.getElementById("dmNote").value.trim()
  });
  document.getElementById("driverManageModal").classList.add("hidden");
  Swal.fire({ icon: "success", title: "อัปเดตสถานะเรียบร้อย", timer: 1100, showConfirmButton: false });
};

// TAB 4: ข้อมูลทะเบียน & คนขับ
document.getElementById("addFleetForm").onsubmit = async (e) => {
  e.preventDefault();
  if (!canOperate()) {
    Swal.fire("ไม่มีสิทธิ์", "เฉพาะ Planner หรือ Admin เท่านั้น", "warning");
    return;
  }
  const name = document.getElementById("fleetName").value.trim();
  const phone = document.getElementById("fleetPhone").value.trim();
  const brand = document.getElementById("fleetBrand").value.trim();
  const plate = document.getElementById("fleetPlate").value.trim();

  const dRef = await addDoc(collection(db, "drivers"), {
    name, phone, brand, plate, note: "", status: "available"
  });
  await addDoc(collection(db, "vehicles"), {
    plate, brand, driverName: name, driverId: dRef.id, status: "available"
  });

  e.target.reset();
  Swal.fire({ icon: "success", title: "เพิ่มรายชื่อเรียบร้อย", timer: 1300, showConfirmButton: false });
};

function renderFleet() {
  document.getElementById("fleetBody").innerHTML = drivers.map((d) => `
    <tr>
      <td class="px-3 py-3 font-medium">${esc(d.name)}</td>
      <td class="px-3 py-3">${esc(d.phone || "-")}</td>
      <td class="px-3 py-3">${esc(d.brand || "-")}</td>
      <td class="px-3 py-3">${esc(d.plate || "-")}</td>
      <td class="px-3 py-3 text-right space-x-1 whitespace-nowrap">
        ${canOperate() ? `
          <button onclick="openFleetEdit('${esc(d.id)}')" class="px-2.5 py-1.5 rounded-lg bg-teal-500/15 text-teal-700 dark:text-teal-300 text-xs">แก้ไข</button>
          <button onclick="deleteDriver('${esc(d.id)}')" class="px-2.5 py-1.5 rounded-lg bg-rose-500/15 text-rose-600 text-xs">ลบ</button>
        ` : "-"}
      </td>
    </tr>
  `).join("") || `<tr><td colspan="5" class="px-3 py-6 text-center text-muted">ยังไม่มีข้อมูล</td></tr>`;

  document.getElementById("fleetCards").innerHTML = drivers.map((d) => `
    <div class="surface-subtle rounded-2xl p-4 space-y-2 text-xs">
      <p class="font-bold text-sm">${esc(d.name)} (${esc(d.plate || "-")})</p>
      <p class="text-muted">โทร: ${esc(d.phone || "-")} • หัวลาก: ${esc(d.brand || "-")}</p>
      ${canOperate() ? `
        <div class="flex gap-2">
          <button onclick="openFleetEdit('${esc(d.id)}')" class="flex-1 py-2 rounded-xl bg-teal-600 text-white">แก้ไข</button>
          <button onclick="deleteDriver('${esc(d.id)}')" class="px-4 py-2 rounded-xl bg-rose-600 text-white">ลบ</button>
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

  const linkedVehicles = vehicles.filter((v) => v.driverId === id);
  await Promise.allSettled(
    linkedVehicles.map((v) => updateDoc(doc(db, "vehicles", v.id), {
      driverName: payload.name,
      brand: payload.brand,
      plate: payload.plate
    }))
  );

  document.getElementById("fleetEditModal").classList.add("hidden");
  Swal.fire({ icon: "success", title: "แก้ไขข้อมูลเรียบร้อย", timer: 1100, showConfirmButton: false });
};

window.deleteDriver = async (id) => {
  if (!canOperate()) return;
  const res = await Swal.fire({
    title: "ยืนยันการลบรายชื่อนี้?",
    icon: "warning",
    showCancelButton: true,
    confirmButtonText: "ลบ",
    cancelButtonText: "ยกเลิก"
  });
  if (!res.isConfirmed) return;
  await deleteDoc(doc(db, "drivers", id));
  Swal.fire({ icon: "success", title: "ลบเรียบร้อย", timer: 1100, showConfirmButton: false });
};

// Admin User Role Management
document.getElementById("saveUserRoleForm").onsubmit = async (e) => {
  e.preventDefault();
  if (currentRole !== "admin") return;

  const username = document.getElementById("roleUsername").value.trim().toLowerCase();
  const password = document.getElementById("rolePassword").value;
  const role = document.getElementById("roleSelect").value;

  const ref = doc(db, "users", username);
  const existing = await getDoc(ref);
  const payload = { username, role, active: true };

  if (password) {
    payload.passwordHash = await sha256(password);
  } else if (!existing.exists()) {
    Swal.fire("กรุณากรอกรหัสผ่าน", "การสร้างผู้ใช้ใหม่ต้องระบุรหัสผ่านด้วย", "warning");
    return;
  }

  await setDoc(ref, payload, { merge: true });
  e.target.reset();
  Swal.fire({ icon: "success", title: "บันทึกบัญชีและสิทธิ์แล้ว", timer: 1200, showConfirmButton: false });
};

function renderUsersRoleList() {
  document.getElementById("usersRoleList").innerHTML = usersList.map((u) => `
    <div class="surface-subtle rounded-xl px-3 py-2 flex items-center justify-between gap-2">
      <div>
        <span class="font-semibold">${esc(u.username || u.id)}</span>
        <span class="text-muted">• ${u.active === false ? "ระงับ" : "ใช้งาน"}</span>
      </div>
      <div class="flex items-center gap-1.5">
        <span class="px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 font-medium">${esc(u.role)}</span>
        ${(u.username || u.id) !== currentSession?.username ? `
          <button onclick="toggleUserActive('${esc(u.id)}', ${u.active === false})" class="px-2 py-0.5 rounded-lg border border-[var(--border-soft)]">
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
};

// โหลด SheetJS สำรองหากยังไม่มีในหน้าเว็บ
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
        s.src = src;
        s.onload = resolve;
        s.onerror = reject;
        document.head.appendChild(s);
      });
      if (typeof window.XLSX !== "undefined") return window.XLSX;
    } catch (_) {
      // ลองแหล่งถัดไป
    }
  }
  return null;
}

function buildSheetWithCols(XLSX, rows, fallbackHeaders) {
  const safeRows = rows.length ? rows : [fallbackHeaders];
  const ws = XLSX.utils.json_to_sheet(safeRows);
  const keys = Object.keys(safeRows[0] || {});
  ws["!cols"] = keys.map((k) => ({
    wch: Math.min(42, Math.max(14, k.length + 6))
  }));
  return ws;
}

// Export Excel (แยกชีตให้อ่านง่าย)
document.getElementById("btnExportExcel").onclick = async () => {
  try {
    const XLSX = await ensureXLSX();
    if (!XLSX) {
      Swal.fire("ส่งออกไม่สำเร็จ", "ไม่สามารถโหลดไลบรารี Excel ได้ กรุณาตรวจสอบการเชื่อมต่ออินเทอร์เน็ต", "error");
      return;
    }

    const wb = XLSX.utils.book_new();

    const dispatchSummary = dispatches.map((d) => {
      const units = getDispatchUnits(d);
      return {
        JobCode: d.jobCode || d.job || "",
        OrderDate: formatThaiDate(d.createdAt || d.orderDate || d.date),
        WorkDate: formatThaiDate(d.workDate || d.date),
        FuelRate: d.fuelRate || "",
        JobMoney: d.jobMoney || "",
        CargoSummary: d.cargo || d.note || "",
        UnitCount: units.length,
        Drivers: units.map((u) => u.driver).join(", "),
        Plates: units.map((u) => u.plate).join(", "),
        CreatedBy: d.createdBy || ""
      };
    });

    const dispatchUnits = dispatches.flatMap((d) => getDispatchUnits(d).map((u, idx) => ({
      JobCode: d.jobCode || d.job || "",
      WorkDate: formatThaiDate(d.workDate || d.date),
      UnitNo: idx + 1,
      Driver: u.driver || "",
      Plate: u.plate || "",
      Trailer: u.trailer || "",
      Cargo: u.cargo || ""
    })));

    const vehicleRows = vehicles.map((v) => ({
      Plate: v.plate || "",
      Brand: v.brand || "",
      DriverName: v.driverName || "",
      Status: VEHICLE_LABELS[v.status] || v.status || "available"
    }));

    const driverRows = drivers.map((d) => ({
      Name: d.name || "",
      Phone: d.phone || "",
      Brand: d.brand || "",
      Plate: d.plate || "",
      Status: DRIVER_LABELS[d.status] || d.status || "available",
      Note: d.note || ""
    }));

    XLSX.utils.book_append_sheet(
      wb,
      buildSheetWithCols(XLSX, dispatchSummary, {
        JobCode: "", OrderDate: "", WorkDate: "", FuelRate: "", JobMoney: "",
        CargoSummary: "", UnitCount: 0, Drivers: "", Plates: "", CreatedBy: ""
      }),
      "Dispatches_Summary"
    );
    XLSX.utils.book_append_sheet(
      wb,
      buildSheetWithCols(XLSX, dispatchUnits, {
        JobCode: "", WorkDate: "", UnitNo: "", Driver: "", Plate: "", Trailer: "", Cargo: ""
      }),
      "Dispatch_Units"
    );
    XLSX.utils.book_append_sheet(
      wb,
      buildSheetWithCols(XLSX, vehicleRows, { Plate: "", Brand: "", DriverName: "", Status: "" }),
      "Vehicles"
    );
    XLSX.utils.book_append_sheet(
      wb,
      buildSheetWithCols(XLSX, driverRows, { Name: "", Phone: "", Brand: "", Plate: "", Status: "", Note: "" }),
      "Drivers"
    );

    const filename = `fleet-report-${new Date().toISOString().slice(0, 10)}.xlsx`;
    XLSX.writeFile(wb, filename);
    Swal.fire({ icon: "success", title: "ส่งออก Excel สำเร็จ", text: filename, timer: 1400, showConfirmButton: false });
  } catch (err) {
    Swal.fire("ส่งออก Excel ไม่สำเร็จ", err?.message || "เกิดข้อผิดพลาดไม่ทราบสาเหตุ", "error");
  }
};

try {
  const saved = JSON.parse(sessionStorage.getItem(SESSION_KEY) || "null");
  if (saved?.username) applySession(saved, false);
} catch (_) {
  applySession(null, false);
}

lucide.createIcons();
