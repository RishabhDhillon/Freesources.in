import type { MetadataRoute } from "next";

import { all } from "@/lib/db";
import { SITE } from "@/lib/site";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [universities, courses, subjects, resources, categoryPages, unitPages, noteSubjects, paperSubjects] = await Promise.all([
    all<{ slug: string }>("SELECT slug FROM universities"),
    all<{ slug: string }>(
      `SELECT DISTINCT p.slug
         FROM programmes p
         JOIN resources r ON r.programme_id = p.id
        WHERE r.status = 'published' AND r.is_sample = 0`,
    ),
    all<{ slug: string }>(
      `SELECT DISTINCT s.slug
         FROM subjects s
         JOIN resources r ON r.subject_id = s.id
        WHERE r.status = 'published' AND r.is_sample = 0 AND s.is_sample = 0`,
    ),
    all<{ slug: string }>(
      "SELECT slug FROM resources WHERE status = 'published' AND is_sample = 0",
    ),
    // Subject/category and unit pages are the pages that actually answer
    // "BCS301 PYQ" and "AKTU semester 3 notes"; only real ones are listed.
    all<{ subject: string; category: string }>(
      `SELECT DISTINCT s.slug AS subject, c.slug AS category
         FROM resources r
         JOIN subjects s ON s.id = r.subject_id
         JOIN categories c ON c.id = r.category_id
        WHERE r.status = 'published' AND r.is_sample = 0 AND s.is_sample = 0 AND s.status = 'published'`,
    ),
        all<{ subject: string; category: string; unit: number }>(
      `SELECT DISTINCT s.slug AS subject, c.slug AS category, r.unit_no AS unit
         FROM resources r
         JOIN subjects s ON s.id = r.subject_id
         JOIN categories c ON c.id = r.category_id
        WHERE r.status = 'published' AND r.is_sample = 0
          AND s.is_sample = 0
          AND s.status = 'published' AND r.unit_no IS NOT NULL`,
    ),
    // Per-subject notes and paper landing pages, only where the subject really
    // has something filed; an empty landing page is not worth indexing.
    all<{ slug: string }>(
      `SELECT DISTINCT s.slug
         FROM subjects s
         JOIN resources r ON r.subject_id = s.id
         JOIN categories c ON c.id = r.category_id
        WHERE r.status = 'published' AND r.is_sample = 0 AND s.is_sample = 0 AND s.status = 'published'
          AND c.group_slug = 'notes'`,
    ),
    all<{ slug: string }>(
      `SELECT DISTINCT s.slug
         FROM subjects s
         JOIN resources r ON r.subject_id = s.id
         JOIN categories c ON c.id = r.category_id
        WHERE r.status = 'published' AND r.is_sample = 0 AND s.is_sample = 0 AND s.status = 'published'
          AND c.group_slug = 'pyq'`,
    ),
  ]);
  const paths = [
    "/",
    "/universities",
    "/resources",
    "/pyqs",
    "/notes",
    "/syllabus",
    "/about",
    "/advertise",
    "/blog",
    "/community",
    "/contact",
    "/disclaimer",
    "/dmca",
    "/faq",
    "/privacy",
    "/terms",
    "/learners",
    "/aktu-semester-3",
    ...universities.map(({ slug }) => `/universities/${slug}`),
    ...courses.map(({ slug }) => `/courses/${slug}`),
    ...subjects.map(({ slug }) => `/subjects/${slug}`),
    ...noteSubjects.map(({ slug }) => `/notes/${slug}`),
    ...paperSubjects.map(({ slug }) => `/pyqs/${slug}`),
    ...categoryPages.map(({ subject, category }) => `/subjects/${subject}/${category}`),
    ...unitPages.map(({ subject, category, unit }) => `/subjects/${subject}/${category}/${unit}`),
    ...resources.map(({ slug }) => `/resource/${slug}`),
  ];

  return paths.map((path) => ({ url: new URL(path, SITE.url).toString() }));
}
