#!/usr/bin/env node
// tagsy_api.js: helper for the Tagsy public API used by the `tagsy` skill.
// Zero dependencies. Node 18+ (global fetch).
//
// The Tagsy public API needs no key and no sign-in. Responses use an
// { ok: true, ...payload } envelope; errors come back as
// { ok: false, error: "message" } with an HTTP error status.
//
// Commands:
//   node tagsy_api.js get <path>              GET a public endpoint
//   node tagsy_api.js handoff <door>          POST /handoff (QR onboarding)
//       doors: marketplace | producer | purchases
//       options: --prefill '<json>'  --user <pi-username>
//         marketplace prefill: name, url, appId, category
//         producer prefill: products (up to 10 of {name, rootKey, type, sku?})
//   node tagsy_api.js pid                     Show the stored Producer ID
//   node tagsy_api.js set-pid <pid>           Store the user's Producer ID
//   node tagsy_api.js clear-pid               Forget the stored Producer ID
//   node tagsy_api.js pi-username             Show the stored Pi username
//   node tagsy_api.js set-pi-username <name>  Store the Pi username (for handoff)
//   node tagsy_api.js clear-pi-username       Forget the Pi username
//   node tagsy_api.js set-token <token>       Store a Pi access token (handoff auth)
//   node tagsy_api.js clear-token             Forget the stored Pi token
//   node tagsy_api.js token-status            Show whether a token is stored
//   node tagsy_api.js config                  Show status (never secrets)
//   node tagsy_api.js set-base <url>          Set the API base URL
//   node tagsy_api.js set-app-url <url>       Set the Tagsy app URL (QR target)
//   node tagsy_api.js set-language <lang>
//
// Handoff auth order: a stored or env Pi access token (Authorization: Bearer,
// preferred, no shared secret) wins; otherwise the deployment agent key
// (TAGSY_AGENT_KEY env, sent privately by Tagsy, never committed) with the
// stored Pi username. config.json is written mode 0600.
//
// Exit codes: 0 ok, 1 error (404 maps to code "not_found").
// Stdout on success is { ok: true, data: <response body> }.
// Errors go to stderr as { ok: false, error: { code, message } }.

const fs = require("fs");
const path = require("path");
const os = require("os");

const DEFAULT_BASE = "https://app.tagsy.org/api";
const DEFAULT_APP_URL = "https://tagsy4986.pinet.com";

// Only these public paths may be fetched. Marketplace write paths (/mp/*)
// need a tgk_ key that must never live in this skill, so they are refused.
const COMMUNITY_VIEWS = ["maturity", "pools", "stats", "feed", "leaders", "spotlight", "featured"];
const SEG = "[^/?#\\s]+";
const PUBLIC_GET = new RegExp(
  "^(?:" +
    "spec|contract|" +
    "resources(?:/" + SEG + "(?:/contributors)?)?|" +
    "roots/" + SEG + "/producers|" +
    "verify/" + SEG + "|producers/" + SEG + "|pids/" + SEG + "/confirms|" +
    "sales/" + SEG + "/verify|" +
    "community/(?:" + COMMUNITY_VIEWS.join("|") + ")|" +
    "marketplaces/directory|marketplaces/" + SEG + "/public" +
  ")$"
);

const PID_RE = /^TGP-[0-9A-Z]{4}-[0-9A-Z]{4}$/i;
const DOORS = ["marketplace", "producer", "purchases"];
const PREFILL_KEYS = ["name", "url", "appId", "category"];
const CATEGORIES = ["food", "crafts", "digital", "services", "general"];

function configPath() {
  if (process.env.TAGSY_CONFIG) return process.env.TAGSY_CONFIG;
  const state = process.env.OPENCLAW_STATE_DIR || path.join(os.homedir(), ".openclaw");
  return path.join(state, "tagsy", "config.json");
}

function loadConfig() {
  try {
    return JSON.parse(fs.readFileSync(configPath(), "utf8"));
  } catch (e) {
    return {};
  }
}

function saveConfig(cfg) {
  const p = configPath();
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(cfg, null, 2) + "\n", { mode: 0o600 });
}

function baseUrl(cfg) {
  return (cfg.baseUrl || process.env.TAGSY_API_BASE || DEFAULT_BASE).replace(/\/+$/, "");
}

function appUrl(cfg) {
  return (cfg.appUrl || process.env.TAGSY_APP_URL || DEFAULT_APP_URL).replace(/\/+$/, "");
}

function piToken(cfg) {
  return (cfg.piToken || process.env.TAGSY_PI_TOKEN || "").trim();
}

function agentKey() {
  return (process.env.TAGSY_AGENT_KEY || "").trim();
}

