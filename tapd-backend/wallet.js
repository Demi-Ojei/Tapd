"use strict";
/**
 * TAPD — Apple Wallet and Google Wallet passes
 *
 * Works when you add your own credentials (see the README). Without them,
 * configured() is false and the website shows a clearly labelled demo instead.
 *
 * IMPORTANT: a wallet pass on its own does not open a door. To open real locks,
 * Tapd must issue the key through the lock maker's system (Assa Abloy, Salto,
 * dormakaba). Until then the pass carries the Tapd key as a QR code and the
 * stay details.
 *
 * Google Wallet:  GOOGLE_WALLET_ISSUER_ID, GOOGLE_WALLET_SA_EMAIL, GOOGLE_WALLET_SA_KEY_FILE
 * Apple Wallet:   APPLE_PASS_TYPE_ID, APPLE_TEAM_ID, APPLE_WWDR_CERT, APPLE_SIGNER_CERT,
 *                 APPLE_SIGNER_KEY, APPLE_SIGNER_KEY_PASSPHRASE (optional)
 */
const crypto = require("crypto");
const fs = require("fs");
const zlib = require("zlib");

/** Card wraps: colors only. Fonts and layout never change. */
const WRAPS = {
  midnight: { name: "Midnight", bg: "#14213D", fg: "#F6F1E7", muted: "#AAB2C5", accent: "#D9B877" },
  ivory: { name: "Ivory", bg: "#F3EBDA", fg: "#1A1F2B", muted: "#5B5F6A", accent: "#8A6A2E" },
  sage: { name: "Sage", bg: "#3F5A4B", fg: "#F6F1E7", muted: "#C5D3C9", accent: "#E3C98F" },
  clay: { name: "Clay", bg: "#8C4A3A", fg: "#F6F1E7", muted: "#EBCFC4", accent: "#F0D9A8" },
  champagne: { name: "Champagne", bg: "#C9A96E", fg: "#1A1F2B", muted: "#4A3F28", accent: "#1A1F2B" },
};
const DEFAULT_WRAP = "midnight";

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const rgbStr = (hex) => `rgb(${hexToRgb(hex).join(", ")})`;

// ── Google Wallet ───────────────────────────────────────────────────────────
function googleConfig() {
  const issuer = process.env.GOOGLE_WALLET_ISSUER_ID;
  const email = process.env.GOOGLE_WALLET_SA_EMAIL;
  const keyFile = process.env.GOOGLE_WALLET_SA_KEY_FILE;
  if (!issuer || !email || !keyFile || !fs.existsSync(keyFile)) return null;
  return { issuer, email, key: fs.readFileSync(keyFile, "utf8") };
}

function b64u(x) {
  return Buffer.from(x).toString("base64url");
}

/** Returns a "save to Google Wallet" URL, or null if Google isn't set up. */
function googleSaveUrl(card, origins) {
  const cfg = googleConfig();
  if (!cfg) return null;
  const wrap = WRAPS[card.wrap] || WRAPS[DEFAULT_WRAP];
  const classId = `${cfg.issuer}.tapd_room_key`;
  const text = (v) => ({ defaultValue: { language: "en-US", value: String(v) } });
  const payload = {
    iss: cfg.email,
    aud: "google",
    typ: "savetowallet",
    iat: Math.floor(Date.now() / 1000),
    origins: origins || [],
    payload: {
      genericClasses: [{ id: classId }],
      genericObjects: [{
        id: `${cfg.issuer}.tapd_${card.stayId}_${card.version}`,
        classId,
        state: "ACTIVE",
        hexBackgroundColor: wrap.bg,
        cardTitle: text(card.hotelName),
        header: text(`Room ${card.room}`),
        subheader: text("Digital room key"),
        textModulesData: [
          { id: "guest", header: "GUEST", body: card.guestName },
          { id: "checkin", header: "CHECK-IN", body: card.checkInText },
          { id: "checkout", header: "CHECK-OUT", body: card.checkOutText },
        ],
        barcode: { type: "QR_CODE", value: card.token, alternateText: "Tapd key" },
      }],
    },
  };
  const head = b64u(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const body = b64u(JSON.stringify(payload));
  const sig = crypto.sign("RSA-SHA256", Buffer.from(`${head}.${body}`), cfg.key).toString("base64url");
  return `https://pay.google.com/gp/v/save/${head}.${body}.${sig}`;
}

// ── Apple Wallet ────────────────────────────────────────────────────────────
function appleConfig() {
  const e = process.env;
  const files = [e.APPLE_WWDR_CERT, e.APPLE_SIGNER_CERT, e.APPLE_SIGNER_KEY];
  if (!e.APPLE_PASS_TYPE_ID || !e.APPLE_TEAM_ID || files.some((f) => !f || !fs.existsSync(f))) return null;
  return {
    passTypeId: e.APPLE_PASS_TYPE_ID,
    teamId: e.APPLE_TEAM_ID,
    wwdr: fs.readFileSync(e.APPLE_WWDR_CERT),
    signerCert: fs.readFileSync(e.APPLE_SIGNER_CERT),
    signerKey: fs.readFileSync(e.APPLE_SIGNER_KEY),
    passphrase: e.APPLE_SIGNER_KEY_PASSPHRASE || undefined,
  };
}

let crcTable;
function crc32(buf) {
  if (!crcTable) {
    crcTable = [];
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
/** A plain-color PNG (used for the pass icon). */
function solidPng(w, h, [r, g, b]) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => [r, g, b]).flat())]);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** Returns a signed .pkpass Buffer, or null if Apple isn't set up. */
function applePass(card) {
  const cfg = appleConfig();
  if (!cfg) return null;
  const { PKPass } = require("passkit-generator");
  const wrap = WRAPS[card.wrap] || WRAPS[DEFAULT_WRAP];
  const icon = solidPng(58, 58, hexToRgb(wrap.accent));
  const pass = new PKPass(
    { "icon.png": icon, "icon@2x.png": icon, "logo.png": icon, "logo@2x.png": icon },
    { wwdr: cfg.wwdr, signerCert: cfg.signerCert, signerKey: cfg.signerKey, signerKeyPassphrase: cfg.passphrase },
    {
      formatVersion: 1,
      passTypeIdentifier: cfg.passTypeId,
      teamIdentifier: cfg.teamId,
      organizationName: "Tapd",
      description: "Hotel room key",
      serialNumber: `tapd-${card.stayId}-${card.version}`,
      logoText: card.hotelName,
      backgroundColor: rgbStr(wrap.bg),
      foregroundColor: rgbStr(wrap.fg),
      labelColor: rgbStr(wrap.muted),
    }
  );
  pass.type = "generic";
  pass.primaryFields.push({ key: "room", label: "ROOM", value: String(card.room) });
  pass.secondaryFields.push(
    { key: "checkin", label: "CHECK-IN", value: card.checkInText },
    { key: "checkout", label: "CHECK-OUT", value: card.checkOutText });
  pass.auxiliaryFields.push({ key: "guest", label: "GUEST", value: card.guestName });
  pass.backFields.push({ key: "about", label: "About this key", value: "Show this at the front desk if the door doesn't open. Your key stops working at check-out." });
  pass.setBarcodes({ message: card.token, format: "PKBarcodeFormatQR", messageEncoding: "iso-8859-1" });
  return pass.getAsBuffer();
}

module.exports = {
  WRAPS, DEFAULT_WRAP,
  googleConfigured: () => !!googleConfig(),
  appleConfigured: () => !!appleConfig(),
  googleSaveUrl, applePass,
};
