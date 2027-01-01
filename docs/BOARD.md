# Board

Done means: behaviour implemented, a repeatable check passes, and evidence is stored.

| Item | Acceptance | Depends on | State |
|---|---|---|---|
| Exact policy search | Equals independent enumeration on 120 generated cases | - | Done |
| Certificates | 12 accepted, altered one rejected | Search | Done |
| Isolated guides | Equal histories give equal views; a leaked version is detected | - | Done |
| Official draw | Retried open keeps one ticket | Certificates | Done |
| Offline drafts | Draft survives reload; superseded state shown | Isolated guides | Done |
| Corrections | Earlier sequence never changes | - | Done |
| Concurrent history checker | Accepts a real race, rejects an altered copy | - | Done |
| PostgreSQL and Redis integration | Runs against real services | Migration | Done |
| Docker release and rollback | Image promoted and rolled back | Integration | Done locally |
| GitHub Actions release | Workflow passes | Integration | Not run |
| Reader test of a lost message | A person explains the screen twice | Client | To do by the student |
