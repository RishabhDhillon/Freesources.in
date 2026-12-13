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

export async function generateMetadata({ params }: { params: Promise<{ fileId: string }> }): Promise<Metadata> {
  const { fileId } = await params;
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

  const file = await load(fileId);
  if (!file) notFound();

  await recordViewOnce(user.id, file.resourceId, file.subjectId);
  // The university the student already saved. It is sent to Parrot as academic
  // context only; no email, token or personal detail leaves the server.
  const learner = await getLearner(user.id);

  // The page count is read from the stored PDF itself, never estimated.
  let pageCount: number | null = null;
  try {
    if (file.sizeBytes <= 30 * 1024 * 1024) {
      const bytes = await readStoredFile(file.storageKey);
      const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
      pageCount = doc.getPageCount();
    }
  } catch {
    pageCount = null;
  }

  return (
    <PdfReader
      fileId={file.fileId}
      resourceSlug={file.resourceSlug}
      title={file.title}
      fileName={file.originalName}
      pageCount={pageCount}
      subjectName={file.subjectName}
      subjectCode={file.subjectCode}
      semester={file.semester}
      unitNo={file.unitNo}
      categoryName={file.categoryName}
      university={learner?.universityName ?? null}
      course={learner?.course ?? null}
      branch={learner?.branch ?? null}
    />
  );
}
