import type { MetadataRoute } from "next";

import { all } from "@/lib/db";
import { SITE } from "@/lib/site";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [universities, courses, subjects, resources] = await Promise.all([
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
    ...universities.map(({ slug }) => `/universities/${slug}`),
    ...courses.map(({ slug }) => `/courses/${slug}`),
    ...subjects.map(({ slug }) => `/subjects/${slug}`),
    ...resources.map(({ slug }) => `/resource/${slug}`),
  ];

  return paths.map((path) => ({ url: new URL(path, SITE.url).toString() }));
}
