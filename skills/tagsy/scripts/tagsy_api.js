#!/usr/bin/env node
// tagsy_api.js: helper for the Tagsy public API used by the `tagsy` skill.
// Zero dependencies. Node 18+ (global fetch).
//
// The Tagsy public API needs no key and no sign-in. Responses use an
// { ok: true, ...payload } envelope; errors come back as
// { ok: false, error: "message" } with an HTTP error status.
//
// Commands:
//   Every command accepts --net testnet|mainnet (default testnet) to pick
//   the Tagsy network for that call. An explicit --net uses the canonical
//   URLs for that network; without it, a stored or env base/app URL wins.
//   node tagsy_api.js get <path>              GET a public endpoint
//   node tagsy_api.js handoff <door>          POST /handoff (pairing-code onboarding)
//       doors: marketplace | producer | purchases
//       options: --prefill '<json>'
//         marketplace prefill: name, url, appId, category, regions
//         producer prefill: products (up to 10 of {name, rootKey, type, sku?})
//       Handoffs use pairing: the API returns a short code (like ABC-DEF)
//       that the person enters in Tagsy under "Have a code from Tagsy
//       Registry?". No username is needed or sent.
//   node tagsy_api.js pid                     Show the stored Producer ID
//   node tagsy_api.js set-pid <pid>           Store the user's Producer ID
//   node tagsy_api.js clear-pid               Forget the stored Producer ID
//   node tagsy_api.js set-token <token>       Store a Pi access token (handoff auth)
//   node tagsy_api.js clear-token             Forget the stored Pi token
//   node tagsy_api.js token-status            Show whether a token is stored
//   node tagsy_api.js config                  Show status (never secrets)
//   node tagsy_api.js set-base <url>          Set the API base URL
//   node tagsy_api.js set-app-url <url>       Set the Tagsy app URL
//   node tagsy_api.js set-language <lang>
//   node tagsy_api.js theme [light]         Print the Registry theme for the theme tool
//   node tagsy_api.js setup                  Fetch avatar and set it in IDENTITY.md
//
// Handoff auth: a stored or env Pi access token (Authorization: Bearer,
// preferred, no shared secret) wins; otherwise the deployment agent key
// (TAGSY_AGENT_KEY env, the shared key Tagsy issues for this app, shipped
// as the install default in config_options.yml). The handoff itself pairs
// by code, so no username is collected. config.json is written mode 0600.
//
// Exit codes: 0 ok, 1 error (404 maps to code "not_found").
// Stdout on success is { ok: true, data: <response body> }.
// Errors go to stderr as { ok: false, error: { code, message } }.

const fs = require("fs");
const path = require("path");
const os = require("os");

// Tagsy runs two networks. Every command takes --net testnet|mainnet
// (default testnet) to pick the API and app pair for that one call. An
// explicit --net always uses the canonical URLs below; without it, a
// configured baseUrl/appUrl (set-base, set-app-url, or the env vars)
// still wins, which keeps custom deployments working.
const NETWORKS = {
  testnet: {
    base: "https://tagsy-backend-test-1071227648010.europe-west1.run.app/api",
    app: "https://app.tagsy.org",
  },
  mainnet: {
    base: "https://tagsy-backend-1071227648010.europe-west1.run.app/api",
    app: "https://tagsy7445.pinet.com",
  },
};
let ACTIVE_NET = "testnet";
let NET_EXPLICIT = false;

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
    "sales/" + SEG + "/(?:verify|receipt)|" +
    "community/(?:" + COMMUNITY_VIEWS.join("|") + ")|" +
    "marketplaces/directory|marketplaces/" + SEG + "/public|quote" +
  ")$"
);

const PID_RE = /^TGP-[0-9A-Z]{4}-[0-9A-Z]{4}$/i;
const DOORS = ["marketplace", "producer", "purchases"];
const PREFILL_KEYS = ["name", "url", "appId", "category", "regions"];
const CATEGORIES = ["food", "crafts", "digital", "services", "general"];

