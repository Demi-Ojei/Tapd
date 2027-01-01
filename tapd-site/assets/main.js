"use strict";
document.getElementById("theme-slot").append(themeSwitch());
(() => {
  const clamp = (v, min = 0, max = 1) => Math.min(max, Math.max(min, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const invLerp = (a, b, v) => clamp((v - a) / (b - a));
  const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
  const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

  const track = document.getElementById("door-track");
  const corridorStage = document.getElementById("corridor-stage");
  const phoneUnit = document.getElementById("phone-unit");
  const doorLeaf = document.getElementById("door-leaf");
  const doorLever = document.getElementById("door-lever");
  const latchBolt = document.getElementById("latch-bolt");
  const sunlightSpill = document.getElementById("sunlight-spill");
  const readerLed = document.getElementById("reader-led-bar");
  const readerMark = document.getElementById("reader-nfc-mark");
  const rfRing1 = document.getElementById("rf-ring-1");
  const rfRing2 = document.getElementById("rf-ring-2");
  const phoneNfcRing = document.getElementById("phone-nfc-ring");
  const phoneNfcLabel = document.getElementById("phone-nfc-label");
  const phoneIconWave = document.getElementById("phone-icon-wave");
  const phoneIconCheck = document.getElementById("phone-icon-check");
  const scrollTrackFill = document.getElementById("scroll-track-fill");
  
  let rafPending = false;
  let currentProgress = 0;

  function applyDoorProgress(p) {
    currentProgress = clamp(p);

    if (scrollTrackFill) {
      scrollTrackFill.style.transform = `scaleX(${currentProgress.toFixed(4)})`;
    }


    // Camera: gentle push-in while the door unlocks, then a walk-through into the doorway
    const base = window.innerWidth <= 560 ? Math.min(0.66, Math.max(0.46, (window.innerWidth - 30) / 600)) : window.innerWidth <= 1080 ? 0.58 : 1;
    const walkT = invLerp(0.78, 1.0, currentProgress);
    const camZoom = lerp(0.96, 1.05, easeInOutCubic(invLerp(0, 0.8, currentProgress))) * (base === 1 ? 1 : base / 0.96) * (1 + 5.2 * walkT * walkT * walkT);
    if (corridorStage) {
      corridorStage.style.transformOrigin = "58% 46%";
      corridorStage.style.transform = `scale(${camZoom.toFixed(3)})`;
    }
    const threshold = document.getElementById("threshold");
    if (threshold) threshold.style.opacity = easeInOutCubic(invLerp(0.86, 0.99, currentProgress)).toFixed(3);
    const heroLeft = document.querySelector(".hero-left");
    if (heroLeft) {
      const fade = invLerp(0.62, 0.8, currentProgress);
      heroLeft.style.opacity = (1 - fade).toFixed(3);
      heroLeft.style.transform = `translateX(${(-40 * fade).toFixed(1)}px)`;
    }

    // Phone glides cleanly from corridor left onto the matte-glass wall reader (left: 132px), then settles back
    const approachT = easeInOutCubic(invLerp(0.0, 0.2, currentProgress));
    const recedeT = easeInOutCubic(invLerp(0.34, 0.5, currentProgress));

    const phoneX = lerp(0, 86, approachT) + lerp(0, -86, recedeT);
    const phoneY = lerp(12, -8, approachT) + lerp(0, 22, recedeT);
    const phoneRot = lerp(-3, 2, approachT) + lerp(0, -5, recedeT);
    const phoneScale = lerp(0.96, 1.0, approachT) - lerp(0, 0.06, recedeT);
    const phoneOpacity = lerp(1, 0.36, recedeT);

    if (phoneUnit) {
      phoneUnit.style.transform = `translate3d(${phoneX.toFixed(2)}px, ${phoneY.toFixed(2)}px, 0) rotate(${phoneRot.toFixed(2)}deg) scale(${phoneScale.toFixed(3)})`;
      phoneUnit.style.opacity = phoneOpacity.toFixed(3);
    }

    // NFC Verification & Delicate RF Ripples
    const tapActive = currentProgress >= 0.2;
    const pulse1 = invLerp(0.2, 0.4, currentProgress);
    const pulse2 = invLerp(0.26, 0.46, currentProgress);

    if (rfRing1) {
      const s1 = lerp(0.35, 1.45, easeOutCubic(pulse1));
      const o1 = pulse1 > 0 && pulse1 < 1 ? Math.sin(pulse1 * Math.PI) * 0.72 : 0;
      rfRing1.style.transform = `translate(-50%, -50%) scale(${s1.toFixed(3)})`;
      rfRing1.style.opacity = o1.toFixed(3);
    }
    if (rfRing2) {
      const s2 = lerp(0.35, 1.6, easeOutCubic(pulse2));
      const o2 = pulse2 > 0 && pulse2 < 1 ? Math.sin(pulse2 * Math.PI) * 0.42 : 0;
      rfRing2.style.transform = `translate(-50%, -50%) scale(${s2.toFixed(3)})`;
      rfRing2.style.opacity = o2.toFixed(3);
    }

    if (readerLed && readerMark) {
      if (tapActive) {
        readerLed.style.backgroundColor = "#48b884";
        readerLed.style.boxShadow = "0 0 16px rgba(72, 184, 132, 0.95)";
        readerMark.style.color = "#48b884";
      } else {
        readerLed.style.backgroundColor = "rgba(250, 248, 244, 0.25)";
        readerLed.style.boxShadow = "none";
        readerMark.style.color = "rgba(250, 248, 244, 0.45)";
      }
    }

    if (phoneNfcRing && phoneNfcLabel && phoneIconWave && phoneIconCheck) {
      if (tapActive) {
        phoneNfcRing.style.borderColor = "#48b884";
        phoneNfcRing.style.backgroundColor = "rgba(72, 184, 132, 0.16)";
        phoneNfcRing.style.color = "#48b884";
        phoneNfcLabel.textContent = "Unlocked";
        phoneNfcLabel.style.color = "#7ee0b4";
        phoneIconWave.classList.add("hidden");
        phoneIconCheck.classList.remove("hidden");
      } else {
        phoneNfcRing.style.borderColor = "rgba(247, 245, 240, 0.28)";
        phoneNfcRing.style.backgroundColor = "transparent";
        phoneNfcRing.style.color = "#f7f5f0";
        phoneNfcLabel.textContent = "Hold near reader";
        phoneNfcLabel.style.color = "rgba(247, 245, 240, 0.62)";
        phoneIconWave.classList.remove("hidden");
        phoneIconCheck.classList.add("hidden");
      }
    }

    // Lever Turn & Latch Bolt Retract
    const turnDown = easeOutCubic(invLerp(0.36, 0.46, currentProgress));
    const springBack = easeInOutCubic(invLerp(0.48, 0.58, currentProgress));
    const leverAngle = lerp(0, -19, turnDown) + lerp(0, 14, springBack);
    const latchX = lerp(0, 6, turnDown);

    if (doorLever) doorLever.style.transform = `rotate(${leverAngle.toFixed(2)}deg)`;
    if (latchBolt) latchBolt.style.transform = `translateX(${latchX.toFixed(2)}px)`;

    // 3D Fluted Walnut Door Swing into Morning Sunlight
    const swingT = easeInOutCubic(invLerp(0.5, 0.82, currentProgress));
    const doorAngle = lerp(0, -58, swingT);

    if (doorLeaf) doorLeaf.style.transform = `rotateY(${doorAngle.toFixed(2)}deg)`;
    if (sunlightSpill) sunlightSpill.style.opacity = (swingT * 0.94).toFixed(3);
  }

  function computeScrollProgress() {
    if (!track) return;
    const rect = track.getBoundingClientRect();
    const scrollable = track.offsetHeight - window.innerHeight;
    if (scrollable <= 0) {
      applyDoorProgress(0);
      return;
    }
    applyDoorProgress(-rect.top / scrollable);
  }

  function onScroll() {
    if (!rafPending) {
      rafPending = true;
      requestAnimationFrame(() => {
        computeScrollProgress();
        rafPending = false;
      });
    }
  }

  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", onScroll, { passive: true });
  computeScrollProgress();


  /* ── Nav links jump straight to the section (skips the door animation) ── */
  document.querySelectorAll('a[href^="#"]').forEach((a) => {
    a.addEventListener("click", (e) => {
      const id = a.getAttribute("href");
      if (!id || id === "#") return;
      const target = id === "#top" ? null : document.querySelector(id);
      if (id !== "#top" && !target) return;
      e.preventDefault();
      const top = id === "#top" ? 0 : target.getBoundingClientRect().top + window.scrollY - 68;
      window.scrollTo({ top: Math.max(0, top), behavior: "instant" });
      try { history.replaceState(null, "", id === "#top" ? location.pathname : id); } catch (err) {}
      computeScrollProgress();
    });
  });

  /* ── Mobile Menu ───────────────────────────────────────── */
  const menuBtn = document.getElementById("menu-btn");
  const mobileMenu = document.getElementById("mobile-menu");
  if (menuBtn && mobileMenu) {
    menuBtn.addEventListener("click", () => {
      const open = mobileMenu.classList.toggle("open");
      menuBtn.setAttribute("aria-expanded", String(open));
    });
    mobileMenu.querySelectorAll("a").forEach((a) => {
      a.addEventListener("click", () => {
        mobileMenu.classList.remove("open");
        menuBtn.setAttribute("aria-expanded", "false");
      });
    });
  }

  /* ── Wallet Preview Toggle ─────────────────────────────── */
  const walletTabs = Array.from(document.querySelectorAll(".wallet-tab"));
  const walletMeta = document.getElementById("wallet-meta");
  const walletSub = document.getElementById("wallet-sub");

  const walletContent = {
    apple: {
      meta: "Apple Wallet · Express Mode",
      sub: "Works on iPhone & Apple Watch with zero app required.",
    },
    google: {
      meta: "Google Wallet · NFC Pass",
      sub: "Works across Android devices right from the lock screen.",
    },
  };

  walletTabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      const info = walletContent[tab.dataset.wallet];
      if (!info) return;
      walletTabs.forEach((t) => {
        const active = t === tab;
        t.classList.toggle("active", active);
        t.setAttribute("aria-selected", String(active));
      });
      if (walletMeta) walletMeta.textContent = info.meta;
      if (walletSub) walletSub.textContent = info.sub;
    });
  });

  /* ── Live Access Log Revoke Demo ───────────────────────── */
  const revokeBtn = document.getElementById("demo-revoke-btn");
  const keyState = document.getElementById("demo-key-state");
  let keyRevoked = false;

  if (revokeBtn && keyState) {
    revokeBtn.addEventListener("click", () => {
      keyRevoked = !keyRevoked;
      keyState.textContent = keyRevoked ? "Revoked" : "Active";
      keyState.classList.toggle("ok", !keyRevoked);
      keyState.classList.toggle("revoked", keyRevoked);
      revokeBtn.textContent = keyRevoked ? "Restore" : "Revoke";
    });
  }

})();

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
  if (!document.getElementById("f-consent").checked) { showErr("f-consent", "Please tick the box so we can reply to you."); good = false; } else showErr("f-consent", "");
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


