# Confluence

**Live app:** https://confluence-two-eta.vercel.app (sample board: https://confluence-two-eta.vercel.app/demo, system check: https://confluence-two-eta.vercel.app/status)

> The web app opens straight away on Vercel (and offline from the device), while the sync server runs on Render's free tier (`https://confluence-sync-77pg.onrender.com`), so syncing after a quiet spell can take 30 to 60 seconds while it wakes up.

A shared planning board that keeps working offline. Several people edit the same board at once and see each other's cursors live. Anyone can lose their connection, keep editing, and have their changes merge with everyone else's when they come back, with nothing lost and no "which version wins?" prompt.

> Status: all 9 steps are done, and the app is live on Vercel, Render and Neon. Boards sync live between devices through the sync server and are stored in PostgreSQL. The app installs like a native one and opens with no network; each device keeps its own copy, counts the changes the server hasn't confirmed yet, and sends them when it reconnects. Accounts are the app's own (email and password, no third-party login): boards belong to the person who made them, who shares them with invite links that let people edit or only view, and the sync server enforces those rights on every connection. Boards still work on a device without an account. Everyone on a board sees who else is there, their pointers, and which card each person has open or is moving. Cards hold a description that people write together as they type, with each other's carets in view, and a checklist. The board keeps its own history: anyone on it can walk back through saved versions and see the whole board as it was, and editors can take everyone back to one, a step that can itself be undone. On the board: columns, cards, labels, people, due dates, drag and drop, undo, light and dark themes, and a "two copies" mode that edits two offline copies and merges them.

## What makes it different

Most to-do and Kanban clones save each change straight to a server and break when the network drops. Confluence keeps the whole board on the device and treats the server as one more participant:

