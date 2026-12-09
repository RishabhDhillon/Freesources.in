/**
 * Verification fixtures for Acquisition Crawler v2.
 *
 *   npm run verify:fixtures          (bun scripts/make-fixtures.ts)
 *
 * Writes PDFs into tests/fixtures/pdf/. Each one is built in memory first, so
 * the tests can call `buildFixture()` without touching the filesystem.
 *
 * Fixture list (spec Phase 1):
 *   fake-seo-2p-notes  two pages of thin web-article "notes"
 *   typed-notes-30p    30 typed pages with unit headings and subject code
 *   typed-50p          50 typed pages, used for the 10 s budget check
 *   scanned-40p        40 image-only pages, no text layer
 *   pyq-3p-legit       a 3-page question paper with printed markers
 *   wrong-subject      typed notes that name a different subject code
 *   encrypted          a password-protected PDF
 *   active-content     a PDF with a JavaScript OpenAction
 */
import fs from "node:fs";
import path from "node:path";

import { PDFDocument, PDFName, StandardFonts, rgb } from "pdf-lib";

export const FIXTURE_NAMES = [
  "fake-seo-2p-notes",
  "typed-notes-30p",
  "typed-50p",
  "scanned-40p",
  "pyq-3p-legit",
  "wrong-subject",
  "encrypted",
  "active-content",
] as const;

export type FixtureName = (typeof FIXTURE_NAMES)[number];

const SUBJECT = "Data Structures";
const CODE = "BCS301";
const WRONG_CODE = "BCS401";
const UNITS = [
  "Unit 1 Introduction to data structures arrays linked lists stacks queues",
  "Unit 2 Trees binary search trees heaps graphs traversal breadth depth first",
  "Unit 3 Sorting searching algorithms hashing collision resolution",
  "Unit 4 Complexity analysis asymptotic notations recurrence relations",
];

/** Deterministic word source: varied text, no network, same bytes every run. */
const WORDS = (
  "algorithm array pointer node recursion stack queue heap graph tree traversal complexity " +
  "search sort hash collision insertion deletion balance rotation degree leaf root edge vertex " +
  "path cycle weight matrix list map set index memory allocation pointer reference iterator " +
  "structure abstract definition theorem proof example exercise unit syllabus semester course " +
  "student teacher lecture notes diagram figure table summary revision question answer solution"
).split(/\s+/);

function filler(seed: number, count: number): string {
  const out: string[] = [];
  let value = seed * 2654435761;
  for (let i = 0; i < count; i += 1) {
    value = (value * 1103515245 + 12345) % 2147483648;
    out.push(WORDS[value % WORDS.length]);
  }
  return out.join(" ");
}

async function typedDocument(options: {
  pages: number;
  code: string;
  producer: string;
  title: string;
  header?: string[];
  boilerplate?: boolean;
}): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.setProducer(options.producer);
  doc.setCreator(options.producer);
  doc.setTitle(options.title);
  const font = await doc.embedFont(StandardFonts.Helvetica);

  for (let pageNo = 1; pageNo <= options.pages; pageNo += 1) {
    const page = doc.addPage([595, 842]);
    let y = 800;
    const write = (line: string, size = 11) => {
      page.drawText(line.slice(0, 110), { x: 48, y, size, font, color: rgb(0.1, 0.1, 0.1) });
      y -= size + 6;
    };
    write(options.title, 15);
    if (options.header) for (const line of options.header) write(line, 12);
    write(`Subject code ${options.code} · Semester 3`, 11);
    write(UNITS[(pageNo - 1) % UNITS.length], 12);
    for (let line = 0; line < 8; line += 1) {
      const text = filler(pageNo * 31 + line, 24);
      write(text);
    }
    if (options.boilerplate) {
      write("In this article we will cover the most important questions.");
      write("In conclusion, these notes are all you need for the exam.");
      write("Click here to download the full PDF and share this post.");
    }
    write(`Page ${pageNo}`, 9);
  }

  return Buffer.from(await doc.save());
}

const PNG_1PX = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

async function scannedDocument(pages: number): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.setProducer("CamScanner");
  const image = await doc.embedPng(PNG_1PX);
  for (let pageNo = 0; pageNo < pages; pageNo += 1) {
    const page = doc.addPage([595, 842]);
    page.drawImage(image, { x: 0, y: 0, width: 595, height: 842 });
  }
  return Buffer.from(await doc.save());
}

