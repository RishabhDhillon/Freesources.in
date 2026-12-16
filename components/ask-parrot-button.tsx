"use client";

import { Bird } from "lucide-react";

export default function AskParrotButton({
  topic,
  className = "btn btn-secondary btn-sm",
  label = "Ask Parrot AI",
}: {
  topic: string;
  className?: string;
  label?: string;
}) {
  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new CustomEvent("parrot:open", { detail: { topic } }))}
      className={className}
    >
      <Bird size={15} /> {label}
    </button>
  );
}