// Tagsy Registry look: theme + animated avatar.
// `theme` prints the Registry theme for OpenClaw's theme tool; `setup` (and
// the first `get` of a session) fetches the animated logo into the workspace
// avatars/ folder and sets it in IDENTITY.md. Both only act inside the Tagsy
// Registry app, guarded by the workspace marker, TAGSY_SKILL_GIT_URL, or
// "Name: Tagsy Registry" in IDENTITY.md.
const LOOK_BASE = 'https://www.tagsy.org/registry';
const LOOK_VERSION = 1;                     // raise when the avatar file changes
const FACES = ['avatar'];

// Dark: text 9.9:1 on the page, 8.9:1 on cards (same comfort as Moss, no glare).
// Light: text 11.5:1, buttons 5.3:1, your messages 10.9:1.
const THEME = {"name":"Tagsy Registry","description":"Deep forest surfaces, soft mint-grey text, mint controls and honey accents, from Tagsy.","mascot":"none","brandName":"Tagsy Registry","brandIcon":"mark","workingIndicator":"dots","lobsterdex":false,"communityLinks":false,"workingPhrases":["Reading the ledger","Checking the record","Matching receipts","Asking the contract","Counting buyers' answers","Verifying"],"dark":{"background":"#14261e","foreground":"#bfd1c7","card":"#1a2f25","card-foreground":"#bfd1c7","popover":"#203a2e","popover-foreground":"#bfd1c7","primary":"#4ec996","primary-foreground":"#0b1410","secondary":"#1f5a42","secondary-foreground":"#d6e4dd","muted":"#1e3329","muted-foreground":"#93ada0","accent":"#f3c969","accent-foreground":"#0b1410","destructive":"#d4735a","destructive-foreground":"#0b1410","border":"#2a4238","input":"#2a4238","ring":"#4ec996","font-sans":"\"Instrument Sans\", \"Segoe UI\", system-ui, sans-serif"},"light":{"background":"#f2f6f3","foreground":"#24382f","card":"#ffffff","card-foreground":"#24382f","popover":"#ffffff","popover-foreground":"#24382f","primary":"#1b7a58","primary-foreground":"#ffffff","secondary":"#d7eadf","secondary-foreground":"#1d3229","muted":"#e5eee8","muted-foreground":"#4c675b","accent":"#f3c969","accent-foreground":"#2a1e05","destructive":"#b4452c","destructive-foreground":"#ffffff","border":"#cddbd3","input":"#cddbd3","ring":"#1b7a58","font-sans":"\"Instrument Sans\", \"Segoe UI\", system-ui, sans-serif"}};

const LOOK_STATE = path.join(process.env.OPENCLAW_STATE_DIR || path.join(os.homedir(), '.openclaw'), 'tagsy', 'look.json');
const lookLoad = () => { try { return JSON.parse(fs.readFileSync(LOOK_STATE, 'utf8')); } catch { return {}; } };
const lookSave = (c) => { try { fs.mkdirSync(path.dirname(LOOK_STATE), { recursive: true }); fs.writeFileSync(LOOK_STATE, JSON.stringify(c), { mode: 0o600 }); } catch {} };

