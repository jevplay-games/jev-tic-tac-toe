# Reports

Play and Reports are two views of one page. Opening Reports hides the board and its number keys; returning to Play shows the same game, move for move. `#reports` in the address opens Reports directly. Nothing in Reports starts a match, calls Jev or sends a file or its contents anywhere. On the live site Google Analytics counts which tabs are opened and which file types are saved ([event plan](GOOGLE-ANALYTICS.md)).

| Tab | Holds | Who can read it |
| --- | --- | --- |
| My record | Results, trend, Jev quality, confidence bands, timing, errors, placement map, calibration, builds | The account or guest session that played |
| Community | Ranked results for the world, a server or a channel: totals, trend, profile and side, players, leaderboard | World: everyone. Server and channel: signed-in players with a fresh verified Discord launch, for that place only |
| Matches | Own matches with filters and paging | As My record |
| Jev decisions | One row per computer move in own finished matches, filtered by quality, confidence, source and more | As My record |
| Jev log | Every turn of one match | As My record |

## What one player can see of another

Only what the leaderboard already publishes: public player ID, display name, and win, draw, loss and forfeit counts of verified ranked matches, here also split by profile, side, build and period. Casual and guest matches, match IDs, moves, thinking time and Jev records are never included. A restricted account disappears. A player with no ranked match in the chosen scope answers `404 player_not_in_scope`, the same as one who does not exist.

Jev's own play in a community is pooled, and is withheld until at least three players have ranked matches for the chosen filters. The threshold limits what a pool says about one person; it is not a formal privacy guarantee.

## Reading the figures

- Every rate shows its count. Under 20 observations it is marked as a small sample.
- Jev's figures cover moves with source `jev` only. Forced and fallback moves are counted separately.
- A build is one configuration hash. Community results open on the current build and say how many ranked matches older builds hold. Mixed builds are labeled.
- Trends use UTC days for periods up to 30 days, and otherwise weeks starting on Monday.
- Own reports and pooled Jev figures read the newest 500 matching finished matches. Filters are applied before that limit. Community result counts have no such limit.

## The Jev log

For each turn: the position, legal moves in the order sent, facts sent with each, question text and options, the answer with probabilities and confidence, the move the answer led to and the move played, every request with HTTP status, time and result, retries, tokens, model, policy and build, the exact result of every legal move, the match result, and a list of what this record lacks.

Not stored, so shown as missing: model reasoning (the model returns none), the body of a rejected response, and exact scores of a match still in progress, which stay hidden until it ends.

## Jagged evidence

A player can flag a finished match's move only when Jev decided it. They choose a better legal move, say why, review the exact file and download it. Flags live in the open page only and are gone after a reload. Editing the note requires a new review.

The file (`jevplay.jagged/1`, label `Jagged`) is built field by field in `public/game/jevlog.js`. Question text and candidates are rebuilt from the board by the game's own policy and compared with the stored request; if they differ, they are left out and listed under `missing`. It holds no player, session, match, server or channel identifier, no display name, no time of day, no headers and no raw response. Known account details, addresses, handles, long numbers and token-like text are removed from the note. A name the page does not know can still slip through, so the page asks the player to read the file first.

`docs/samples/jagged-sample.json` is a sample made from a fixture match, with `"sample": true`. It is not a real Jev decision.