async function questionPaper(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.setProducer("Microsoft Word");
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let pageNo = 1; pageNo <= 3; pageNo += 1) {
    const page = doc.addPage([595, 842]);
    const lines = [
      `Printed Pages: 3                                Roll No: 0000000`,
      `B.TECH (SEM III) THEORY EXAMINATION 2023-24`,
      `${SUBJECT}`,
      `Time: 3 Hours                                  Max Marks: 70`,
      `Subject Code: ${CODE}`,
      pageNo === 1 ? "SECTION A" : pageNo === 2 ? "SECTION B" : "SECTION C",
      "1. Attempt all questions in brief. 2 x 7 = 14",
      "(a) Define a linked list and give one application.",
      "(b) Compare a stack and a queue with an example each.",
    ];
    lines.forEach((line, index) => {
      page.drawText(line.slice(0, 110), { x: 48, y: 790 - index * 22, size: 11, font });
    });
  }
  return Buffer.from(await doc.save());
}

/** A password-protected PDF: real /Encrypt dictionary, no readable content. */
function encryptedDocument(): Buffer {
  return Buffer.from(
    [
      "%PDF-1.4",
      "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj",
      "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj",
      "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >> endobj",
      "4 0 obj << /Filter /Standard /V 1 /R 2 /O <00> /U <00> /P -4 >> endobj",
      "trailer << /Root 1 0 R /Size 5 /Encrypt 4 0 R >>",
      "%%EOF",
    ].join("\n"),
    "latin1",
  );
}

async function activeContentDocument(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let pageNo = 1; pageNo <= 3; pageNo += 1) {
    const page = doc.addPage([595, 842]);
    page.drawText(`Unit ${pageNo} Data structures notes with a JavaScript action attached.`, {
      x: 48,
      y: 780,
      size: 12,
      font,
    });
  }
  const action = doc.context.obj({
    Type: "Action",
    S: "JavaScript",
    JS: "app.alert('fixture');",
  });
  doc.catalog.set(PDFName.of("OpenAction"), doc.context.register(action));
  // Object streams are compressed, so a byte-level marker scan cannot see the
  // action inside them. A real sample keeps its catalog uncompressed here so
  // the fixture exercises the scanner honestly.
  return Buffer.from(await doc.save({ useObjectStreams: false }));
}

export async function buildFixture(name: FixtureName): Promise<Buffer> {
  switch (name) {
    case "fake-seo-2p-notes":
      return await typedDocument({
        pages: 2,
        code: CODE,
        producer: "Skia/PDF",
        title: `${SUBJECT} notes PDF download`,
        boilerplate: true,
      });
    case "typed-notes-30p":
      return await typedDocument({ pages: 30, code: CODE, producer: "Microsoft Word", title: `${SUBJECT} unit wise notes` });
    case "typed-50p":
      return await typedDocument({ pages: 50, code: CODE, producer: "Microsoft Word", title: `${SUBJECT} complete notes` });
    case "scanned-40p":
      return await scannedDocument(40);
    case "pyq-3p-legit":
      return await questionPaper();
    case "wrong-subject":
      return await typedDocument({
        pages: 16,
        code: WRONG_CODE,
        producer: "Microsoft Word",
        title: "Operating Systems unit wise notes",
      });
    case "encrypted":
      return encryptedDocument();
    case "active-content":
      return await activeContentDocument();
  }
}

export async function writeFixtures(directory: string): Promise<string[]> {
  fs.mkdirSync(directory, { recursive: true });
  const written: string[] = [];
  for (const name of FIXTURE_NAMES) {
    const file = path.join(directory, `${name}.pdf`);
    fs.writeFileSync(file, await buildFixture(name));
    written.push(file);
  }
  return written;
}

const invokedDirectly =
  typeof process !== "undefined" && process.argv[1] ? /make-fixtures(\.[cm]?[jt]s)?$/.test(process.argv[1]) : false;

if (invokedDirectly) {
  const target = path.join(process.cwd(), "tests", "fixtures", "pdf");
  const files = await writeFixtures(target);
  console.log(`Wrote ${files.length} fixtures to ${target}`);
  for (const file of files) console.log(`  ${path.basename(file)}`);
}
