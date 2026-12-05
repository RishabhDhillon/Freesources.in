/**
 * Generates representative OKNotes PDFs so the rendered output can be checked
 * visually and by text extraction before any bulk regeneration.
 *
 *   npx tsx scripts/pdf-sample.ts
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { buildRevisionPdf, type RevisionPdfMeta } from "../lib/academic/revision-pdf";
import { buildParrotPdf } from "../lib/parrot-pdf";

const BODY = `## Important definitions

- **Propagation delay** — the time a logic gate takes to change its output after an input changes; measured between 50% voltage points, \\(t_{pd} = (t_{PHL} + t_{PLH})/2\\).
- **Noise margin** — the voltage a signal may deviate before a gate misreads it: \\(NM_H = V_{OH} - V_{IH}\\) and \\(NM_L = V_{IL} - V_{OL}\\).
- **Fan-out** — the number of gate inputs one output can drive without leaving its guaranteed logic levels.
- **Asymptotic cost** — for a balanced search tree the height is \\(\\Theta(\\log n)\\), so every lookup is \\(O(\\log n)\\).

## Key concepts

- Boolean algebra reduces a circuit before it is built, so fewer gates carry the same function: \\(Y = \\overline{A}BC + A\\overline{B}C + ABC\\) simplifies to \\(Y = AC + BC\\).
- A Karnaugh map groups adjacent 1s in powers of two — 1, 2, 4, 8 — and every group must be as large as possible.
- **De Morgan's theorems**: \\(\\overline{A \\cdot B} = \\overline{A} + \\overline{B}\\) and \\(\\overline{A + B} = \\overline{A} \\cdot \\overline{B}\\).
- Greek and operators must survive: \\(\\alpha + \\beta \\le \\gamma\\), \\(\\Sigma x_i^2\\), \\(\\int_0^1 x\\,dx = \\frac{1}{2}\\), \\(\\sqrt{2} \\approx 1.414\\).

## Formulas

| Quantity | Expression | Units | Condition |
| --- | --- | --- | --- |
| Power dissipation | \\(P = V_{CC} \\times I_{CC}\\) | mW | static, no load |
| Propagation delay | \\(t_{pd} = \\frac{t_{PHL} + t_{PLH}}{2}\\) | ns | 50% to 50% |
| Maximum clock frequency | \\(f_{max} = \\frac{1}{t_{pd} \\times N}\\) | MHz | N stages between registers |

## Algorithms and steps

- Designing a combinational circuit
-   1. Write the truth table from the specification.
-   2. Derive the sum-of-products expression for every output where Y = 1.
-   3. Minimise with a K-map or the Quine–McCluskey method.
-   4. Implement with NAND gates only, using \\(Y = \\overline{\\overline{Y}}\\).

## Worked example

- Simplify \\(F(A,B,C) = \\sum m(1,3,5,7)\\). All four minterms have \\(C = 1\\), so \\(F = C\\). The gate count falls from 4 AND gates to 1 buffer.

## Common mistakes

- Ignoring the unit of \\(t_{pd}\\) when computing \\(f_{max}\\): nanoseconds must become \\(10^{-9}\\) seconds.
- Forgetting that NAND is universal but XOR is not.
- Writing \\(A + \\overline{A}B = A + B\\) as \\(A \\cdot B\\) — the absorption law applies only to the sum form.

## Quick revision questions

-   1. State De Morgan's theorems and prove one with a truth table.
-   2. A gate has \\(t_{PHL} = 8\\) ns and \\(t_{PLH} = 12\\) ns. Find \\(t_{pd}\\).
-   3. Why does a CMOS gate draw almost no static current?
`;

/** A body long enough to need several pages, for pagination checks. */
const LONG_BODY = [BODY, BODY.replace("## Formulas", "## Formulas (continued)"), BODY.replace("## Key concepts", "## Key concepts (part 2)")].join("\n");

const META: RevisionPdfMeta = {
  title: "Digital Electronics — Unit 2: Combinational Logic",
  subjectName: "Digital Electronics",
  subjectCode: "BCS302",
  semester: 3,
  unitNo: 2,
  unitTitle: "Combinational Logic Design",
  kindLabel: "Key-concept sheet",
  schemeLabel: "B.Tech CSE 2023-24",
  generatedAt: new Date().toISOString().slice(0, 10),
  verificationLabel: "Source-grounded (official AKTU unit topics); not human-reviewed",
  sourceRefs: ["AKTU B.Tech CSE 2023-24 syllabus, BCS302 unit 2"],
};

async function main() {
  const outDir = path.join(process.cwd(), "storage", "samples");
  await mkdir(outDir, { recursive: true });

  const files: [string, Buffer][] = [];

  files.push(["sample-key-concepts.pdf", Buffer.from(await buildRevisionPdf(META, BODY))]);
  files.push(["sample-multi-page.pdf", Buffer.from(await buildRevisionPdf({ ...META, kindLabel: "Formula sheet" }, LONG_BODY))]);
  files.push([
    "sample-one-page.pdf",
    Buffer.from(
      await buildRevisionPdf(
        { ...META, title: "Digital Electronics — Unit 2 One-Page Revision", kindLabel: "One-page revision notes" },
        LONG_BODY,
      ),
    ),
  ]);
  files.push([
    "sample-parrot.pdf",
    Buffer.from(
      await buildParrotPdf({
        title: "Karnaugh maps explained",
        subtitle: "Unit 2 · Combinational Logic",
        body: BODY,
      }),
    ),
  ]);

  for (const [name, bytes] of files) {
    await writeFile(path.join(outDir, name), bytes);
    console.log(`${name}: ${bytes.byteLength} bytes`);
  }
  console.log(`written to ${outDir}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
