import { GraduationCap } from "lucide-react";

/**
 * The single university badge used everywhere a learner's university appears.
 * Callers pass the joined short name, so the label always comes from the
 * `universities` table.
 */
export default function UniversityTag({
  shortName,
  name,
  size = "sm",
}: {
  shortName: string;
  name?: string | null;
  size?: "sm" | "md";
}) {
  return (
    <span
      title={name ?? shortName}
      className={`inline-flex items-center gap-1 rounded-full border border-primary/20 bg-mint px-2 py-0.5 font-medium text-primary ${
        size === "md" ? "text-xs" : "text-[0.68rem]"
      }`}
    >
      <GraduationCap size={size === "md" ? 13 : 11} aria-hidden="true" />
      {shortName}
    </span>
  );
}
