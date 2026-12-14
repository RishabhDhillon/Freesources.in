"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Bird, Lightbulb, Wand2 } from "lucide-react";

export type SelectionAction = "ask" | "explain" | "simplify";

export type SelectionActionRequest = {
  id: number;
  selection: string;
  message: string;
  mode: string;
  send: boolean;
};

type Anchor = { text: string; top: number; bottom: number; left: number; right: number };

const POPOVER_WIDTH = 268;
const POPOVER_HEIGHT = 44;
const GAP = 8;

/**
 * A small menu that follows the student's text selection in the PDF reader.
 *
 * The page text layer is ordinary absolutely positioned spans, so the native
 * selection behaves normally: nothing here prevents copying, drag-select or
 * keyboard selection. The menu only reads the finished selection and is
 * hidden again when the selection collapses or the student clicks elsewhere.
 */
export default function SelectionPopover({
  root,
  onAction,
}: {
  root: { current: HTMLElement | null };
  onAction: (text: string, action: SelectionAction) => void;
}) {
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const [mounted, setMounted] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => setMounted(true), []);

  const hide = useCallback(() => setAnchor(null), []);

  const capture = useCallback(() => {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
      setAnchor(null);
      return;
    }
    const range = selection.getRangeAt(0);
    const container = range.commonAncestorContainer;
    const element = container.nodeType === 1 ? (container as Element) : container.parentElement;
    if (!root.current || !element || !root.current.contains(element)) {
      setAnchor(null);
      return;
    }
    // A selection inside the chat box or a form field is not a document quote.
    if (element.closest("input, textarea, select, [contenteditable='true'], [data-parrot-panel]")) {
      setAnchor(null);
      return;
    }
    const text = selection.toString().replace(/\s+/g, " ").trim();
    if (text.length < 3) {
      setAnchor(null);
      return;
    }
    const rect = range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      setAnchor(null);
      return;
    }
    setAnchor({
      text: text.slice(0, 1500),
      top: rect.top,
      bottom: rect.bottom,
      left: rect.left,
      right: rect.right,
    });
  }, [root]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    function onPointerUp() {
      if (timer) clearTimeout(timer);
      // Mobile browsers settle the selection a moment after the touch ends.
      timer = setTimeout(capture, 30);
    }
    function onKeyUp(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setAnchor(null);
        return;
      }
      if (event.shiftKey || event.key.startsWith("Arrow")) onPointerUp();
    }
    function onPointerDown(event: PointerEvent) {
      if (menuRef.current && event.target instanceof Node && menuRef.current.contains(event.target)) return;
      setAnchor(null);
    }
    function onSelectionChange() {
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed) setAnchor(null);
    }

    document.addEventListener("mouseup", onPointerUp);
    document.addEventListener("touchend", onPointerUp);
    document.addEventListener("keyup", onKeyUp);
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("selectionchange", onSelectionChange);
    // The anchor is a viewport rectangle, so any scroll moves it away from the text.
    window.addEventListener("scroll", hide, true);

    return () => {
      if (timer) clearTimeout(timer);
      document.removeEventListener("mouseup", onPointerUp);
      document.removeEventListener("touchend", onPointerUp);
      document.removeEventListener("keyup", onKeyUp);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("selectionchange", onSelectionChange);
      window.removeEventListener("scroll", hide, true);
    };
  }, [capture, hide]);

  const position = useMemo(() => {
    if (!anchor) return null;
    const viewportWidth = window.innerWidth;
    const left = Math.min(
      Math.max(GAP, anchor.left + (anchor.right - anchor.left) / 2 - POPOVER_WIDTH / 2),
      viewportWidth - POPOVER_WIDTH - GAP,
    );
    let top = anchor.top - POPOVER_HEIGHT - GAP;
    if (top < GAP) top = anchor.bottom + GAP;
    return { left, top };
  }, [anchor]);

  if (!mounted || !anchor || !position) return null;

  function choose(action: SelectionAction) {
    const text = anchor?.text ?? "";
    setAnchor(null);
    onAction(text, action);
  }

  return createPortal(
    <div
      ref={menuRef}
      role="toolbar"
      aria-label="Ask Parrot about the selected text"
      style={{ position: "fixed", left: position.left, top: position.top, width: POPOVER_WIDTH }}
      className="z-[80] flex items-center gap-0.5 rounded-xl border border-line bg-surface p-1 shadow-xl"
    >
      <button
        type="button"
        onClick={() => choose("ask")}
        className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[0.7rem] font-medium text-primary hover:bg-mint"
      >
        <Bird size={13} /> Ask Parrot
      </button>
      <span className="h-5 w-px bg-line" aria-hidden="true" />
      <button
        type="button"
        onClick={() => choose("explain")}
        title="Explain this passage"
        className="inline-flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[0.7rem] text-ink hover:bg-surface-2"
      >
        <Lightbulb size={13} /> Explain
      </button>
      <button
        type="button"
        onClick={() => choose("simplify")}
        title="Simplify this passage"
        className="inline-flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[0.7rem] text-ink hover:bg-surface-2"
      >
        <Wand2 size={13} /> Simplify
      </button>
    </div>,
    document.body,
  );
}