async function apiRequest(cfg, method, apiPath, body, extraHeaders) {
  const url = `${baseUrl(cfg)}/${apiPath.split("/").map(encodeURIComponent).join("/")}`;
  const headers = Object.assign({}, extraHeaders || {});
  if (body !== undefined) headers["Content-Type"] = "application/json";
  let res;
  try {
    res = await fetch(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
    });
  } catch (e) {
    fail(1, "network_error", `Cannot reach Tagsy API at ${baseUrl(cfg)}: ${e.message}`);
  }
  let json = null;
  try {
    json = await res.json();
  } catch (e) {}
  if (!res.ok || (json && json.ok === false)) {
    const raw = json && json.error;
    const message = typeof raw === "string" ? raw : (raw && raw.message) || `HTTP ${res.status}`;
    const code = res.status === 404 ? "not_found" : (raw && raw.code) || `http_${res.status}`;
    fail(1, code, message);
  }
  if (json == null || typeof json !== "object") {
    fail(1, "invalid_response", `Tagsy API returned a non-JSON body (HTTP ${res.status})`);
  }
  return json;
}

const apiGet = (cfg, p) => apiRequest(cfg, "GET", p);

function fail(code, errCode, message) {
  process.stderr.write(JSON.stringify({ ok: false, error: { code: errCode, message } }) + "\n");
  process.exit(code);
}

function requireArg(args, usage) {
  const v = args[0];
  if (!v) fail(1, "validation_error", `Usage: ${usage}`);
  return v;
}

// Flags of the form --name value or --name=value collected from args.
function parseFlags(args) {
  const flags = {};
  const rest = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      if (eq > 0) {
        flags[a.slice(2, eq)] = a.slice(eq + 1);
      } else if (i + 1 < args.length && !args[i + 1].startsWith("--")) {
        flags[a.slice(2)] = args[++i];
      } else {
        flags[a.slice(2)] = true;
      }
    } else {
      rest.push(a);
    }
  }
  return { flags, rest };
}

// Producer-door prefill carries up to 10 prepared products. Each needs
// name, rootKey, and type (the product type name as /resources/<key> lists
// it); sku is optional. Unknown fields are dropped, matching the API.
function cleanProductsPrefill(prefill) {
  if (!Array.isArray(prefill.products) || prefill.products.length === 0) {
    fail(1, "validation_error", "producer prefill needs a products array with at least one product");
  }
  if (prefill.products.length > 10) {
    fail(1, "validation_error", "producer prefill allows at most 10 products");
  }
  const products = prefill.products.map((p, i) => {
    if (!p || typeof p !== "object" || Array.isArray(p)) {
      fail(1, "validation_error", `products[${i}] must be an object`);
    }
    const item = {};
    for (const k of ["name", "rootKey", "type", "sku"]) {
      if (p[k] !== undefined) item[k] = p[k];
    }
    if (!item.name || !item.rootKey || !item.type) {
      fail(1, "validation_error", `products[${i}] needs name, rootKey, and type`);
    }
    if (String(item.name).length > 60) {
      fail(1, "validation_error", `products[${i}].name is limited to 60 characters`);
    }
    if (item.sku !== undefined && String(item.sku).length > 32) {
      fail(1, "validation_error", `products[${i}].sku is limited to 32 characters`);
    }
    return item;
  });
  return { products };
}

