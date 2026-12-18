"use strict";
/* Tapd guest portal: sign up with ID check, hotel approval, key cards, wraps, wallet, sharing */

var GAPI = TAPD_API_BASE + "/api/v1";
var APP = document.getElementById("app");
var GS = { token: null, guest: null, config: null, stays: null, sig: "", skew: 0, timers: [], loadedCards: {} };
var WRAPS_FALLBACK = {
  midnight: { name: "Midnight", bg: "#14213D", fg: "#F6F1E7", muted: "#AAB2C5", accent: "#D9B877" },
  ivory: { name: "Ivory", bg: "#F3EBDA", fg: "#1A1F2B", muted: "#5B5F6A", accent: "#8A6A2E" },
  sage: { name: "Sage", bg: "#3F5A4B", fg: "#F6F1E7", muted: "#C5D3C9", accent: "#E3C98F" },
  clay: { name: "Clay", bg: "#8C4A3A", fg: "#F6F1E7", muted: "#EBCFC4", accent: "#F0D9A8" },
  champagne: { name: "Champagne", bg: "#C9A96E", fg: "#1A1F2B", muted: "#4A3F28", accent: "#1A1F2B" },
};
var WRAP_IDS = ["midnight", "ivory"]; /* only the original navy and ivory for now */
function wraps() {
  var all = (GS.config && GS.config.wraps) || WRAPS_FALLBACK, out = {};
  WRAP_IDS.forEach(function (id) { if (all[id]) out[id] = all[id]; });
  return out;
}

/* ── Small icons ─────────────────────────────────────────────────────────── */
var ICONS = {
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  nfc: '<path d="M8 8c2 2 2 6 0 8M12 5c3.5 3.5 3.5 10.5 0 14M16 3c5 5 5 13 0 18"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4-6 8-6s7 2 8 6"/>',
  out: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  share: '<circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M8.2 10.8l7.6-3.6M8.2 13.2l7.6 3.6"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
};
function icon(name, size) {
  var s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("width", size || 22); s.setAttribute("height", size || 22); s.setAttribute("viewBox", "0 0 24 24");
  s.setAttribute("fill", "none"); s.setAttribute("stroke", "currentColor"); s.setAttribute("stroke-width", "1.6");
  s.setAttribute("stroke-linecap", "round"); s.setAttribute("stroke-linejoin", "round"); s.setAttribute("aria-hidden", "true");
  s.innerHTML = ICONS[name];
  return s;
}

/* ── Storage + API ───────────────────────────────────────────────────────── */
function saveGuest() { try { localStorage.setItem("tapd_guest", JSON.stringify({ token: GS.token, guest: GS.guest })); } catch (e) {} }
function loadGuest() { try { var v = JSON.parse(localStorage.getItem("tapd_guest") || "null"); if (v && v.token) { GS.token = v.token; GS.guest = v.guest; } } catch (e) {} }
function clearGuest() { try { localStorage.removeItem("tapd_guest"); } catch (e) {} GS.token = null; GS.guest = null; GS.stays = null; GS.sig = ""; }
function stopTimers() { GS.timers.forEach(function (t) { clearInterval(t); }); GS.timers = []; }

