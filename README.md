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

To use your own domain, add it to the same Cloudflare account (one bought there already is), put it in the `routes` line in `wrangler.jsonc`, uncomment that line, and deploy. `example.com` and `boards.example.com` both work. If the domain already has a CNAME record under that exact name, delete it first. You can switch from the `workers.dev` address later and keep everything, as long as `name` stays the same, but links people already have stop working.

**Open that address right away and create your account.** The first account runs the site. After that, new people need an invite from a team admin or manager. To let anyone sign up, set `SIGNUP` to `open` in `wrangler.jsonc` and deploy again.

## Name, logo and colors

The name and colors are in `client/brand.js`. The logo's shapes are in `client/logo.js`, and the tab icon, phone icon and email picture are in `client/public`. Change them and deploy again. The photo beside the sign-in form is `client/sign-in.webp`. The logo and that photo are not free to reuse: put in your own if you copy this project.

## Teams and sharing

| Who | What they can do |
| --- | --- |
| Person who runs the site | Move boards to another team and delete them. Rename or delete any team, add teams, and make password reset links, all under Your account |
| Team admin | Add teams, invite and remove people, change roles, rename the team |
| Team manager | Everything a member can, plus add teams, invite people as members and remove members |
| Team member | Create boards, and open boards shared with the team |
| Board owner | Choose who can open the board |
| Guest with a link | View or edit one board without an account, if its owner allows that |

Whoever adds a team is its admin. Members cannot add teams, and only the person who runs the site can delete one. That person is also an admin of every team and cannot be removed or given another role, but other people's private boards stay hidden from them. If you set `SIGNUP` to `open`, each person who signs up without an invite gets a team of their own and is its admin.

### Colors

Under **Settings**, each person picks light, dark or the same as their device, and an accent color. It shows at once on that page, and **Save** keeps it with their account. People who have not chosen see light. The colors are in `client/space.css` and the list of choices is `LOOK` in `src/rules.js`. Boards have their own light and dark switch, and the sign-in pages are always dark.

### The list of boards

Anyone with an account who can edit a board can give it a photo, by clicking the box beside its name or in its ••• menu. The browser makes a small copy (240 × 160, about 10 KB) and only that is kept, in the accounts database. It can be seen by those who can open the board. The list can be sorted by last updated, last opened, name or date created, and each browser remembers the choice.

### One team as the organization

The person who runs the site can choose one team as the organization, under Members in that team, with **Make this the organization**. Before anything changes, it lists whose role would change and who is not in that team.

- It is first in the team list, in its own color.
- The role someone has there counts in every team they are in. Other teams show it but cannot change it. Managers can also rename those teams.
- Only its managers and admins can add teams. Adding a team does not raise anyone's role.
- Being in it does not open other teams: people see the teams they are added to. Its members can be added to a team without an invite.
- New people who are invited to any team join it too, as members.
- Someone who leaves it, or is removed, leaves every team.
- People who were in other teams but not in it keep those teams and roles until the person who runs the site adds them.

Each team's own roles are remembered, so **Stop using as the organization** brings them back.

A new board can be edited by its team. A private board is hidden from everyone else, team admins and managers included. When someone leaves or is removed, an admin takes over their boards, private ones too.

Only the person who runs the site can move a board to another team, delete it or take it out of the trash, whoever owns it. Its owner sees it in their trash. Deleted boards are erased after 30 days. If the owner is not in the team a board moves to, the person who moved it becomes its owner, after a question.

Other people's private boards stay hidden from the person who runs the site, so nobody can move or delete those until they are shared or change hands.

The server checks access on every live connection and image, and a change takes effect at once for people who have the board open.

Boards made with the earlier version, before accounts, keep working for anyone with the link. Someone signed in can add one to a team from Share, and its owner can then turn the link off.

## Tables, schedules and frames

**More tools** in the toolbar has two additions:

