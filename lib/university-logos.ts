/**
 * Official university logos served from /public/universities.
 * The database keeps `logo_url` empty, so the card falls back to initials when
 * a slug has no local file.
 */
export const UNIVERSITY_LOGOS: Record<string, string> = {
  aktu: "/universities/aktu.png",
  ignou: "/universities/ignou.svg",
  dtu: "/universities/dtu.webp",
  ccsu: "/universities/ccsu.png",
  ggsipu: "/universities/ggsipu.png",
  nsut: "/universities/nsut.png",
  du: "/universities/du.png",
  aud: "/universities/aud.png",
};

export function universityLogo(slug: string): string | null {
  return UNIVERSITY_LOGOS[slug] ?? null;
}
