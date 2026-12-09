import assert from "node:assert/strict";
import { test } from "node:test";

import { buildFixture, type FixtureName } from "../../scripts/make-fixtures";
import { verificationEnabled } from "../../lib/acquisition/pipeline";
import { OPTIONAL_STAGES, STAGES } from "../../lib/acquisition/types";
import { classifyPdf } from "../../lib/acquisition/verify/classify";
import { runVerification, type VerificationInput } from "../../lib/acquisition/verify";
import { computeTrust, decide } from "../../lib/acquisition/verify/trust";
import { assessScanQuality } from "../../lib/acquisition/verify/scan-quality";

const SUBJECT = "Data Structures";
const CODE = "BCS301";

async function verifyFixture(name: FixtureName, overrides: Partial<VerificationInput> = {}) {
  const bytes = await buildFixture(name);
  return await runVerification({
    jobId: `test-${name}`,
    bytes,
    sha256: name,
    sourceUrl: "https://aktu.ac.in/uploads/file.pdf",
    sourceCredibility: 0.3,
    isOfficialDomain: false,
    kind: "notes",
    subject: { name: SUBJECT, code: CODE, universitySlug: "aktu" },
    importMode: "crawler",
    ...overrides,
  });
}

test("fake two-page SEO notes are rejected for length", async () => {
  const report = await verifyFixture("fake-seo-2p-notes");
  assert.equal(report.decision, "reject");
  assert.ok(report.vetoes.includes("BELOW_MIN_PAGES"), `vetoes: ${report.vetoes.join(",")}`);
  assert.equal(report.pdf.pages, 2);
});

test("a three-page question paper is not rejected for length", async () => {
  const report = await verifyFixture("pyq-3p-legit", { kind: "pyq" });
  assert.equal(report.pdf.pages, 3);
  assert.ok(!report.vetoes.includes("BELOW_MIN_PAGES"), `vetoes: ${report.vetoes.join(",")}`);
  assert.notEqual(report.decision, "reject", `reasons: ${report.reasons.join(" | ")}`);
  assert.equal(report.subjectMatch.status, "matched");
});

test("notes for a different subject are rejected WRONG_SUBJECT", async () => {
  const report = await verifyFixture("wrong-subject");
  assert.equal(report.decision, "reject");
  assert.ok(report.vetoes.includes("WRONG_SUBJECT"), `vetoes: ${report.vetoes.join(",")}`);
  assert.equal(report.subjectMatch.codeFound, "BCS401");
});

test("an encrypted PDF is rejected ENCRYPTED", async () => {
  const report = await verifyFixture("encrypted");
  assert.equal(report.decision, "reject");
  assert.ok(report.vetoes.includes("ENCRYPTED"), `vetoes: ${report.vetoes.join(",")}`);
  assert.equal(report.pdf.encrypted, true);
});

test("a PDF with a JavaScript action is rejected for active content", async () => {
  const report = await verifyFixture("active-content", { kind: "syllabus", isOfficialDomain: true });
  assert.equal(report.decision, "reject");
  assert.ok(report.vetoes.includes("MALWARE_OR_ACTIVE_CONTENT"), `vetoes: ${report.vetoes.join(",")}`);
  assert.ok(report.security.flags.includes("ACTIVE_CONTENT"));
});

test("a scanned document goes to full review with NEEDS_OCR, never a rejection", async () => {
  const report = await verifyFixture("scanned-40p");
  assert.equal(report.pdfClass, "scanned");
  assert.ok(report.subjectMatch.flags.includes("NEEDS_OCR"), `flags: ${report.subjectMatch.flags.join(",")}`);
  assert.equal(report.decision, "full_review");
  assert.deepEqual(report.vetoes, []);
  assert.ok(report.trust <= 79, `trust ${report.trust} must be capped at 79 for a scan`);
});

test("typed notes with the right subject reach full review or better", async () => {
  const report = await verifyFixture("typed-notes-30p");
  assert.equal(report.pdfClass, "born_digital");
  assert.equal(report.subjectMatch.status, "matched");
  assert.ok(["full_review", "quick_review"].includes(report.decision), `decision: ${report.decision}`);
  assert.deepEqual(report.vetoes, []);
});

test("verifying a 50-page document finishes within 10 seconds", async () => {
  const started = Date.now();
  const report = await verifyFixture("typed-50p");
  const elapsed = Date.now() - started;
  assert.equal(report.pdf.pages, 50);
  assert.ok(elapsed < 10_000, `took ${elapsed} ms`);
});