async function gapi(path, opts) {
  opts = opts || {};
  var res;
  try {
    res = await fetch(GAPI + "/guest" + path, {
      method: opts.method || "GET",
      headers: Object.assign({ "Content-Type": "application/json" }, GS.token && !opts.anon ? { Authorization: "Bearer " + GS.token } : {}),
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
  } catch (e) { throw new Error("Can't reach Tapd right now. Please try again."); }
  var data = null; try { data = await res.json(); } catch (e) {}
  if (res.status === 401 && GS.token && !opts.anon) { signOutLocal("Your session ended. Please sign in again."); throw new Error("auth"); }
  if (!res.ok) throw new Error((data && data.error) || "Something went wrong.");
  return data;
}
function signOutLocal(notice) {
  stopTimers(); clearGuest();
  if (location.hash) history.replaceState(null, "", location.pathname + location.search); // so signing back in starts on your stays
  renderAuth("signin", notice);
}

/* ── Top bar ─────────────────────────────────────────────────────────────── */
function topBar(withActions) {
  var left = h("div", null, h("a", { class: "brand", href: "index.html" }, h("span", { class: "wordmark" }, "Tapd"), h("span", { class: "tag" }, "Access made easy")));
  if (withActions) {
    left.append(h("div", { class: "gactions" },
      h("button", { class: "gact", onclick: function () { location.hash = "#/account"; }, "aria-label": "Account" }, h("span", { class: "circ" }, icon("user")), h("span", { class: "lbl" }, "Account")),
      h("button", { class: "gact", onclick: logout, "aria-label": "Sign out" }, h("span", { class: "circ" }, icon("out")), h("span", { class: "lbl" }, "Sign out"))));
  }
  return h("div", { class: "gtop" }, left,
    h("div", { class: "right" }, themeSwitch(),
      h("a", { class: "link", href: "index.html#how-it-works" }, "How it works"),
      h("a", { class: "link", href: "admin.html" }, "Hotel login")));
}
async function logout() { try { await gapi("/auth/logout", { method: "POST" }); } catch (e) {} signOutLocal(); }

/* ── Sign in / create account ────────────────────────────────────────────── */
var PENDING = null;
function renderAuth(mode, notice) {
  stopTimers();
  mode = mode || "signup";
  var msg = h("div", { class: "err", role: "alert" }, notice || "");
  var name = h("input", { class: "input", id: "g-name", maxlength: "60", autocomplete: "name", placeholder: "Jane Smith" });
  var user = h("input", { class: "input", id: "g-user", maxlength: "21", autocomplete: "username", placeholder: "@jane_smith", autocapitalize: "none" });
  var email = h("input", { class: "input", id: "g-email", type: "email", maxlength: "120", autocomplete: "email", placeholder: "you@example.com" });
  var pw = h("input", { class: "input", id: "g-pw", type: "password", maxlength: "128", autocomplete: mode === "signup" ? "new-password" : "current-password" });
  var pw2 = h("input", { class: "input", id: "g-pw2", type: "password", maxlength: "128", autocomplete: "new-password" });
  var rules = h("div", { class: "rules" });
  function drawRules() {
    var v = pw.value, a = v.length >= 8, b = /[^A-Za-z0-9\s]/.test(v);
    rules.replaceChildren(h("div", { class: "r" + (a ? " met" : "") }, a ? "✓" : "○", " At least 8 characters"), h("div", { class: "r" + (b ? " met" : "") }, b ? "✓" : "○", " One special character (! @ # $ % and so on)"));
  }
  pw.addEventListener("input", drawRules); drawRules();
  async function submit() {
    msg.textContent = "";
    if (mode === "signin") {
      try {
        var r = await gapi("/auth/login", { method: "POST", anon: true, body: { email: email.value, password: pw.value } });
        GS.token = r.token; GS.guest = r.guest; saveGuest(); route();
      } catch (e) { msg.textContent = e.message; }
      return;
    }
    var u = user.value.trim().replace(/^@+/, "").toLowerCase();
    if (name.value.trim().length < 2) return void (msg.textContent = "Enter your full name.");
    if (!/^[a-z][a-z0-9_]{2,19}$/.test(u)) return void (msg.textContent = "Usernames are 3 to 20 letters, numbers or underscores, starting with a letter.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.value.trim())) return void (msg.textContent = "Enter a valid email address.");
    if (pw.value.length < 8 || !/[^A-Za-z0-9\s]/.test(pw.value)) return void (msg.textContent = "Password needs at least 8 characters and one special character.");
    if (pw.value !== pw2.value) return void (msg.textContent = "Passwords don't match.");
    try {
      var r2 = await gapi("/auth/signup", { method: "POST", anon: true, body: { name: name.value.trim(), username: u, email: email.value.trim().toLowerCase(), password: pw.value } });
      GS.token = r2.token; GS.guest = r2.guest; saveGuest(); route();
    } catch (e) { msg.textContent = e.message; }
  }
  [pw, pw2, email].forEach(function (el) { el.addEventListener("keydown", function (e) { if (e.key === "Enter") submit(); }); });
  var seg = h("div", { class: "seg" },
    h("button", { class: mode === "signup" ? "on" : "", onclick: function () { renderAuth("signup"); } }, "Create account"),
    h("button", { class: mode === "signin" ? "on" : "", onclick: function () { renderAuth("signin"); } }, "Sign in"));
  var card = h("div", { class: "authcard" },
    h("h1", null, mode === "signup" ? "Create your account" : "Welcome back"),
    h("p", { class: "muted", style: "margin:0" }, mode === "signup" ? "Create your account now. You'll verify your ID next to unlock your key." : "Sign in to see your room key."),
    seg,
    mode === "signup" ? field("Full name", name) : null,
    mode === "signup" ? field("Username", user, "People find you by @username when they want to share a key.") : null,
    field("Email", email, mode === "signup" ? "Use the email on your hotel booking so your stay finds you automatically." : null),
    field("Password", pw), mode === "signup" ? rules : null,
    mode === "signup" ? field("Confirm password", pw2) : null,
    msg,
    h("button", { class: "btn primary", id: "g-go", style: "width:100%;margin-top:18px;height:52px", onclick: submit }, mode === "signup" ? "Create account" : "Sign in"),
    h("p", { class: "hint", style: "text-align:center;margin-top:16px" }, "Hotel staff? ", h("a", { href: "admin.html", class: "link" }, "Sign in to the hotel dashboard")));
  APP.replaceChildren(h("div", { class: "gwrap" }, topBar(false), card));
}

function renderVerify() {
  if (!GS.token) return renderAuth("signup");
  var demo = GS.config && GS.config.demo;
  var step = "age", error = "", busy = false, proof = null, maskedTo = "", demoCode = "", contactText = "", codeText = "", scanState = "idle";
  function draw() {
    var body = [];
    var back = h("button", { class: "link", onclick: function () { error = ""; if (step === "age") { route(); } else if (step === "code") { step = "guardian"; draw(); } else { step = "age"; scanState = "idle"; draw(); } } }, "‹ Back");
    body.push(back, h("p", { class: "eyebrow", style: "margin-top:6px" }, "Verify to unlock your key"));
    if (step === "age") {
      body.push(h("h1", null, "How old are you?"), h("p", { class: "muted" }, "This keeps key sharing safe. Pick the one that fits."),
        h("button", { class: "opt", id: "age-adult", onclick: function () { step = "scan"; draw(); } }, h("div", null, h("b", null, "18 or older"), h("span", null, "Verify with a government ID")), h("span", null, "›")),
        h("button", { class: "opt", id: "age-teen", onclick: function () { step = "guardian"; draw(); } }, h("div", null, h("b", null, "13 to 17"), h("span", null, "A parent or guardian confirms with a code")), h("span", null, "›")),
        h("button", { class: "opt", id: "age-kid", onclick: function () { step = "under13"; draw(); } }, h("div", null, h("b", null, "Under 13"), h("span", null, "Tapd accounts start at age 13")), h("span", null, "›")));
    } else if (step === "scan") {
      body.push(h("h1", null, "Verify your ID"), h("p", { class: "muted" }, "Scan a government ID once so other people can find you and send you keys. You won't need to do this again."));
      body.push(h("div", { class: "scanbox", id: "scanbox" },
        scanState === "idle" ? h("span", null, "Place your ID in the frame") : scanState === "scanning" ? [h("div", { class: "spin" }), h("span", null, "Scanning")] : [icon("check", 40), h("span", { style: "color:var(--ok)" }, demo ? "ID check passed (demo)" : "ID verified")]));
      if (demo) body.push(h("p", { class: "demonote" }, "Demo mode: no camera is used and no ID is saved. Persona will do the real check."));
      if (scanState === "idle") body.push(h("button", { class: "btn primary", id: "scan-go", style: "width:100%;margin-top:18px;height:52px", onclick: async function () {
        scanState = "scanning"; error = ""; draw();
        try { var r = await gapi("/verify/id-demo", { method: "POST", anon: true }); proof = r.proof; await new Promise(function (ok) { setTimeout(ok, 1500); }); scanState = "done"; }
        catch (e) { error = e.message; scanState = "idle"; }
        draw();
      } }, demo ? "Scan ID (demo)" : "Scan ID"));
      if (scanState === "done") body.push(h("button", { class: "btn primary", id: "create-go", style: "width:100%;margin-top:18px;height:52px", disabled: busy, onclick: function () { finish("adult"); } }, busy ? "Creating..." : "Create account"));
    } else if (step === "guardian") {
      var c = h("input", { class: "input", id: "g-contact", maxlength: "120", value: contactText, placeholder: "parent@example.com or (512) 555 0123", autocapitalize: "none" });
      c.addEventListener("input", function () { contactText = c.value; });
      body.push(h("h1", null, "Parent or guardian"), h("p", { class: "muted" }, "Enter the email or phone number of a parent or guardian who is 18 or older. We'll send them a 6 digit code. Ask them to read it to you."),
        field("Parent or guardian email or phone", c),
        h("button", { class: "btn primary", id: "send-code", style: "width:100%;margin-top:18px;height:52px", onclick: async function () {
          error = "";
          try { var r = await gapi("/verify/guardian/send", { method: "POST", anon: true, body: { contact: contactText } }); maskedTo = r.masked; demoCode = r.demo_code || ""; codeText = ""; step = "code"; }
          catch (e) { error = e.message; }
          draw();
        } }, "Send code"));
    } else if (step === "code") {
      var code = h("input", { class: "input", id: "g-code", maxlength: "6", inputmode: "numeric", value: codeText, autocomplete: "one-time-code" });
      code.addEventListener("input", function () { codeText = code.value.replace(/\D/g, ""); code.value = codeText; });
      body.push(h("h1", null, "Enter the code"), h("p", { class: "muted" }, "We sent a 6 digit code to " + maskedTo + ". Ask your parent or guardian to read it to you."));
      if (demoCode) body.push(h("div", { class: "democode" }, h("small", null, "Demo only: nothing is actually sent"), h("b", { id: "demo-code" }, demoCode)));
      body.push(field("6 digit code", code),
        h("button", { class: "btn primary", id: "verify-code", style: "width:100%;margin-top:18px;height:52px", disabled: busy, onclick: async function () {
          error = ""; busy = true; draw();
          try { var r = await gapi("/verify/guardian/confirm", { method: "POST", anon: true, body: { contact: contactText, code: codeText } }); proof = r.proof; busy = false; await finish("teen"); return; }
          catch (e) { error = e.message; busy = false; }
          draw();
        } }, busy ? "Checking..." : "Verify and create account"));
    } else {
      body.push(h("h1", null, "Tapd starts at age 13"), h("p", { class: "muted" }, "Kids under 13 can't have their own account. A parent or guardian's key opens the room for the whole family."));
    }
    if (error) body.push(h("div", { class: "err", role: "alert" }, error));
    APP.replaceChildren(h("div", { class: "gwrap" }, topBar(false), h("div", { class: "authcard" }, body)));
  }
  async function finish(age) {
    busy = true; error = ""; draw();
    try {
      var r = await gapi("/verify/complete", { method: "POST", body: { age_group: age, proof: proof } });
      GS.guest = r.guest; saveGuest(); route(); return;
      
    } catch (e) { error = e.message; busy = false; }
    draw();
  }
  draw();
}

/* ── Home: your stays ────────────────────────────────────────────────────── */
function wrapVars(card, wrapId) {
  var w = wraps()[wrapId] || wraps().midnight;
  card.style.setProperty("--cbg", w.bg); card.style.setProperty("--cfg", w.fg);
  card.style.setProperty("--cmuted", w.muted); card.style.setProperty("--caccent", w.accent);
}
function nights(s) { return Math.max(1, Math.round((Date.parse(s.check_out.date + "T00:00:00") - Date.parse(s.check_in.date + "T00:00:00")) / 86400000)); }
function splitDT(t) { var p = String(t || "").split(" \u00b7 "); return { d: p[0] || "", t: p[1] || "" }; }
function datesRow(s) {
  var a = splitDT(s.check_in.text), b = splitDT(s.check_out.text);
  return h("div", { class: "dates" },
    h("div", null, h("span", { class: "lab" }, "Check-in"), h("b", null, a.d), h("em", null, a.t)),
    h("div", null, h("span", { class: "lab" }, "Check-out"), h("b", null, b.d), h("em", null, b.t)));
}
function markImg() { return h("img", { class: "kmark", src: "assets/tapd-logo.png", alt: "" }); }
function lockedCard(s) {
  var c = h("div", { class: "keycard locked", "data-stay-card": s.id },
    h("div", { class: "inner" }, h("div", { class: "keyface" },
      h("div", { class: "top" }, h("span", null, s.hotel), markImg()),
      h("div", { class: "roomwrap" }, h("div", { class: "lab" }, "Room"), h("div", { class: "room soon" }, "Assigned at check-in")),
      datesRow(s), h("div", { class: "sheen" }))),
    h("div", { class: "veil" }, icon("lock", 22), h("span", null, "Unlocks at check-in"), h("b", { class: "countdown", "data-at": s.available_at }, "")));
  wrapVars(c, s.wrap);
  return c;
}
function flipCard(s, tokenInfo) {
  var front = h("div", { class: "keyface front" },
    h("div", { class: "top" }, h("span", null, s.hotel), markImg()),
    h("div", { class: "roomwrap" }, h("div", { class: "lab" }, "Room"), h("div", { class: "room" }, s.room)),
    datesRow(s), h("div", { class: "sheen" }));
  var back = h("div", { class: "keyface back" },
    h("div", { class: "top" }, h("span", null, "Stay details"), markImg()),
    h("div", { class: "grid2" },
      h("div", null, h("span", { class: "lab" }, "Guest"), h("b", null, s.guest_name)),
      h("div", null, h("span", { class: "lab" }, "Hotel"), h("b", null, s.hotel)),
      h("div", null, h("span", { class: "lab" }, "Check-in"), h("b", null, s.check_in.text)),
      h("div", null, h("span", { class: "lab" }, "Check-out"), h("b", null, s.check_out.text)),
      h("div", null, h("span", { class: "lab" }, "Length"), h("b", null, nights(s) + (nights(s) === 1 ? " night" : " nights"))),
      h("div", null, h("span", { class: "lab" }, s.kind === "shared" ? "Shared by" : "Floor"), h("b", null, s.kind === "shared" ? s.shared_by.name + " (@" + s.shared_by.username + ")" : (s.floor === null || s.floor === undefined ? "-" : String(s.floor))))),
    h("div", { class: "foot" }, "Your key stops working at check-out. Show this card at the front desk if the door doesn't open."));
  var card = h("div", { class: "keycard", role: "button", tabindex: "0", "aria-label": "Key card. Press to flip.", "data-stay-card": s.id }, h("div", { class: "inner" }, front, back));
  wrapVars(card, s.wrap);
  function flip() { card.classList.toggle("flipped"); flipBtn.textContent = card.classList.contains("flipped") ? "Show front" : "Flip card"; }
  card.addEventListener("click", flip);
  var inner = card.querySelector(".inner");
  if (window.matchMedia && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    card.addEventListener("pointermove", function (e) {
      if (card.classList.contains("flipped")) return;
      var r = card.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5;
      card.style.setProperty("--tx", (-y * 10).toFixed(2) + "deg"); card.style.setProperty("--ty", (x * 12).toFixed(2) + "deg");
      card.style.setProperty("--sx", (x * 100 + 50).toFixed(1) + "%"); card.classList.add("tilt");
    });
    card.addEventListener("pointerleave", function () { card.classList.remove("tilt"); card.style.removeProperty("--tx"); card.style.removeProperty("--ty"); });
  }
  card.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); flip(); } });
  var flipBtn = h("button", { class: "btn small", onclick: function (e) { e.stopPropagation(); flip(); } }, "Flip card");
  return { card: card, flipBtn: flipBtn };
}

