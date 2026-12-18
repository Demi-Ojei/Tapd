"use strict";
/* ── Settings ───────────────────────────────────────────────────────────────
   The server address comes from assets/config.js (the backend fills it in automatically). */
const API_BASE = window.TAPD_API_BASE || "http://localhost:3000";
const API = API_BASE + "/api/v1/admin";

/* ── Tiny DOM helper (text is always inserted as text, never as HTML) ────── */
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  let value;
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === "class") el.className = v;
      else if (k === "text") el.textContent = v;
      else if (k === "value") value = v;
      else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (k === "checked" || k === "disabled") el[k] = !!v;
      else el.setAttribute(k, v === true ? "" : v);
    }
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  if (value !== undefined) el.value = value;
  return el;
}

/* ── State ───────────────────────────────────────────────────────────────── */
const S = { token: null, admin: null, hotel: null, live: false, route: "overview", activityList: null, overviewList: null };
const $app = document.getElementById("app");
let $main = null, renderToken = 0, streamCtl = null, retry = 0, refreshTimer = null;

function saveSession() {
  try { sessionStorage.setItem("tapd_admin", JSON.stringify({ token: S.token, admin: S.admin, hotel: S.hotel })); } catch {}
}
function loadSession() {
  try {
    const v = JSON.parse(sessionStorage.getItem("tapd_admin") || "null");
    if (v && v.token) { S.token = v.token; S.admin = v.admin; S.hotel = v.hotel; }
  } catch {}
}
function clearSession() {
  try { sessionStorage.removeItem("tapd_admin"); } catch {}
  S.token = null; S.admin = null; S.hotel = null;
}

/* ── Theme ───────────────────────────────────────────────────────────────── */
function getTheme() { try { return localStorage.getItem("tapd_theme") === "dark" ? "dark" : "light"; } catch { return "light"; } }
function setTheme(t) {
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem("tapd_theme", t); } catch {}
  document.querySelectorAll("[data-theme-btn]").forEach((b) => b.classList.toggle("on", b.dataset.themeBtn === t));
}
function themeSwitch() {
  const t = getTheme();
  return h("div", { class: "theme", role: "group", "aria-label": "Theme" },
    h("button", { "data-theme-btn": "light", class: t === "light" ? "on" : "", onclick: () => setTheme("light") }, "Light"),
    h("button", { "data-theme-btn": "dark", class: t === "dark" ? "on" : "", onclick: () => setTheme("dark") }, "Dark"));
}

