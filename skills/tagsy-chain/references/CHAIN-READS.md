# Reading Tagsy straight from the chain

`tagsy-chain-read.mjs` is a minimal, read-only client: it simulates a contract call on the Pi RPC and decodes the result. No keys, no signing, no Tagsy backend. It is the same method Tagsy's own backend uses, pulled out on its own.

Use it to **cross-check** what the Tagsy API says. When the two disagree, say so; the chain wins.

```
npm i @stellar/stellar-sdk@^17
node test-chain.mjs TGP-R5QN-EVZF <RESOURCE> [marketplace wallet]
```

Arguments: `pid("TGP-…")` and `sym("COCONUT")` become symbols (hyphens → underscores, upper case); `addr("G…")` a wallet; `str("…")` an order reference. Amounts come back as bigints in stroops: `pi()` converts (1 π = 10,000,000; TAGC uses the same 7 decimals).

## Split contract (`split`): settlement, pools, confirmations

| Read | Args | Returns | Answers |
|---|---|---|---|
| `owner` | pid | wallet or null | Is this PID registered on-chain? |
| `weight` | pid, resource | (current, at last update) | Pool weight from verified sales |
| `claimable` | pid, resource | stroops | What the producer can claim now |
| `confirms` | pid, resource | `{confirmed, not_received, not_as_listed, rating_sum, rated, buyers}` | Did buyers get it? (average rating = rating_sum / rated) |
| `order` | order ref (str) | `{gross, tagc, buyer, pid, resource, at, w_added, w_shift, pending}` or null | Is sale X real, and what did it earn? |
| `confirmation` | order ref (str) | the buyer's confirmation or null | Has this order been confirmed? |
| `tagc_of` | order ref (str) | stroops | TAGC issued for one sale |
| `pot` | resource | stroops | Pool balance |
| `volume` | resource | stroops | Lifetime verified gross |
| `stats` | resource | counts | Sales and producers in a resource |
| `matured` | resource | bool | Has the pool matured? |
| `external` | resource | (funded, cap) | Outside money vs its 0.7% cap |
| `resales` / `resold_through` | origin pid | u32 | How often / through how many resellers |
| `config` | — | settings | Pair cap, maturity thresholds, linked contracts |

## Record contract (`record`): contribution record (TAGC)

| Read | Args | Returns | Answers |
|---|---|---|---|
| `record` | pid | distributed, redeemed, sales, buyers, marketplaces, weeks… | A producer's standing |
| `held` | pid | stroops | TAGC held (distributed − redeemed) |
| `matured_in` | pid, resource | timestamp or null | Was this producer there at maturity? |
| `first_sale` | pid, resource | timestamp or null | When they started in a resource |

## Registry contract (`registry`): marketplaces

| Read | Args | Returns | Answers |
|---|---|---|---|
| `is_registered` | wallet | bool | Is this marketplace active right now (paid up, agreement accepted)? |
| `market` | wallet | name, category, via, sales, gross, producers, paid_through, active… | Marketplace profile, counted by the contract |
| `sub_fee_of` | wallet | stroops | Its subscription fee |
| `via_count` | symbol (e.g. `registry`) | u32 | How many marketplaces registered through a channel, e.g. Tagsy Registry |
| `totals` | — | counts | Registry-wide totals |
| `pool_balance` | — | stroops | Fee share held for pools |
| `config` | — | settings | Fees, period, grace |

Notes:
- Symbols are case-sensitive on-chain: always pass through `sym()` / `pid()`.
- Reads only. Writes (`sell`, `confirm`, `register`…) need Tagsy's registrar and a Pi payment or sign-in; an agent never calls them.
- RPC keeps about 7 days of transactions, but contract **state** (everything above) is always readable.
