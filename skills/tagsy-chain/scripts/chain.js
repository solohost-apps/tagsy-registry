#!/usr/bin/env node
// chain.js: read Tagsy's contracts straight from the Pi ledger, for the
// tagsy-chain skill. Wraps tagsy-chain-read.mjs (Jay's client, one dependency:
// @stellar/stellar-sdk). Contract IDs are read from GET /contract at call
// time and never hard-coded; the client file's built-in IDs are only a
// fallback that this wrapper overrides.
//
// Usage:
//   node scripts/chain.js ids                     Show the contract IDs in use
//   node scripts/chain.js call <split|record|registry> <fn> ['[<args>]']
//   node scripts/chain.js owner <pid>             split.owner(pid)
//   node scripts/chain.js weight <pid> <resource> split.weight(pid, resource)
//   node scripts/chain.js confirms <pid> <resource>
//   node scripts/chain.js matured <resource>      split.matured(resource)
//   node scripts/chain.js record <pid>            record.record(pid)
//   node scripts/chain.js is-registered <wallet>  registry.is_registered(addr)
//   node scripts/chain.js market <wallet>         registry.market(addr)
//   node scripts/chain.js marketplace <slug>      registry check via the public page's registryWallet
//
// Every command accepts --net testnet|mainnet, passed through to the Tagsy
// API for contract ID lookups (default testnet; the contracts live there).
//
// Arg helpers for `call`: {"sym":"TGP-R5QN-EVZF"} or {"sym":"COCONUT"} for
// symbols (hyphens become underscores, upper case), {"addr":"G..."} for
// wallets, {"str":"..."} for strings, plain JSON for numbers/strings.
// Amounts come back as bigints in stroops; divide by 1e7 for pi.
//
// Exit codes: 0 ok, 1 error. Stdout: { ok: true, data: <result> }.
// Errors: { ok: false, error: { code, message } } on stderr.

const path = require("path");
const { execFileSync } = require("child_process");

const API = path.join(__dirname, "..", "..", "tagsy", "scripts", "tagsy_api.js");
const CLIENT = path.join(__dirname, "tagsy-chain-read.mjs");

function fail(code, errCode, message) {
  process.stderr.write(JSON.stringify({ ok: false, error: { code: errCode, message } }) + "\n");
  process.exit(code);
}

// Fetch the live contract IDs from GET /contract and export them for the
// client module. Falls back to the client's built-in testnet IDs on failure.
async function contractIds(netArgs) {
  try {
    const out = execFileSync("node", [API, "get", "contract", ...netArgs], { encoding: "utf8", timeout: 30000 });
    const body = JSON.parse(out);
    const d = body && body.data;
    if (d && d.contractId && d.recordContractId && d.registryContractId) {
      process.env.TAGSY_SPLIT = d.contractId;
      process.env.TAGSY_RECORD = d.recordContractId;
      process.env.TAGSY_REGISTRY = d.registryContractId;
      return { source: "api", ids: { split: d.contractId, record: d.recordContractId, registry: d.registryContractId } };
    }
  } catch (e) {}
  return { source: "client-defaults", ids: null };
}

const sym = (s) => ({ sym: String(s).toUpperCase().replace(/[^A-Z0-9]/g, "_") });
const pidSym = sym;
const addr = (g) => ({ addr: g });

async function main() {
  // Pull --net out of argv and forward it to the Tagsy API calls, so chain
  // reads resolve contract IDs from the same network the user picked.
  const argv = process.argv.slice(2);
  const netArgs = [];
  const filtered = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--net" && argv[i + 1] !== undefined) {
      netArgs.push("--net", argv[++i]);
    } else if (argv[i].startsWith("--net=")) {
      netArgs.push(argv[i]);
    } else {
      filtered.push(argv[i]);
    }
  }
  const [cmd, ...args] = filtered;
  const ids = await contractIds(netArgs);

  if (cmd === "ids") {
    const client = await import(CLIENT);
    console.log(JSON.stringify({ ok: true, data: { source: ids.source, contracts: client.CONTRACTS } }));
    return;
  }

  const client = await import(CLIENT);
  const { read } = client;

  const need = (v, what) => {
    if (v === undefined) fail(1, "validation_error", `Missing ${what}`);
    return v;
  };

  let result;
  switch (cmd) {
    case "call": {
      const which = need(args[0], "contract (split|record|registry)");
      const fn = need(args[1], "function name");
      let callArgs = [];
      if (args[2] !== undefined) {
        try { callArgs = JSON.parse(args[2]); } catch (e) {
          fail(1, "validation_error", "args must be a JSON array, e.g. '[{\"sym\":\"TGP-R5QN-EVZF\"},{\"sym\":\"COCONUT\"}]'");
        }
        if (!Array.isArray(callArgs)) fail(1, "validation_error", "args must be a JSON array");
      }
      result = await read(which, fn, callArgs);
      break;
    }
    case "owner":
      result = await read("split", "owner", [pidSym(need(args[0], "pid"))]);
      break;
    case "weight":
      result = await read("split", "weight", [pidSym(need(args[0], "pid")), sym(need(args[1], "resource"))]);
      break;
    case "confirms":
      result = await read("split", "confirms", [pidSym(need(args[0], "pid")), sym(need(args[1], "resource"))]);
      break;
    case "matured":
      result = await read("split", "matured", [sym(need(args[0], "resource"))]);
      break;
    case "record":
      result = await read("record", "record", [pidSym(need(args[0], "pid"))]);
      break;
    case "is-registered":
      result = await read("registry", "is_registered", [addr(need(args[0], "wallet"))]);
      break;
    case "market":
      result = await read("registry", "market", [addr(need(args[0], "wallet"))]);
      break;
    case "marketplace": {
      const slug = need(args[0], "marketplace slug");
      let body;
      try {
        const out = execFileSync("node", [API, "get", `marketplaces/${slug}/public`, ...netArgs], { encoding: "utf8", timeout: 30000 });
        body = JSON.parse(out);
      } catch (e) {
        fail(1, "api_error", `Could not fetch the public page for marketplace "${slug}"`);
      }
      const mp = body && body.data && body.data.marketplace;
      if (!mp) fail(1, "not_found", `No public marketplace page for slug "${slug}"`);
      const wallet = mp.registryWallet;
      const base = { slug: mp.slug, name: mp.name, registryWallet: wallet, apiOnChain: mp.onChain };
      if (!wallet) {
        result = { ...base, registeredOnChain: false, note: "No registryWallet: the marketplace is not registered on the registry contract." };
      } else {
        const registered = await read("registry", "is_registered", [addr(wallet)]);
        let market = null, marketError = null;
        try {
          market = await read("registry", "market", [addr(wallet)]);
        } catch (e) {
          marketError = e.message;
        }
        result = { ...base, isRegistered: registered, market, ...(marketError ? { marketError } : {}) };
      }
      break;
    }
    default:
      fail(1, "validation_error",
        `Unknown command "${cmd || ""}". Commands: ids, call, owner, weight, confirms, matured, record, is-registered, market, marketplace`);
  }

  // Amounts are bigints in stroops; serialize them as strings (1 pi = 1e7).
  const out = JSON.stringify(
    { ok: true, data: result, contractsSource: ids.source },
    (_, x) => (typeof x === "bigint" ? x.toString() : x)
  );
  console.log(out);
}

main().catch((e) => fail(1, "internal_error", e.message));