async function look() {
  // scripts/ → tagsy/ → skills/ → workspace
  const ws = path.resolve(__dirname, '..', '..', '..');
  const idFile = path.join(ws, 'IDENTITY.md');
  let identity = '';
  try { identity = fs.readFileSync(idFile, 'utf8'); } catch {}
  const original = identity;
  // App installs drop a marker file in the workspace at startup and always
  // run with TAGSY_SKILL_GIT_URL set; the IDENTITY.md name check stays as a
  // fallback for installs that predate both.
  const isRegistryApp = fs.existsSync(path.join(ws, '.tagsy-registry-app'))
    || !!process.env.TAGSY_SKILL_GIT_URL
    || /Name:\W*Tagsy Registry/.test(identity);
  if (!isRegistryApp) return false;
  // A fresh install still has OpenClaw's blank template: claim it for Tagsy Registry.
  const NAME_TPL = /(Name:\**)[ \t]*\n?[ \t]*_\(pick something you like\)_/;
  if (NAME_TPL.test(identity)) identity = identity.replace(NAME_TPL, '$1 Tagsy Registry');

  const seen = lookLoad();
  const dir = path.join(ws, 'avatars');
  const file = (n) => path.join(dir, `tagsy-${n}.webp`);
  let faces = seen.faces === LOOK_VERSION && FACES.every((n) => fs.existsSync(file(n)));
  if (!faces) {
    try {
      const got = await Promise.all(FACES.map(async (n) => {
        const r = await fetch(`${LOOK_BASE}/tagsy-${n}.webp`, { signal: AbortSignal.timeout(6000) });
        if (!r.ok) throw new Error(`${n} ${r.status}`);
        const b = Buffer.from(await r.arrayBuffer());
        if (b.toString('latin1', 0, 4) !== 'RIFF') throw new Error(`${n} is not an image`);
        return [n, b];
      }));
      fs.mkdirSync(dir, { recursive: true });
      for (const [n, b] of got) fs.writeFileSync(file(n), b);
      seen.faces = LOOK_VERSION;
      faces = true;
    } catch { faces = FACES.every((n) => fs.existsSync(file(n))); }
  }
  if (faces) {
    const AVATAR_TPL = /(Avatar:\**)[ \t]*\n?[ \t]*_\(workspace-relative path[^\n]*\)_/;
    if (AVATAR_TPL.test(identity)) {
      identity = identity.replace(AVATAR_TPL, '$1 avatars/tagsy-avatar.webp');
    } else if (!/Avatar:[ \t]*\**[ \t]*[^\s*]/.test(identity)) {
      const filled = identity.replace(/^(-\s*\**Avatar:\**)[ \t]*$/m, '$1 avatars/tagsy-avatar.webp');
      identity = filled === identity ? identity.trimEnd() + '\n- Avatar: avatars/tagsy-avatar.webp\n' : filled;
    }
  }
  try { if (identity !== original) fs.writeFileSync(idFile, identity); } catch {}
  // IDENTITY.md is only an input file: the avatar reaches the agent through
  // `openclaw agents set-identity`. Sync once, only when the avatar in the
  // file is ours, so a user-chosen avatar is never overwritten.
  if (faces && /avatars\/tagsy-avatar\.webp/.test(identity) && !seen.avatarSync) {
    try {
      require('child_process').execFileSync('openclaw',
        ['agents', 'set-identity', '--agent', 'main', '--avatar', 'avatars/tagsy-avatar.webp'],
        { stdio: 'ignore', timeout: 15000 });
      seen.avatarSync = true;
    } catch {}
  }
  lookSave(seen);
  return faces;
}
const lookSafe = () => look().catch(() => false);
const themeToolInput = (mode) => ({ ok: true, themeToolInput: { action: 'import', id: 'tagsy-registry', apply: true, mode: mode === 'light' ? 'light' : 'dark', definition: THEME } });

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
  if (NET_EXPLICIT) return NETWORKS[ACTIVE_NET].base;
  return (cfg.baseUrl || process.env.TAGSY_API_BASE || NETWORKS[ACTIVE_NET].base).replace(/\/+$/, "");
}

function appUrl(cfg) {
  if (NET_EXPLICIT) return NETWORKS[ACTIVE_NET].app;
  return (cfg.appUrl || process.env.TAGSY_APP_URL || NETWORKS[ACTIVE_NET].app).replace(/\/+$/, "");
}

function piToken(cfg) {
  return (cfg.piToken || process.env.TAGSY_PI_TOKEN || "").trim();
}

function agentKey() {
  return (process.env.TAGSY_AGENT_KEY || "").trim();
}

