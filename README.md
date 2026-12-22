# Tagsy Registry

A SoloHost package that installs the Tagsy Registry agent on Pi Desktop. It is
built on OpenClaw (the same base as SoloClaw) and ships two skills:

- `tagsy` answers questions from the Tagsy public API: producer standing,
  sale verification, buyer confirmations, resource maturity, marketplace
  registration, the weekly community report, and pairing-code onboarding
  handoffs for the three Tagsy doors (marketplace, producer, purchases).
- `tagsy-chain` verifies those answers against the three Tagsy contracts
  directly over public Soroban RPC, using Jay's read-only client.

Both skills are read-only: no keys, no wallets, no sign-in, no writes. Public
answers need nothing; for answers about your own standing, give the
assistant your Producer ID (`TGP-XXXX-XXXX`) once in the chat.

This folder is the repository root. It contains the files SoloHost needs
plus the skills they install:

- `docker-compose.yml` runs the app from the public image
  `ghcr.io/openclaw/openclaw:2026.11.5-browser`, with an nginx proxy sidecar.
- `config_options.yml` is the install form Pi Desktop shows.
- `skills/tagsy/` and `skills/tagsy-chain/` are the OpenClaw skills installed
  at startup.
- `docker-compose.dev.yml` is a local-only override for testing before the
  repo is public. It is not part of the package.

## How the skills get installed

On every start the gateway container installs `skills/tagsy` and
`skills/tagsy-chain` into the workspace skills directory
(`/home/node/.openclaw/workspace/skills`):

1. If `/opt/solotagsy-skills/<skill>/SKILL.md` exists (custom image or the dev
   override mount), it copies from there.
2. Otherwise it clones `TAGSY_SKILL_GIT_URL` (set by `fixed_values` in
   `config_options.yml` to this repo) and copies `skills/` out of it. If
   `TAGSY_SKILL_REF` is set, it checks out that git tag or commit instead of
   HEAD, so skill updates do not reach installed apps without a reinstall.
3. If a skill has a `package.json`, the startup runs `npm install` once and
   caches `node_modules` on the state volume (`@stellar/stellar-sdk` for
   `tagsy-chain`).
4. If neither works, the app still boots; only the skills are missing.

### Releasing skill updates

The default `TAGSY_SKILL_REF` is empty, so installs track `main` HEAD and
pick up skill changes on the next restart automatically. When anything
under `skills/` changes, commit it, create a git tag for the release (for
example `v1.0.7`), bump `metadata.version` in each changed `SKILL.md` to
match, and push both. Tags stay as named restore points and keep the
skill's reported version aligned with `agentSkill.version` in the Tagsy
API. Only bump the `TAGSY_SKILL_REF` default if you deliberately want new
installs pinned to a release.

## Install in Pi Desktop

1. Open SoloHost and start a new app.
2. Paste the full contents of `docker-compose.yml` into its field.
3. Paste the full contents of `config_options.yml` into its field.
4. Submit. Pi Desktop shows the install form next.

## Install form answers

- **Control UI access token**: your login to the assistant UI. Choose any
  value, save it, and paste the same token to sign in after install.
- **Model provider**: where the assistant gets its model (Anthropic, OpenAI,
  OpenRouter, Groq, Ollama on this machine, or a custom OpenAI-compatible
  endpoint).
- **Telegram bot token / user ID**: optional, same as SoloClaw.
- **Tagsy API base URL**: leave empty to use the built-in testnet API; the
  skills can also target mainnet per call with `--net mainnet`.
- **Tagsy skill version**: optional git tag or commit to pin the skills to.
  Leave empty for the latest.
- **Tagsy app URL**: the Tagsy app address used during onboarding (testnet
  Pi Browser URL by default).
- **Tagsy agent key**: advanced, optional. The shared agent key Tagsy
  issued for this app, prefilled so handoff onboarding works with no
  setup. Only change it if Tagsy issues a different key. A stored Pi
  sign-in token still takes priority per person.
- **Default answer language**: locale code for Tagsy answers (default `en`).

## Using the skills

No linking or sign-in is needed for public answers. For answers about your
own standing, give the assistant your Producer ID (`TGP-XXXX-XXXX`) once in
the chat. Then ask things like "is producer TGP-R5QN-EVZF real?", "did buyers
confirm it arrived?", "is sale <id> real?", "is this marketplace registered?",
or "check that against the chain".

For onboarding, ask things like "I want to register my marketplace" or
"I want a Producer ID". The assistant creates a handoff and gives you a
pairing code; you finish in the Tagsy app with Pi sign-in.

The API contract lives in `pi-next/contract/contract-tagsy-testnet-v6-updated/` (Jay's
OpenAPI spec, smoke test, and chain-read client). Older contract folders are
kept for reference only.

## Local development

```bash
cp .env.example .env   # or write .env with the fields from config_options.yml
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d
```

The dev override mounts `./skills` at `/opt/solotagsy-skills` so the skills
install without the git repo existing yet. The proxy serves the UI on
`http://127.0.0.1:19091`.

To validate the package files without installing:

```bash
python3 ../ref/solohost/skills/solohost-package/scripts/validate_api.py .
```
