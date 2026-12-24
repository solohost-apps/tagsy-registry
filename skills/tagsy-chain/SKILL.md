---
name: tagsy-chain
description: Verify Tagsy API answers by reading the Tagsy Soroban contracts directly over public RPC. Use when the user wants proof rather than a report, asks "is this really on the ledger", wants an independent check of a producer's standing, a sale, buyer confirmations, or a marketplace's registration, or when the tagsy skill's answer should be audited. Read-only simulated reads; no keys, no wallets, no sign-in, no writes ever.
metadata:
  version: "1.0.10"
  openclaw:
    requires:
      bins: [node]
---

# Tagsy chain

The `tagsy` skill answers from the Tagsy API. This skill answers from the contracts themselves, over the public Soroban RPC. Reads are simulated contract calls: free, no key, no account, no state change. The separation is the message: "Tagsy says X" is one claim; "the contract says X too" is an audit.

Keep the two sources visibly apart in the answer. When they disagree, say so plainly; the chain wins. Sales that predate the current contract will disagree with the API's archive-backed answers; the `note` and `source` fields explain why.

## Version check (once per session)

This skill is version **1.0.10**. It ships with the `tagsy` skill and follows the same check: on the first request of a session, read `agentSkill` from the Tagsy API (`node ../tagsy/scripts/tagsy_api.js get spec`). If this version is older than `agentSkill.version`, put one line before the answer: "A newer Tagsy skill (<version>) is out; you're on 1.0.10. <update>". Only once per session, and if the `tagsy` skill already showed it this session, don't repeat it. Reads keep working at any version: this skill never writes. If the API can't be reached, skip the check silently.

## Commands

All commands run from this skill's directory. Use `node`, not `python`.

- `node scripts/chain.js ids`: show which contract IDs are in use and where they came from (`api` means read live from `GET /contract`; `client-defaults` means the fallback).
- `node scripts/chain.js call <split|record|registry> <fn> ['[<args>]']`: call any read function. Args are a JSON array; use `{"sym":"TGP-R5QN-EVZF"}` for symbols (hyphens become underscores, upper case), `{"addr":"G..."}` for wallets, `{"str":"..."}` for strings.
- Convenience commands: `owner <pid>`, `weight <pid> <resource>`, `confirms <pid> <resource>`, `matured <resource>`, `record <pid>`, `is-registered <wallet>`, `market <wallet>`, `marketplace <slug>` (registry check that takes the `registryWallet` from the marketplace's public page, so no wallet hunting needed).

Contract IDs come from `GET /contract` at call time (`contractId` = split, `recordContractId` = record, `registryContractId` = registry). Never quote an ID from memory; run `ids` or `call` and cite what it used. The RPC and passphrase also come from `GET /contract` (`rpcUrl`, `network.passphrase`); today that is Pi Testnet. Tagsy's contracts exist on Pi Testnet only until Pi enables smart contracts on Mainnet: for a question about Tagsy on mainnet, say a ledger check isn't available there yet and answer from the `tagsy` skill instead. Don't read mainnet data against testnet contracts.

Amounts come back as bigints in stroops (1 π = 10,000,000; TAGC uses the same 7 decimals). Divide by 1e7 for pi. `references/CHAIN-READS.md` lists every read, its arguments, and the question it answers.

## What to check, and what a good answer says

| Question | Reads | Good answer |
|---|---|---|
| Producer's pool share | `split.weight(pid, resource)` → `[mine, total]` | `mine / total` ≈ the share the API reports |
| Resource matured / progress | `split.matured(resource)`, `split.stats(resource)`, `split.volume(resource)`, `split.config()` | Same thresholds and counts as `GET /contract` terms |
| Standing / TAGC issued | `record.record(pid)` → distributed, redeemed, sales, buyers, marketplaces, weeks | Same totals; breadth is only on-chain |
| Sale is real | `split.order(order_ref)` → `{gross, tagc, buyer, pid, resource, at, w_added, w_shift, pending}` | The raw order on-chain; `pending > 0` means weight waits for buyer confirmation |
| Did buyers get it | `split.confirms(pid, resource)` → `{confirmed, not_received, not_as_listed, rating_sum, rated, buyers}` | Counts per resource; buyers are never named |
| Marketplace active | `marketplace <slug>` (reads `registryWallet` from the public page, then `registry.is_registered` + `registry.market`), or those two reads directly with a wallet | Registered, paid through, agreement accepted |
| Agent-onboarded marketplaces | `registry.via_count(sym("REGISTRY"))` | How many registered through Tagsy Registry, a ledger fact |
| Maturity credential | `record.matured_in(pid, resource)` | A timestamp, or none |

## Rules

- Reads only. Never call a write function (`sell`, `confirm`, `register`, `renew`). Writes need Tagsy's registrar and a Pi payment or sign-in; an agent never calls them.
- Symbols are case-sensitive on-chain: always pass PIDs and resource keys through the helper commands or `{"sym": ...}` args, never raw strings.
- Cite both sides: "Tagsy reports X; the contract reads Y." If they match, say they agree. If they differ, show both values and say the chain wins. Only say they agree after running both reads in this conversation; never claim agreement from memory or from a single side.
- "Not on RPC" does not mean "not real" for transaction history (the RPC keeps about 7 days of transactions), but contract state — everything in the reads table — is always readable. Say which kind of miss it was.
- Never price TAGC or give financial advice. TAGC has no market value by design.
- This data is Tagsy testnet until mainnet contracts launch. Say so when it matters.

## Language

- Answer in the user's language. Numbers, contract IDs, PIDs, and resource keys are never translated.
- For templated statuses, prefer plain sentences; this skill has no locale files. `references/CHAIN-READS.md` is the field reference.

## Error handling

- `unknown contract`: the contract name must be `split`, `record`, or `registry`.
- Simulation errors from the RPC (`split.<fn>: ...`): the function may not exist on that contract, or an argument has the wrong shape. Check `references/CHAIN-READS.md` for the exact signature, and check `ids` to confirm which contract is live.
- `Cannot reach` / timeout: the Pi RPC is unreachable. Say so and suggest trying again later; do not retry in a loop.
- If `contractsSource` is `client-defaults`, the API was unreachable when the IDs were fetched. Say the IDs are the built-in testnet fallback, not live-read.

## Reference

- `references/CHAIN-READS.md`: every read, its arguments, return shape, and the question it answers. Copied from Jay's v6 pack; if a function there is missing on the live contract, trust the simulation error and `ids`.
- `scripts/tagsy-chain-read.mjs`: Jay's minimal read-only client (one dependency, `@stellar/stellar-sdk`). The app startup runs `npm install` in this skill directory when `package.json` exists.
- The `tagsy` skill (same package) covers the API side; use it first for the fast answer, then this skill to prove it.
