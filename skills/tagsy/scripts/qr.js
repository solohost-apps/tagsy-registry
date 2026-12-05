#!/usr/bin/env node
// qr.js: print an ASCII QR code for a text payload, for the Tagsy handoff
// flow. The person scans it with their phone; it opens the Tagsy app front
// page (Pi Browser drops paths, so the QR never deep-links).
//
// Usage:
//   node scripts/qr.js                     QR for the configured Tagsy app URL
//   node scripts/qr.js <text>              QR for any text
//   node scripts/qr.js --url <url>         QR for a specific URL
//
// Requires the `qrcode` package (see package.json next to this skill's
// SKILL.md). The startup install runs `npm install` when package.json exists.
// Stdout: { ok: true, data: { text, qr } } where qr is ASCII art.

const path = require("path");

// Resolve the same config.json the API helper uses, without duplicating it.
const API = path.join(__dirname, "tagsy_api.js");

async function main() {
  let QRCode;
  try {
    QRCode = require("qrcode");
  } catch (e) {
    process.stderr.write(JSON.stringify({
      ok: false,
      error: {
        code: "missing_dependency",
        message: "The qrcode package is not installed. Run `npm install` in the skill directory (the app startup does this automatically).",
      },
    }) + "\n");
    process.exit(1);
  }

  const args = process.argv.slice(2);
  let text = "";
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--url" && args[i + 1]) {
      text = args[++i];
    } else if (!args[i].startsWith("--")) {
      text = args[i];
    }
  }

  if (!text) {
    // No payload: ask the helper for the configured app URL.
    const { execFileSync } = require("child_process");
    try {
      const out = execFileSync("node", [API, "config"], { encoding: "utf8" });
      const cfg = JSON.parse(out);
      text = (cfg.data && cfg.data.appUrl) || "";
    } catch (e) {}
    if (!text) {
      process.stderr.write(JSON.stringify({
        ok: false,
        error: { code: "validation_error", message: "Usage: qr.js [--url <url>] or qr.js <text>" },
      }) + "\n");
      process.exit(1);
    }
  }

  const qr = await QRCode.toString(text, { type: "terminal", small: true });
  console.log(JSON.stringify({ ok: true, data: { text, qr } }));
}

main().catch((e) => {
  process.stderr.write(JSON.stringify({ ok: false, error: { code: "internal_error", message: e.message } }) + "\n");
  process.exit(1);
});