// ── Draggable, slowly spinning 3D key card ──
(function(){
  var box=document.getElementById("key3d"), card=document.getElementById("key3d-card");
  if(!box||!card) return;
  var reduce=window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var yaw=168, pitch=8, vy=0, vx=0, dragging=false, lx=0, ly=0, last=performance.now(), visible=true;
  var SPIN=-14; // degrees per second, negative = spins to the left
  function render(){ card.style.transform="rotateX("+pitch+"deg) rotateY("+yaw+"deg)"; }
  function tick(t){
    var dt=Math.min(0.05,(t-last)/1000); last=t;
    if(visible){
      if(!dragging){
        yaw+=vy*dt; pitch+=vx*dt;
        vy*=Math.pow(0.04,dt); vx*=Math.pow(0.04,dt);
        pitch+=(8-pitch)*Math.min(1,dt*1.5);        // ease tilt back to rest
        if(!reduce) yaw+=SPIN*dt;
      }
      render();
    }
    requestAnimationFrame(tick);
  }
  box.addEventListener("pointerdown",function(e){ dragging=true; lx=e.clientX; ly=e.clientY; vy=0; vx=0; box.classList.add("dragging"); try{box.setPointerCapture(e.pointerId);}catch(_){} });
  box.addEventListener("pointermove",function(e){
    if(!dragging) return;
    var dx=e.clientX-lx, dy=e.clientY-ly; lx=e.clientX; ly=e.clientY;
    yaw+=dx*0.6; pitch=Math.max(-40,Math.min(40,pitch-dy*0.4));
    vy=dx*0.6*60*0.5; vx=0;
  });
  function end(){ dragging=false; box.classList.remove("dragging"); }
  box.addEventListener("pointerup",end); box.addEventListener("pointercancel",end);
  if("IntersectionObserver" in window){ new IntersectionObserver(function(en){ visible=en[0].isIntersecting; }).observe(box); }
  render(); requestAnimationFrame(tick);
})();


