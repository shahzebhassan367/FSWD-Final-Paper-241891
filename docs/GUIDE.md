# Operating guide

Start with the commands in README.md. Further clients, with a server running:

| Task | Command |
|---|---|
| Canal and tide rehearsals | `node scripts/field.cjs data/canal.json name` |
| Official dive, appeal and notes evidence | `node scripts/evidence.cjs` |
| Disputed last pair | `node scripts/race.cjs`, then `node checker/history.cjs evidence/race-history.json` |
| Workload | `npm run load` |
| Replica, session, job and correction checks (Compose) | `node --env-file=.env scripts/network.cjs` |
| Offline exhibits | `node scripts/exhibits.cjs` |
| Generated atlas | `node scripts/generate.cjs 8 impossible` |
| Tests | `npm test` and `npm run test:browser` (needs Google Chrome) |
| Rebuild projections (PostgreSQL) | `npm run reconcile` |

## Legend
World: one resident's memory. iris / echo: shade or light, quiet or sound (0 / 1). Choice 0 is hold, 1 is release. Tile position is 2 x Iris + Echo. `+` earns the weight, `-` earns nothing, `X` fractures. Two misses in a row fracture. link lost: the receiver sees `?`.

## Live updates
GET /feed is a server-sent stream. Each message is a complete permitted view and its id is the resume cursor (`?after=`). A guide's cursor holds only the phase, beat and own submission. The stream closes when the access token expires or the session is revoked; the client renews it and reconnects.

## Backup and restore (Compose profile)
    docker compose exec db pg_dump -U logic -Fc logic > lucid.dump
    docker compose exec cache redis-cli FLUSHALL
    docker compose exec -T db pg_restore -U logic -d logic --clean < lucid.dump
Then open a published dive and compare it with its exported record.

## Live appeal entry
Before running the changed case, save: changed input, predicted history class, predicted pure floor and lottery value, reasoning, and one observation that would disprove it. Keep the entry after the result arrives.
