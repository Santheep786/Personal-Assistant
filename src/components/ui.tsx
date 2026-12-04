import React from 'react';
import { AlertTriangle, X } from 'lucide-react';

export function Panel({
  children,
  className = '',
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`bg-white dark:bg-[#131C2B] border border-[#E4DDD0] dark:border-[#27354A] rounded-xl p-5 ${className}`}
    >
      {children}
    </section>
  );
}

export function SectionHeading({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-4 mb-4">
      <div className="min-w-0">
        <h2 className="font-display text-lg font-semibold text-[#192231] dark:text-[#EEF2F7] leading-snug">
          {title}
        </h2>
        {subtitle && (
          <p className="text-xs text-[#535E70] dark:text-[#A6B3C6] mt-0.5 leading-relaxed">{subtitle}</p>
        )}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function MetricTile({
  label,
  value,
  meta,
  tone = 'default',
}: {
  label: string;
  value: string;
  meta?: string;
  tone?: 'default' | 'positive' | 'negative' | 'warning';
}) {
  const toneClass =
    tone === 'positive'
      ? 'text-[#2F6647] dark:text-[#57B67D]'
      : tone === 'negative'
        ? 'text-[#B83B3B] dark:text-[#EA7373]'
        : tone === 'warning'
          ? 'text-[#B87914] dark:text-[#E7A83B]'
          : 'text-[#192231] dark:text-[#EEF2F7]';

  return (
    <div className="bg-white dark:bg-[#131C2B] border border-[#E4DDD0] dark:border-[#27354A] rounded-xl p-4">
      <div className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">{label}</div>
      <div className={`font-mono-num text-2xl font-semibold mt-1 tracking-tight ${toneClass}`}>
        {value}
      </div>
      {meta && <div className="text-xs text-[#535E70] dark:text-[#A6B3C6] mt-1">{meta}</div>}
    </div>
  );
}

export function ProgressTrack({
  pct,
  tone = 'green',
}: {
  pct: number;
  tone?: 'green' | 'amber' | 'red' | 'ink';
}) {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(pct) ? pct : 0));
  const fill =
    tone === 'red'
      ? 'bg-[#B83B3B]'
      : tone === 'amber'
        ? 'bg-[#B87914]'
        : tone === 'ink'
          ? 'bg-[#192231] dark:bg-[#8FA3BF]'
          : 'bg-[#2F6647]';

  return (
    <div className="w-full h-2 rounded-full bg-[#EFE9DC] dark:bg-[#1A2538] overflow-hidden">
      <div
        className={`h-full rounded-full transition-all duration-200 ${fill}`}
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}

export function EmptyState({
  title,
  description,
  actionLabel,
  onAction,
}: {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="border border-dashed border-[#D6CEC0] dark:border-[#2C3C55] rounded-xl p-8 text-center bg-[#FAF8F3]/60 dark:bg-[#1A2538]/50">
      <h3 className="font-display text-base font-semibold text-[#192231] dark:text-[#EEF2F7]">{title}</h3>
      <p className="text-sm text-[#535E70] dark:text-[#A6B3C6] mt-1.5 max-w-md mx-auto">{description}</p>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="mt-4 inline-flex items-center justify-center px-4 py-2 rounded-lg bg-[#192231] dark:bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#273347] dark:hover:bg-[#255239] transition-colors whitespace-nowrap shrink-0"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}

export function ConfirmModal({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  destructive = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#192231]/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-modal-title"
    >
      <div className="w-full max-w-md bg-white dark:bg-[#131C2B] border border-[#E4DDD0] dark:border-[#27354A] rounded-xl p-5 shadow-lg">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            {destructive && <AlertTriangle className="w-5 h-5 text-[#B83B3B] dark:text-[#EA7373] shrink-0" />}
            <h3 id="confirm-modal-title" className="font-display text-lg font-semibold text-[#192231] dark:text-[#EEF2F7]">
              {title}
            </h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close confirmation dialog"
            className="p-1.5 rounded-lg text-[#535E70] dark:text-[#A6B3C6] hover:bg-[#F3EEE3] dark:hover:bg-[#1A2538]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <p className="text-sm text-[#535E70] dark:text-[#A6B3C6] mt-2 leading-relaxed">{message}</p>
        <div className="flex items-center justify-end gap-2.5 mt-5">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7] text-xs font-semibold hover:bg-[#EFE9DC] dark:hover:bg-[#223047] transition-colors whitespace-nowrap shrink-0"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`px-4 py-2 rounded-lg text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              destructive
                ? 'bg-[#B83B3B] hover:bg-[#9C2F2F]'
                : 'bg-[#2F6647] hover:bg-[#255239]'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function GoogleSignInButton({
  onClick,
  loading = false,
  label = 'Sign in with Google',
}: {
  onClick: () => void;
  loading?: boolean;
  label?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={loading}
      className="inline-flex items-center gap-2.5 px-4 py-2 rounded-lg border border-[#DADCE0] dark:border-[#32435C] bg-white dark:bg-[#1A2538] text-[#1F1F1F] dark:text-[#EEF2F7] text-xs font-semibold hover:bg-[#F8F9FA] dark:hover:bg-[#23324A] active:bg-[#F1F3F4] transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
    >
      <svg className="w-4 h-4 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
        <path
          fill="#EA4335"
          d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
        />
        <path
          fill="#4285F4"
          d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
        />
        <path
          fill="#FBBC05"
          d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
        />
        <path
          fill="#34A853"
          d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
        />
      </svg>
      <span>{loading ? 'Connecting...' : label}</span>
    </button>
  );
}
