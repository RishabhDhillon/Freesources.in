import assert from "node:assert/strict";
import test from "node:test";

import { classifyDocument } from "../../lib/acquisition/doctype";

const QUESTION_PAPER = [
  "QP24DP2_290 | 16-03-2024 | Printed Page: 1 of 2",
  "Subject Code: BCS301 Roll No: 0 0 0 0 0",
  "BTECH (SEM III) THEORY EXAMINATION 2023-24",
  "DATA STRUCTURE",
  "TIME: 3HRS M.MARKS: 70",
  "Note: Attempt all Sections. If require any missing data; then choose suitably.",
  "SECTION A",
  "1. Attempt all questions in brief. 2 x 7 = 14",
  "(a) What are the various asymptotic notations?",
].join(" ");

const LAB_MANUAL = [
  "B-27, Knowledge Park - III, Greater Noida, Uttar Pradesh - 201308",
  "DEPARTMENT OF COMPUTER SCIENCE AND ENGINEERING",
  "Lab Manual For Data Structures Lab SUBJECT CODE: BCS-351",
  "Table of Contents 1. Vision and Mission of the Institute",
  "5. University Syllabus",
  "Evaluation Scheme End Semester Examination (ESE)",
  "List of Experiments mapped with COs",
].join(" ");

const COURSE_STRUCTURE = [
  "EVALUATION SCHEME & SYLLABUS OF B. TECH. FOURTH YEAR",
  "S. No. Course Code Course Title Periods Evaluation Scheme End Semester Total Credit",
  "1 BEC701 VLSI Design 3 0 0 20 10 30 - 70 - 100 3",
  "2 BEC702 Digital Signal Processing 3 0 0 20 10 30 - 70 - 100 3",
  "3 BEC703 Antenna and Wave Propagation 3 0 0 20 10 30 - 70 - 100 3",
  "4 BEC704 Microwave Engineering 3 0 0 20 10 30 - 70 - 100 3",
  "5 BEC705 Optical Communication 3 0 0 20 10 30 - 70 - 100 3",
  "6 BEC706 Wireless Communication 3 0 0 20 10 30 - 70 - 100 3",
  "7 BEC751 VLSI Lab 0 0 2 50 50 100 1",
  "8 BEC752 DSP Lab 0 0 2 50 50 100 1",
].join(" ");

test("a printed exam paper is a question paper, not an unknown document", () => {
  const result = classifyDocument(QUESTION_PAPER, 2);
  assert.equal(result.documentType, "question_paper");
  assert.ok(result.confidence >= 0.85);
  assert.deepEqual(result.subjectCodes, ["BCS301"]);
});

test("a question paper with no printed subject code is still a question paper", () => {
  const result = classifyDocument(
    "Sub Code: KCS- 301 Paper Id: 233380 Roll No. B. TECH. (SEM III) THEORY EXAMINATION 2022-23 " +
      "DATA STRUCTURE Time: 3 Hours Total Marks: 100 Note: Attempt all Sections.",
    2,
  );
  assert.equal(result.documentType, "question_paper");
});

test("a lab manual carrying exam vocabulary is not a question paper", () => {
  assert.notEqual(classifyDocument(LAB_MANUAL, 119).documentType, "question_paper");
});

test("a scheme table stays a course structure", () => {
  assert.equal(classifyDocument(COURSE_STRUCTURE, 14).documentType, "course_structure");
});

test("a scan with no text is unclassified rather than a notification", () => {
  const result = classifyDocument("", 2);
  assert.equal(result.documentType, "unknown");
  assert.equal(result.confidence, 0);
});
