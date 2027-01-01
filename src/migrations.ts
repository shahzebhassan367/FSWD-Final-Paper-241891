import { MigrationInterface, QueryRunner } from "typeorm";
export class Theatre1767225600000 implements MigrationInterface {
  name = "Theatre1767225600000";
  async up(q: QueryRunner) {
    await q.query(`
CREATE TABLE edition (id char(64) PRIMARY KEY, title varchar NOT NULL, canonical text NOT NULL, original text NOT NULL);
CREATE TABLE certificate (id char(64) PRIMARY KEY, atlas char(64) NOT NULL REFERENCES edition(id), channel varchar NOT NULL CHECK (channel IN ('silent','iris','echo')), amended boolean NOT NULL, body text NOT NULL, UNIQUE(atlas,channel,amended));
CREATE TABLE dive (id varchar PRIMARY KEY CHECK (id ~ '^[a-z0-9-]{1,40}$'), atlas char(64) NOT NULL REFERENCES edition(id), parent varchar REFERENCES dive(id), phase varchar NOT NULL CHECK (phase IN ('Dreaming','Awake','Published')), version integer NOT NULL CHECK (version > 0), waiting double precision NOT NULL DEFAULT 0, state text NOT NULL);
CREATE TABLE draw (dive varchar PRIMARY KEY REFERENCES dive(id) DEFERRABLE INITIALLY DEFERRED, certificate char(64) NOT NULL REFERENCES certificate(id), method varchar NOT NULL CHECK (method IN ('live','test')), ticket integer NOT NULL, tickets integer NOT NULL, CHECK (ticket >= 0 AND ticket < tickets));
CREATE TABLE decision (seq serial PRIMARY KEY, dive varchar NOT NULL REFERENCES dive(id), version integer NOT NULL, actor varchar NOT NULL, key varchar NOT NULL, seat varchar CHECK (seat IN ('iris','echo')), beat integer CHECK (beat BETWEEN 1 AND 3), command text NOT NULL, meaning text NOT NULL, receipt text NOT NULL, snapshot text NOT NULL, "at" varchar NOT NULL, CHECK ((seat IS NULL) = (beat IS NULL)), CHECK (seat IS NULL OR seat = actor));
CREATE UNIQUE INDEX decision_version ON decision(dive,version);
CREATE UNIQUE INDEX decision_key ON decision(dive,actor,key);
CREATE UNIQUE INDEX decision_seat ON decision(dive,beat,seat);
CREATE TABLE margin_note (uid varchar PRIMARY KEY, dive varchar NOT NULL REFERENCES dive(id), actor varchar NOT NULL, payload text NOT NULL);
CREATE INDEX margin_note_dive ON margin_note(dive);
CREATE TABLE correction (atlas char(64) NOT NULL REFERENCES edition(id), sequence integer NOT NULL CHECK (sequence > 0), world char(1) NOT NULL, first integer NOT NULL CHECK (first >= 1), "end" integer NOT NULL, tiles text NOT NULL, author varchar NOT NULL, reason varchar NOT NULL, "at" varchar NOT NULL, PRIMARY KEY (atlas,sequence), CHECK ("end" > first AND "end" <= 4));
CREATE TABLE dispatch (uid varchar PRIMARY KEY, dive varchar NOT NULL REFERENCES dive(id), version integer NOT NULL, sequence integer NOT NULL DEFAULT 0, kind varchar NOT NULL DEFAULT 'score', sent boolean NOT NULL DEFAULT false, done boolean NOT NULL DEFAULT false, trace varchar NOT NULL DEFAULT '', created double precision NOT NULL DEFAULT 0, UNIQUE(dive,version,sequence,kind));
CREATE INDEX dispatch_unsent ON dispatch(created) WHERE NOT sent;
CREATE INDEX dispatch_undone ON dispatch(created) WHERE NOT done;
CREATE TABLE bulletin (uid varchar PRIMARY KEY REFERENCES dispatch(uid), dive varchar NOT NULL, version integer NOT NULL, sequence integer NOT NULL DEFAULT 0, kind varchar NOT NULL DEFAULT 'score', summary text NOT NULL, UNIQUE(dive,version,sequence,kind));
CREATE TABLE quarantine (uid varchar PRIMARY KEY, reason varchar NOT NULL);
CREATE TABLE sitting (id varchar PRIMARY KEY, role varchar NOT NULL, refresh char(64) NOT NULL, expires double precision NOT NULL, revoked boolean NOT NULL DEFAULT false);
CREATE TABLE job (id varchar PRIMARY KEY, atlas char(64) NOT NULL REFERENCES edition(id), channel varchar NOT NULL, status varchar NOT NULL CHECK (status IN ('running','paused','cancelled','complete')), holder varchar NOT NULL DEFAULT '', token integer NOT NULL DEFAULT 0, lease double precision NOT NULL DEFAULT 0, next integer NOT NULL DEFAULT 0, units integer NOT NULL, checkpoint text NOT NULL, certificate char(64) REFERENCES certificate(id));`);
  }
  async down(q: QueryRunner) {
    await q.query(
      "DROP TABLE job, sitting, quarantine, bulletin, dispatch, correction, margin_note, decision, draw, dive, certificate, edition",
    );
  }
}
