import { AlertCircle, CheckCircle2, X } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useState,
  type ReactNode,
} from "react";

interface ToastItem {
  id: number;
  kind: "success" | "error";
  message: string;
}

interface ToastContextValue {
  pushToast: (message: string, kind?: "success" | "error") => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

let nextId = 1;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: number) => {
    setItems((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const pushToast = useCallback(
    (message: string, kind: "success" | "error" = "success") => {
      const id = nextId++;
      setItems((prev) => [...prev, { id, kind, message }]);
      window.setTimeout(() => {
        dismiss(id);
      }, 4000);
    },
    [dismiss],
  );

  return (
    <ToastContext.Provider value={{ pushToast }}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed right-4 bottom-4 z-50 flex flex-col gap-2"
      >
        {items.map((item) => (
          <div
            key={item.id}
            role="status"
            className={`pointer-events-auto flex min-w-[260px] max-w-sm items-center gap-2 rounded-[6px] border border-border bg-surface px-3 py-2 text-sm text-ink shadow-sm ${
              item.kind === "error"
                ? "border-l-2 border-l-danger"
                : "border-l-2 border-l-accent"
            }`}
          >
            {item.kind === "error" ? (
              <AlertCircle
                size={16}
                strokeWidth={1.75}
                className="shrink-0 text-danger"
              />
            ) : (
              <CheckCircle2
                size={16}
                strokeWidth={1.75}
                className="shrink-0 text-accent"
              />
            )}
            <span className="flex-1 text-xs leading-4">{item.message}</span>
            <button
              type="button"
              onClick={() => dismiss(item.id)}
              aria-label="Dismiss notification"
              className="rounded-[4px] p-1 text-ink-subtle hover:bg-surface-subtle hover:text-ink"
            >
              <X size={16} strokeWidth={1.75} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error("useToast must be used within ToastProvider");
  }
  return ctx;
}
