import assert from "node:assert/strict";
import { test } from "node:test";

import { isAcademicDocument, relevance, type SubjectContext } from "../../lib/acquisition/discovery";
import { GENERIC_PROFILE, profileForDomain, resolveProfile, validateProfile } from "../../lib/acquisition/universities/registry";
import { isOfficialHost } from "../../lib/acquisition/universities/types";

const CONTEXT: SubjectContext = {
  universitySlug: "aktu",
  programmeSlug: "b-tech",
  branchSlug: "computer-science",
  semester: 3,
  subjectId: "subject-1",
  subjectName: "DBMS",
  subjectCode: "BCS301",
  curriculumId: null,
  kind: "notes",
};

test("the registry returns AKTU by slug and generic for an unknown slug", () => {
  const aktu = resolveProfile("aktu");
  assert.equal(aktu.slug, "aktu");
  assert.deepEqual(aktu.domains, ["aktu.ac.in"]);
  assert.equal(aktu.subjectCodeRegex?.includes("BCS"), true);

  const unknown = resolveProfile("made-up-university");
  assert.equal(unknown.slug, GENERIC_PROFILE.slug);
});

test("a profile is resolved from a hostname, including a subdomain", () => {
  assert.equal(profileForDomain("aktu.ac.in").slug, "aktu");
  assert.equal(profileForDomain("www.aktu.ac.in").slug, "aktu");
  assert.equal(profileForDomain("exams.aktu.ac.in").slug, "aktu");
  assert.equal(profileForDomain("example.edu").slug, "generic");
  assert.equal(isOfficialHost(resolveProfile("aktu"), "exams.aktu.ac.in"), true);
  assert.equal(isOfficialHost(resolveProfile("aktu"), "not-aktu.ac.in"), false);
});

test("zod rejects a malformed profile and accepts a valid one", () => {
  const bad = validateProfile({ slug: "Not A Slug", name: "X" });
  assert.equal(bad.ok, false);
  if (!bad.ok) assert.ok(bad.errors.length > 0);

  const good = validateProfile({
    slug: "hbtu",
    name: "Harcourt Butler Technical University",
    domains: ["hbtu.ac.in"],
    paperMarkers: ["Roll No"],
  });
  assert.equal(good.ok, true);
  if (good.ok) assert.equal(good.profile.slug, "hbtu");
});

test("a profile decides which URLs are rejected and which hints count", () => {
  const aktu = resolveProfile("aktu");
  assert.equal(isAcademicDocument("https://aktu.ac.in/files/BCS301_notes.pdf", "notes", aktu), true);
  // The profile reject list is used, not a hard-coded "ordinance" test.
  assert.equal(isAcademicDocument("https://aktu.ac.in/files/notification-2024.pdf", "syllabus", aktu), false);
  assert.equal(isAcademicDocument("https://other.edu/files/semester-notes.pdf", "notes", resolveProfile("generic")), true);
});

test("anchor text and the parent page title count for relevance (Phase 2)", () => {
  // The URL alone says nothing: unit1.pdf names neither the subject nor the kind.
  const urlOnly = relevance("https://example.edu/files/unit1.pdf", CONTEXT, resolveProfile("aktu"));
  assert.equal(urlOnly, 0);

  const withHints = relevance("https://example.edu/files/unit1.pdf", CONTEXT, resolveProfile("aktu"), {
    anchorText: "DBMS Unit 1",
    parentTitle: "Notes",
  });
  assert.ok(withHints > 0, `expected relevance above 0, got ${withHints}`);
  assert.ok(withHints >= 0.5, `expected a strong score, got ${withHints}`);
});

test("kind aliases from the profile also satisfy the kind gate", () => {
  // "old paper" is an AKTU profile alias, and it is not in KIND_KEYWORDS[pyq].
  const score = relevance("https://example.edu/files/x.pdf", { ...CONTEXT, kind: "pyq" }, resolveProfile("aktu"), {
    anchorText: "DBMS old paper",
  });
  assert.ok(score > 0, `expected relevance above 0, got ${score}`);
});
