// tagsy-chain-read.mjs — read Tagsy's contracts straight from the Pi ledger.
//
// Read-only. No keys, no signing, no Tagsy backend. A read is a *simulated*
// contract call: the RPC runs the function and returns its result without
// submitting anything — no fee, no state change. The source account is only
// there because a transaction envelope needs one.
//
// One dependency:  npm i @stellar/stellar-sdk@^17
//
//   import { read, CONTRACTS } from "./tagsy-chain-read.mjs";
//   await read("split", "weight", [pid("TGP-R5QN-EVZF"), sym("COCONUT")]);

import { Contract, TransactionBuilder, Account, nativeToScVal, scValToNative, rpc } from "@stellar/stellar-sdk";

export const RPC_URL = process.env.TAGSY_RPC_URL || "https://rpc.testnet.minepi.com";
export const PASSPHRASE = process.env.TAGSY_NETWORK_PASSPHRASE || "Pi Testnet";

/** Testnet, deployed 13 Dec 2026. Always cross-check with GET /api/contract. */
export const CONTRACTS = {
  split: process.env.TAGSY_SPLIT || "CACGFDWSMHAHW7YRRMJ7PQU3VCEVJHPIJVXERIIV3ULZ7RKDDU5SCAMJ",
  record: process.env.TAGSY_RECORD || "CAHBHY35AVATO6VTVNY6TYAGGNOTCCN2DU5AY7PBCIDPB32DRBQ73BEK",
  registry: process.env.TAGSY_REGISTRY || "CDVZWAIW2YWOASAZFXQLWYBXA7B6MBDYWZW3HI7ZDBVIHLNBYSPPKUYQ",
};

// Any valid account id works as the simulation source; nothing is signed.
const SOURCE = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const server = new rpc.Server(RPC_URL, { allowHttp: RPC_URL.startsWith("http://") });

/** On-chain symbols use underscores: "TGP-R5QN-EVZF" → TGP_R5QN_EVZF. */
export const sym = (s) => ({ sym: String(s).toUpperCase().replace(/[^A-Z0-9]/g, "_") });
/** A Producer ID or resource key as the contract stores it. */
export const pid = sym;
/** A wallet (G…) as an Address argument. */
export const addr = (g) => ({ addr: g });
/** An order reference (string). */
export const str = (s) => ({ str: String(s) });

function toScVal(a) {
  if (a?.sym !== undefined) return nativeToScVal(a.sym, { type: "symbol" });
  if (a?.addr !== undefined) return nativeToScVal(a.addr, { type: "address" });
  if (a?.str !== undefined) return nativeToScVal(a.str, { type: "string" });
  return nativeToScVal(a);
}

/** Call a read-only function. `which` = "split" | "record" | "registry". Returns plain JS (bigints for amounts). */
export async function read(which, fn, args = []) {
  const id = CONTRACTS[which];
  if (!id) throw new Error(`unknown contract "${which}"`);
  const tx = new TransactionBuilder(new Account(SOURCE, "0"), { fee: "100", networkPassphrase: PASSPHRASE })
    .addOperation(new Contract(id).call(fn, ...args.map(toScVal)))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (sim.error) throw new Error(`${which}.${fn}: ${sim.error}`);
  return sim.result?.retval ? scValToNative(sim.result.retval) : null;
}

/** Amounts are in stroops (1 π = 10,000,000). TAGC uses the same 7 decimals. */
export const pi = (stroops) => Number(BigInt(stroops ?? 0)) / 1e7;

/** JSON.stringify that copes with bigints. */
export const json = (v) => JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x), 2);