- **Edits merge themselves.** The board is a CRDT ([Yjs](https://yjs.dev)), a data structure that merges concurrent edits the same way on every device, whatever order they arrive in. Two people moving the same card, or typing in the same description, end up with the same result.
- **Offline is normal, not an error.** The board is saved in the browser (IndexedDB) and the app is a PWA, so it opens and works with no network. Changes sync when the connection returns.
- **Live presence.** Cursors, "who's here" and "editing this card" indicators.
- **Version history.** Scroll back through the board's past and restore an earlier state.

## Stack

All free and open source. No paid services or API keys are needed, to build or to host.

| Part | Choice |
| --- | --- |
| Web app | Next.js (App Router), React, TypeScript, PWA |
| Shared board model | Yjs (CRDT), y-indexeddb for offline storage |
| Card text | Tiptap editor bound to Yjs, so descriptions are edited together |
| Sync server | Node + TypeScript, WebSockets (`ws`, y-protocols) |
| Database | PostgreSQL: users, boards, sharing, saved board state, history |
| Local database | Embedded PostgreSQL started by the dev script (no Docker needed) |
| Tests | Vitest for merge rules and the server, Playwright for two browsers going offline and back |
| Hosting (free) | Vercel (web app), Render (sync server), Neon (PostgreSQL) |

## Plan

1. **Skeleton.** One repository with the web app, the sync server and a shared package for the board model; embedded PostgreSQL for local mode; one command to start it all. Done.
2. **Board model.** Columns, cards, labels and ordering on top of Yjs, with tests that apply the same edits in different orders and check every copy ends up identical. Done, with the board interface and the two-copies mode. Boards are already saved in the browser (IndexedDB), so step 4 is left with the installable app, the offline indicator and the two-browser test.
3. **Sync server.** One room per board over WebSockets, board state saved to PostgreSQL, reconnects handled. Done.
4. **Offline.** Board saved in the browser, PWA install, an offline indicator and a count of changes waiting to sync. A Playwright test takes two browsers offline, edits in both, reconnects and checks the boards match. Done.
5. **Accounts and sharing.** Sign up and log in (our own, no third-party login), boards you own, invite links with viewer or editor rights, enforced by the sync server as well as the web app. Done.
6. **Presence.** Live cursors, who's on the board, who's editing which card. Done.
7. **Card details.** Descriptions edited together in real time, checklists, due dates, labels. Done.
8. **Version history.** Snapshots, a timeline to scroll through, restore. Done.
9. **Load test and hosting.** Many simulated users on one board to measure sync delay, a CI workflow, and free hosting on Vercel + Render + Neon. Done: live at https://confluence-two-eta.vercel.app with the sync server on Render (`https://confluence-sync-77pg.onrender.com`) and Neon PostgreSQL.

## Project layout

```
apps/web/         Next.js web app (port 3100)
apps/sync/        Sync server: WebSockets and PostgreSQL (port 3101)
  migrations/     Database changes, applied in order at start-up
packages/board/   The shared board model (Yjs) and its merge tests, used by both apps
e2e/              Playwright tests: real browsers, going offline and back
scripts/          The dev script, the local PostgreSQL helper and the load test
.github/workflows CI: type checks, tests, end-to-end tests and a short load test on every push
render.yaml       The sync server's deploy settings for Render
.env.example      Every setting the hosted apps read, explained
```

## Running it locally

Needs Node 22 or later. Nothing else: no Docker, no database install, no accounts.

```bash
npm install
```

```bash
npm run dev
```

Then open http://localhost:3100. The first run downloads nothing extra; PostgreSQL comes from npm (`embedded-postgres`) and keeps its data in `.local/postgres`. Ctrl+C stops the web app, the sync server and the database together. To use your own PostgreSQL instead, set `DATABASE_URL` before `npm run dev`.

Offline mode needs the production build, because the service worker is switched off in development (it would fight hot reloading):

```bash
npm run build
```

```bash
npm start
```

The sync server's settings, all optional locally:

| Variable | What it does |
| --- | --- |
| `DATABASE_URL` | PostgreSQL to use instead of the embedded one |
| `ALLOWED_ORIGINS` | The web app's addresses, comma-separated |
| `AUTH_SECRET` | Signs WebSocket tickets (32+ random characters). Required in production; locally a random one is made at each start, which only means open tabs fetch a new ticket after a restart |
| `COOKIE_SECURE` | `1` to send the session cookie over HTTPS only; on by default in production |
| `TRUST_PROXY` | `1` behind a proxy (Vercel's rewrite, Render's load balancer), so rate limits count each visitor's address rather than the proxy's |

The first visit starts with a sample board (a student tech team planning a college fest). `http://localhost:3100/demo` always opens it, on any device: that is the link to share. `/status` checks that the web app, the sync server, the database and a live WebSocket connection are all working.

## Tests

```bash
npm test
```

The sync server's tests start their own throwaway PostgreSQL, so they need nothing running. They connect with the same client library the browser uses and cover live sync between two devices, an offline device merging when it reconnects, a board coming back from the database after everyone left, a long run of changes compacted without losing any, offline edits counted as waiting until the server confirms storing them, garbage and text messages, migrations, the health check and which sites may connect. The account tests cover sign-up, sign-in and sign-out (passwords and sessions stored only as hashes, one account per email, the same answer for a wrong password and an unknown email, the limit on guessing, requests from other sites refused), and sharing: the first person to sync a board owns it, strangers are turned away even with a valid ticket, editors' changes go through, viewers' changes are dropped by the server, role changes reach open connections, removing someone closes their socket, and turned-off links stop working. The presence tests check that people appear under the name the server knows whatever their app claims, that one socket can't overwrite another's presence, that oversized or malformed presence is ignored, that presence goes when a socket closes, that viewers can share theirs, and that an editor's private selection history is never relayed however long it grows. The board model's tests also cover checklists (order, ticks, moves, two devices editing one list offline), two devices starting the same description offline ending with one text, and deleting a card taking its checklist with it, undo bringing both back. The history tests check that a version is saved after a burst of editing, listing who made the changes, and none when nothing changed; that each version reads back as the board was; that editors can name one; that restoring reaches every connected device, keeps the board as it was just before, and can be undone by restoring that; that a board nobody has open can be restored and stays so; that viewers can look but not name or restore, and outsiders see nothing; that a version number from another board is refused; and that old automatic versions are thinned while named ones stay. The board model's restore tests cover cards added since going, deleted cards coming back with their descriptions and checklists, moves and renames going back, an offline device keeping its own edits when it merges a restore, and restoring twice. A socket that closes while its board is still loading is never joined, so the board can unload. The web app's tests check that signing in only ever goes on to a page of the app itself, however a link disguises another site. Type checks for all three parts:

```bash
npm run typecheck
```

The end-to-end test builds the app, starts it with a throwaway database on ports of its own (so `npm run dev` can stay running), and drives the Chrome already installed on the machine; no browser download. `PW_CHANNEL=msedge` uses Edge instead.

```bash
npm run e2e
```

There are ten tests.

- **Offline.** One person on two devices, a laptop and a phone, each a browser with its own storage, signed in to the same account. The laptop makes a board and the phone opens it from the link. Both go offline and edit, and each shows how many changes are waiting. The laptop reloads while offline, and the app and the board come back from the device. It makes a new board offline, and that opens too. Both reconnect: each gets the other's cards, the counts go to zero, the two boards match column for column, and a third device opening the link gets everything from the server.
- **The sample board's link.** Someone opens `/demo` once and loses the network. The board still reopens with all its cards, and a card opened for the first time offline has its description editor.
- **Sharing.** An owner makes a board. A signed-in stranger who has its address is turned away. An editor joins from a "Can edit" link and edits alongside the owner. A viewer joins from a "Can view" link, sees the owner's cards arrive live, has no editing controls, and finds a card's fields locked. The owner removes the editor, whose connection is closed at once and whose screen says so, then upgrades the viewer to editor, which applies without a reload.
- **Presence.** An owner and an editor on one board each see the other beside Share. The editor's pointer moving over the board appears on the owner's screen with his name, and goes when it leaves; the "here now" list says what he is doing and takes her to him. While he drags a card she sees where it will land, in his colour. He opens a card: the owner sees his band on it, and opening it herself says he has it open too (and tells him the same). Closing the card clears it; closing his tab clears him from the board.
- **Card details.** Two people open one card. He types a description and she sees the words arrive and his caret with his name; she writes a second paragraph while he is still in the text and both keep everything. He adds checklist items, she ticks one, and both see "1 of 2 done"; closed, the card shows it has a description and its checklist count.
- **Description offline.** Both devices go offline and each adds a line to the same description. Back online, both have one text with both lines, identical on each.
- **History.** An owner names the board as it is, then the editor adds a card by mistake. She walks back to the named version: the stage shows the board as it was and says restoring would remove one card, naming it; the arrow keys move up and down the timeline. She restores it for everyone (after a confirmation) and both screens lose the card; Undo in the toast brings it back on both, and the editor's history shows who went back.
- **History, as a viewer.** A viewer opens the history and sees a named version as it was, with no way to restore it or name one.
- **Without an account.** A board made signed out works and counts its changes as on this device only. Signing up from the board brings you back to it, now synced to the new account. Another device signed in to that account finds it in the list and opens it.
- **System check.** Every line of the System check page is green without signing in: the web app, the sync server, the database, the live connection, merging and offline mode.

## Load test

```bash
npm run loadtest                                      # 50 devices, 10 writing 2 cards a second, 30 s
npm run loadtest -- --clients 200 --writers 20        # more
npm run loadtest -- --url https://your-sync.onrender.com --origin https://your-app.vercel.app
```

It starts a throwaway database and the sync server as its own process, opens many devices on one board (each a real Yjs document on its own WebSocket, the same client library the browser uses), and has some of them add cards at a steady rate. Every other device records when each card arrives, and since all the devices run in one process with one clock, the delay is measured exactly: from just before the edit to the moment another device has applied it. At the end it checks that every device and a fresh device loading from the database hold every card, and fails if anything was lost.

Measured on the development laptop (Windows, everything on one machine):

| Devices on one board | Edits | Deliveries | Delay p50 | p95 | p99 | Lost |
| --- | --- | --- | --- | --- | --- | --- |
| 50 (10 writing) | 600 in 30 s, 20 a second | 29,400 | 2.4 ms | 3.7 ms | 5.2 ms | none |
| 200 (20 writing) | 1,200 in 30 s, 40 a second | 238,800 | 6.6 ms | 50.8 ms | 294 ms | none |

At 200 devices the simulated devices themselves (200 documents applying 40 edits a second each, in one Node process) share the laptop with the server, so the tail includes their own CPU time; over a real network, each device's delay adds its own round trip. CI runs a short version (30 devices) on every push.

## Continuous integration

`.github/workflows/ci.yml` runs on every push to `main` and every pull request: install, type checks, the unit and server tests, the end-to-end tests in the runner's Chrome, and the short load test. It needs no secrets or services: the tests start their own PostgreSQL. A failed run keeps the end-to-end traces for a week.

## Deploying (free)

Three free plans, one per part. Free plans change, so check each one's current limits and sign-up requirements when you sign up.

| Part | Host | Free plan, roughly |
| --- | --- | --- |
| Web app | Vercel (Hobby) | Next.js hosting with HTTPS on a `.vercel.app` address; personal, non-commercial use |
| Sync server | Render (free web service) | Keeps WebSockets open; sleeps after about 15 minutes idle and takes 30 to 60 seconds to wake |
| Database | Neon (free) | Hosted PostgreSQL that pauses when idle |

Vercel can't hold WebSockets open, so the sync server lives on Render. The web app forwards `/api/*` to it, so the session cookie stays on the web app's own address, and browsers open board sockets on Render directly with a ticket from that API. While Render is asleep the app still opens from the device (it works offline) and shows "Reconnecting" until the server is up.

Steps, in this order (each service's address is needed by the next):

1. **GitHub.** Push the repository. The CI workflow runs on the first push.
2. **Neon.** Sign in with GitHub and create a project (PostgreSQL 17, region AWS Asia Pacific Singapore, next to Render's). Copy the **pooled** connection string; it ends in `?sslmode=require`. The server creates its tables on first start.
3. **Render.** New, then Blueprint, then pick the repository: it reads `render.yaml` and asks for two values. `DATABASE_URL` is Neon's string; for `ALLOWED_ORIGINS` put a placeholder like `https://example.com` for now. `AUTH_SECRET` is generated for you. When the deploy finishes, open `https://<service>.onrender.com/health`: it should say `"status":"ok"` and `"database":"up"`.
4. **Vercel.** Add New Project, import the repository, set **Root Directory** to `apps/web` (the framework is detected as Next.js), and add the environment variable `NEXT_PUBLIC_SYNC_URL` with the Render address (`https://<service>.onrender.com`, no trailing slash). Deploy.
5. **Back on Render,** set `ALLOWED_ORIGINS` to the Vercel address (`https://<project>.vercel.app`). Render redeploys by itself.
6. **Check it.** Open the Vercel address, create an account, make a board, and open the System check page from the sidebar: every line should be green. Open the board in a second browser signed in to another account through an invite link to see sync and presence live. `npm run loadtest -- --url ... --origin ...` measures the real delay over the internet.

After that, every push to `main` redeploys both apps. Notes:

- `NEXT_PUBLIC_SYNC_URL` is built into the web app, so changing it needs a redeploy on Vercel.
- Vercel's preview deployments have their own addresses, which aren't in `ALLOWED_ORIGINS`, so sign-in is refused there unless you add them.
- Changing `AUTH_SECRET` only makes open tabs fetch a new ticket; accounts and sign-ins are unaffected.
- `TRUST_PROXY=1` takes the visitor's address from `X-Forwarded-For` for the sign-in rate limits. Someone calling Render directly could set that header themselves, so the per-address limits are a convenience; the per-account limit, which is what stops password guessing, doesn't depend on it.

## How the board merges edits

The board is one Yjs document (see [packages/board/src/model.ts](packages/board/src/model.ts)). Every copy of it, on any device, can be edited on its own and merged with any other copy in any order; all copies end up identical.

- **Order is a field, not a list.** Yjs lists have no "move", so moving a card would mean deleting and re-inserting it, and two people moving the same card offline would end up with two copies of it. Instead each card and column stores a `position` string ([fractional indexing](https://observablehq.com/@dgreensp/implementing-fractional-indexing)), and lists are sorted by position when read. A move changes one field, so the same card moved to two places lands in one of them, never both.
- **Ties are broken the same way everywhere.** Two cards added at the same spot offline can get the same position. They are ordered by id, so every copy shows the same order, and the next card placed between them first gives that run fresh positions.
- **Fields merge one by one.** Renaming a card on one device and moving it on another keeps both changes. Two people adding different labels keep both labels. If two people change the same field (the title, say), every copy settles on one of the two values.
- **Columns are never erased, only hidden.** Someone offline might add a card to a column another person deleted. After the merge that card is still there, the board says "Doing was removed with 3 cards", and one click restores the column with all of them.
- **Undo is personal.** Ctrl+Z takes back your own edits only, never changes that merged in from someone else.

The tests ([packages/board/src/index.test.ts](packages/board/src/index.test.ts)) cover each of these cases, plus 30 rounds of 40 random edits spread over three copies that sync at random and then merge in a random order. Every round must end with three identical boards and no card shown twice.

## The interface

- **Drag and drop** with the mouse, a finger or the keyboard: Space picks a card up, the arrow keys move it between slots and columns, Space drops it, Escape cancels. Each step is read out to screen readers. Other cards slide out of the way rather than jumping.
- **Two copies.** The "Two copies" button splits the board into two offline copies, "This laptop" and a teammate's phone. Change each one, press Merge, and the two lanes flow into one board. Cards each copy changed light up in that copy's colour, and a report lists what came from each side and what both touched. It runs the same merge the sync server runs, in the browser where it can be watched.
- **Themes.** Light, dark or matching the system, switched with a cross-fade. Each board also picks its own colour (river, moss, ochre or slate), stored in the board itself, so it syncs with the board.
- **The board's one finding** sits under its name: what is overdue, or what is due in the next 7 days. Overdue only counts work not yet in the last column.
- **Find, filter, undo.** `/` jumps to search; label and person filters narrow the board; Ctrl+Z and Ctrl+Shift+Z undo and redo; deleting a card or a column offers Undo.

The design follows one style throughout: the app frame is a tinted green-grey (river stone) with the board on a white sheet, one typeface (IBM Plex Sans), colour only on data (labels, due dates, people, the two copies) and never on the frame, and shadows only on things that float (menus, dialogs, a dragged card). Motion is feedback only and is switched off for anyone who has asked their system for reduced motion.

## How syncing works

The browser keeps the board in IndexedDB and talks to the sync server with the standard Yjs sync protocol over a WebSocket, using the `y-websocket` client for reconnecting with back-off. The server side is written for this project ([apps/sync/src/rooms.ts](apps/sync/src/rooms.ts), [storage.ts](apps/sync/src/storage.ts)).

1. **Opening a board.** The board shows at once from the device's own storage. The browser then connects to `/sync/<board id>`. The server sends what it has ("sync step 1"), the browser answers with what the server lacks and asks for what it lacks, and from then on every change goes both ways as it happens. A device that was offline for a week catches up in the same handshake.
2. **One room per board.** The first person to open a board loads it from PostgreSQL into memory; everyone after shares that copy, and people arriving at the same moment share one load. Changes from one person are relayed to everyone else in the room. When the last person leaves, the room waits 30 seconds (in case they come back), saves and is dropped from memory.
3. **Stored as a log.** Every change is appended to `board_updates` as it arrives, in the order it happened. Yjs changes can be applied in any order and more than once with the same result, so a write that fails or arrives twice can't corrupt a board: the browser still holds the change and sends it again on reconnect, and the room writes its whole state once more before unloading if any write failed. Every 200 changes, the board's rows are merged into one, inside a transaction under a lock, so a change written meanwhile is never deleted.
4. **Opening a shared link on a new device.** A device that has never seen the board waits for the server instead of setting up an empty board, which would add a second set of columns when the real one arrived. If the server can't be reached it says so and opens the board as soon as it can.
5. **The board's name** inside the document is copied to the `boards` table as it changes, for the board lists on the home page.

The sidebar shows the connection: Synced, Connecting, or Offline (still saving on the device), with the number of changes not sent yet. To try two devices on one machine, open a board on `http://localhost:3100` and the same `/b/<id>` address on `http://127.0.0.1:3100`: the two addresses have separate storage, so every change has to travel through the server.

## How offline works

- **The board** is in IndexedDB on every device (since step 2), so editing never waits for the network.
- **The app** is kept by a service worker written for this project ([apps/web/public/sw.js](apps/web/public/sw.js)). When it installs, it fetches the app's pages, every script, style and font they name, and the files those scripts load later (a card's description editor). Pages come from the network when it answers within 3.5 seconds, else from the device. Built files have the content hash in their names, so a kept copy is always right. Each build registers the worker under its own build id, so a new build replaces the old files instead of mixing with them. The WebSocket and the sync server are never touched by the worker.
- **A board never opened online on this device** (made offline, say) still opens. Board pages differ only in the id, so the worker keeps one board page (`/open`) that reads the id from the address bar, and serves it for any board address it has no copy of.
- **Installable.** A web manifest, icons (drawn in code, including a maskable one for phones that crop icons to a circle) and the service worker make it installable on Chrome, Edge and Android; Safari installs from the share menu. When the browser offers, an "Install the app" button appears in the sidebar.
- **"N changes waiting" is the server's word, not a guess.** A sent change isn't necessarily stored. So after the server writes changes to PostgreSQL, it sends every browser in the room a Yjs snapshot of what it has stored (message type 4, the app's own addition to the standard protocol). The browser keeps each of its own edits until a snapshot contains it: every item the edit added, and every deletion it made, so a card deleted offline counts until the deletion is stored. The list is kept in localStorage, so the count survives a reload while offline, and it clears as soon as the device reconnects.
- **Offline is noticed at once.** A socket can stay open for a while after the network drops, so the app also follows the browser's own online/offline signal: "Offline" shows straight away, and it reconnects the moment the network returns.
- The top bar shows a small "Offline · 2 waiting" pill only while something is unusual. The System check page shows whether the service worker is in control and how many files it keeps.

## Accounts and sharing

- **The app's own accounts.** Email and password, nothing from Google or GitHub. Passwords are hashed with scrypt from Node's own `crypto` (memory-hard, with the parameters stored next to each hash so they can be raised later), and a wrong password takes as long as an unknown email, so timing doesn't reveal who has an account. Ten wrong passwords for one account in 15 minutes and that account refuses more for a while.
- **Sessions are an HttpOnly cookie.** Page scripts can't read it, so a script injected into the page can't steal it. The database stores only a SHA-256 of each session token, so a leaked copy of the table can't be used to sign in. Signing out deletes the session on the server, not just in the browser.
- **One address for the browser.** When hosted, the web app (Vercel) and the sync server (Render) are on different sites, and browsers increasingly block cookies across sites. So the web app forwards `/api/*` to the sync server (a Next.js rewrite) and the browser only ever talks to the web app's own address: the cookie is first-party. Changes are accepted only as JSON and only from the app's own origin, which together stop another site's page from making them in your name.
- **The WebSocket gets a ticket.** The socket goes straight to the sync server, where the cookie can't follow. Before connecting, the browser asks the API for a ticket: "user U may connect to board B until time T", signed with the server's secret (HMAC-SHA-256) and valid for 5 minutes. The socket checks the signature, the board and the time, then looks up what that person may do. A ticket that has expired gets close code 4401 and the app quietly fetches a new one; no access gets 4403 and the app stops trying.
- **Who owns a board.** Boards are made on a device, offline if need be, so the server first hears of one when its maker syncs it, and that person becomes its owner. Boards made before accounts existed are claimed the same way. Two first syncs at the same moment are serialised by a lock, so a board never gets two owners.
- **Roles.** The owner can edit, share and remove people. An editor can edit. A viewer sees everything live but can change nothing, and that is enforced by the server, not just the screen: it answers a viewer's request for the board and drops anything a viewer sends, so a modified app can't edit a board it may only view. When the owner changes someone's role or removes them, their open connection is updated or closed at once, and their screen follows (the server sends the new role as message type 5).
- **Invite links.** The owner makes a link that lets people edit or only view. Anyone who opens it within 7 days and signs in (or signs up from it) joins with that role. A link never lowers anyone: a "view" link opened by an editor leaves them an editor. Links show how many people joined and can be turned off. As with sessions, only a hash of each link's token is stored.
- **Without an account,** boards work on the device as before and say "On this device only". Sign in and they sync to your account the next time they open. Signing out removes your boards from that browser (they stay in your account), and warns first if any change hasn't reached the server.

## Presence

Each person is a stream in their own colour and the board is where they meet: their pointer leaves a wake, the cards they hold carry their band, and a change they make runs down the card's edge as a current. Every movement says who did something or where it came from; none is there for decoration.

- **Yjs awareness, over the board's own socket.** Each open tab shares a small state: its pointer, the card it has open, the card it is dragging and where it would land, and its caret in a description. It is never stored, only relayed, and it disappears when the tab closes or goes offline (the server removes a closed socket's presence at once; a lost connection is dropped by the 30-second ping).
- **Names come from the server.** The browser never says who it is. The server reads each presence update, throws away whatever `user` it claims, and writes in the name and id of the account the socket's ticket was issued to. A modified app can't appear as someone else.
- **Nobody can overwrite anyone else.** Each presence id belongs to the first socket that used it; updates from another socket for that id are dropped. A socket may own a few ids (for reconnects), each relayed state is capped at 2 KB, and anything that isn't a JSON object is ignored. Fields that matter only to the tab that set them (the editor's selection history, which grows with every card opened) are dropped before relaying, so they can't push someone over the cap.
- **Pointers with a wake.** Sent at most every 50 ms, only for mouse and pen (not a finger on a phone), in the board's own coordinates so they line up when either person scrolls. Each glides to its latest position and trails a short wake in its owner's colour, so you can see which way someone is heading; it shows their first name while moving and shrinks to initials when still. Hidden when the pointer leaves the board or a card is opened over it. Drawn by one animation-frame loop, not by React renders. With reduced motion they jump and leave no wake.
- **Cards say who has them.** A card someone has open gets their colour on its border and a band down its left edge, one band per person, side by side when two people meet on one card; a dragged card turns dashed. Where someone is about to drop a card, everyone sees a slot in their colour: "Kabir is moving “Book the hall” here". A screen reader hears "Kabir Mehta is editing this card".
- **Where a change came from.** A card changed by someone else gets a current down its edge in their colour (when they had it open or were moving it, so we know who) or the board's colour (when we don't).
- **Here now.** Initials beside Share open a list of who is on the board and what each is doing ("Has “Book the hall” open", "Moving …", "Looking around the board"), and "Go to" scrolls to their card or pointer, which answers with one ripple. Someone arriving is marked by one ripple round their initials; people already there when you open the board are not.
- **Viewers share presence too.** They can't edit, but the people editing can see they are watching.

## Card details

- **Descriptions people write together.** Rich text (paragraphs, bold, italic, lists, links) in a Tiptap editor bound to Yjs, so two people typing in one description merge character by character, and each sees the other's caret and selection with their name, only for people with that same card open. The editor loads only when a card is first opened.
- **One text, never two.** Each description is its own top-level Yjs type named `description:<card id>`. Top-level types are found by name, so two devices that start the same card's description offline end up sharing one text with both people's words; a field inside the card would have been created twice and one copy would have won.
- **Undo while typing is yours.** Ctrl+Z in a description undoes only your own typing there; the board's undo (outside the text) covers cards, columns and checklists.
- **Checklists.** Items are entries in one board-wide map (card, text, done, position), not a list inside the card, for the same reason: ticking one item and adding another at the same moment both survive, and an item never belongs to a list that two devices created separately. Order uses the same fractional positions as cards. Items move by dragging the grip or with Alt+Up and Alt+Down; emptying an item's text removes it; a meter fills in the colour of done. Deleting a card removes its checklist in the same step, so undo brings both back.
- **On the card,** a mark shows it has a description and a count shows checklist progress, turning green when everything is done.
- **The caret field.** The editor's caret plugin reads other people's carets from the awareness field `cursor` whatever field it is told to write, so the caret has that field and the board pointer uses `pointer`.

## Version history

- **Saved by the server, not the browser.** After a change the server waits for a quiet minute (or ten minutes into a long session) and stores the whole board as a version, with the names of everyone whose changes it holds. A board that already had content but no history gets a first version when it loads, and changes not yet in a version become one when the board unloads. Anyone who can edit can also name the board as it is ("Plan agreed"), which saves a version at once.
- **Kept, then thinned.** Automatic versions are all kept for a day, then the last of each hour for a week, then the last of each day. Named versions and restores are always kept.
- **Restore is an edit, not a rewrite.** Restoring works out the changes made since the version and undoes them, as Yjs's undo would, and sends the result as ordinary edits. Cards added since are deleted, deleted ones come back with their descriptions and checklists, moved and renamed ones go back. Nothing is overwritten, so a device that was offline merges the restore when it returns and keeps what it did meanwhile.
- **On the server, for everyone.** The restore runs in the board's room on the server (loading the board if nobody has it open), so every connected device sees it at once and viewers can't do it. Just before, the board as it was is kept as a version, so a restore is undone by restoring that one: the toast's Undo does exactly this.
- **The timeline is a river.** Now is at the top and the past runs upstream. Each version is a point on the trunk, and the people whose changes it holds flow into it as streams in their own colours, the same colours as their pointers and carets. Named versions are stones (diamonds), restores have a dashed ring. Picking a point shows the whole board as it was, read-only, with cards gone since drawn dashed and cards changed since marked, and a sentence on what restoring would do. Cards glide between versions as you walk the timeline with the arrow keys.

## How the sync server decides who may connect

- **Board addresses are checked first.** Only `/sync/<board id>` with a UUID opens a socket; anything else gets a 404 before a connection exists.
- **Other websites are refused.** Browsers always say which site opened a WebSocket (the `Origin` header), and the server only accepts the web app's own addresses (`ALLOWED_ORIGINS`). Programs that are not browsers send no `Origin` and are let in, but like everyone else they need a ticket.
- **Then a ticket, then membership.** No ticket, or a forged, expired or other-board one: closed with 4401. A valid ticket for someone who isn't on the board: closed with 4403. Messages that arrive while this is checked are held, up to a limit, rather than lost.
- **Bad messages close only their own socket.** A malformed or text message closes that connection; everyone else on the board carries on. Messages are capped at 2 MB.
- **Dead connections are dropped.** Every 30 seconds each socket is pinged; one that didn't answer the last ping is closed, so a laptop that closes its lid doesn't stay "on the board" forever.
