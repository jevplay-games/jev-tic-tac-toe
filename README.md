<!-- showcase:banner:start -->
<p align="center">
  <img src="docs/images/banner.png" alt="jev-tic-tac-toe by jevplay.games" width="100%">
</p>
<!-- showcase:banner:end -->

<!-- showcase:nav:start -->
**jevplay.games** · [All repositories](https://github.com/jevplay-games) · [Docs](docs/) · [Contributing](https://github.com/jevplay-games/.github/blob/main/CONTRIBUTING.md) · [Security](https://github.com/jevplay-games/.github/blob/main/SECURITY.md)
<!-- showcase:nav:end -->

<p align="center"><img src="assets/banner.png" alt="Pink pixel-window banner reading Tic-Tac-Typed, with a 3x3 board window where ink Xs win the top row under a magenta line, a Jev choice window listing move probabilities, and the boxy robot Jev beside them." width="100%"></p>

<div align="center">

# Tic-Tac-Typed

**Three in a row against Jev, where every Jev move is a typed answer to a typed question, and every move is on the record.**

![Play: tic-tac-typed.jevplay.games](https://img.shields.io/badge/Play-tic--tac--typed.jevplay.games-F386A1?style=flat-square&labelColor=1E1E1E)
![Status: live, in Discord](https://img.shields.io/badge/Status-live%2C%20in%20Discord-E551BA?style=flat-square&labelColor=1E1E1E)
![Node: 22.16+](https://img.shields.io/badge/Node-22.16%2B-F386A1?style=flat-square&labelColor=1E1E1E)
![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-F386A1?style=flat-square&labelColor=1E1E1E)
![License: MIT](https://img.shields.io/badge/License-MIT-DEDEDE?style=flat-square&labelColor=1E1E1E)

[About](#about) · [Play](#play) · [How to Play](#how-to-play) · [Run Locally](#run-locally) · [Credits and Disclaimer](#credits-and-disclaimer) · [License](#license)

</div>

---

## About

Tic-Tac-Typed is the classic three-in-a-row game, played on one page against Jev. Every Jev move answers a typed question about the board, which is where the name comes from. The game is part of [jevplay.games](https://jevplay.games). It runs in a browser and can also be played inside Discord as an Activity.

The server owns each match. It applies the human move, sends a structured request to Jev, records the response, and verifies the whole match by replaying it from an empty board before the result counts. The browser renders the game and the evidence. It never holds provider keys.

```mermaid
flowchart LR
  Player([Player in browser or Discord Activity]) --> Page[Single-page UI<br>public/]
  Discord([Discord /play tic-tac-typed]) -->|signed interaction| Worker
  Page -->|cookie or bearer session, CSRF| Worker[Worker backend<br>server/]
  Worker --> Rules[Pure rules and policy<br>public/game/]
  Worker -->|typed Choice questions| Jev([Jev via TypeSafe API])
  Worker --> D1[(D1 / SQLite<br>match documents)]
  D1 --> Verify[Replay and hash-chain verification]
  Verify --> Board[Leaderboards and analytics]
  classDef ink fill:#1E1E1E,color:#FEFEFE,stroke:#1E1E1E
  classDef pink fill:#F386A1,color:#1E1E1E,stroke:#1E1E1E
  class Player,Discord,Jev ink
  class Page,Worker,Rules,D1,Verify,Board pink
  linkStyle default stroke:#E551BA
```

The code includes four Jev profiles. They vary the facts and questions sent to the model, not the game rules. Normal play uses the move selected by Jev, without silently correcting it with minimax. Exact minimax is used for evaluation and as the visibly labeled fallback. The intended strength ordering is unverified until live benchmarks are run. Model confidence is not an independently calibrated game-winning probability.

Without credentials, the game uses a clearly labeled perfect-play fallback. This is not Jev, is not a fabricated model response, and never creates official Jev leaderboard results. Browser-only practice is also available after the page assets load if the API cannot be reached. There is no service worker, so uncached assets are not promised offline.

The tests mock TypeSafe and Discord. The packaged exhaustive audit measures the rules space; it is not a live Jev benchmark. No live strength claim is made.

### What is implemented

- Responsive single-page game, all four profiles, human X/O selection, keyboard controls, rules/privacy dialogs, and structured decision evidence.
- Immutable rules, legal-action generation, exact reference evaluator, postgame replay controls, request/response inspection, and JSON/CSV exports.
- Authoritative match creation and actions, optimistic revision checks, decision leases, idempotency receipts, crash-safe request preparation, expiry, resumption, and replay verification.
- Discord OAuth state validation, session rotation, CSRF protection, Ed25519 interaction verification, personal launch grants, and scoped leaderboards.
- Account/session analytics, source separation, profile/model/mark cohorts, per-ply quality, move-frequency maps, latency distributions, tactical opportunities, outcome calibration, token/billing coverage, and anonymous operational counters.
- Offline exhaustive audit, complete state/edge corpus, independent bitboard reference tests, seeded baseline benchmarks, resumable live benchmark tooling, and frozen-policy adversarial evaluation.

## Play

**[Play Tic-Tac-Typed](https://jevplay.games)**. It is also available inside Discord. See [Discord Activity setup](docs/ACTIVITY.md) and [deployment instructions](docs/DEPLOYMENT.md) for application configuration, the callback URL, `/play tic-tac-typed`, and Cloudflare deployment. The legacy `/play tic-tac-toe` command is still accepted for one release after the rename. Credentials are set in configuration, not in the game logic.

The evidence described below is readable in the **Reports** view, beside Play: your record, community results, a match and decision explorer, a turn-by-turn Jev log, and a Jagged evidence file for a decision you think was poor. See [Reports](docs/REPORTS.md).

Ranked matches require a signed-in account and an actually configured Jev service. Guest matches are never converted retroactively into ranked games. A server-side fallback or recovery audit gap permanently removes a match from official rankings. Discord sign-in requires your own Discord application. Without credentials, the labeled fallback remains available.

The Discord launch flow uses `identify` only for sign-in and `applications.commands` for guild installation. A signed interaction issues a five-minute, single-use, user-bound launch code. The code grants fifteen minutes of verified guild/channel context. No persistent Gateway process or runtime bot token is required by this implementation. The launch proves participation at launch, not ongoing guild membership. Community leaderboard access needs a currently valid grant.

## How to Play

Choose X or O and make legal moves on the board. Jev responds according to the selected profile. The game provides keyboard controls, rules and privacy dialogs, and structured decision evidence. Postgame controls replay moves and inspect requests and responses. Match results and exports can be examined as JSON or CSV.

The four profiles use these model inputs and selections:

| Profile | Model inputs and selection |
|---|---|
| Easy | Board and every legal action; one move Choice |
| Normal | Immediate win and threat facts; one move Choice |
| Hard | Fork facts and bounded human-reply summaries; one move Choice |
| Jev | Hard inputs plus a win/draw/loss Choice per candidate; ranks candidates by predicted win probability minus loss probability |

Each accepted move records its legal alternatives, exact before/after value, optimal set, minimax regret, immediate-win and block opportunities, fork features, source, and timestamps. A Jev decision also retains the structured request, allowlisted response, model ID, probabilities, confidence, input hash, retry attempts, latency, and reported token usage.

A per-match SHA-256-linked event sequence connects the manifest, prepared requests, results, accepted actions, completion, and verification. Exports can be replayed and checked without contacting Jev or Discord. Hash links are not signatures: anyone who can rewrite an export can recalculate the chain. A trusted head hash or original export is needed for tamper comparison. Only private server match records, not imported files, establish leaderboard eligibility.

The dashboard uses at most the latest **500 closed matches**, reports truncation, and separates observation sources. “Export all my matches” follows history pagination without a 500-match cap. Browser-only practice is labeled untrusted and excluded from server account analytics. The [analytics dictionary](docs/ANALYTICS.md) documents metrics, denominators, limits, and export formats. [Google Analytics](docs/GOOGLE-ANALYTICS.md) lists what the live site sends to Google. [Verified release results](docs/VERIFIED-RESULTS.md) include the offline baselines.

The exhaustive audit reports these rules-space counts:

| Reference measurement | Count |
|---|---:|
| All raw 3-state cell assignments | 19,683 |
| Reachable boards | 5,478 |
| Nonterminal reachable boards | 4,520 |
| Rotation/reflection classes | 765 |
| Legal state-transition edges | 16,167 |
| Complete legal games, stopping at the first terminal result | 255,168 |

These counts describe the rules, not Jev's measured strength. The test suite cross-checks the evaluator with an independent bitboard implementation on every reachable board and legal edge. Offline baseline results are not live Jev results.

Hash-chain verification does not prove provider authenticity. Server ownership prevents trivial score or AI forgery, but cannot establish that a human did not use an external solver, that bots did not control a browser, or that players did not collude. Do not use the leaderboard for cash-prize competitions. A launch grant does not continuously check guild membership. Rate limits guard resources; they are not invoice reconciliation, and a failed provider request may still incur charges without a usage response.

## Run Locally

Requires **Node 22.16.0 or newer**. The package was tested on Node 22.16.0; that version emits an experimental warning for its built-in SQLite module. Local gameplay has no `npm install` step. The native local server needs no browser or server runtime packages: it uses Node's built-in HTTP, Fetch, Web Crypto, and SQLite APIs.

The examples use the package folder name, `jev-tic-tac-typed`. If you cloned the repository, use `jev-tic-tac-toe` instead.

```powershell
# Windows PowerShell, after extracting the ZIP:
cd jev-tic-tac-typed
Copy-Item .env.example .env
npm start
```

```sh
# macOS / Linux:
cd jev-tic-tac-typed
cp .env.example .env
npm start
```

Open **http://localhost:8787**. The server listens on loopback by default and stores SQLite data in `.data/game.sqlite`. Set `DATABASE_PATH` to use another file. `PUBLIC_ORIGIN` must match the browser origin, including the port. If changing the port, set both `PORT` and `PUBLIC_ORIGIN`. The development cookie is intentionally non-Secure on loopback HTTP. Do not expose this development server publicly; production assumes HTTPS. Restart after changing environment variables or backend modules; there is no hot reload. Stop the process before copying the SQLite file, or use SQLite's backup mechanism because the WAL file may contain uncheckpointed data.

Without credentials, the game works against the labeled perfect-play fallback, and browser-only practice is available as described under [About](#about).

To enable actual Jev, set these values in `.env` and restart:

```dotenv
TYPESAFE_API_KEY=your-private-key
PINNED_JEV_MODEL=jev-1.13.0
```

The key stays server-side. The adapter calls `POST https://api.typesafe.ai/v1/systemone` with the documented `model`, `state`, and `questions` shape. An empty key means labeled fallback only.

The [deployment guide](docs/DEPLOYMENT.md) documents Discord setup, OAuth callbacks, Cloudflare Worker + Static Assets + D1 deployment, GoDaddy Node hosting, runtime configuration, and staging checks. Cloudflare tooling is deployment-only and is not installed by `npm start`. No secrets are included here. `wrangler.jsonc` and `.env.example` contain this project's deployment identifiers: the D1 binding, the custom-domain routes, and the GoDaddy app ID. Replace them with your own before you deploy. The packaged source has not been deployed to a Cloudflare account.

Run local checks and audits with:

```sh
npm test
npm run check
npm run audit
```

Verify a completed single-match or all-matches export with:

```sh
npm run verify-export -- path/to/export.json
```

Testing and verification details are in [docs/TESTING.md](docs/TESTING.md). Browser checks use in-memory assets and a bridge to the native HTTP/SQLite API; normal navigation, cookie isolation, and browser-enforced CSP/origin behavior were not exercised through that bridge. Tests use controlled provider and identity responses and local SQLite; they do not establish behavior of actual provider credentials, Discord application settings, or a deployed D1 account.

### Benchmarks

Offline benchmark examples, independently of the UI:

```sh
# Every nonterminal position, offline exact baseline:
node bench/run.js --mode positions --source minimax --limit 4520 --out bench-runs/minimax

# Scripted baselines:
node bench/run.js --mode positions --source tactical --limit 4520 --out bench-runs/tactical
node bench/run.js --mode positions --source random --limit 4520 --seed 20260922 --out bench-runs/random

# Alternating X/O, no external calls:
node bench/run.js --mode games --source minimax --opponent random --limit 200 --out bench-runs/games

# LIVE Jev: explicitly authorized, bounded, paid API calls.
# Set TYPESAFE_API_KEY in the shell, or use Node's --env-file-if-exists=.env option.
node --env-file-if-exists=.env bench/run.js --source jev --mode positions --profile jev --limit 100 --max-calls 100 --confirm-live --out bench-runs/live-pilot

# Same arguments and source revision, plus --resume:
node --env-file-if-exists=.env bench/run.js --source jev --mode positions --profile jev --limit 100 --max-calls 100 --confirm-live --out bench-runs/live-pilot --resume

# Worst-case opponent against a complete, recorded, frozen repeat-0 policy:
node bench/exploitability.js bench-runs/minimax X
```

For a complete live position evaluation, use `--limit 4520` with a deliberately chosen call budget. At most two transport attempts are made per model decision; positions with one legal action need no API call. `--repeats`, `--seed`, and `--split development|validation|test|all` support replication and symmetry-grouped splits. Do not tune on the held-out test partition and then claim independent performance there. Uncommitted live requests prevent automatic resume; the harness will not silently resample potentially completed inference. Keep the interrupted run and use a new output directory. Offline baselines and fallback results have distinct source labels.

### Repository layout

The layout is:

```text
public/                 single-page UI, pure rules, policy, oracle and analysis
server/                 portable Worker-style backend, auth, Jev, reports
local/                  Node HTTP + built-in SQLite / D1-compatible adapter
migrations/             database schema
bench/                  corpus audit, benchmark runner, frozen policy evaluation
scripts/                export verification, source manifest, Discord command setup
tests/                  exhaustive rules, API/security, adapter, analytics, browser
reports/                generated audits, baseline runs, tests and screenshots
docs/                   architecture, analytics, API, deployment and sources
assets/                 README banner, GitHub social preview and their HTML sources (assets/src/)
wrangler.jsonc          Cloudflare deployment configuration
```

Local data is not included in the ZIP. Secrets, databases, dependency directories, and private browser sessions are excluded from the package.

## Credits and Disclaimer

**October 2026 — renamed to Tic-Tac-Typed.** The game moved from Tic-Tac-Toe on JEV Arcade to Tic-Tac-Typed on jevplay.games. Until the 301 cutover, both `tic-tac-typed.jevplay.games` and `tic-tac-toe.jevplay.games` are served, and both `/play tic-tac-typed` and `/play tic-tac-toe` work. New matches record `gameId: "tic-tac-typed"`; older matches keep `tic-tac-toe` and still verify. The Jev request is unchanged, so model input and request hashes are comparable across the rename. The UI moved to the shared pink/ink pixel-window theme. See [hostname notes](docs/DEPLOYMENT.md#hostnames-tic-tac-typed-and-the-legacy-tic-tac-toe).

No live TypeSafe quality claim, real Discord login, or production Cloudflare deployment was made during packaging. Actual credentials and a target account are required for those external smoke tests. Source and contract tests are not a substitute for that staging check. The server verifies the game and opponent, but cannot establish that a human avoided an external solver. Do not advertise the leaderboard as cheat-proof or use it for cash-prize competitions. See [security boundaries](docs/SECURITY.md).

This application has no runtime dependencies. It redistributes vendored assets under their own licenses; see [third-party notices](THIRD_PARTY_NOTICES.md). Inter and VT323 are under the SIL Open Font License 1.1; their license texts are `public/brand/OFL.txt` and `public/brand/OFL-VT323.txt`. The Discord Embedded App SDK 2.5.0 bundle is under MIT and is loaded only when Discord launches the game as an Activity (`docs/ACTIVITY.md`).

Issues and pull requests are welcome. Before opening a pull request, run `npm test` and `npm run check`. Regenerate generated files with `node scripts/build-manifest.js`, which rewrites `server/build-info.js` and `reports/build-manifest.json`. `SHA256SUMS` lists every tracked file except itself, sorted by path:

```sh
node scripts/build-manifest.js
git ls-files | grep -vx SHA256SUMS | LC_ALL=C sort | xargs shasum -a 256 > SHA256SUMS
shasum -a 256 -c SHA256SUMS
```

Keep `public/game/` free of DOM and I/O. Do not change these stored identifiers without a version bump:

- the rules version `ttt/1`
- the Jev request's `state.game: "tic-tac-toe"`
- the match format

Matches recorded before the rename have `gameId: "tic-tac-toe"` and must continue to verify (see [game identifiers after the rename](docs/ARCHITECTURE.md#game-identifiers-after-the-rename)). The pink, ink, and pixel-window styling is a nod to [TypeSafe](https://typesafe.ai); this is not an official TypeSafe AI publication. Jev, System One, and TypeSafe are their respective owners' names. The game is stewarded by CompleteTech LLC.

## License

Licensed under the [MIT License](LICENSE).

<!-- showcase:credit:start -->
<!-- generated-by: github-showcase-skill v=1.0.0 std=ct-std-v1 -->
<p align="center"><sub>README styled with <a href="https://github.com/CompleteTech-Skills/github-showcase-skill">github-showcase-skill</a> by CompleteTech LLC · <a href="https://github.com/CompleteTech-Skills/github-showcase-skill#quick-start">Get the skill</a></sub></p>
<!-- showcase:credit:end -->

<!-- showcase:footer:start -->
<p align="center">
  <a href="https://www.complete.tech">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/CompleteTech-Skills/github-showcase-skill/main/assets/brand/logo-dark.png">
      <img src="https://raw.githubusercontent.com/CompleteTech-Skills/github-showcase-skill/main/assets/brand/logo.png" alt="CompleteTech LLC" width="200">
    </picture>
  </a>
  <br>
  Built by <a href="https://www.complete.tech">CompleteTech LLC</a> · Innovation at Every Integration
</p>
<!-- showcase:footer:end -->
