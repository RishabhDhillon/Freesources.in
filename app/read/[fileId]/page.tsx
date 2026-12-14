import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { PDFDocument } from "pdf-lib";

import PdfReader from "@/components/pdf-reader";
import { getCurrentUser } from "@/lib/auth";
import { one } from "@/lib/db";
import { getLearner, recordViewOnce } from "@/lib/learners";
import { readStoredFile } from "@/lib/storage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type ReaderFile = {
  fileId: string;
  storageKey: string;
  originalName: string;
  sizeBytes: number;
  resourceId: string;
  resourceSlug: string;
  title: string;
  unitNo: number | null;
  categoryName: string;
  categorySlug: string;
  subjectId: string;
  subjectName: string;
  subjectCode: string | null;
  subjectSlug: string;
  semester: number;
};

type ReaderSheet = {
  sheetId: string;
  storageKey: string;
  sizeBytes: number | null;
  title: string;
  kind: string;
  unitNo: number | null;
  subjectId: string;
  subjectName: string;
  subjectCode: string | null;
  subjectSlug: string;
  semester: number;
};

/** OKNotes revision sheets are not resource files, so they are read separately. */
const SHEET_ID = /^rev_[a-z0-9]{6,40}$/i;

const SHEET_LABEL: Record<string, string> = {
  "one-page-notes": "One-page notes",
  "formula-sheet": "Formula sheet",
};

async function load(fileId: string): Promise<ReaderFile | null> {
  return (await one<ReaderFile>(
    `SELECT f.id AS fileId, f.storage_key AS storageKey, f.original_name AS originalName,
            f.size_bytes AS sizeBytes,
            r.id AS resourceId, r.slug AS resourceSlug, r.title, r.unit_no AS unitNo,
            c.name AS categoryName, c.slug AS categorySlug,
            s.id AS subjectId, s.name AS subjectName, s.code AS subjectCode,
            s.slug AS subjectSlug, s.semester
       FROM resource_files f
       JOIN resources r ON r.id = f.resource_id
       JOIN subjects s ON s.id = r.subject_id
       JOIN categories c ON c.id = r.category_id
      WHERE f.id = ? AND r.status = 'published' AND r.is_sample = 0 AND s.status = 'published'`,
    [fileId],
  )) ?? null;
}

async function loadSheet(sheetId: string): Promise<ReaderSheet | null> {
  return (await one<ReaderSheet>(
    `SELECT rs.id AS sheetId, rs.storage_key AS storageKey, rs.size_bytes AS sizeBytes,
            rs.title, rs.kind, rs.unit_no AS unitNo,
            s.id AS subjectId, s.name AS subjectName, s.code AS subjectCode,
            s.slug AS subjectSlug, s.semester
       FROM revision_sheets rs
       JOIN subjects s ON s.id = rs.subject_id
      WHERE rs.id = ? AND s.status = 'published'`,
    [sheetId],
  )) ?? null;
}

/** The page count is read from the stored PDF itself, never estimated. */
async function countPages(storageKey: string, sizeBytes: number | null): Promise<number | null> {
  try {
    if (sizeBytes === null || sizeBytes <= 30 * 1024 * 1024) {
      const bytes = await readStoredFile(storageKey);
      const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
      return doc.getPageCount();
    }
  } catch {
    return null;
  }
  return null;
}

export async function generateMetadata({ params }: { params: Promise<{ fileId: string }> }): Promise<Metadata> {
  const { fileId } = await params;
  if (SHEET_ID.test(fileId)) {
    const sheet = await loadSheet(fileId);
    if (!sheet) return { title: "Document not found", robots: { index: false, follow: false } };
    return {
      title: `Read: ${sheet.title}`,
      robots: { index: false, follow: true },
    };
  }
  const file = await load(fileId);
  if (!file) return { title: "Document not found", robots: { index: false, follow: false } };
  return {
    title: `Read: ${file.title}`,
    description: `Read ${file.title} for ${file.subjectName} with Parrot AI beside the page.`,
    // The reader itself is a private study surface; the public resource page is
    // the canonical, crawlable version of this document.
    robots: { index: false, follow: true },
  };
}

export default async function ReaderPage({ params }: { params: Promise<{ fileId: string }> }) {
  const { fileId } = await params;
  const user = await getCurrentUser();
  if (!user) redirect(`/learner?next=${encodeURIComponent(`/read/${fileId}`)}`);

  const learner = await getLearner(user.id);
  // The university the student already saved. It is sent to Parrot as academic
  // context only; no email, token or personal detail leaves the server.
  const academic = {
    university: learner?.universityName ?? null,
    course: learner?.course ?? null,
    branch: learner?.branch ?? null,
  };

  if (SHEET_ID.test(fileId)) {
    const sheet = await loadSheet(fileId);
    if (!sheet) notFound();
    const unitNo = sheet.unitNo === null || sheet.unitNo === undefined ? null : Number(sheet.unitNo);
    const categoryName = SHEET_LABEL[sheet.kind] ?? "Key-concept sheet";
    return (
      <PdfReader
        fileId={sheet.sheetId}
        resourceSlug={sheet.subjectSlug}
        title={sheet.title}
        fileName={`${sheet.subjectCode ?? "oknotes"}-unit${unitNo ?? ""}-${sheet.kind}.pdf`}
        pageCount={await countPages(sheet.storageKey, sheet.sizeBytes === null ? null : Number(sheet.sizeBytes))}
        subjectName={sheet.subjectName}
        subjectCode={sheet.subjectCode}
        semester={sheet.semester}
        unitNo={unitNo}
        categoryName={categoryName}
        pdfUrl={`/api/revision/${sheet.sheetId}?preview=1`}
        downloadUrl={`/api/revision/${sheet.sheetId}`}
        backHref={`/subjects/${sheet.subjectSlug}`}
        backLabel="Subject page"
        {...academic}
      />
    );
  }

  const file = await load(fileId);
  if (!file) notFound();

  await recordViewOnce(user.id, file.resourceId, file.subjectId);

  return (
    <PdfReader
      fileId={file.fileId}
      resourceSlug={file.resourceSlug}
      title={file.title}
      fileName={file.originalName}
      pageCount={await countPages(file.storageKey, file.sizeBytes)}
      subjectName={file.subjectName}
      subjectCode={file.subjectCode}
      semester={file.semester}
      unitNo={file.unitNo}
      categoryName={file.categoryName}
      {...academic}
    />
  );
}
