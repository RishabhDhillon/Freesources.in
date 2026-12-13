import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import Database from "better-sqlite3";

import { makeTempDatabase } from "./helpers";

/**
 * University on a learner profile:
 *  - only a published university slug is accepted,
 *  - existing accounts are reused, never duplicated, when Google is linked,
 *  - the public listing and its per-university counts use saved data only.
 */
test("university selection and Google account linking", async () => {
  const temp = makeTempDatabase();
  const db = new Database(temp.file);
  db.exec(fs.readFileSync(path.join(process.cwd(), "db", "d1", "0008_google_oauth.sql"), "utf8"));
  db.exec(fs.readFileSync(path.join(process.cwd(), "db", "d1", "0007_learners.sql"), "utf8"));
  db.exec(fs.readFileSync(path.join(process.cwd(), "db", "d1", "0015_learner_university.sql"), "utf8"));
  db.prepare(
    `INSERT INTO universities (id, slug, name, short_name, state, status)
     VALUES ('u-aktu','aktu','AKTU','AKTU','Uttar Pradesh','published'),
            ('u-ignou','ignou','IGNOU','IGNOU','Delhi','published'),
            ('u-draft','draft-uni','Draft University','DRAFT','Delhi','draft')`,
  ).run();
  db.close();

  const { createLearner, getLearner, updateLearner, listPublicLearners, learnerUniversityCounts, signInWithGoogle } =
    await import("../../lib/learners");

  try {
    const first = await createLearner("Ananya Singh");
    assert.equal(first.universitySlug, null);

    // A known university is saved by slug and resolves to the directory name.
    const withAktu = await updateLearner(first.userId, { universitySlug: "aktu" });
    assert.equal(withAktu?.universitySlug, "aktu");
    assert.equal(withAktu?.universityShort, "AKTU");
    assert.equal(withAktu?.universityName, "AKTU");

    // Unknown and unpublished values are rejected server-side.
    await assert.rejects(() => updateLearner(first.userId, { universitySlug: "not-a-university" }));
    await assert.rejects(() => updateLearner(first.userId, { universitySlug: "draft-uni" }));
    assert.equal((await getLearner(first.userId))?.universitySlug, "aktu");

    // Changing and clearing both work.
    const withIgnou = await updateLearner(first.userId, { universitySlug: "ignou" });
    assert.equal(withIgnou?.universityShort, "IGNOU");
    const cleared = await updateLearner(first.userId, { universitySlug: null });
    assert.equal(cleared?.universitySlug, null);

    // Listing counts come from saved rows.
    await updateLearner(first.userId, { universitySlug: "aktu" });
    const counts = await learnerUniversityCounts();
    assert.equal(counts.universities.find((u) => u.slug === "aktu")?.count, 1);
    assert.equal(counts.universities.find((u) => u.slug === "ignou")?.count, 0);
    assert.equal(counts.unselected, 0);
    assert.equal((await listPublicLearners({ university: "ignou" })).total, 0);
    assert.equal((await listPublicLearners({ university: "aktu" })).total, 1);

    // Google with an email that already has an account reuses that account.
    const guest = await createLearner("Existing Student");
    const guestDb = new Database(temp.file);
    const guestEmail = "student@example.com";
    guestDb.prepare("UPDATE users SET email = ? WHERE id = ?").run(guestEmail, guest.userId);
    guestDb.prepare(
      "INSERT INTO learner_events (id, user_id, kind, meta) VALUES ('ev-1', ?, 'download', 'kept')",
    ).run(guest.userId);
    const before = guestDb.prepare("SELECT COUNT(*) AS c FROM users").get() as { c: number };
    guestDb.close();

    const linked = await signInWithGoogle(
      { sub: "google-sub-1", email: guestEmail, emailVerified: true, name: "Existing Student", picture: null },
      null,
    );
    assert.equal(linked.userId, guest.userId, "an existing email must keep its user id");

    const afterDb = new Database(temp.file);
    const after = afterDb.prepare("SELECT COUNT(*) AS c FROM users").get() as { c: number };
    const events = afterDb.prepare("SELECT COUNT(*) AS c FROM learner_events WHERE user_id = ?").get(guest.userId) as {
      c: number;
    };
    const profileRows = afterDb.prepare("SELECT COUNT(*) AS c FROM learner_profiles WHERE user_id = ?").get(guest.userId) as {
      c: number;
    };
    afterDb.close();

    assert.equal(after.c, before.c, "no duplicate account is created");
    assert.equal(events.c, 1, "activity stays on the preserved account");
    assert.equal(profileRows.c, 1, "one profile per account");

    // Signing in again with the same Google subject also reuses the account.
    const again = await signInWithGoogle(
      { sub: "google-sub-1", email: guestEmail, emailVerified: true, name: "Existing Student", picture: null },
      null,
    );
    assert.equal(again.userId, guest.userId);
  } finally {
    temp.cleanup();
  }
});
