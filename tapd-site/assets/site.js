"use strict";
/* Homepage: theme switch, menu, door demo, and the contact form (sent with EmailJS) */

document.getElementById("theme-slot").append(themeSwitch());

// Mobile menu
(function () {
  var btn = document.getElementById("menu-btn"), menu = document.getElementById("mobile-menu");
  btn.addEventListener("click", function () {
    var open = menu.classList.toggle("open");
    btn.setAttribute("aria-expanded", String(open));
  });
  menu.addEventListener("click", function (e) { if (e.target.closest("a")) { menu.classList.remove("open"); btn.setAttribute("aria-expanded", "false"); } });
})();

// ── Door demo ────────────────────────────────────────────────────────────────
var demoPlayed = false;
function triggerDemoUnlock() {
  var $ = function (id) { return document.getElementById(id); };
  var panel = $("door-panel"), shackle = $("lock-shackle"), btn = $("demo-unlock-btn");
  var ids = ["scanner-active-glow", "scanner-ring-1", "scanner-ring-2", "scanner-bloom", "nfc-waves", "granted-check", "door-light"];
  var phone = $("phone-group"), led = $("status-led"), ledGlow = $("status-led-glow");
  if (!panel) return;
  if (demoPlayed) {
    panel.classList.remove("opened"); shackle.classList.remove("unlocked");
    panel.style.animation = "none"; shackle.style.animation = "none"; void panel.offsetWidth;
    panel.style.animation = ""; shackle.style.animation = "";
    ids.forEach(function (i) { var el = $(i); if (el) el.style.opacity = "0"; });
    if (led) led.style.fill = "#1A2744";
    if (ledGlow) { ledGlow.style.fill = "#1A2744"; ledGlow.style.opacity = "0.5"; }
    if (phone) phone.classList.remove("approaching");
    demoPlayed = false; btn.textContent = "Tap to demo";
    return;
  }
  demoPlayed = true; btn.textContent = "Reset";
  if (phone) phone.classList.add("approaching");
  setTimeout(function () { $("nfc-waves").style.opacity = "1"; }, 400);
  setTimeout(function () {
    $("scanner-active-glow").style.opacity = "1"; $("scanner-ring-1").style.opacity = "1";
    $("scanner-ring-2").style.opacity = "0.7"; $("scanner-bloom").style.opacity = "0.25";
  }, 700);
  setTimeout(function () {
    led.style.fill = "#C9A96E"; ledGlow.style.fill = "#C9A96E"; ledGlow.style.opacity = "0.8";
    $("granted-check").style.opacity = "1"; shackle.classList.add("unlocked");
  }, 1100);
  setTimeout(function () { panel.classList.add("opened"); $("door-light").style.opacity = "1"; }, 1600);
}
document.getElementById("demo-unlock-btn").addEventListener("click", triggerDemoUnlock);
setTimeout(function () { if (!demoPlayed) triggerDemoUnlock(); }, 2200);

// ── Contact form ─────────────────────────────────────────────────────────────
var EMAILJS = { service: "service_4pf96jm", enquiry: "template_x697548", autoReply: "template_kwpjsso", publicKey: "Z_eZ5AZ2hFFj47LNB" };
var ROOM_VALUES = ["", "under-100", "100-300", "300-500", "500+"];
var RATE_KEY = "tapd_form_times";

function sanitiseText(s) { return String(s || "").replace(/[<>&]/g, "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim(); }
function checkRate() {
  var now = Date.now(), list = [];
  try { list = JSON.parse(sessionStorage.getItem(RATE_KEY) || "[]").filter(function (t) { return now - t < 15 * 60000; }); } catch (e) {}
  if (list.length >= 5) return false;
  list.push(now);
  try { sessionStorage.setItem(RATE_KEY, JSON.stringify(list)); } catch (e) {}
  return true;
}
function showErr(id, msg) { var el = document.getElementById(id + "-error"); el.textContent = msg; el.classList.toggle("hidden", !msg); }
function validateForm() {
  var name = sanitiseText(document.getElementById("f-name").value);
  var email = document.getElementById("f-email").value.trim();
  var hotel = sanitiseText(document.getElementById("f-hotel").value);
  var good = true;
  if (name.length < 2) { showErr("f-name", "Please enter your full name."); good = false; } else showErr("f-name", "");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 120) { showErr("f-email", "Please enter a valid email address."); good = false; } else showErr("f-email", "");
  if (hotel.length < 2) { showErr("f-hotel", "Please enter your property name."); good = false; } else showErr("f-hotel", "");
  return good;
}
var msgBox = document.getElementById("f-message"), counter = document.getElementById("char-count");
msgBox.addEventListener("input", function () { counter.textContent = String(msgBox.value.length); });

document.getElementById("contact-form").addEventListener("submit", async function (e) {
  e.preventDefault();
  var summary = document.getElementById("error-summary");
  summary.classList.add("hidden");
  if (document.getElementById("bot-field").value) { // a bot filled the hidden field: pretend it worked
    document.getElementById("contact-form").classList.add("hidden"); document.getElementById("form-success").classList.remove("hidden"); return;
  }
  if (!checkRate()) { document.getElementById("rate-msg").classList.remove("hidden"); return; }
  document.getElementById("rate-msg").classList.add("hidden");
  if (!validateForm()) return;
  var rooms = document.getElementById("f-rooms").value;
  if (ROOM_VALUES.indexOf(rooms) < 0) { summary.textContent = "Invalid room count selection."; summary.classList.remove("hidden"); return; }
  var params = {
    from_name: sanitiseText(document.getElementById("f-name").value),
    from_email: document.getElementById("f-email").value.trim().slice(0, 120),
    hotel_name: sanitiseText(document.getElementById("f-hotel").value),
    room_count: rooms || "Not specified",
    message: sanitiseText(msgBox.value) || "No additional notes.",
    to_email: "tapdcompany@gmail.com",
  };
  params.reply_to = params.from_email;
  var btn = document.getElementById("form-submit"), label = document.getElementById("btn-label");
  btn.disabled = true; label.textContent = "Sending...";
  try {
    if (!window.emailjs) throw new Error("emailjs missing");
    window.emailjs.init(EMAILJS.publicKey);
    await Promise.all([
      window.emailjs.send(EMAILJS.service, EMAILJS.enquiry, params),
      window.emailjs.send(EMAILJS.service, EMAILJS.autoReply, params),
    ]);
    document.getElementById("contact-form").classList.add("hidden");
    document.getElementById("form-success").classList.remove("hidden");
  } catch (err) {
    btn.disabled = false; label.textContent = "Send enquiry";
    summary.textContent = "Something went wrong sending your message. Please email us directly at tapdcompany@gmail.com";
    summary.classList.remove("hidden");
  }
});