- **Table**: up to 40 rows and 12 columns. Choose which grid lines show and their color, and color any cells, rows or columns. Select a table and choose **Edit table** to change it, or double-click into a cell to type there. With a table selected, drag a line to size the column or row before it, or drag the right or bottom edge to stretch the whole table one way; the editor takes exact sizes.
- **Schedule**: a bar for each project from its start date to its end date, for up to 60 projects and ten years. Choose **Edit schedule** to change it, or double-click a bar, then drag it or its ends; the dates follow.

Select a frame by its edge or name to set its background color and corner radius.

Right-click something on a board, or press and hold it on a phone, and choose **Info** to see who made it and who changed it last. Boards record this when they save, from the account that sent the change, so nobody can write it themselves. Things made before version 0.21 have no maker on record. People who only have a view link and no account do not see it.

Stickers are small images, stored once per board however often they are used. The ready-made ones are drawn by `art/stickers.mjs`; people's own are kept with their accounts, up to 100 each.

On a board the mouse wheel zooms toward the pointer, and Shift with the wheel moves sideways. On a trackpad two fingers move the board and a pinch zooms. Browsers do not say which device scrolled, so `client/wheel.js` tells them apart by a wheel's even steps. A mouse with a very fine or free-spinning wheel may be taken for a trackpad; Ctrl and the wheel always zooms.

Tables and schedules are ordinary shapes in a group, so they sync, copy and export like anything else. Frame styling, the More tools menu and the wheel change Excalidraw's own code as the site is built (`spots` in `vite.config.js`). That is why its version is fixed in `package.json`: after an update, the build stops if any of those places has moved.

## Sign-in

Email and password work with no setup. Until you set up email (next section), the site does not check that an address belongs to the person who typed it, and people send team invite links themselves. If someone forgets their password, the person who runs the site makes a one-time reset link under Your account. That keeps working after email is set up.

To add a "Continue with Google" button, which is free:

