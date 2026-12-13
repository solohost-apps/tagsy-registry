# Tagsy response vocabulary

The public API returns structured fields, not reason codes. The reason-code
layer is planned after the hackathon, so until then phrase statuses with
`scripts/render.js` using the snake_case form of the value the API returned.

| API value | Template code | Plain meaning |
| --- | --- | --- |
| `verified: true` on `verify/<pid>` | `verified` | Confirmed against the Pi ledger. |
| `verdict` on `sales/<id>/verify` | `sale_on_chain`, `sale_archived`, `sale_mismatch`, `sale_not_found` | The four sale verdicts: matches the ledger, matched via Tagsy's archive past RPC retention, record and chain disagree, or nowhere found. |
| Verdict "settled on a previous version" | `settled_on_previous_version` | The sale predates the current contract. It stays verifiable; new sales settle on the current contract. |
| Not found on RPC | `not_on_rpc` | Older than `network.ledgerRetentionWindow` from `get contract`. Check retention before calling anything unreal. |
| `maturity.stage` values | `stage_seedling`, `stage_sapling`, `stage_young_tree`, `stage_mature_tree` | Resource maturity stages. |
| `resource.status` values | `growing`, `matured` | Resource lifecycle state. |
| Sale weight pending buyer confirmation | `weight_pending` | Under v6, an unbound buyer's weight waits for their confirmation (1 to 30 days after the sale). |
| Handoff instruction | `handoff_scan` | The pairing-code instruction line; `{time}` is the local expiry clock time from `expiresAt` and `{code}` is the pairing code. |
| Expired or used handoff | `handoff_expired_hint` | Offer to create a fresh handoff. |
| Buyer confirmation system | `buyer_verified` | Say "buyer-verified and economically secured"; never "proven" or "the best". |
| Deployment | `testnet` | All public data is testnet until mainnet contracts launch. |

Fields to render exactly as returned, never inferred: `shareSource`
(`contract` or `verified-gross`; say "from the contract" only when it says
contract), `maturity.progress`, `maturity.note`, `maturity.source`,
`provenance` (`resales`, `resoldThrough`), and `placement` (`score`,
`weightShare`, `breadth`, `buyers`, `marketplaces`, `weeks`). Unmet maturity
thresholds render as unmet; never show a tick for "0 of 5".

Registered dates are two facts: the API listing date and the on-chain
registration date. Label which is which; never merge them.

Unknown values: `render.js` falls back to the code with underscores turned
into spaces. Say the raw value plainly and never invent an explanation.

Error strings the API returns today include "Unknown product identity"
(bad or unregistered PID), "Unknown resource" (bad resource key), and
"Unknown marketplace" (bad slug). Show them as they are. Handoff errors:
400 for an invalid door or prefill, 401 for a bad Pi token or agent key.

Source of truth: the Tagsy OpenAPI spec (`tagsy-openapi.yaml`) in the
contract pack `pi-next/contract/contract-tagsy-testnet-v6-updated/`.