function doorTest(s, token) {
  var state = "idle", box = h("div", { class: "uc" });
  var label = h("div", { class: "uclabel" }, "Try it at the door"), hint = h("div", { class: "uchint" }, "Demo: this sends your key to the hotel's door check, the same one a real lock uses.");
  var btn = h("button", { class: "ucbtn", "aria-label": "Test your key at the door", onclick: run }, icon("lock", 52));
  box.append(h("div", { class: "ucwrap" }, h("div", { class: "ucring" }, ""), h("div", { class: "ucspin" }, ""), btn), label, hint);
  function set(st, lab, hin, ic) {
    state = st; box.className = "uc " + st; label.textContent = lab; if (hin) hint.textContent = hin;
    btn.replaceChildren(icon(ic || "lock", st === "granted" ? 56 : 52));
  }
  async function run() {
    if (state === "checking" || state === "tap") return;
    set("checking", "Verifying", "Checking your key...");
    await new Promise(function (r) { setTimeout(r, 900); });
    set("tap", "Hold near door", "Reading your key...", "nfc");
    await new Promise(function (r) { setTimeout(r, 700); });
    try {
      var res = await fetch(GAPI + "/tokens/verify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: token, room_number: s.room }) });
      var d = await res.json();
      if (d.granted) set("granted", "Unlocked", "Door unlocked. The hotel sees this in its live log.", "check");
      else set("denied", "Try again", d.reason || "This key didn't work.");
    } catch (e) { set("denied", "Try again", "Couldn't reach the door check."); }
    setTimeout(function () { if (state === "granted" || state === "denied") set("idle", "Try it at the door", "Demo: this sends your key to the hotel's door check, the same one a real lock uses."); }, 3200);
  }
  return box;
}

function walletDemo(kind, s) {
  var name = kind === "apple" ? "Apple Wallet" : "Google Wallet";
  var w = wraps()[s.wrap] || wraps().midnight;
  var prev = h("div", { class: "passprev", style: "background:" + w.bg + ";color:" + w.fg }, h("div", { style: "font-size:11px;letter-spacing:2px;text-transform:uppercase;color:" + w.accent }, s.hotel), h("div", { class: "num", style: "font-size:44px;margin:6px 0" }, "Room " + s.room), h("div", { style: "font-size:13px;color:" + w.muted }, s.check_in.text + "  →  " + s.check_out.text));
  var status = h("p", { class: "muted", id: "wallet-status" }, "Sending to " + name + "...");
  var m = openModal("Add to " + name + " (demo)", h("div", null, prev, status,
    h("p", { class: "hint" }, name + " isn't connected on this server yet. When it is, this button sends the pass straight to your wallet. Real passes need an " + (kind === "apple" ? "Apple Developer account and a pass certificate." : "Google Wallet issuer account and a service account.")),
    h("div", { class: "acts" }, h("button", { class: "btn primary", onclick: function () { m.close(); } }, "Close"))));
  setTimeout(function () { var el = document.getElementById("wallet-status"); if (el) { el.textContent = "Added to " + name + " (demo)."; el.style.color = "var(--ok)"; } }, 1300);
}
async function addToWallet(kind, s) {
  try {
    var r = kind === "google" ? await gapi("/stays/" + s.id + "/wallet/google", { method: "POST" }) : await gapi("/stays/" + s.id + "/wallet/apple-link", { method: "POST" });
    if (r.configured) { window.location.href = kind === "apple" ? TAPD_API_BASE + r.url : r.url; return; }
    walletDemo(kind, s);
  } catch (e) { if (e.message !== "auth") toast(e.message, true); }
}

function wrapPicker(s, cardEl) {
  var row = h("div", { class: "wraps", role: "radiogroup", "aria-label": "Card color" });
  function draw() {
    row.replaceChildren.apply(row, Object.keys(wraps()).map(function (id) {
      var w = wraps()[id];
      return h("button", { class: "swatch", role: "radio", "aria-checked": String((wraps()[s.wrap] ? s.wrap : "midnight") === id), "aria-label": w.name, "data-wrap": id, onclick: async function () {
        if ((wraps()[s.wrap] ? s.wrap : "midnight") === id) return;
        try { await gapi("/stays/" + s.id + "/wrap", { method: "PATCH", body: { wrap: id } }); s.wrap = id; wrapVars(cardEl, id); GS.sig = ""; draw(); }
        catch (e) { if (e.message !== "auth") toast(e.message, true); }
      } }, h("i", { style: "background:" + w.bg }), w.name);
    }));
  }
  draw();
  return row;
}

function sharePanel(s, onChange) {
  var box = h("div", { class: "sect" }, h("h3", null, "Share this key"));
  if (GS.guest.age_group !== "adult") { box.append(h("p", { class: "muted" }, "Only verified adults can share keys. Ask a parent or guardian to share theirs.")); return box; }
  var q = h("input", { class: "input", id: "share-q-" + s.id, maxlength: "21", placeholder: "@their_username", autocapitalize: "none" });
  var msg = h("div", { class: "err" }), result = h("div"), list = h("div");
  async function find() {
    msg.textContent = ""; msg.className = "err"; result.replaceChildren();
    try {
      var u = await gapi("/users/lookup?username=" + encodeURIComponent(q.value));
      result.append(h("div", { class: "srow" }, h("div", { class: "grow" }, h("b", null, u.name), h("small", null, "@" + u.username + " · " + (u.age_group === "teen" ? "Minor account, guardian verified" : "Adult account, verified"))),
        h("button", { class: "btn primary small", onclick: async function () {
          try { await gapi("/stays/" + s.id + "/share", { method: "POST", body: { username: u.username } }); result.replaceChildren(); q.value = ""; msg.className = "ok"; msg.textContent = "Key shared with @" + u.username + "."; loadList(); }
          catch (e) { msg.className = "err"; msg.textContent = e.message; }
        } }, "Send key")));
    } catch (e) { msg.textContent = e.message; }
  }
  async function loadList() {
    try {
      var rows = await gapi("/stays/" + s.id + "/shares");
      list.replaceChildren.apply(list, rows.length ? rows.map(function (r) {
        return h("div", { class: "srow" }, h("div", { class: "grow" }, h("b", null, r.name), h("small", null, "@" + r.username)),
          h("button", { class: "rm", onclick: async function () {
            if (!(await confirmBox("Remove @" + r.username + "?", "They lose access right away. We'll make you a new key so any older copies stop working.", "Remove", true))) return;
            try { await gapi("/stays/" + s.id + "/shares/" + r.id, { method: "DELETE" }); toast("Removed. A new key was made for you."); onChange(); } catch (e) { toast(e.message, true); }
          } }, "Remove"));
      }) : [h("p", { class: "muted", style: "margin:10px 0 0" }, "You haven't shared this key yet. There's no limit on how many people.")]);
    } catch (e) { /* not shown */ }
  }
  q.addEventListener("keydown", function (e) { if (e.key === "Enter") find(); });
  box.append(h("div", { style: "display:flex;gap:10px" }, q, h("button", { class: "btn", onclick: find }, "Find")), msg, result, h("h3", { style: "font-size:18px;margin-top:18px" }, "Shared with"), list);
  loadList();
  return box;
}

function stayBlock(s) {
  var pillClass = { available: "arriving", not_yet: "reserved", awaiting_approval: "departing", denied: "overdue", ended: "vacant" }[s.state];
  var pillText = { available: "Key ready", not_yet: "Locked until check-in", awaiting_approval: "Waiting for approval", denied: "Not approved", ended: "Ended" }[s.state];
  var body = h("div");
  var sec = h("section", { class: "stay", "data-stay": s.id },
    h("div", { class: "stayhead" }, h("h2", null, s.hotel), h("span", { class: "pill " + pillClass }, pillText)), body);
  if (s.state === "awaiting_approval") {
    body.append(h("div", { class: "notice" }, h("b", null, "Waiting for " + s.hotel + " to approve you. "), "Your ID is verified. As soon as the hotel approves your stay, your key shows up here. Check-in opens " + s.check_in.text + "."));
  } else if (s.state === "denied") {
    body.append(h("div", { class: "notice bad" }, h("b", null, "The hotel couldn't approve this stay. "), "Please check in at the front desk or contact the hotel."));
  } else if (s.state === "ended") {
    body.append(h("div", { class: "notice" }, "This stay has ended. Your key stopped working at " + s.check_out.text + "."));
  } else if (s.state === "not_yet") {
    body.append(lockedCard(s));
    body.append(h("p", { class: "muted", style: "text-align:center;margin-top:14px" }, "Approved. Your card unlocks " + s.check_in.text + "."));
    if (s.kind === "mine") {
      body.append(h("div", { class: "sect" }, h("h3", null, "Card color"), wrapPicker(s, body.querySelector(".keycard"))));
      body.append(sharePanel(s, function () { GS.sig = ""; refreshStays(true); }));
    }
  } else if (s.state === "available") {
    body.append(h("div", { class: "notice" }, "Getting your key..."));
    loadCard(s, body);
  }
  return sec;
}

async function loadCard(s, body) {
  try {
    var full = await gapi("/stays/" + s.id);
    if (full.state !== "available" || !full.key) { GS.sig = ""; return refreshStays(true); }
    var fc = flipCard(full, full.key);
    var parts = [fc.card, h("div", { class: "cardbar" }, fc.flipBtn)];
    if (s.kind === "mine") parts.push(h("div", { class: "sect", style: "border:0;margin-top:6px;padding-top:0" }, h("h3", null, "Card color"), wrapPicker(full, fc.card)));
    parts.push(h("div", { class: "sect" }, doorTest(full, full.key.token)));
    parts.push(h("div", { class: "sect" }, h("h3", null, "Add to your phone"),
      h("div", { class: "walletrow" },
        h("button", { class: "wbtn", id: "wallet-apple-" + s.id, onclick: function () { addToWallet("apple", full); } }, "Add to Apple Wallet"),
        h("button", { class: "wbtn", id: "wallet-google-" + s.id, onclick: function () { addToWallet("google", full); } }, "Add to Google Wallet")),
      h("p", { class: "hint" }, "Your key stays in Wallet until check-out.")));
    if (s.kind === "mine") parts.push(sharePanel(full, function () { loadCard(s, body); }));
    body.replaceChildren.apply(body, parts);
  } catch (e) { if (e.message !== "auth") body.replaceChildren(h("div", { class: "notice bad" }, e.message)); }
}

function signature(st) { return JSON.stringify([st.mine, st.shared].map(function (l) { return l.map(function (s) { return [s.id, s.state, s.wrap, s.room]; }); })); }

async function refreshStays(force) {
  var st = await gapi("/stays");
  var sig = signature(st);
  GS.stays = st;
  var all = st.mine.concat(st.shared);
  if (all.length) GS.skew = Date.parse(all[0].now) - Date.now();
  if (!force && sig === GS.sig) return;
  GS.sig = sig;
  renderHome();
}

function renderGate() {
  stopTimers();
  APP.replaceChildren(h("div", { class: "gwrap" }, topBar(true), h("h1", { class: "gh1" }, "Verify to unlock your key"),
    h("p", { class: "gsub" }, "Signed in as " + GS.guest.name + " (@" + GS.guest.username + ")"),
    h("div", { class: "notice" }, h("b", null, "Your account is created. "), "Verify with a government ID (18 or older), or have a parent or guardian confirm with a code (13 to 17). Once you're verified, your stay is approved automatically and your key shows up. If check-in time hasn't started, you'll see a countdown."),
    h("button", { class: "btn primary", id: "verify-start", style: "width:100%;margin-top:18px;height:52px", onclick: function () { renderVerify(); } }, "Verify now")));
}

function renderHome() {
  stopTimers();
  var st = GS.stays || { mine: [], shared: [] };
  var wrap = h("div", { class: "gwrap" }, topBar(true), h("h1", { class: "gh1" }, "Your stays"), h("p", { class: "gsub" }, "Signed in as " + GS.guest.name + " (@" + GS.guest.username + ")"));
  if (!st.mine.length && !st.shared.length) {
    wrap.append(h("div", { class: "notice" }, h("b", null, "No stays yet. "), "When a hotel adds your stay using ", h("b", null, GS.guest.email), ", it shows up here automatically. Make sure your hotel has the same email."));
  }
  st.mine.forEach(function (s) { wrap.append(stayBlock(s)); });
  if (st.shared.length) { wrap.append(h("h2", { style: "font-size:28px;margin:30px 0 14px" }, "Shared with you")); st.shared.forEach(function (s) { wrap.append(stayBlock(s)); }); }
  APP.replaceChildren(wrap);
  GS.timers.push(setInterval(tick, 1000));
  GS.timers.push(setInterval(function () { refreshStays(false).catch(function () {}); }, 20000));
  tick();
}
function tick() {
  var refresh = false;
  document.querySelectorAll(".countdown").forEach(function (el) {
    var ms = Date.parse(el.dataset.at) - (Date.now() + GS.skew);
    if (ms <= 0) { el.textContent = "Unlocking..."; refresh = true; return; }
    var s = Math.floor(ms / 1000), d = Math.floor(s / 86400), hh = Math.floor((s % 86400) / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60, p = function (n) { return String(n).padStart(2, "0"); };
    el.textContent = (d ? d + "d " : "") + p(hh) + ":" + p(mm) + ":" + p(ss);
  });
  if (refresh) { GS.sig = ""; refreshStays(true).catch(function () {}); }
}

/* ── Account ─────────────────────────────────────────────────────────────── */
function renderAccount() {
  stopTimers();
  var g = GS.guest;
  var ver = g.id_status === "guardian_verified" ? "Guardian verified" : "ID check passed" + (GS.config && GS.config.demo ? " (demo)" : "");
  var row = function (l, v) { return h("div", { class: "idrow" }, h("small", null, l), h("div", null, v)); };
  APP.replaceChildren(h("div", { class: "gwrap" }, topBar(false),
    h("button", { class: "link", onclick: function () { location.hash = "#/"; } }, "‹ Back to my stays"),
    h("h1", { class: "gh1" }, "Account"),
    h("div", { class: "stay" }, row("Name", g.name), row("Username", "@" + g.username), row("Email", g.email), row("Verification", ver + (g.age_group === "teen" ? " · Minor account" : " · Adult account")),
      h("div", { class: "idrow" }, h("small", null, "Password"), h("div", null, h("button", { class: "btn small", id: "change-pw", onclick: changePasswordModal }, "Change password")))),
    h("button", { class: "btn", onclick: logout }, "Sign out")));
}
function changePasswordModal() {
  var cur = h("input", { class: "input", type: "password", id: "cp-cur", autocomplete: "current-password", maxlength: "128" });
  var nw = h("input", { class: "input", type: "password", id: "cp-new", autocomplete: "new-password", maxlength: "128" });
  var cf = h("input", { class: "input", type: "password", id: "cp-conf", autocomplete: "new-password", maxlength: "128" });
  var err = h("div", { class: "err" });
  var m = openModal("Change password", h("div", null, field("Current password", cur), field("New password", nw, "8+ characters with a special character."), field("Confirm new password", cf), err,
    h("div", { class: "acts" }, h("button", { class: "btn", onclick: function () { m.close(); } }, "Cancel"),
      h("button", { class: "btn primary", id: "cp-save", onclick: async function () {
        if (nw.value !== cf.value) return void (err.textContent = "Passwords don't match.");
        try { await gapi("/auth/change-password", { method: "POST", body: { current: cur.value, next: nw.value } }); m.close(); toast("Password updated."); }
        catch (e) { err.textContent = e.message; }
      } }, "Update password"))));
}

/* ── Routing + start ─────────────────────────────────────────────────────── */
function route() {
  if (!GS.token) return renderAuth("signup");
  if (location.hash === "#/account") return renderAccount();
  if (GS.guest && GS.guest.id_status === "unverified") return renderGate();
  GS.sig = "";
  APP.replaceChildren(h("div", { class: "gwrap" }, topBar(true), h("p", { class: "muted" }, "Loading your stays...")));
  refreshStays(true).catch(function (e) { if (e.message !== "auth") APP.replaceChildren(h("div", { class: "gwrap" }, topBar(true), h("div", { class: "notice bad" }, e.message))); });
}
window.addEventListener("hashchange", function () { if (GS.token) route(); });

(async function start() {
  try { GS.config = await gapi("/config", { anon: true }); } catch (e) { GS.config = { demo: true, wallet: { apple: false, google: false }, wraps: WRAPS_FALLBACK }; }
  loadGuest();
  if (GS.token) {
    try { var me = await gapi("/me"); GS.guest = me.guest; saveGuest(); return route(); } catch (e) { if (e.message === "auth") return; clearGuest(); }
  }
  renderAuth("signup");
})();