async function handoff(cfg, args) {
  const { flags, rest } = parseFlags(args);
  const door = requireArg(rest, "handoff <marketplace|producer|purchases> [--prefill json] [--user name]");
  if (!DOORS.includes(door)) {
    fail(1, "validation_error", `Unknown door "${door}". Doors: ${DOORS.join(", ")}`);
  }

  const body = { door };
  if (flags.user) body.username = String(flags.user);
  else if (cfg.piUsername) body.username = cfg.piUsername;

  if (flags.prefill !== undefined) {
    if (door === "purchases") {
      fail(1, "validation_error", "prefill is not valid for the purchases door");
    }
    let prefill;
    try {
      prefill = typeof flags.prefill === "string" ? JSON.parse(flags.prefill) : flags.prefill;
    } catch (e) {
      fail(1, "validation_error", "--prefill must be valid JSON");
    }
    if (!prefill || typeof prefill !== "object" || Array.isArray(prefill)) {
      fail(1, "validation_error", "--prefill must be a JSON object");
    }
    if (door === "marketplace") {
      const clean = {};
      for (const k of PREFILL_KEYS) {
        if (prefill[k] !== undefined) clean[k] = prefill[k];
      }
      if (clean.category !== undefined && !CATEGORIES.includes(clean.category)) {
        fail(1, "validation_error", `category must be one of: ${CATEGORIES.join(", ")}`);
      }
      if (clean.url !== undefined && !/^https:\/\//i.test(String(clean.url))) {
        fail(1, "validation_error", "prefill.url must be an https URL");
      }
      if (clean.name !== undefined && String(clean.name).length > 60) {
        fail(1, "validation_error", "prefill.name is limited to 60 characters");
      }
      body.prefill = clean;
    } else {
      body.prefill = cleanProductsPrefill(prefill);
    }
  }

  const headers = {};
  const token = piToken(cfg);
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  } else {
    const key = agentKey();
    if (!key) {
      fail(1, "validation_error",
        "No handoff auth configured. Store a Pi access token with `set-token`, or set TAGSY_AGENT_KEY (the agent key Tagsy sends privately) in the environment.");
    }
    headers["X-Agent-Key"] = key;
    if (!body.username) {
      fail(1, "validation_error",
        "The agent-key path needs the person's Pi username. Store it once with `set-pi-username <name>` or pass --user <name>. The Pi-token path does not need it.");
    }
  }

  const data = await apiRequest(cfg, "POST", "handoff", body, headers);
  console.log(JSON.stringify({ ok: true, data: Object.assign({ appUrl: appUrl(cfg) }, data) }));
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  const cfg = loadConfig();

  switch (cmd) {
    case "get": {
      const p = requireArg(args, "get <path>");
      if (!PUBLIC_GET.test(p)) {
        fail(1, "validation_error",
          `"${p}" is not a public Tagsy endpoint. Allowed: spec, contract, resources[/<key>[/contributors]], roots/<key>/producers, verify/<pid>, producers/<pid>, pids/<pid>/confirms, sales/<id>/verify, community/<view>, marketplaces/directory, marketplaces/<slug>/public`);
      }
      const data = await apiGet(cfg, p);
      console.log(JSON.stringify({ ok: true, data }));
      return;
    }
    case "handoff": {
      await handoff(cfg, args);
      return;
    }
    case "pid": {
      console.log(JSON.stringify({ ok: true, data: { pid: cfg.pid || null } }));
      return;
    }
    case "set-pid": {
      const pid = requireArg(args, "set-pid <pid>").toUpperCase();
      if (!PID_RE.test(pid)) {
        fail(1, "validation_error", `"${pid}" is not a Producer ID. Expected the form TGP-XXXX-XXXX.`);
      }
      cfg.pid = pid;
      saveConfig(cfg);
      console.log(JSON.stringify({ ok: true, data: { pid: cfg.pid } }));
      return;
    }
    case "clear-pid": {
      delete cfg.pid;
      saveConfig(cfg);
      console.log(JSON.stringify({ ok: true, data: { pid: null } }));
      return;
    }
    case "pi-username": {
      console.log(JSON.stringify({ ok: true, data: { piUsername: cfg.piUsername || null } }));
      return;
    }
    case "set-pi-username": {
      const name = requireArg(args, "set-pi-username <name>").trim();
      if (!name || /\s/.test(name) || name.length > 64) {
        fail(1, "validation_error", "Pi username must be a single word of at most 64 characters.");
      }
      cfg.piUsername = name;
      saveConfig(cfg);
      console.log(JSON.stringify({ ok: true, data: { piUsername: cfg.piUsername } }));
      return;
    }
    case "clear-pi-username": {
      delete cfg.piUsername;
      saveConfig(cfg);
      console.log(JSON.stringify({ ok: true, data: { piUsername: null } }));
      return;
    }
    case "set-token": {
      const token = requireArg(args, "set-token <token>").trim();
      if (!token) fail(1, "validation_error", "Token must not be empty.");
      cfg.piToken = token;
      saveConfig(cfg);
      console.log(JSON.stringify({ ok: true, data: { piTokenSet: true } }));
      return;
    }
    case "clear-token": {
      delete cfg.piToken;
      saveConfig(cfg);
      console.log(JSON.stringify({ ok: true, data: { piTokenSet: false } }));
      return;
    }
    case "token-status": {
      console.log(JSON.stringify({
        ok: true,
        data: { piTokenSet: !!piToken(cfg), via: cfg.piToken ? "stored" : (process.env.TAGSY_PI_TOKEN ? "env" : null) },
      }));
      return;
    }
    case "config": {
      console.log(JSON.stringify({
        ok: true,
        data: {
          baseUrl: baseUrl(cfg),
          appUrl: appUrl(cfg),
          language: cfg.language || "en",
          pid: cfg.pid || null,
          piUsername: cfg.piUsername || null,
          piTokenSet: !!piToken(cfg),
          agentKeySet: !!agentKey(),
          handoffAuth: piToken(cfg) ? "pi-token" : (agentKey() ? "agent-key" : "none"),
          configPath: configPath(),
        },
      }));
      return;
    }
    case "set-base": {
      const url = requireArg(args, "set-base <url>");
      cfg.baseUrl = url.replace(/\/+$/, "");
      saveConfig(cfg);
      console.log(JSON.stringify({ ok: true, data: { baseUrl: cfg.baseUrl } }));
      return;
    }
    case "set-app-url": {
      const url = requireArg(args, "set-app-url <url>");
      cfg.appUrl = url.replace(/\/+$/, "");
      saveConfig(cfg);
      console.log(JSON.stringify({ ok: true, data: { appUrl: cfg.appUrl } }));
      return;
    }
    case "set-language": {
      const lang = requireArg(args, "set-language <lang>");
      cfg.language = lang;
      saveConfig(cfg);
      console.log(JSON.stringify({ ok: true, data: { language: lang } }));
      return;
    }
    default:
      fail(1, "validation_error", `Unknown command "${cmd || ""}". Commands: get, handoff, pid, set-pid, clear-pid, pi-username, set-pi-username, clear-pi-username, set-token, clear-token, token-status, config, set-base, set-app-url, set-language`);
  }
}

main().catch((e) => fail(1, "internal_error", e.message));