test("verification never throws: an internal failure becomes full review", async () => {
  const report = await runVerification({
    jobId: "broken",
    bytes: undefined as unknown as Buffer,
    sha256: "broken",
    sourceUrl: "https://aktu.ac.in/x.pdf",
    sourceCredibility: 0.3,
    isOfficialDomain: false,
    kind: "notes",
    subject: { name: SUBJECT, code: CODE },
    importMode: "crawler",
  });
  assert.equal(report.decision, "full_review");
  assert.deepEqual(report.vetoes, ["VERIFY_ERROR"]);
  assert.ok(report.reasons.length > 0);
});

test("a file that is not a PDF is rejected, not approved", async () => {
  const report = await runVerification({
    jobId: "garbage",
    bytes: Buffer.from("this is not a pdf at all"),
    sha256: "garbage",
    sourceUrl: "https://example.test/x.pdf",
    sourceCredibility: 0.3,
    isOfficialDomain: false,
    kind: "notes",
    subject: { name: SUBJECT, code: CODE },
    importMode: "crawler",
  });
  assert.equal(report.decision, "reject");
  assert.ok(report.vetoes.includes("UNREADABLE_DOCUMENT"), `vetoes: ${report.vetoes.join(",")}`);
});

test("classifyPdf separates typed, scanned and unknown", () => {
  const typed = Array.from({ length: 8 }, (_, index) => ({ page: index + 1, textChars: 800, imageRatio: 0, aspect: 0.7 }));
  const scan = Array.from({ length: 8 }, (_, index) => ({ page: index + 1, textChars: 0, imageRatio: 1, aspect: 0.7 }));
  const hybrid = Array.from({ length: 8 }, (_, index) => ({
    page: index + 1,
    textChars: index < 3 ? 0 : 400,
    imageRatio: 1,
    aspect: 0.7,
  }));
  assert.equal(classifyPdf(typed, 30), "born_digital");
  assert.equal(classifyPdf(scan, 40), "scanned");
  assert.equal(classifyPdf(hybrid, 20), "hybrid");
  assert.equal(classifyPdf([], 0), "unknown");
});

test("trust is the weighted average of the six components", () => {
  assert.equal(
    computeTrust({ source: 1, subject: 1, authenticity: 1, completeness: 1, scan: 1, uniqueness: 1 }),
    100,
  );
  assert.equal(computeTrust({ source: 0, subject: 0, authenticity: 0, completeness: 0, scan: 0, uniqueness: 0 }), 0);
  // 0.2*0.5 + 0.25*0.5 + 0.2*0.5 + 0.15*0.5 + 0.1*0.5 + 0.1*0.5 = 0.5
  assert.equal(
    computeTrust({ source: 0.5, subject: 0.5, authenticity: 0.5, completeness: 0.5, scan: 0.5, uniqueness: 0.5 }),
    50,
  );
});

test("a veto rejects regardless of a high score, and a scan is never quick review", () => {
  assert.equal(decide({ trust: 99, vetoes: ["ENCRYPTED"], scanned: false }).decision, "reject");
  assert.equal(decide({ trust: 95, vetoes: [], scanned: false }).decision, "quick_review");
  assert.equal(decide({ trust: 95, vetoes: [], scanned: true }).decision, "full_review");
  assert.equal(decide({ trust: 10, vetoes: [], scanned: false }).decision, "reject");
});

test("scan quality prefers a text layer over an image-only document", () => {
  const scanned = Array.from({ length: 8 }, (_, index) => ({ page: index + 1, textChars: 0, imageRatio: 1, aspect: 0.7 }));
  const typed = Array.from({ length: 8 }, (_, index) => ({ page: index + 1, textChars: 900, imageRatio: 0, aspect: 0.7 }));
  assert.ok(assessScanQuality(typed, "born_digital").score > assessScanQuality(scanned, "scanned").score);
});

test("with verification_enabled off the pipeline order is exactly v1", () => {
  assert.equal(verificationEnabled({}), false);
  assert.equal(verificationEnabled({ verification_enabled: "0" }), false);
  assert.equal(verificationEnabled({ verification_enabled: "true" }), true);
  assert.equal(verificationEnabled({ verification_enabled: "1" }), true);
  // `verifying` must not be part of the linear stage order, or every v1 job
  // would pass through it and the progress percentages would move.
  assert.equal((STAGES as readonly string[]).includes("verifying"), false);
  assert.deepEqual([...OPTIONAL_STAGES], ["verifying"]);
  assert.equal(STAGES[5], "downloading");
  assert.equal(STAGES[6], "validating");
});
