import assert from "node:assert/strict";
import { test } from "node:test";

import { detectKinds, detectYears, parseCommand, type SubjectRow } from "../../lib/acquisition/commands";

const SUBJECTS: SubjectRow[] = [
  { id: "s-ds", name: "Data Structures", code: "BCS301", semester: 3 },
  { id: "s-oe", name: "Digital Electronics", code: "BEC301", semester: 3 },
  { id: "s-dstl", name: "Discrete Structures and Theory of Logic", code: "BCS303", semester: 3 },
  { id: "s-va", name: "Verbal Ability", code: "BAS301", semester: 3 },
];

test("parses the PYQ collection example end to end", async () => {
  const parsed = await parseCommand("Collect AKTU CSE semester 3 Data Structures PYQs from 2020 to 2025.", SUBJECTS);
  assert.equal(parsed.intent, "collect");
  assert.equal(parsed.subjectId, "s-ds");
  assert.equal(parsed.semester, 3);
  assert.deepEqual(parsed.kinds, ["pyq"]);
  assert.equal(parsed.yearFrom, 2020);
  assert.equal(parsed.yearTo, 2025);
});

test("research intent wins when the operator asks for sources", async () => {
  const parsed = await parseCommand("Find official sources for COA notes and recommend which sources to collect from.", SUBJECTS);
  assert.equal(parsed.intent, "research");
  assert.equal(parsed.subjectId, null, "COA is not in this fixture; the parser must not invent a subject id");
  assert.deepEqual(parsed.kinds, ["notes"]);
});

test("DSTL abbreviation matches the full subject name", async () => {
  const parsed = await parseCommand("Search for missing DSTL resources and propose a collection plan.", SUBJECTS);
  assert.equal(parsed.intent, "research");
  assert.equal(parsed.subjectId, "s-dstl");
});

test("multiple kinds are detected and defaulted sensibly", async () => {
  assert.deepEqual(detectKinds("Digital Electronics notes, PYQs and solved papers"), ["solved-papers", "pyq", "notes"]);
  const parsed = await parseCommand("Collect Digital Electronics notes, PYQs and solved papers.", SUBJECTS);
  assert.deepEqual(parsed.kinds, ["solved-papers", "pyq", "notes"]);
  assert.equal(parsed.intent, "collect");
});

test("year ranges accept hyphen, en dash and 'to'", () => {
  assert.deepEqual(detectYears("papers 2021-2024"), { yearFrom: 2021, yearTo: 2024 });
  assert.deepEqual(detectYears("from 2022 onwards"), { yearFrom: 2022, yearTo: null });
  assert.deepEqual(detectYears("2023 papers"), { yearFrom: 2023, yearTo: 2023 });
  assert.deepEqual(detectYears("no years here"), { yearFrom: null, yearTo: null });
});

test("word boundaries: syllabus is not a lab manual", async () => {
  const parsed = await parseCommand("Collect Data Structures syllabus from official AKTU sources", SUBJECTS);
  assert.deepEqual(parsed.kinds, ["syllabus"]);
  assert.equal(detectKinds("footnotes and syllabus").includes("notes"), false);
});

test("coverage intent and unknown intent are distinguished", async () => {
  assert.equal((await parseCommand("What is the coverage for Data Structures?")).intent, "coverage");
  assert.equal((await parseCommand("hello there")).intent, "unknown");
});

test("unknown subjects remain null instead of being guessed", async () => {
  const parsed = await parseCommand("Collect Quantum Mechanics notes", SUBJECTS);
  assert.equal(parsed.subjectId, null);
  assert.equal(parsed.subjectName, null);
  assert.equal(parsed.intent, "collect");
});

test("a subject code in the command is matched", async () => {
  const parsed = await parseCommand("Collect BCS301 question bank", SUBJECTS);
  assert.equal(parsed.subjectId, "s-ds");
  assert.deepEqual(parsed.kinds, ["question-bank"]);
});
