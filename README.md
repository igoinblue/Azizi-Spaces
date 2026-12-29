# Azizi Spaces

A shared online whiteboard built on [Excalidraw](https://github.com/excalidraw/excalidraw) (MIT license), made to cost as little as possible to host.

Excalidraw provides the canvas: shapes, arrows, pen, text, images, frames, libraries, undo and export. This project adds what its package leaves out: accounts, teams, saved boards, sharing, live editing, image storage and sticky notes. It runs on Cloudflare Workers, where each board sleeps when nobody is using it.

## Put it online

You need a free Cloudflare account and Node.js 22 or newer.

```
npm install
npx wrangler login
npm run deploy
```

The last command prints your address, such as `https://azizi-spaces.<your-subdomain>.workers.dev`. That name is `name` in `wrangler.jsonc`. Settle it before the first deploy: changing it later makes a new, empty site.

**Open that address right away and create your account.** The first account runs the site. After that, new people need an invite link from a team admin. To let anyone sign up, set `SIGNUP` to `open` in `wrangler.jsonc` and deploy again.

## Name, logo and colors

The name and colors are in `client/brand.js`. The logo and tab icon are `client/public/logo.svg`. Change them and deploy again.

## Teams and sharing

| Who | What they can do |
| --- | --- |
| Team admin | Invite and remove people, change roles, rename or delete the team |
| Team member | Create boards, and open boards shared with the team |
| Board owner | Choose who can open the board, move it to another team, delete it |
| Guest with a link | View or edit one board without an account, if its owner allows that |

A new board can be edited by its team. A private board is hidden from everyone else, team admins included. When someone leaves or is removed, an admin takes over their boards, private ones too. Deleted boards stay in the trash for 30 days.

The server checks access on every live connection and image, and a change takes effect at once for people who have the board open.

Boards made with the earlier version, before accounts, keep working for anyone with the link. Someone signed in can add one to a team from Share, and its owner can then turn the link off.

## Sign-in

Email and password work with no setup. The site sends no email, so it does not check that an address belongs to the person who typed it. If someone forgets their password, the person who runs the site makes a one-time reset link under Your account.

To add a "Continue with Google" button, which is free:

1. In the [Google Cloud console](https://console.cloud.google.com/auth/clients), create an OAuth client of type Web application.
2. Add `https://<your address>/api/google/callback` as an authorized redirect URI.
3. Run `npx wrangler secret put GOOGLE_CLIENT_ID` and `npx wrangler secret put GOOGLE_CLIENT_SECRET`, and paste each value.

This was tested against a stand-in for Google's server, not Google itself.

## Lots of images

Pictures are shrunk before upload: at most 1440 px on the long side, saved as WebP when that is smaller. In the test, a 1.8 MB PNG became 145 KB. SVGs and GIFs are not re-encoded.

At first, images are kept with their board, inside the 5 GB that is free. That is about 25,000 pictures at 200 KB each. For more, switch to Cloudflare R2, which is about ten times cheaper per GB. It asks for a payment method, even for its free 10 GB.

1. Turn on R2 in the Cloudflare dashboard.
2. Run `npx wrangler r2 bucket create azizi-spaces-files`.
3. In `wrangler.jsonc`, uncomment the `r2_buckets` line.
4. Run `npm run deploy`.

Images uploaded before the switch keep working. Images no longer on a board are removed after a day, the next time someone opens the board.

## What it costs

Prices checked 29 December 2026 on Cloudflare's [Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/), [Workers](https://developers.cloudflare.com/workers/platform/pricing/) and [R2](https://developers.cloudflare.com/r2/pricing/) pages. These are estimates from the message rates in the code, not a measured bill.

| Use | Monthly cost |
| --- | --- |
| Team of 10, five of them on one board 4 hours every day | $0 (about 15% of the free daily allowance) |
| 60 people across 20 boards, 6 hours every workday | about $16 (paid plan: $5 minimum, plus use) |
| 100 GB of images in R2, about 500,000 pictures | about $1.70 more |

The assumptions: a board counts as awake for the whole session, and each person is moving their mouse 30% of the time, which sends 12.5 updates a second.

Free plan limits, per day: about 28 hours of awake board time added up across all boards, 100,000 requests (20 live updates count as one), and 100,000 saved changes. When a daily limit runs out, boards stop working until 00:00 UTC. You are not charged.

## Work on it

```
npm run dev     # http://localhost:8787
npm test        # access rules, then real browsers on one board; the first time,
                # run `npx playwright install chromium`
```

| File | What is in it |
| --- | --- |
| `client/board.jsx` | The board page: Excalidraw plus our menu, notes and Share |
| `client/sync.js` | Live editing, saving, offline changes, image upload |
| `client/teams.jsx` | The team's boards and members |
| `client/share.jsx` | Who can open a board |
| `client/account.jsx` | Sign-in, invites, your account |
| `src/worker.js` | The front door, and each board's contents |
| `src/directory.js` | Accounts, teams and access rules |
| `src/google.js` | Sign in with Google |
| `src/rules.js` | What a board accepts, and which change wins |

To update Excalidraw, raise its version in `package.json` and run the tests.

## Not in this version

Comments, voting, templates, version history, board previews, and deleting your own account. Limits per board: 50 people, 20,000 items, 5,000 images.

Excalidraw is under the MIT license, copyright Excalidraw. The Figtree typeface is under the SIL Open Font License (`client/public/figtree-LICENSE.txt`).
