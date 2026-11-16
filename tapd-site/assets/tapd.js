"use strict";
/* Shared helpers for the Tapd website pages (theme, small DOM builder, toast, modal). */

// The Tapd server address comes from assets/config.js (the backend fills it in automatically).
var TAPD_API_BASE = window.TAPD_API_BASE || "http://localhost:3000";

function h(tag, props) {
  var el = document.createElement(tag), value;
  if (props) {
    Object.keys(props).forEach(function (k) {
      var v = props[k];
      if (v === null || v === undefined || v === false) return;
      if (k === "class") el.className = v;
      else if (k === "text") el.textContent = v;
      else if (k === "value") value = v;
      else if (k.indexOf("on") === 0) el.addEventListener(k.slice(2), v);
      else if (k === "checked" || k === "disabled") el[k] = !!v;
      else el.setAttribute(k, v === true ? "" : v);
    });
  }
  var kids = Array.prototype.slice.call(arguments, 2);
  (function add(list) {
    list.forEach(function (kid) {
      if (kid === null || kid === undefined || kid === false) return;
      if (Array.isArray(kid)) return add(kid);
      el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    });
  })(kids);
  if (value !== undefined) el.value = value;
  return el;
}

/* Theme (light or dark), remembered on this device */
function getTheme() { try { return localStorage.getItem("tapd_theme") === "dark" ? "dark" : "light"; } catch (e) { return "light"; } }
function setTheme(t) {
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem("tapd_theme", t); } catch (e) {}
  document.querySelectorAll("[data-theme-btn]").forEach(function (b) { b.classList.toggle("on", b.dataset.themeBtn === t); b.setAttribute("aria-pressed", String(b.dataset.themeBtn === t)); });
}
function themeSwitch() {
  var t = getTheme();
  return h("div", { class: "theme", role: "group", "aria-label": "Theme" },
    h("button", { "data-theme-btn": "light", class: t === "light" ? "on" : "", "aria-pressed": String(t === "light"), onclick: function () { setTheme("light"); } }, "Light"),
    h("button", { "data-theme-btn": "dark", class: t === "dark" ? "on" : "", "aria-pressed": String(t === "dark"), onclick: function () { setTheme("dark"); } }, "Dark"));
}
setTheme(getTheme());

/* Toast */
function toast(msg, bad) {
  var t = h("div", { class: "toast" + (bad ? " bad" : ""), role: "status" }, msg);
  document.body.append(t);
  setTimeout(function () { t.remove(); }, 3800);
}

/* Modal */
function openModal(title, body, opts) {
  var prev = document.activeElement;
  var overlay = h("div", { class: "overlay", onmousedown: function (e) { if (e.target === overlay) close(); } });
  var box = h("div", { class: "modal" + (opts && opts.wide ? " wide" : ""), role: "dialog", "aria-modal": "true", "aria-label": title }, h("h2", null, title), body);
  overlay.append(box);
  document.body.append(overlay);
  function onKey(e) { if (e.key === "Escape") close(); }
  document.addEventListener("keydown", onKey);
  function close() { document.removeEventListener("keydown", onKey); overlay.remove(); if (prev && prev.focus) prev.focus(); }
  var first = box.querySelector("input,select,button.primary,button");
  if (first) first.focus();
  return { close: close, box: box };
}
function confirmBox(title, text, label, danger) {
  return new Promise(function (resolve) {
    var m = openModal(title, h("div", null, h("p", { class: "muted" }, text),
      h("div", { class: "acts" },
        h("button", { class: "btn", onclick: function () { m.close(); resolve(false); } }, "Cancel"),
        h("button", { class: "btn " + (danger ? "danger" : "primary"), onclick: function () { m.close(); resolve(true); } }, label))));
  });
}
function field(label, input, hint) { return h("div", null, h("label", { class: "label" }, label), input, hint ? h("div", { class: "hint" }, hint) : null); }