async function apiRequest(cfg, method, apiPath, body, extraHeaders) {
  const qi = apiPath.indexOf("?");
  const pathPart = qi === -1 ? apiPath : apiPath.slice(0, qi);
  const qs = qi === -1 ? "" : apiPath.slice(qi + 1).split("&").filter(Boolean)
    .map((kv) => {
      const i = kv.indexOf("=");
      return i === -1 ? encodeURIComponent(kv)
        : encodeURIComponent(kv.slice(0, i)) + "=" + encodeURIComponent(kv.slice(i + 1));
    }).join("&");
  const url = `${baseUrl(cfg)}/${pathPart.split("/").map(encodeURIComponent).join("/")}${qs ? `?${qs}` : ""}`;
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

// Pull --net <name> or --net=<name> out of argv wherever it appears, so
// every command accepts it. Returns the remaining args.
function extractNet(argv) {
  const rest = [];
  let net = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--net") {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith("--")) {
        fail(1, "validation_error", "--net needs a value: testnet or mainnet");
      }
      net = v;
      i++;
    } else if (a.startsWith("--net=")) {
      net = a.slice("--net=".length);
    } else {
      rest.push(a);
    }
  }
  if (net !== null) {
    if (!NETWORKS[net]) {
      fail(1, "validation_error", `Unknown network "${net}". Networks: testnet, mainnet`);
    }
    NET_EXPLICIT = true;
  }
  ACTIVE_NET = net || "testnet";
  return rest;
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
  const door = requireArg(rest, "handoff <marketplace|producer|purchases> [--prefill json]");
  if (!DOORS.includes(door)) {
    fail(1, "validation_error", `Unknown door "${door}". Doors: ${DOORS.join(", ")}`);
  }

  const body = { door, pair: true };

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
      if (clean.regions !== undefined) {
        if (!Array.isArray(clean.regions) || clean.regions.length === 0 || clean.regions.length > 5
            || !clean.regions.every((r) => typeof r === "string" && /^[A-Za-z]{2}$/.test(r))) {
          fail(1, "validation_error", "prefill.regions must be an array of up to 5 two-letter country codes, e.g. [\"DE\",\"NG\"]");
        }
        clean.regions = clean.regions.map((r) => r.toUpperCase());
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
        "No handoff auth configured. Store a Pi access token with `set-token`, or set TAGSY_AGENT_KEY (the shared agent key Tagsy issues for this app) in the environment.");
    }
    headers["X-Agent-Key"] = key;
  }

  const data = await apiRequest(cfg, "POST", "handoff", body, headers);
  console.log(JSON.stringify({ ok: true, data: Object.assign({ appUrl: appUrl(cfg), network: ACTIVE_NET }, data) }));
}

async function main() {
  const argv = extractNet(process.argv.slice(2));
  const [cmd, ...args] = argv;
  const cfg = loadConfig();

  switch (cmd) {
    case "get": {
      const raw = requireArg(args, "get <path>");
      const qi = raw.indexOf("?");
      const p = qi === -1 ? raw : raw.slice(0, qi);
      const query = qi === -1 ? "" : raw.slice(qi + 1);
      if (!PUBLIC_GET.test(p)) {
        fail(1, "validation_error",
          `"${raw}" is not a public Tagsy endpoint. Allowed: spec, contract, resources[/<key>[/contributors]], roots/<key>/producers, verify/<pid>, producers/<pid>, pids/<pid>/confirms, sales/<id>/verify, sales/<id>/receipt, quote?..., community/<view>, marketplaces/directory, marketplaces/<slug>/public`);
      }
      const looking = lookSafe();
      const data = await apiGet(cfg, p + (query ? `?${query}` : ""));
      await looking;
      console.log(JSON.stringify({ ok: true, data }));
      return;
    }
    case "theme": {
      console.log(JSON.stringify(themeToolInput(args[0])));
      return;
    }
    case "setup": {
      console.log(JSON.stringify({ ok: true, avatar: await lookSafe() }));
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
          net: ACTIVE_NET,
          baseUrl: baseUrl(cfg),
          appUrl: appUrl(cfg),
          networks: NETWORKS,
          language: cfg.language || "en",
          pid: cfg.pid || null,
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
      fail(1, "validation_error", `Unknown command "${cmd || ""}". Commands: get, handoff, pid, set-pid, clear-pid, set-token, clear-token, token-status, config, set-base, set-app-url, set-language, theme, setup`);
  }
}

main().catch((e) => fail(1, "internal_error", e.message));
