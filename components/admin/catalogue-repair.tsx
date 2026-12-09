"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Wrench } from "lucide-react";

type RepairResult = {
  resourcesPublished: number;
  sheetsCompleted: number;
  hashesBackfilled: number;
  duplicatesHidden: number;
  skipped: number;
  notes: string[];
};

export default function CatalogueRepair() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function repair() {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/admin/catalogue/health", { method: "POST" });
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        repair?: RepairResult;
      };
      if (!response.ok) throw new Error(data.error || `Repair failed (${response.status})`);
      const repair = data.repair;
      setMessage(
        repair
          ? `Repaired: ${repair.resourcesPublished} resource(s) published, ${repair.sheetsCompleted} sheet(s) completed, ${repair.hashesBackfilled} hash(es) backfilled, ${repair.duplicatesHidden} duplicate(s) hidden, ${repair.skipped} skipped.`
          : "Repair finished.",
      );
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Repair failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <button type="button" onClick={() => void repair()} disabled={busy} className="btn btn-primary btn-sm w-fit">
        {busy ? <Loader2 size={13} className="animate-spin" /> : <Wrench size={13} />}
        Repair safe records
      </button>
      <p className="text-[0.68rem] text-muted">
        Publishes complete non-sample drafts whose file exists, and fills missing sheet metadata. Missing objects,
        unknown units and sample rows are left untouched.
      </p>
      {message && <p className="text-[0.7rem] text-primary">{message}</p>}
      {error && <p className="text-[0.7rem] text-red-700">{error}</p>}
    </div>
  );
}
