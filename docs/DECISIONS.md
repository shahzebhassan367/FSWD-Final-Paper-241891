# Architectural decisions

## 1. Guides refer to a beat, not to the journal version
The version moves when either seat submits, so showing it to a guide reveals the partner. `choose` therefore carries `beat`, and a guide's receipt is the same for first and second arrival. Cost: clients written for the starter must send `beat`.

## 2. One lock order in PostgreSQL
Each command takes the dive advisory lock, then the dive row, then (only for publish) the atlas lock. Corrections take only the atlas lock. No cycle is possible, unrelated dives do not wait, and an advisory lock works before the dive row exists.

## 3. Cache immutable versions only
The live version number is always read from the database. Redis keys contain the dive and version, expire after 120 seconds and hold the state before projection. Authority is applied after the read, so a cached value cannot widen a view. Nothing needs invalidation, and reads fall back to the database.