// ── Live audit log showcase (non-interactive, zooms on key details) ──
(function(){
  var rowsEl=document.getElementById("al-rows"), zoom=document.getElementById("al-zoom"), vp=document.getElementById("al-viewport"), cap=document.getElementById("al-caption");
  if(!rowsEl||!zoom||!vp||!cap) return;
  var scr=document.getElementById("mon-screen"), sc=document.getElementById("mon-scale");
  function fit(){ if(scr&&sc&&sc.offsetWidth){ sc.style.transform="scale("+(scr.clientWidth/sc.offsetWidth).toFixed(4)+")"; } }
  fit(); window.addEventListener("resize",fit); if(window.ResizeObserver&&scr){ new ResizeObserver(fit).observe(scr); }
  var H=52, MAX=5;
  var reduce=window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var EV=[
    {r:"granted",room:"Room 101",t:"Guest phone opened door",z:[["time",1.6,"Timestamped to the second"]]},
    {r:"granted",room:"Linen 2F",t:"Housekeeping unlocked",z:[]},
    {r:"denied",room:"Room 214",t:"Expired key blocked, checked out 11:00 AM",z:[["badge",1.7,"Denied taps flagged instantly"]]},
    {r:"info",room:"Front desk",t:"Revoked key for Room 308",z:[["badge",1.7,"Admin actions are logged too"]]},
    {r:"granted",room:"Roof Gate",t:"Maintenance opened gate",z:[]},
    {r:"denied",room:"Room 412",t:"Key not active yet, check-in 3:00 PM",z:[]},
    {r:"granted",room:"Room 207",t:"Guest phone opened door",z:[]}
  ];
  var STEP=[193,247,311,156,402,268,219];
  var clock=14*3600+2*60+11, n=0, rows=[], visible=true, alive=true;
  function p2(x){return (x<10?"0":"")+x;}
  function fmt(c){return p2(Math.floor(c/3600)%24)+":"+p2(Math.floor(c/60)%60)+":"+p2(c%60);}
  function build(ev,time){
    var el=document.createElement("div"); el.className="al-row "+ev.r;
    var label=ev.r==="granted"?"Granted":ev.r==="denied"?"Denied":"Admin";
    el.innerHTML='<span class="al-time"></span><span class="al-badge"></span><span class="al-text"><span class="al-room"></span><span class="al-desc"></span></span>';
    el.querySelector(".al-time").textContent=time; el.querySelector(".al-badge").textContent=label;
    el.querySelector(".al-room").textContent=ev.room; el.querySelector(".al-desc").textContent=ev.t;
    return el;
  }
  function layout(){ rows.forEach(function(el,i){ el.style.transform="translateY("+(i*H)+"px)"; el.style.opacity=i<MAX?"1":"0"; }); }
  function push(ev,animate){
    clock+=STEP[n%STEP.length]; var el=build(ev,fmt(clock)); n++;
    el.style.transform="translateY("+(-H)+"px)"; el.style.opacity="0"; rowsEl.appendChild(el);
    rows.unshift(el);
    if(animate){ void el.offsetHeight; }
    layout();
    while(rows.length>MAX+1){ var old=rows.pop(); if(old.parentNode) old.parentNode.removeChild(old); }
    return el;
  }
  function sleep(ms){ return new Promise(function(res){ setTimeout(res,ms); }); }
  async function wait(ms){ await sleep(ms); while(!visible&&alive) await sleep(250); }
  function zoomOn(el,part,s){
    var target=el.querySelector(part==="time"?".al-time":part==="badge"?".al-badge":".al-text");
    var W=vp.clientWidth, VH=vp.clientHeight; if(W<500) s=Math.min(s,1.35);
    var tx=target.offsetLeft+Math.min(target.offsetWidth, part==="text"?260:target.offsetWidth)/2, ty=rows.indexOf(el)*H+H/2;
    var x=W/2-s*tx, y=VH/2-s*ty;
    x=Math.min(0,Math.max(-(s-1)*W,x)); y=Math.min(0,Math.max(-(s-1)*VH,y));
    zoom.style.transform="translate("+x.toFixed(1)+"px,"+y.toFixed(1)+"px) scale("+s+")";
  }
  function zoomOut(){ zoom.style.transform="translate(0,0) scale(1)"; }
  for(var i=0;i<4;i++){ push(EV[(EV.length-4+i)%EV.length],false); }
  if(reduce){ return; }
  if("IntersectionObserver" in window){ new IntersectionObserver(function(en){ visible=en[0].isIntersecting; }).observe(vp); }
  (async function run(){
    await wait(2000);
    var k=0;
    while(alive){
      var ev=EV[k%EV.length]; k++;
      var el=push(ev,true); await wait(1700);
      if(ev.z.length){
        el.classList.add("hl");
        for(var z=0;z<ev.z.length;z++){
          zoomOn(el,ev.z[z][0],ev.z[z][1]); cap.textContent=ev.z[z][2]; cap.classList.add("on");
          await wait(3800);
        }
        zoomOut(); cap.classList.remove("on"); await wait(1900); el.classList.remove("hl");
      } else { await wait(3400); }
    }
  })();
})();
