# Maconi Graphics

Live broadcast graphics for sim racing. One web console, one browser source in OBS, and a shared library of tracks and people. When you add a track or fix a graphic on the server, everyone who uses it has it. There are no files to send out.

## How it works

```
 Console (browser, phone, OBS dock) ─┐
 Stream Deck buttons ────────────────┼─▶ server ──▶ output page in each person's OBS
 OBS scene changes ──────────────────┘      │
                                            └── tracks, people, shows (one SQLite file)
```

- A **show** is one series: its own output link, colours, graphics and saved setups. Give each broadcaster their own, or share one.
- What you type goes to **Preview**. Nothing on air changes until you press **Take** or **Update**.
- The output page stays loaded in OBS all the time, so graphics can animate both in and out.
- Prefer to toggle OBS scenes? Every graphic also has its own link that replays its entrance each time its scene goes live.

## Run it

Needs Node 22.13 or newer.

```bash
npm ci
```

```bash
npm start
```

The first start prints a link for creating your admin account. After that, invite people from the Team page.

### On a server, with Docker

Point a domain at the server, then:

```bash
DOMAIN=graphics.example.com docker compose up -d --build
```

```bash
docker compose logs graphics
```

The log has the setup link. Swap `localhost:8080` for your domain, with `https`.

### On a server, behind your own nginx

Run the app with `HOST=127.0.0.1 TRUST_PROXY=1 npm start` under systemd or pm2, and proxy to it. It needs the WebSocket headers and the original host name:

```nginx
location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    client_max_body_size 250m;
}
```

| Setting | Default | |
|---|---|---|
| `PORT`, `HOST` | `8080`, `0.0.0.0` | Where it listens |
| `DB_FILE` | `data/maconi.db` | Everything is stored here |
| `TRUST_PROXY` | off | Set to `1` only behind a proxy that sets the headers above |

Locked out? `npm run reset-password -- "Name" "new password"`

## Filling the track library

On the Tracks page, choose **Import**:

- **Map files**: drop in SVGs or whole folders. They're matched to tracks by name or iRacing track ID, and you confirm before saving.
- **Spreadsheet**: download the list as CSV, edit it, bring it back.
- **iRacing**: the saved responses from `/data/track/get` and `/data/track/assets`. Fills in details and downloads every map.
- **Backup**: one file with the whole library.

Tracks with the same name are shown as one, with their layouts underneath. iRacing's `[Legacy]` scans go under the current track.

### Facts

Ovals show their banking in the turns: a range where it's progressive, or both ends (`25° / 23°`) where they differ. Road courses show their number of turns. `seed/facts.json` holds looked-up banking, turn counts and opening years for most of iRacing's tracks. They fill in when a track is added or imported, or when you press **Fill in facts**, and never replace something you typed.

- A road course's turns come from the highest corner number on its map, then the facts file, then iRacing.
- If the facts file has no banking for an oval, iRacing's own figure is used.
- To correct or add one, edit `seed/facts.json` and restart. `names` are the names it answers to, `path` is iRacing's folder for the track, and the first layout listed is the main one.
- `seed/facts-to-check.txt` lists every figure that isn't certain, and why.

Groups inside an SVG are recognised by name: anything with `pit` or `merge` is pit lane, `start` or `finish` is the line, `turn` or `corner` is corner numbers. The rest is the track. Uploads are rebuilt from plain shapes, so scripts and links in a file never reach a browser.

## Changing or adding a graphic

| To change | Look in |
|---|---|
| What data a graphic holds | `shared/graphics.js` |
| How it looks | `public/overlay/overlay.css` |
| How it's built and how it moves | `public/overlay/graphics.js` |
| Its form in the console | `public/app/editors.js` |

There is no build step. After a restart, outputs reload themselves as soon as nothing is on air.

```bash
npm test
```

The original standalone HTML overlays are still in the top folder and still work by themselves.
