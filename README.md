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

Build before using the offline tools. The laboratory reads the named atlas independently of the deployed service. Use silent, iris or echo as the channel.

    node scripts/lab.cjs data/lantern.json silent catalogue
    node scripts/lab.cjs data/lantern.json silent lottery 1000 > draw.json
    node scripts/lab.cjs data/lantern.json silent check draw.json
    node scripts/lab.cjs data/tidal.json echo catalogue

The web folder contains the React application. The src folder contains the domain, HTTP service, database and worker. The scripts folder contains local clients. Keep exported records and private settings separate from the release.

## Network deployment in the lab

Use Docker with Compose v2. In a fresh working copy run these commands.

    node scripts/setup.cjs
    docker build -t lucid:local .
    docker compose up --no-build -d --wait
    docker compose ps

Setup generates an untracked .env file once. Use its role passwords for the network profile. The NGINX address is http://127.0.0.1:8080/. The two services use PostgreSQL and Redis. Open Grafana at http://127.0.0.1:3100/ using admin and GRAFANA_PASSWORD. Open the Lucid dashboard. Prometheus runs at http://127.0.0.1:9090/. PostgreSQL runs ops/schema.sql when its named volume is first created. Stop the stack with docker compose down to retain the database.

Set BASE_URL to http://127.0.0.1:8080 using export BASE_URL=http://127.0.0.1:8080 in bash or $env:BASE_URL="http://127.0.0.1:8080" in PowerShell. Run network clients as follows.

    node --env-file=.env scripts/rehearsal.cjs
    node --env-file=.env scripts/field.cjs
    node --env-file=.env scripts/load.cjs

## Release environment

Retain .github when importing the repository. GitHub Actions uses GHCR on main. Use a private repository with package publishing permission. Configure the dream environment with approvals and an isolated trusted Linux runner labelled lucid with Docker Compose, curl and registry pull access. RELEASE_DIR points to a private directory outside the checkout with a separately generated .env. Set ENABLE_RELEASE to yes only on the intended repository. The script uses the lucid Compose project and the local ports above.

Use an isolated lab environment. Exclude private credentials, access tokens, development databases and dependency folders from submissions.