1. In the [Google Cloud console](https://console.cloud.google.com/auth/clients), create an OAuth client of type Web application.
2. Add `https://<your address>/api/google/callback` as an authorized redirect URI.
3. Run `npx wrangler secret put GOOGLE_CLIENT_ID` and `npx wrangler secret put GOOGLE_CLIENT_SECRET`, and paste each value.

This was tested against a stand-in for Google's server, not Google itself.

## Email

With email set up, the site sends:

- **Confirmation at sign-up.** People enter their email first, and choose a name and password after opening the link. No account exists before that.
- **Forgot your password?** A link that works once, for 1 hour.
- **Team invites.** Up to 20 addresses at a time. Each works once, for 14 days.

You need a domain you own. A `workers.dev` address cannot send email. Prices checked 30 December 2026:

| Service | Cost | Notes |
| --- | --- | --- |
| [Resend](https://resend.com/pricing) | $0 for 3,000 a month, at most 100 a day. Then $20 a month for 50,000 | Works on Cloudflare's free plan |
| [Cloudflare](https://developers.cloudflare.com/email-service/platform/pricing/) | 3,000 a month included in the $5 paid plan. Then $0.35 per 1,000 | In beta. On the free plan it only reaches addresses you verified yourself |

Start with Resend. If you move to Cloudflare's paid plan for other reasons, Cloudflare is cheaper above 3,000 a month.

**Resend**

1. Create an account, add your domain, and add the DNS records it shows.
2. Create an API key that can only send.
3. Set `EMAIL_FROM` in `wrangler.jsonc`, for example to `hello@example.com`, using that domain.
4. Run `npx wrangler secret put RESEND_API_KEY` and paste the key when it asks. On Windows you can double-click `set-resend-key.cmd` instead.
5. Run `npm run deploy`.

**Cloudflare**: add your domain under Email Sending in the dashboard, set `EMAIL_FROM`, uncomment `send_email` in `wrangler.jsonc`, leave `RESEND_API_KEY` unset, and deploy.

Then open Your account and press **Send confirmation email**. If the settings are wrong, it shows what the email service answered. The same page tells the person who runs the site when emails stop going out.

People who already have an account keep it, and can confirm their address there. To slow down abuse, the site sends at most 5 emails an hour to one address, 20 an hour asked for from one network, 100 invites a day per person and 1,000 a day in all (`MAIL` in `src/directory.js`).

This was tested against a stand-in for Resend and Cloudflare's local simulator. No real email has been sent yet.

## Lots of images

Boards show a light copy of each photo: at most 1920 px on the long side, as WebP. In the test, an 11.7 MB photo became 224 KB. The browser makes it in the background when the photo is added. SVGs and small pictures (up to 300 KB and 1920 px) are left as they are. What a board shows can be up to 10 MB (`MAX_FILE` in `src/rules.js`).

The original, up to 50 MB (`MAX_ORIGINAL`), is sent after the light copy and is loaded only when someone presses **Download**. It is kept exactly as added, with any hidden details such as where it was taken, so only people who can edit the board can get it. Tools pop up over a selected image: download, crop, lock, duplicate and delete. Click a locked image to unlock it. Some images have no original: those added before version 0.10, pasted from another board, or added when the space was full. Download then saves the board's copy. Adding the same photo again gives it back its original.

Images are kept in Cloudflare R2, which asks for a payment method even for its free 10 GB (about 1,250 photos of 8 MB). To set it up:

1. Turn on R2 in the Cloudflare dashboard.
2. Run `npx wrangler r2 bucket create azizi-spaces-files`.
3. Run `npm run deploy`.

`ORIGINALS_GB` in `wrangler.jsonc` limits how much space originals may take over all boards, and so the bill. At 100 GB that is about 12,500 photos of 8 MB. After that, new photos keep only their light copy, and the person adding them is told.

To run without R2, remove the `r2_buckets` line and set `ORIGINALS_GB` to 3. Everything is then kept with the boards, inside the 5 GB that is free. **On the free plan, Cloudflare stops saving when that is full**, which is why originals may take only part of it.

Images uploaded before the switch keep working. Images no longer on a board are removed with their originals after a day, the next time someone opens the board.

## What it costs

Prices checked 29 December 2026 on Cloudflare's [Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/), [Workers](https://developers.cloudflare.com/workers/platform/pricing/) and [R2](https://developers.cloudflare.com/r2/pricing/) pages. These are estimates from the message rates in the code, not a measured bill.

| Use | Monthly cost |
| --- | --- |
| Team of 10, five of them on one board 4 hours every day | $0 (about 15% of the free daily allowance) |
| 60 people across 20 boards, 6 hours every workday | about $16 (paid plan: $5 minimum, plus use) |
| 100 GB of original photos in R2, about 12,500 at 8 MB | about $1.35 to $1.70 more |

The assumptions: a board counts as awake for the whole session, and each person is moving their mouse 30% of the time, which sends 12.5 updates a second.

Free plan limits, per day: about 28 hours of awake board time added up across all boards, 100,000 requests (20 live updates count as one), and 100,000 saved changes. When a daily limit runs out, boards stop working until 00:00 UTC. You are not charged.

## Work on it

```
npm run dev     # http://localhost:8787
npm test        # access rules, emails, then real browsers on one board; the first time,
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
| `src/mail.js` | The emails, and the services that send them |
| `src/google.js` | Sign in with Google |
| `src/rules.js` | What a board accepts, and which change wins |

To update Excalidraw, raise its version in `package.json` and run the tests.

## Not in this version

Comments, voting, templates, version history, board previews, changing your email address, and deleting your own account. Limits per board: 50 people, 20,000 items, 5,000 images.

Excalidraw is under the MIT license, copyright Excalidraw. Some stickers use Microsoft's [Fluent Emoji](https://github.com/microsoft/fluentui-emoji) (`client/public/fluent-emoji-LICENSE.txt`, MIT), and the lettering is Permanent Marker (Apache License 2.0). The Figtree typeface is under the SIL Open Font License (`client/public/figtree-LICENSE.txt`).
