"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useState,
  useEffect,
} from "react";
import { Check, Info, X, type LucideIcon } from "lucide-react";

export type ToastVariant = "success" | "error" | "info";

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface Toast {
  id: string;
  message: string;
  variant: ToastVariant;
  duration: number;
  actions?: ToastAction[];
}

interface ToastContextValue {
  toasts: Toast[];
  showToast: (
    message: string,
    options?: { variant?: ToastVariant; duration?: number; actions?: ToastAction[] }
  ) => void;
  dismissToast: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used within <ToastProvider>");
  return ctx;
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback<ToastContextValue["showToast"]>(
    (message, options = {}) => {
      const id = crypto.randomUUID();
      const toast: Toast = {
        id,
        message,
        variant: options.variant ?? "info",
        duration: options.duration ?? 3000,
        actions: options.actions,
      };
      setToasts((prev) => [...prev, toast]);
    },
    []
  );

  return (
    <ToastContext.Provider value={{ toasts, showToast, dismissToast }}>
      {children}
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </ToastContext.Provider>
  );
}

// UI round 2 (2026-12-01): glyphs (✓ ✕ ℹ) replaced with lucide
// icons — same variants, position and timing.
const VARIANT_STYLES: Record<ToastVariant, { bg: string; border: string; icon: LucideIcon }> = {
  success: {
    bg: "bg-white",
    border: "border-success/30",
    icon: Check,
  },
  error: {
    bg: "bg-white",
    border: "border-danger/30",
    icon: X,
  },
  info: {
    bg: "bg-white",
    border: "border-info/30",
    icon: Info,
  },
};

const VARIANT_ICON_COLORS: Record<ToastVariant, string> = {
  success: "text-success",
  error: "text-danger",
  info: "text-info",
};

function ToastContainer({
  toasts,
  onDismiss,
}: {
  toasts: Toast[];
  onDismiss: (id: string) => void;
}) {
  return (
    <div
      className="fixed top-4 right-4 z-[9999] space-y-2 pointer-events-none"
      aria-live="polite"
      aria-atomic="true"
    >
      {toasts.map((toast) => (
        <ToastItem key={toast.id} toast={toast} onDismiss={onDismiss} />
      ))}
    </div>
  );
}

function ToastItem({
  toast,
  onDismiss,
}: {
  toast: Toast;
  onDismiss: (id: string) => void;
}) {
  const style = VARIANT_STYLES[toast.variant];
  const iconColor = VARIANT_ICON_COLORS[toast.variant];
  const VariantIcon = style.icon;

  useEffect(() => {
    const timer = setTimeout(() => onDismiss(toast.id), toast.duration);
    return () => clearTimeout(timer);
  }, [toast.id, toast.duration, onDismiss]);

  return (
    <div
      className={`pointer-events-auto flex items-center gap-3 ${style.bg} ${style.border} border rounded-lg shadow-lg px-4 py-3 min-w-[280px] max-w-[400px] animate-slide-in`}
      role="status"
    >
      <VariantIcon size={20} strokeWidth={1.75} aria-hidden="true" className={`shrink-0 ${iconColor}`} />
      <span className="text-sm text-gray-800 flex-1">{toast.message}</span>
      {toast.actions?.map((action) => (
        <button
          key={action.label}
          type="button"
          onClick={() => {
            action.onClick();
            onDismiss(toast.id);
          }}
          className="text-sm font-semibold text-blue-600 hover:text-blue-700 whitespace-nowrap"
        >
          {action.label}
        </button>
      ))}
      <button
        type="button"
        onClick={() => onDismiss(toast.id)}
        className="text-gray-400 hover:text-gray-600 shrink-0"
        aria-label="Dismiss"
      >
        <X size={16} strokeWidth={1.75} aria-hidden="true" />
      </button>
    </div>
  );
}
