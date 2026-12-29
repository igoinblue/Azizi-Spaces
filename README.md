# Whiteboard

A shared online whiteboard built on [Excalidraw](https://github.com/excalidraw/excalidraw) (MIT license), made to cost as little as possible to host.

Excalidraw provides the canvas: shapes, arrows, pen, text, images, frames, libraries, undo and export. This project adds what its package leaves out: saved boards, live editing through a link, image storage, sticky notes, and a list of your boards. It runs on Cloudflare Workers, where each board sleeps when nobody is using it.

## Put it online

You need a free Cloudflare account and Node.js 22 or newer.

```
npm install
npx wrangler login
npm run deploy
```

The last command prints your address, such as `https://whiteboard.<your-subdomain>.workers.dev`. Change `name` in `wrangler.jsonc` first if you want a different one.

**Do this too:** without a key, anyone who finds the address can create boards on your account. Set one, and only people who enter it can create or delete boards. People with a board's link can still open and edit that board.

```
npx wrangler secret put CREATE_KEY
```

## Lots of images

Pictures are shrunk before upload: at most 1440 px on the long side, saved as WebP when that is smaller. In the test, a 1.8 MB PNG became 145 KB. SVGs and GIFs are not re-encoded.

At first, images are kept with their board, inside the 5 GB that is free. That is about 25,000 pictures at 200 KB each. For more, switch to Cloudflare R2, which is about ten times cheaper per GB. It asks for a payment method, even for its free 10 GB.

1. Turn on R2 in the Cloudflare dashboard.
2. Run `npx wrangler r2 bucket create whiteboard-files`.
3. In `wrangler.jsonc`, uncomment the `r2_buckets` line.
4. Run `npm run deploy`.

Images uploaded before the switch keep working. Images no longer on a board are removed after a day, the next time someone opens the board.

## What it costs

Prices checked 29 December 2026 on Cloudflare's [Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/), [Workers](https://developers.cloudflare.com/workers/platform/pricing/) and [R2](https://developers.cloudflare.com/r2/pricing/) pages. These are estimates from the message rates in the code, not a measured bill.

| Use | Monthly cost |
| --- | --- |
| Team of 10, five of them on one board 4 hours every day | $0 (about 14% of the free daily allowance) |
| 60 people across 20 boards, 6 hours every workday | about $16 (paid plan: $5 minimum, plus use) |
| 100 GB of images in R2, about 500,000 pictures | about $1.70 more |

The assumptions: a board counts as awake for the whole session, and each person is moving their mouse 30% of the time, which sends 12.5 updates a second.

Free plan limits, per day: about 28 hours of awake board time added up across all boards, 100,000 requests (20 live updates count as one), and 100,000 saved changes. When a daily limit runs out, boards stop working until 00:00 UTC. You are not charged.

## Work on it

```
npm run dev     # http://localhost:8787
npm test        # real browsers on one board; needs `npm run dev` running
                # and, the first time, `npx playwright install chromium`
```

| File | What is in it |
| --- | --- |
| `client/board.jsx` | The board page: Excalidraw plus our menu, notes and Share |
| `client/sync.js` | Live editing, saving, offline changes, image upload |
| `client/home.js` | The list of boards |
| `src/worker.js` | The server |
| `src/rules.js` | What a board accepts, and which change wins |

To update Excalidraw, raise its version in `package.json` and run the tests.

## Not in this version

Accounts, view-only links, comments, voting, templates and version history. Limits per board: 50 people, 20,000 items, 5,000 images.

Excalidraw is under the MIT license, copyright Excalidraw. The Figtree typeface is under the SIL Open Font License (`client/public/figtree-LICENSE.txt`).
