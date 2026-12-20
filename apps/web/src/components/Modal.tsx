import { X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";

/**
 * Accessible modal built on the native <dialog> element.
 *
 * `showModal()` gives us the hard parts for free: the rest of the page becomes
 * inert (focus is trapped in the dialog), Escape fires `cancel`, and the
 * dialog sits in the top layer. On top of that we move focus to the element
 * marked `data-autofocus` and give focus back to the trigger on close.
 *
 * Render it only while open; unmounting closes it.
 */
export function Modal({
  title,
  titleId,
  onClose,
  children,
}: {
  title: ReactNode;
  titleId: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previouslyFocused =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    dialog.showModal();
    dialog.querySelector<HTMLElement>("[data-autofocus]")?.focus();

    return () => {
      dialog.close();
      previouslyFocused?.focus();
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={(e) => {
        // Escape: let React state decide, so the dialog unmounts cleanly.
        e.preventDefault();
        onClose();
      }}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-[6px] border border-border bg-surface p-0 text-ink backdrop:bg-ink/30"
    >
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <h2 id={titleId} className="text-base font-semibold text-ink">
          {title}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close dialog"
          className="rounded-[4px] p-1 text-ink-subtle hover:bg-surface-subtle hover:text-ink"
        >
          <X size={16} strokeWidth={1.75} />
        </button>
      </div>
      {children}
    </dialog>
  );
}
