# LUCID | The City That Can Be Remembered Only Once

CS-301L · Individual practical examination

The exam defines the dream, the observation rules and the conditions of publication. The atlas describes fictional places. Use simulated sessions only. Keep the entire starter, including .github, as an identifiable baseline in your private repository.

## Local theatre

Use Node.js 22.12 or later in the 22 series, or Node.js 24 with npm. Run these commands from the folder containing package.json.

    npm ci
    npm run check
    npm run build
    npm test
    npm start

Open http://127.0.0.1:3000/ in three independent browser profiles. Use a common dive name of one to forty lowercase letters, digits or hyphens. Open the dive from the keeper profile. Each guide enters one choice per beat. When the dream ends, return to the keeper for publication.

| Account | Local password | Seat |
|---|---|---|
| keeper | keeper-local | Memory theatre |
| iris | iris-local | Visual guide |
| echo | echo-local | Auditory guide |

Use the local SQL.js profile on a private computer. It stores the default atlas history in lucid.sqlite. The Compose profile uses generated credentials, PostgreSQL, Redis and a projection worker. Use a separate working database for each atlas.

## Recordings

Run the following commands in a second terminal. Use fresh dive names each time.

    npm run smoke
    node scripts/field.cjs data/canal.json bridge
    node scripts/replay.cjs exports/bridge.json 3 iris
    node scripts/replay.cjs exports/bridge.json
    node scripts/lenses.cjs exports/bridge.json
    npm run load

The field client operates all three seats and exports a journal. The replay arguments select a version and a seat. The default replay is the final keeper view. Lenses prints the projections for all three seats and is intended for private analysis. The Postman collection in ops uses collection variables. Set role, password, dive and base. Run Sign in when changing roles.

For the second atlas stop the first service. In Bash use

    ATLAS_FILE=data/tidal.json DB_FILE=tidal.sqlite npm start

In PowerShell use

    $env:ATLAS_FILE="data/tidal.json"
    $env:DB_FILE="tidal.sqlite"
    npm start

In the replay terminal set export ATLAS_FILE=data/tidal.json in Bash or $env:ATLAS_FILE="data/tidal.json" in PowerShell. Then run

    node scripts/field.cjs data/tide.json stair
    node scripts/replay.cjs exports/stair.json

Use fresh shells to return to Lantern Canal. The smoke client operates the canal recording.

## Policy laboratory

Build first. Channels are silent, iris and echo.

    node scripts/lab.cjs data/lantern.json silent catalogue
    node scripts/lab.cjs data/lantern.json silent lottery > cert.json
    node scripts/lab.cjs data/tidal.json iris amended > amended.json
    node scripts/lab.cjs data/lantern.json silent keeper
    node scripts/lab.cjs data/lantern.json silent map
    node scripts/lab.cjs data/lantern.json silent dispute "2:iris/0//_=1,echo/0//_=0"
    node checker/verify.cjs data/lantern.json cert.json
    node checker/verify.cjs data/lantern.json evidence/certificates/altered.json

The checker imports nothing from src or dist. With a server running, `node scripts/evidence.cjs` regenerates the evidence files.

## Command protocol (changed from the starter)

- `open` and `publish` carry `version`. `choose` carries `beat` instead, because the version moves when the partner acts.
- The command files are unchanged: the field client adds the beat or version to each row.
- A POST returns a receipt, not a projection. Read the dive with GET. Repeating the same key and command returns the original receipt.
- Guides replay a private view with `?beat=n`. Only the keeper, or anyone after publication, can use `?at=version`.
- Access tokens last five minutes. Use POST /refresh and POST /logout.

The web folder contains the React application. The src folder contains the domain, HTTP service, database and worker. The scripts folder contains local clients. Keep exported records and private settings separate from the release.

## Network deployment in the lab

Use Docker with Compose v2. In a fresh working copy run these commands.

    node scripts/setup.cjs
    docker build -t lucid:local .
    docker compose up --no-build -d --wait
    docker compose ps

Setup generates an untracked .env file once. Use its role passwords for the network profile. The NGINX address is http://127.0.0.1:8080/. The two services use PostgreSQL and Redis. Open Grafana at http://127.0.0.1:3100/ using admin and GRAFANA_PASSWORD. Open the Lucid dashboard. Prometheus runs at http://127.0.0.1:9090/. The first replica runs the TypeORM migration under a lock. Stop the stack with docker compose down to retain the database.

Set BASE_URL to http://127.0.0.1:8080 using export BASE_URL=http://127.0.0.1:8080 in bash or $env:BASE_URL="http://127.0.0.1:8080" in PowerShell. Run network clients as follows.

    node --env-file=.env scripts/rehearsal.cjs
    node --env-file=.env scripts/field.cjs
    node --env-file=.env scripts/load.cjs

## Release environment

Retain .github when importing the repository. GitHub Actions uses GHCR on main. Use a private repository with package publishing permission. Configure the dream environment with approvals and an isolated trusted Linux runner labelled lucid with Docker Compose, curl and registry pull access. RELEASE_DIR points to a private directory outside the checkout with a separately generated .env. Set ENABLE_RELEASE to yes only on the intended repository. The script uses the lucid Compose project and the local ports above.

Use an isolated lab environment. Exclude private credentials, access tokens, development databases and dependency folders from submissions.

