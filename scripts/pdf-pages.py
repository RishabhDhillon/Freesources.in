#!/usr/bin/env python3
"""Rasterise the first N pages of a PDF to PNG for OCR.

Used by `scripts/publish-pyq.mjs` when a paper is a scan with no text layer.
Post-processing a scan only ever extracts the printed text for verification; the
published file is always the original PDF, never a re-encoded copy.

Usage: python scripts/pdf-pages.py <pdf> <out-dir> [max-pages]

Prints one JSON object: {"pages": <total>, "rendered": ["/abs/p1.png", ...]}
Exits non-zero (with a message on stderr) when PyMuPDF is unavailable, so the
caller can report "OCR unavailable" instead of silently treating a scan as
unverifiable-for-the-wrong-reason.
"""

import json
import os
import sys


def main() -> int:
    if len(sys.argv) < 3:
        print("usage: pdf-pages.py <pdf> <out-dir> [max-pages]", file=sys.stderr)
        return 2
    pdf, out_dir = sys.argv[1], sys.argv[2]
    max_pages = int(sys.argv[3]) if len(sys.argv) > 3 else 2

    try:
        import pymupdf  # type: ignore
    except ImportError:
        try:
            import fitz as pymupdf  # type: ignore
        except ImportError:
            print("PyMuPDF is not installed (pip install pymupdf)", file=sys.stderr)
            return 3

    os.makedirs(out_dir, exist_ok=True)
    doc = pymupdf.open(pdf)
    rendered = []
    for index in range(min(max_pages, doc.page_count)):
        target = os.path.abspath(os.path.join(out_dir, f"p{index + 1}.png"))
        doc[index].get_pixmap(dpi=300).save(target)
        rendered.append(target)
    print(json.dumps({"pages": doc.page_count, "rendered": rendered}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