/* ── Formatting ──────────────────────────────────────────────────────────── */
const DEF_IN = "15:00", DEF_OUT = "11:00";
function parseDay(s) { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); }
function stayWhen(date, time, def) {
  const [hh, mm] = (time || def).split(":").map(Number);
  const d = parseDay(date); d.setHours(hh, mm, 0, 0);
  return d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" }) + " · " + d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}
function whenShort(iso) {
  if (!iso) return "Never";
  const d = new Date(iso), now = new Date();
  const t = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" });
  return d.toDateString() === now.toDateString() ? t : d.toLocaleDateString([], { month: "short", day: "numeric" }) + " " + t;
}
function dayShort(iso) { return new Date(iso).toLocaleDateString([], { month: "short", day: "numeric" }); }
function ymd(d) { const p = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; }
function scopeText(floors) { return !floors ? "All rooms" : floors.length === 1 ? `Floor ${floors[0]}` : `Floors ${floors.join(", ")}`; }
const STATUS = { occupied: "Occupied", arriving: "Arriving today", departing: "Departing today", overdue: "Past check-out", reserved: "Reserved", vacant: "Vacant" };
function who(w) { return w ? w.name + (w.role ? ` (${w.role})` : "") : null; }
function cap(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }

/* ── API ─────────────────────────────────────────────────────────────────── */
async function api(path, opts = {}) {
  let res;
  try {
    res = await fetch(API + path, {
      method: opts.method || "GET",
      headers: { "Content-Type": "application/json", ...(S.token && !opts.anon ? { Authorization: "Bearer " + S.token } : {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
  } catch {
    throw new Error("Can't reach the Tapd server. Is it running?");
  }
  let data = null;
  try { data = await res.json(); } catch {}
  if (res.status === 401 && S.token && !opts.anon) { signOutLocal("Your session ended. Please sign in again."); throw new Error("auth"); }
  if (!res.ok) throw new Error((data && data.error) || "Something went wrong.");
  return data;
}

/* ── Toast + modal ───────────────────────────────────────────────────────── */
function toast(msg, bad) {
  const t = h("div", { class: "toast" + (bad ? " bad" : ""), role: "status" }, msg);
  document.body.append(t);
  setTimeout(() => t.remove(), 3800);
}
function openModal(title, body, { wide } = {}) {
  const prev = document.activeElement;
  const overlay = h("div", { class: "overlay", onmousedown: (e) => { if (e.target === overlay) close(); } });
  const box = h("div", { class: "modal" + (wide ? " wide" : ""), role: "dialog", "aria-modal": "true", "aria-label": title }, h("h2", null, title), body);
  overlay.append(box);
  document.body.append(overlay);
  const onKey = (e) => { if (e.key === "Escape") close(); };
  document.addEventListener("keydown", onKey);
  function close() { document.removeEventListener("keydown", onKey); overlay.remove(); if (prev && prev.focus) prev.focus(); }
  const first = box.querySelector("input,select,button.primary,button");
  if (first) first.focus();
  return { close, box };
}
function confirmBox(title, text, label, danger) {
  return new Promise((resolve) => {
    const m = openModal(title, h("div", null, h("p", { class: "muted" }, text),
      h("div", { class: "acts" },
        h("button", { class: "btn", onclick: () => { m.close(); resolve(false); } }, "Cancel"),
        h("button", { class: "btn " + (danger ? "danger" : "primary"), onclick: () => { m.close(); resolve(true); } }, label))));
  });
}
function revealKey(title, subtitle, key) {
  const code = h("div", { class: "code", "data-testid": "raw-key" }, key.raw_token);
  const copyBtn = h("button", { class: "btn", onclick: async () => {
    try { await navigator.clipboard.writeText(key.raw_token); copyBtn.textContent = "Copied"; }
    catch { const r = document.createRange(); r.selectNodeContents(code); const s = getSelection(); s.removeAllRanges(); s.addRange(r); copyBtn.textContent = "Selected, press copy"; }
  } }, "Copy key");
  const m = openModal(title, h("div", null,
    h("p", { class: "muted" }, subtitle),
    code,
    h("p", { class: "hint" }, `Expires ${new Date(key.expires_at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}. This key is shown once and can't be looked up again. In production Tapd sends it to the person automatically.`),
    h("div", { class: "acts" }, copyBtn, h("button", { class: "btn primary", onclick: () => m.close() }, "Done"))));
}

/* ── Building blocks ─────────────────────────────────────────────────────── */
function field(label, input, hint) { return h("div", null, h("label", { class: "label" }, label), input, hint ? h("div", { class: "hint" }, hint) : null); }
function table(cols, rows, onRow) {
  if (!rows.length) return h("div", { class: "empty" }, "Nothing here yet.");
  return h("div", { class: "tablewrap" }, h("table", null,
    h("thead", null, h("tr", null, cols.map((c) => h("th", null, c)))),
    h("tbody", null, rows.map((r) => h("tr", { class: onRow ? "click" : "", onclick: onRow ? () => onRow(r) : null }, r.cells.map((c) => h("td", null, c)))))));
}
function pill(status) { return h("span", { class: "pill " + status }, STATUS[status] || status); }
function eventRow(e, flash) {
  let line;
  if (e.result === "info") line = cap(e.text) + (e.by ? ` · by ${e.by}` : "");
  else line = `${who(e.who) || "Unknown key"} ${e.text}`;
  const label = e.result === "granted" ? "Granted" : e.result === "denied" ? "Denied" : "Admin";
  return h("div", { class: "ev " + e.result + (flash ? " flash" : ""), "data-event": e.id },
    h("time", { title: new Date(e.at).toLocaleString() }, whenShort(e.at)),
    h("span", { class: "badge" }, label),
    h("div", { class: "txt" }, e.room ? h("span", { class: "room" }, "Room " + e.room) : null, line));
}
function pageTop(title, ...actions) {
  return h("div", { class: "top" }, h("h1", null, title), h("div", { style: "display:flex;gap:10px;align-items:center;flex-wrap:wrap" }, actions));
}
function errorBox(msg) { return h("div", { class: "panel" }, h("p", { class: "err" }, msg)); }

/* ── Login ───────────────────────────────────────────────────────────────── */
function renderLogin(notice) {
  stopStream();
  let mode = "signin";
  const card = h("div", { class: "login-card" });
  const msg = h("div", { class: "err", role: "alert" });
  function draw() {
    msg.textContent = ""; msg.className = "err";
    const email = h("input", { class: "input", type: "email", autocomplete: "username", id: "f-email", maxlength: "120" });
    const pw = h("input", { class: "input", type: "password", autocomplete: mode === "signin" ? "current-password" : "new-password", id: "f-pw", maxlength: "128" });
    let form;
    if (mode === "signin") {
      const go = async () => {
        msg.textContent = "";
        try {
          const r = await api("/auth/login", { method: "POST", anon: true, body: { email: email.value, password: pw.value } });
          S.token = r.token; S.admin = r.admin; S.hotel = r.hotel; saveSession(); renderShell();
        } catch (e) { msg.textContent = e.message; }
      };
      pw.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
      form = h("div", null, field("Email", email), field("Password", pw), msg, h("button", { class: "btn primary", style: "width:100%;margin-top:18px", onclick: go, id: "login-go" }, "Sign in"));
    } else {
      const name = h("input", { class: "input", id: "f-name", maxlength: "80" });
      const hotel = h("input", { class: "input", id: "f-hotel", maxlength: "120" });
      const role = h("input", { class: "input", id: "f-role", maxlength: "80", placeholder: "General Manager" });
      const go = async () => {
        msg.textContent = "";
        try {
          await api("/auth/request", { method: "POST", anon: true, body: { name: name.value, email: email.value, hotel_name: hotel.value, job_role: role.value, password: pw.value } });
          mode = "signin"; draw(); msg.className = "ok"; msg.textContent = "Request received. Tapd will review it and email you once it's approved.";
        } catch (e) { msg.textContent = e.message; }
      };
      form = h("div", null, field("Your name", name), field("Work email", email), field("Hotel name", hotel), field("Your role", role),
        field("Password", pw, "10 or more characters, including a special character."), msg,
        h("button", { class: "btn primary", style: "width:100%;margin-top:18px", onclick: go, id: "request-go" }, "Request access"),
        h("p", { class: "hint" }, "Every request is reviewed before access is granted."));
    }
    card.replaceChildren(
      h("div", { class: "wordmark" }, "Tapd"), h("div", { class: "tag" }, "Access made easy"),
      h("h1", { style: "font-size:30px;margin-top:20px" }, "Hotel dashboard"),
      h("div", { class: "seg" },
        h("button", { class: mode === "signin" ? "on" : "", onclick: () => { mode = "signin"; draw(); } }, "Sign in"),
        h("button", { class: mode === "request" ? "on" : "", onclick: () => { mode = "request"; draw(); } }, "Request access")),
      form, h("div", { style: "margin-top:18px" }, themeSwitch()));
    if (notice) { msg.textContent = notice; notice = null; }
  }
  draw();
  $app.replaceChildren(h("div", { class: "login" }, card));
}

/* ── Shell ───────────────────────────────────────────────────────────────── */
const NAV = [["overview", "Overview"], ["rooms", "Rooms"], ["approvals", "Approvals"], ["activity", "Activity"], ["stays", "Stays"], ["staff", "Staff and roles"]];
function setBadge(n) {
  S.pending = n;
  const a = document.querySelector('[data-nav="approvals"]');
  if (a) a.textContent = n ? `Approvals (${n})` : "Approvals";
}
function renderShell() {
  $main = h("main", { class: "main", id: "main" });
  const side = h("aside", { class: "side" },
    h("div", null, h("div", { class: "wordmark" }, "Tapd"), h("div", { class: "tag" }, "Access made easy")),
    h("nav", { class: "nav" }, NAV.map(([id, label]) => h("a", { href: "#/" + id, "data-nav": id }, label))),
    h("div", { class: "side-foot" },
      h("div", { class: "who" }, h("b", null, S.hotel ? S.hotel.name : ""), S.admin ? S.admin.name : ""),
      themeSwitch(),
      h("button", { class: "btn small", onclick: logout }, "Sign out")));
  $app.replaceChildren(h("div", { class: "shell" }, side, $main));
  if (!location.hash || location.hash === "#") location.hash = "#/overview";
  else showView();
  startStream();
}
function livePill() {
  return h("span", { class: "live" + (S.live ? " on" : ""), id: "live-pill", "data-live-pill": "" }, h("i"), h("span", null, S.live ? "Live" : "Connecting"));
}
function setLive(on) {
  S.live = on;
  document.querySelectorAll("[data-live-pill]").forEach((el) => {
    el.classList.toggle("on", on);
    el.querySelector("span").textContent = on ? "Live" : "Reconnecting";
  });
}
async function logout() {
  try { await api("/auth/logout", { method: "POST" }); } catch {}
  signOutLocal();
}
function signOutLocal(notice) {
  clearSession(); stopStream(); renderLogin(notice);
}

/* ── Live stream (Server-Sent Events read with fetch so the key stays in a header) ── */
function stopStream() { if (streamCtl) streamCtl.abort(); streamCtl = null; clearTimeout(refreshTimer); }
async function startStream() {
  if (streamCtl) streamCtl.abort();
  const ctl = new AbortController(); streamCtl = ctl;
  try {
    const res = await fetch(API + "/stream", { headers: { Authorization: "Bearer " + S.token }, signal: ctl.signal });
    if (res.status === 401) { signOutLocal("Your session ended. Please sign in again."); return; }
    if (!res.ok) throw new Error("stream " + res.status);
    setLive(true); retry = 0;
    const reader = res.body.getReader(), dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
        const line = chunk.split("\n").find((l) => l.startsWith("data: "));
        if (line) { try { onLive(JSON.parse(line.slice(6))); } catch {} }
      }
    }
  } catch { /* fall through to reconnect */ }
  if (ctl.signal.aborted) return;
  setLive(false);
  retry = Math.min(retry + 1, 6);
  setTimeout(() => { if (S.token && streamCtl === ctl) startStream(); }, 1000 * retry + 500);
}
function inDoc(el) { return el && document.body.contains(el); }
function onLive(e) {
  if (S.route === "activity" && inDoc(S.activityList) && S.activityFilter !== (e.result === "info" ? "doors" : "admin")) {
    S.activityList.prepend(eventRow(e, true));
    while (S.activityList.children.length > 300) S.activityList.lastChild.remove();
  }
  if (S.route === "overview" && inDoc(S.overviewList)) {
    S.overviewList.prepend(eventRow(e, true));
    while (S.overviewList.children.length > 12) S.overviewList.lastChild.remove();
  }
  if (S.route !== "activity") { clearTimeout(refreshTimer); refreshTimer = setTimeout(() => showView(true), 600); }
}
setInterval(() => { if (S.token && $main) showView(true); }, 30000);
setInterval(() => { if (S.token && $main && !S.live) showView(true); }, 5000);

/* ── Views ───────────────────────────────────────────────────────────────── */
const VIEWS = { overview: viewOverview, rooms: viewRooms, approvals: viewApprovals, activity: viewActivity, stays: viewStays, staff: viewStaff };
async function showView(silent) {
  if (!S.token || !$main) return;
  const name = (location.hash.replace(/^#\//, "") || "overview");
  S.route = VIEWS[name] ? name : "overview";
  document.querySelectorAll("[data-nav]").forEach((a) => a.classList.toggle("on", a.dataset.nav === S.route));
  const mine = ++renderToken;
  try {
    const node = await VIEWS[S.route]();
    if (mine !== renderToken) return;
    $main.replaceChildren(node);
    S.overviewList = $main.querySelector('[data-testid="overview-events"]');
    S.activityList = $main.querySelector('[data-testid="activity-events"]');
  } catch (e) {
    if (e.message === "auth" || mine !== renderToken) return;
    if (!silent) $main.replaceChildren(errorBox(e.message));
  }
}
window.addEventListener("hashchange", () => showView());

async function viewOverview() {
  const [ov, rooms] = await Promise.all([api("/overview"), api("/rooms")]);
  const t = ov.totals;
  setBadge(ov.pending_approvals || 0);
  const stat = (n, l, s) => h("div", { class: "stat" }, h("div", { class: "n" }, String(n)), h("div", { class: "l" }, l), s ? h("div", { class: "s" }, s) : null);
  const overviewList = h("div", { class: "events", "data-testid": "overview-events" }, ov.recent.length ? ov.recent.map((e) => eventRow(e)) : h("div", { class: "empty" }, "No activity yet."));
  const arriving = rooms.filter((r) => r.status === "arriving");
  const leaving = rooms.filter((r) => r.status === "departing" || r.status === "overdue");
  const mini = (list, empty) => list.length
    ? list.map((r) => h("div", { class: "ev info" }, h("div", { class: "txt" }, h("span", { class: "room" }, "Room " + r.room_number), r.stay ? r.stay.guest_name : ""),
        h("time", null, r.stay ? stayWhen(r.stay.check_in, r.stay.check_in_time, DEF_IN).split(" · ")[1] : "")))
    : h("div", { class: "muted small", style: "padding:6px 4px" }, empty);
  return h("div", null,
    pageTop(ov.hotel.name || "Overview", livePill()),
    h("div", { class: "cards" },
      stat(`${t.occupied} / ${t.rooms}`, "Rooms occupied"),
      stat(t.arriving, "Arriving today"),
      stat(t.departing, "Departing today"),
      stat(ov.door_events_today, "Doors opened today", ov.denied_today ? `${ov.denied_today} denied` : null),
      stat(ov.active_staff_keys, "Active staff keys"),
      (() => { const c = stat(ov.pending_approvals || 0, "Accounts waiting to verify", ov.pending_approvals ? "Tap to review" : null); c.style.cursor = "pointer"; c.setAttribute("role", "link"); c.tabIndex = 0; c.addEventListener("click", () => { location.hash = "#/approvals"; }); return c; })()),
    h("div", { class: "row2" },
      h("div", { class: "panel" }, h("h2", null, "Live activity"), overviewList),
      h("div", null,
        h("div", { class: "panel" }, h("h2", null, "Arriving today"), mini(arriving, "No arrivals today.")),
        h("div", { class: "panel" }, h("h2", null, "Departing today"), mini(leaving, "No departures today.")))));
}

async function viewRooms() {
  const rooms = await api("/rooms");
  const filter = S.roomFilter || "all";
  const shown = rooms.filter((r) => filter === "all" || (filter === "occupied" ? ["occupied", "departing", "overdue"].includes(r.status) : filter === "vacant" ? ["vacant", "reserved"].includes(r.status) : r.status === filter));
  const chip = (id, label) => h("button", { class: "chip" + (filter === id ? " on" : ""), onclick: () => { S.roomFilter = id; showView(true); } }, label);
  const rows = shown.map((r) => ({
    room: r,
    cells: [
      h("b", null, r.room_number),
      r.floor === null ? "" : String(r.floor),
      pill(r.status),
      r.stay ? r.stay.guest_name : h("span", { class: "muted" }, "None"),
      r.stay ? stayWhen(r.stay.check_in, r.stay.check_in_time, DEF_IN) : "",
      r.stay ? stayWhen(r.stay.check_out, r.stay.check_out_time, DEF_OUT) : "",
      r.last_opened ? h("span", null, whenShort(r.last_opened.at), h("span", { class: "muted" }, r.last_opened.who ? " · " + r.last_opened.who.name : "")) : h("span", { class: "muted" }, "Never"),
      String(r.opens_today),
    ],
  }));
  return h("div", null,
    pageTop("Rooms", livePill(), h("button", { class: "btn small", onclick: addRoomModal }, "Add room"), h("button", { class: "btn primary small", onclick: () => stayModal() }, "New stay")),
    h("div", { class: "chips" }, chip("all", "All " + rooms.length), chip("occupied", "Occupied"), chip("arriving", "Arriving"), chip("departing", "Departing"), chip("vacant", "Vacant")),
    table(["Room", "Floor", "Status", "Guest", "Check-in", "Check-out", "Last opened", "Opens today"], rows, (row) => roomModal(row.room)));
}


async function viewApprovals() {
  const rows = await api("/approvals");
  setBadge(rows.length);
  const when = (iso) => { const d = new Date(iso); return isNaN(d) ? "" : d.toLocaleDateString("en-US", { month: "short", day: "numeric" }) + " · " + d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }); };
  const data = rows.map((r) => ({
    cells: [
      h("div", null, h("b", null, r.name), h("div", { class: "muted small" }, "@" + r.username)),
      h("span", null, r.email),
      h("span", null, when(r.created_at)),
      h("span", { class: "pill departing" }, "Not verified"),
    ],
  }));
  return h("div", null, pageTop("Waiting approval", livePill()),
    h("div", { class: "panel" }, h("p", { class: "muted", style: "margin:0" }, "Accounts that were created but have not verified yet. They have no key until they verify with an ID (or a parent code, ages 13 to 17). Once they verify, their stay is approved automatically and shows a countdown until check-in. Nothing to do here.")),
    rows.length ? table(["Guest", "Email", "Signed up", "Status"], data) : h("div", { class: "panel" }, h("div", { class: "empty" }, "No accounts waiting. Everyone who signed up has verified.")));
}

async function viewActivity() {
  S.activityFilter = S.activityFilter || "all";
  const kind = S.activityFilter;
  const events = await api("/events?limit=100" + (kind === "doors" ? "&kind=doors" : ""));
  const list = h("div", { class: "events", "data-testid": "activity-events" }, events.length ? events.map((e) => eventRow(e)) : h("div", { class: "empty" }, "No activity yet."));
  const chip = (id, label) => h("button", { class: "chip" + (kind === id ? " on" : ""), onclick: () => { S.activityFilter = id; showView(true); } }, label);
  const more = h("button", { class: "btn small", style: "margin-top:12px", onclick: async () => {
    const last = list.lastElementChild && list.lastElementChild.dataset ? Number(list.lastElementChild.dataset.event) : 0;
    if (!last) return;
    try {
      const older = await api(`/events?limit=100&before=${last}` + (kind === "doors" ? "&kind=doors" : ""));
      older.forEach((e) => list.append(eventRow(e)));
      if (!older.length) more.remove();
    } catch (e) { toast(e.message, true); }
  } }, "Load older");
  return h("div", null, pageTop("Activity", livePill()),
    h("div", { class: "chips" }, chip("all", "Everything"), chip("doors", "Doors only")),
    h("div", { class: "panel logpanel" }, h("div", { class: "log-head" }, h("span", null, "Time"), h("span", null, "Result"), h("span", null, "Event")), list, events.length >= 100 ? more : null));
}

async function viewStays() {
  const scope = S.stayScope || "current";
  const rows = await api("/reservations?scope=" + scope);
  const chip = (id, label) => h("button", { class: "chip" + (scope === id ? " on" : ""), onclick: () => { S.stayScope = id; showView(true); } }, label);
  const data = rows.map((r) => ({
    cells: [
      h("b", null, r.room_number), r.guest_name,
      stayWhen(r.check_in, r.check_in_time, DEF_IN), stayWhen(r.check_out, r.check_out_time, DEF_OUT),
      h("span", { class: "pill " + (r.status === "checked_in" ? "occupied" : r.status === "confirmed" ? "arriving" : "vacant") }, { checked_in: "Checked in", confirmed: "Upcoming", checked_out: "Checked out", cancelled: "Cancelled" }[r.status] || r.status),
      r.approval ? h("span", { class: "pill " + ({ pending: "departing", approved: "arriving", denied: "overdue" }[r.approval]) }, { pending: "Waiting", approved: "Approved", denied: "Declined" }[r.approval]) : h("span", { class: "muted small" }, "No guest account"),
      r.key_active ? h("span", { class: "ok" }, "Active") : h("span", { class: "muted" }, "None"),
      h("div", { style: "display:flex;gap:6px;flex-wrap:wrap" }, stayActions(r)),
    ],
  }));
  return h("div", null, pageTop("Stays", livePill(), h("button", { class: "btn primary small", onclick: () => stayModal() }, "New stay")),
    h("div", { class: "chips" }, chip("current", "In house"), chip("upcoming", "Upcoming"), chip("past", "Past")),
    table(["Room", "Guest", "Check-in", "Check-out", "Status", "Guest approval", "Key", ""], data));
}
function stayActions(r) {
  const acts = [];
  if (r.status === "confirmed") {
    acts.push(h("button", { class: "btn small primary", onclick: () => doCheckIn(r.id) }, "Check in"));
    acts.push(h("button", { class: "btn small", onclick: () => doCancel(r) }, "Cancel"));
  }
  if (r.status === "checked_in") {
    acts.push(h("button", { class: "btn small", onclick: () => doReissue(r) }, "New key"));
    acts.push(h("button", { class: "btn small danger", onclick: () => doCheckOut(r) }, "Check out"));
  }
  return acts;
}

async function viewStaff() {
  const [roles, staff, rooms] = await Promise.all([api("/roles"), api("/staff"), api("/rooms")]);
  S.floors = [...new Set(rooms.map((r) => r.floor).filter((f) => f !== null))].sort((a, b) => a - b);
  const roleCards = roles.map((r) => h("div", { class: "role", "data-role": r.id },
    h("h3", null, r.name),
    h("div", { class: "muted small" }, `${scopeText(r.floors)} · keys last ${r.key_days} days`),
    h("div", { class: "small", style: "margin-top:6px" }, `${r.people} ${r.people === 1 ? "person" : "people"}`),
    h("div", { class: "acts" }, h("button", { class: "btn small", onclick: () => roleModal(r) }, "Edit"), h("button", { class: "btn small danger", onclick: () => removeRole(r) }, "Remove"))));
  const rows = staff.map((s) => ({
    cells: [
      h("b", null, s.name),
      h("select", { class: "input", style: "height:38px;min-width:150px", "aria-label": "Role for " + s.name, value: s.role_id === null ? "" : String(s.role_id),
        onchange: async (e) => { try { await api("/staff/" + s.id, { method: "PATCH", body: { role_id: Number(e.target.value) } }); toast("Role updated."); showView(true); } catch (er) { toast(er.message, true); showView(true); } } },
        roles.map((r) => h("option", { value: String(r.id) }, r.name))),
      s.key ? h("span", null, h("span", { class: "ok" }, "Active"), h("span", { class: "muted" }, ` · ${scopeText(s.key.floors)} · until ${dayShort(s.key.expires_at)}`)) : h("span", { class: "muted" }, "No key"),
      s.key && s.key.last_used_at ? whenShort(s.key.last_used_at.replace(" ", "T") + (/Z$/.test(s.key.last_used_at) ? "" : "Z")) : h("span", { class: "muted" }, "Never"),
      h("div", { style: "display:flex;gap:6px;flex-wrap:wrap" },
        h("button", { class: "btn small primary", onclick: () => keyModal(s, roles) }, s.key ? "New key" : "Issue key"),
        s.key ? h("button", { class: "btn small", onclick: () => revokeKey(s) }, "Revoke") : null,
        h("button", { class: "btn small danger", onclick: () => removeStaff(s) }, "Remove")),
    ],
  }));
  return h("div", null, pageTop("Staff and roles", livePill()),
    h("div", { class: "panel" },
      h("div", { style: "display:flex;justify-content:space-between;align-items:center;margin-bottom:12px" }, h("h2", { style: "margin:0" }, "Roles"), h("button", { class: "btn small", onclick: () => roleModal() }, "Add role")),
      roles.length ? h("div", { class: "grid" }, roleCards) : h("div", { class: "empty" }, "No roles yet. Add one, like Housekeeping.")),
    h("div", { class: "panel" },
      h("div", { style: "display:flex;justify-content:space-between;align-items:center;margin-bottom:12px" }, h("h2", { style: "margin:0" }, "People"), h("button", { class: "btn small primary", onclick: () => staffModal(roles), disabled: !roles.length }, "Add person")),
      table(["Name", "Role", "Key", "Last used", ""], rows)));
}

/* ── Actions and modals ──────────────────────────────────────────────────── */
async function doCheckIn(id) {
  try { const r = await api(`/reservations/${id}/check-in`, { method: "POST" }); revealKey("Guest key", "Checked in. Give this key to the guest.", r.key); showView(true); }
  catch (e) { toast(e.message, true); }
}
async function doCheckOut(r) {
  if (!(await confirmBox("Check out " + r.guest_name + "?", `Room ${r.room_number} will be marked vacant and the guest's key stops working right away.`, "Check out", true))) return;
  try { await api(`/reservations/${r.id}/check-out`, { method: "POST" }); toast("Checked out."); showView(true); } catch (e) { toast(e.message, true); }
}
async function doCancel(r) {
  if (!(await confirmBox("Cancel this stay?", `${r.guest_name}, room ${r.room_number}.`, "Cancel stay", true))) return;
  try { await api(`/reservations/${r.id}/cancel`, { method: "POST" }); toast("Stay cancelled."); showView(true); } catch (e) { toast(e.message, true); }
}
async function doReissue(r) {
  if (!(await confirmBox("Make a new guest key?", "The guest's current key stops working as soon as the new one is made.", "Make new key", false))) return;
  try { const out = await api(`/reservations/${r.id}/key`, { method: "POST" }); revealKey("New guest key", `For ${r.guest_name}, room ${r.room_number}.`, out.key); showView(true); } catch (e) { toast(e.message, true); }
}

function addRoomModal() {
  const num = h("input", { class: "input", id: "room-number", maxlength: "12" });
  const floor = h("input", { class: "input", id: "room-floor", type: "number", min: "-5", max: "200" });
  const err = h("div", { class: "err" });
  const m = openModal("Add a room", h("div", null, field("Room number", num), field("Floor", floor, "Staff keys can be limited to certain floors."), err,
    h("div", { class: "acts" }, h("button", { class: "btn", onclick: () => m.close() }, "Cancel"),
      h("button", { class: "btn primary", id: "room-save", onclick: async () => {
        try { await api("/rooms", { method: "POST", body: { room_number: num.value, floor: floor.value === "" ? null : Number(floor.value) } }); m.close(); toast("Room added."); showView(true); }
        catch (e) { err.textContent = e.message; } } }, "Add room"))));
}

async function stayModal(roomId) {
  const rooms = await api("/rooms");
  const today = new Date(), tomorrow = new Date(Date.now() + 86400000);
  const room = h("select", { class: "input", id: "stay-room", value: roomId ? String(roomId) : "" }, h("option", { value: "" }, "Choose a room"), rooms.map((r) => h("option", { value: String(r.id) }, `Room ${r.room_number}${r.floor !== null ? " (floor " + r.floor + ")" : ""}`)));
  const name = h("input", { class: "input", id: "stay-name", maxlength: "80" });
  const email = h("input", { class: "input", id: "stay-email", type: "email", maxlength: "120" });
  const din = h("input", { class: "input", id: "stay-in", type: "date", value: ymd(today) });
  const tin = h("input", { class: "input", id: "stay-in-time", type: "time", value: DEF_IN });
  const dout = h("input", { class: "input", id: "stay-out", type: "date", value: ymd(tomorrow) });
  const tout = h("input", { class: "input", id: "stay-out-time", type: "time", value: DEF_OUT });
  const issue = h("input", { type: "checkbox", id: "stay-issue", checked: false });
  const err = h("div", { class: "err" });
  const m = openModal("New stay", h("div", null,
    field("Room", room), field("Guest name", name), field("Guest email (optional)", email, "If they have a Tapd account with this email, the stay links to it. If that guest is verified, the key is ready automatically and unlocks at check-in."),
    h("div", { class: "cols" }, field("Check-in date", din), field("Check-in time", tin), field("Check-out date", dout), field("Check-out time", tout)),
    h("label", { class: "check", style: "margin-top:12px" }, issue, "Also make a key to hand over now (not needed if they use a Tapd account)"), err,
    h("div", { class: "acts" }, h("button", { class: "btn", onclick: () => m.close() }, "Cancel"),
      h("button", { class: "btn primary", id: "stay-save", onclick: async () => {
        try {
          const r = await api("/reservations", { method: "POST", body: { room_id: Number(room.value), guest_name: name.value, guest_email: email.value || undefined, check_in: din.value, check_in_time: tin.value, check_out: dout.value, check_out_time: tout.value, issue_key: issue.checked } });
          m.close(); toast("Stay added."); showView(true);
          if (r.key) revealKey("Guest key", `For ${name.value}.`, r.key);
        } catch (e) { err.textContent = e.message; } } }, "Add stay"))), { wide: true });
}

async function roomModal(room) {
  const hist = await api(`/rooms/${room.id}/history`).catch((e) => { toast(e.message, true); return null; });
  if (!hist) return;
  const s = room.stay;
  const acts = [];
  if (s && s.status === "confirmed") acts.push(h("button", { class: "btn primary small", onclick: () => { m.close(); doCheckIn(s.id); } }, "Check in and make key"));
  if (s && s.status === "checked_in") {
    acts.push(h("button", { class: "btn small", onclick: () => { m.close(); doReissue({ ...s, room_number: room.room_number }); } }, "New guest key"));
    acts.push(h("button", { class: "btn small danger", onclick: () => { m.close(); doCheckOut({ ...s, room_number: room.room_number }); } }, "Check out"));
  }
  if (!s) acts.push(h("button", { class: "btn primary small", onclick: () => { m.close(); stayModal(room.id); } }, "New stay"));
  const m = openModal(`Room ${room.room_number}`, h("div", null,
    h("div", { style: "display:flex;gap:10px;align-items:center;flex-wrap:wrap" }, pill(room.status), h("span", { class: "muted" }, room.floor === null ? "" : "Floor " + room.floor)),
    s ? h("div", { class: "panel", style: "margin-top:14px" },
      h("b", null, s.guest_name), h("div", { class: "small muted" }, `Check-in ${stayWhen(s.check_in, s.check_in_time, DEF_IN)}`),
      h("div", { class: "small muted" }, `Check-out ${stayWhen(s.check_out, s.check_out_time, DEF_OUT)}`),
      h("div", { class: "small", style: "margin-top:6px" }, "Guest key: ", s.key_active ? h("span", { class: "ok" }, "active") : h("span", { class: "muted" }, "none"))) : h("p", { class: "muted" }, "No guest right now."),
    h("div", { style: "display:flex;gap:8px;flex-wrap:wrap" }, acts),
    h("h3", { style: "font-size:20px;margin:20px 0 6px" }, "Recent activity"),
    hist.events.length ? h("div", { class: "events" }, hist.events.slice(0, 15).map((e) => eventRow(e))) : h("div", { class: "muted small" }, "No activity for this room yet."),
    h("h3", { style: "font-size:20px;margin:20px 0 6px" }, "Stays"),
    hist.stays.length ? h("div", { class: "events" }, hist.stays.map((x) => h("div", { class: "ev info" }, h("div", { class: "txt" }, h("b", null, x.guest_name), h("span", { class: "muted" }, ` · ${dayShort(x.check_in + "T00:00:00")} to ${dayShort(x.check_out + "T00:00:00")}`)), h("span", { class: "muted small" }, x.status.replace("_", " "))))) : h("div", { class: "muted small" }, "No stays yet."),
    h("div", { class: "acts" }, h("button", { class: "btn", onclick: () => m.close() }, "Close"))), { wide: true });
}

function floorBoxes(selected) {
  const floors = S.floors || [];
  const boxes = floors.map((f) => h("label", { class: "check" }, h("input", { type: "checkbox", value: String(f), checked: selected ? selected.includes(f) : false }), `Floor ${f}`));
  return { node: h("div", { class: "cols", "data-floors": "" }, boxes.length ? boxes : h("div", { class: "hint" }, "Add rooms with floor numbers first.")), get: () => boxes.map((b) => b.querySelector("input")).filter((i) => i.checked).map((i) => Number(i.value)) };
}

function roleModal(role) {
  const name = h("input", { class: "input", id: "role-name", maxlength: "40", value: role ? role.name : "" });
  const days = h("input", { class: "input", id: "role-days", type: "number", min: "1", max: "365", value: String(role ? role.key_days : 30) });
  const fb = floorBoxes(role && role.floors);
  const all = h("input", { type: "radio", name: "scope", id: "role-all", checked: !role || !role.floors });
  const some = h("input", { type: "radio", name: "scope", id: "role-floors", checked: !!(role && role.floors) });
  const err = h("div", { class: "err" });
  const m = openModal(role ? "Edit role" : "Add a role", h("div", null,
    field("Role name", name, "For example Housekeeping, Valet, Pool attendant."),
    h("label", { class: "label" }, "Which rooms can this role open?"),
    h("label", { class: "check" }, all, "All rooms"), h("label", { class: "check" }, some, "Only certain floors"), fb.node,
    field("How long a key lasts (days)", days), err,
    h("div", { class: "acts" }, h("button", { class: "btn", onclick: () => m.close() }, "Cancel"),
      h("button", { class: "btn primary", id: "role-save", onclick: async () => {
        const body = { name: name.value, scope: some.checked ? "floors" : "all", floors: fb.get(), key_days: Number(days.value) };
        try { await api(role ? "/roles/" + role.id : "/roles", { method: role ? "PATCH" : "POST", body }); m.close(); toast("Role saved."); showView(true); }
        catch (e) { err.textContent = e.message; } } }, "Save role"))));
}
async function removeRole(r) {
  if (!(await confirmBox("Remove " + r.name + "?", "Only empty roles can be removed.", "Remove role", true))) return;
  try { await api("/roles/" + r.id, { method: "DELETE" }); toast("Role removed."); showView(true); } catch (e) { toast(e.message, true); }
}

function staffModal(roles) {
  const name = h("input", { class: "input", id: "staff-name", maxlength: "80" });
  const email = h("input", { class: "input", id: "staff-email", type: "email", maxlength: "120" });
  const role = h("select", { class: "input", id: "staff-role" }, roles.map((r) => h("option", { value: String(r.id) }, r.name)));
  const err = h("div", { class: "err" });
  const m = openModal("Add a person", h("div", null, field("Name", name), field("Email (optional)", email), field("Role", role), err,
    h("div", { class: "acts" }, h("button", { class: "btn", onclick: () => m.close() }, "Cancel"),
      h("button", { class: "btn primary", id: "staff-save", onclick: async () => {
        try { await api("/staff", { method: "POST", body: { name: name.value, email: email.value || undefined, role_id: Number(role.value) } }); m.close(); toast("Person added."); showView(true); }
        catch (e) { err.textContent = e.message; } } }, "Add person"))));
}
function keyModal(s, roles) {
  const role = roles.find((r) => r.id === s.role_id);
  const mode = h("select", { class: "input", id: "key-scope" },
    h("option", { value: "role" }, `Role default (${role ? scopeText(role.floors) : "All rooms"})`), h("option", { value: "all" }, "All rooms"), h("option", { value: "floors" }, "Only certain floors"));
  const fb = floorBoxes(null);
  const days = h("input", { class: "input", id: "key-days", type: "number", min: "1", max: "365", value: String(role ? role.key_days : 30) });
  const err = h("div", { class: "err" });
  const m = openModal(`Key for ${s.name}`, h("div", null,
    h("p", { class: "muted" }, s.key ? "Their current key stops working when you make a new one." : "Staff keys open doors for staff, with every use logged."),
    field("Which rooms", mode), fb.node, field("How long it lasts (days)", days), err,
    h("div", { class: "acts" }, h("button", { class: "btn", onclick: () => m.close() }, "Cancel"),
      h("button", { class: "btn primary", id: "key-save", onclick: async () => {
        try {
          const k = await api(`/staff/${s.id}/key`, { method: "POST", body: { scope: mode.value, floors: fb.get(), days: Number(days.value) } });
          m.close(); showView(true); revealKey("Staff key", `For ${s.name}, ${scopeText(k.floors).toLowerCase()}.`, k);
        } catch (e) { err.textContent = e.message; } } }, "Make key"))));
}
async function revokeKey(s) {
  if (!(await confirmBox("Revoke " + s.name + "'s key?", "It stops working right away.", "Revoke", true))) return;
  try { await api(`/staff/${s.id}/key`, { method: "DELETE" }); toast("Key revoked."); showView(true); } catch (e) { toast(e.message, true); }
}
async function removeStaff(s) {
  if (!(await confirmBox("Remove " + s.name + "?", "Their key stops working and they leave your staff list. Past activity stays in the log.", "Remove", true))) return;
  try { await api("/staff/" + s.id, { method: "DELETE" }); toast("Removed."); showView(true); } catch (e) { toast(e.message, true); }
}

/* ── Start ───────────────────────────────────────────────────────────────── */
setTheme(getTheme());
loadSession();
(async () => {
  if (S.token) {
    try { const me = await api("/me"); S.admin = me.admin; S.hotel = me.hotel; saveSession(); renderShell(); return; } catch {}
    clearSession();
  }
  renderLogin();
})();
