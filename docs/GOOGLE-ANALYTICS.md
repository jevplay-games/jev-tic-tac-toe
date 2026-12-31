# Google Analytics

The live site counts visits and games with Google Analytics 4, loaded through Google Tag Manager. This is separate from the match analytics in [ANALYTICS.md](ANALYTICS.md), which stay in this application.

| | |
|---|---|
| Container | `GTM-PK3C7KPB`, shared by jevplay.games and its games. The only place it is set here is `CONTAINER_ID` in `public/site-tags.js` |
| GA4 stream | `G-19T2RGVVGZ`, set in the container |
| Runs on | `tic-tac-toe.jevplay.games` only. Localhost, other hostnames and the Discord Activity (`frame_id` in the address) load nothing. When the site moves, change the hostname in `site-tags.js` and in the container |
| Host policy | `server/worker.js` adds the Google hosts to the Content-Security-Policy of pages, except pages opened with `frame_id` and API answers. `public/_headers` covers static files and does not need them |

## Privacy

- Consent defaults are set before the container loads. Advertising signals are denied everywhere. `analytics_storage` is denied in the 27 EU states, Iceland, Liechtenstein, Norway, the UK and Switzerland, and granted elsewhere. There is no consent banner.
- The page address is reported as origin, path and `utm_*` parameters. Launch links carry a one-time code, so nothing else is kept. The referrer is reduced to its origin, or to origin and path when it is this site.
- Never send names, Discord or community IDs, match or session IDs, moves, prompts or tokens. Push events only through `public/track.js`.
- There is no `<noscript>` frame: the game needs JavaScript, and the frame would skip the hostname, Discord and address rules.

## Events

Every push sets every parameter key, `undefined` where unused, because data layer values persist between pushes. `game_name` is always `tic-tac-toe`, the first label of the hostname.

| Event | When | Parameters |
|---|---|---|
| `page_view` | Page load, sent once by the Google tag | |
| `game_start` | The player's first move is confirmed. Opening the page starts a match by itself, so that is not counted | `game_name`, `opponent`, `difficulty`, `ranked` |
| `game_finish` | The match ends after the player has moved | the same and `result` |
| `login` | Discord sign-in completed after the player pressed Sign in with Discord in this tab | `game_name`, `method` = `Discord` |
| `select_content` | The player opens Reports, another report tab or a match log | `game_name`, `content_type` = `report`, `content_id` = `record`, `community`, `matches`, `decisions` or `log` |
| `export_data` | A file is handed to the browser | `game_name`, `export_format` = `json` or `csv` |

`opponent` is `jev`, or `local` for browser practice and for a server without a Jev key. A Jev match in which a fallback move was used stays `jev`. `difficulty` is `easy`, `normal`, `hard` or `jev`. `ranked` is a boolean: whether the match was started as ranked. `result` is `win`, `loss`, `draw`, `resigned`, `expired` or `no_contest` (a void match), from the player's side.

A match is only a baseline when a page first sees it, so a reload repeats neither event. A match resumed after a reload reports its finish only. The browser notes the last match it reported (`jev-counted` in local storage, never sent), so a second tab does not repeat it. Not counted: a match left or resigned before the first move, and one that ended while no page was watching.

`tests/site-tags.test.js` covers the loader, the policy and the events without contacting Google.

## Live Worker and rollback

The live Worker is `jev-tic-tac-toe`, on the custom domain `tic-tac-toe.jevplay.games`. The committed `wrangler.jsonc` describes the planned rename: its Worker `jev-tic-tac-typed` and domain `tic-tac-typed.jevplay.games` do not exist yet, so do not deploy it unchanged. Use an uncommitted config with the live name, domain, variables and bindings.

The version before Google Analytics is `e49fa95d-16cd-4139-9ba1-7a7f7279c7c6` (built from `c0c9ab0`). To go back:

```sh
npx wrangler rollback e49fa95d-16cd-4139-9ba1-7a7f7279c7c6 --name jev-tic-tac-toe
```

To stop only the analytics, remove the `site-tags.js` line from `public/index.html` and deploy.

`scripts/build-manifest.js` was not run for this change, so `server/build-info.js` and `reports/build-manifest.json` still describe `c0c9ab0`. The source revision is part of every ranked configuration: a new one starts the leaderboards empty, and this change touches no rule, policy or Jev request.
