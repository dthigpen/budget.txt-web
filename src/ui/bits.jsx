import { useEffect, useRef } from "preact/hooks";
import { formatMoney } from "../money.js";
import { monthLabel } from "../dates.js";

/** Human-friendly envelope label: "car-repairs" -> "Car repairs". */
export function displayName(name) {
  const words = String(name ?? "").replace(/-/g, " ");
  if (!words) return "";
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const TONES = ["sage", "clay", "sky", "sand", "lilac", "mint"];

/** Stable accent per envelope so cards are recognizable at a glance. */
export function toneFor(name) {
  let hash = 0;
  for (const character of String(name ?? "")) {
    hash = (hash * 31 + character.charCodeAt(0)) % 997;
  }
  return TONES[hash % TONES.length];
}

/**
 * Direction of a record's amount, relative to the envelope it names (or to the
 * budget for the boundary verbs): an assignment is money in, an unassignment or
 * a spend is money out, and a move is internal.
 */
export function amountDirection(verb) {
  if (verb === "spend" || verb === "unassign" || verb === "deallocate") {
    return "is-out";
  }
  if (verb === "move") return "is-move";
  return "is-in";
}

export function amountSign(verb) {
  if (verb === "move") return "";
  return amountDirection(verb) === "is-out" ? "−" : "+";
}

export function Money({
  minor,
  precision = 2,
  currency = "",
  className = "",
  signed = "",
}) {
  const text = formatMoney(minor ?? 0, precision, currency);
  const sign = signed === "positive" && (minor ?? 0) > 0 ? "+" : "";
  return (
    <span class={`money ${className}`.trim()}>
      {sign}
      {text}
    </span>
  );
}

export function Progress({
  value,
  max,
  tone = "sage",
  label = "",
  variant = "spending",
}) {
  const safeMax = max && max > 0 ? max : 0;
  const ratio = safeMax ? Math.max(0, Math.min(1.5, value / safeMax)) : 0;
  const percent = Math.round(Math.min(1, ratio) * 100);
  // A "spending" bar warns as it approaches the target; a "funding" bar is
  // progress towards a goal, so reaching 100% is success, not a warning.
  const state =
    variant === "funding"
      ? "fine"
      : ratio > 1
        ? "over"
        : ratio >= 0.9
          ? "near"
          : "fine";
  return (
    <div
      class={`progress progress-${state} tone-${tone}`}
      role="progressbar"
      aria-valuenow={percent}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label || "Budget used"}
    >
      <div class="progress-fill" style={{ width: `${percent}%` }} />
    </div>
  );
}

export function Stat({ label, value, detail, tone = "" }) {
  return (
    <div class={`stat ${tone ? `stat-${tone}` : ""}`.trim()}>
      <span class="stat-label">{label}</span>
      <span class="stat-value">{value}</span>
      {detail ? <span class="stat-detail">{detail}</span> : null}
    </div>
  );
}

export function Field({ label, hint, children, id }) {
  return (
    <label class="field" for={id}>
      <span class="field-label">{label}</span>
      {children}
      {hint ? <span class="field-hint">{hint}</span> : null}
    </label>
  );
}

export function EnvelopeChip({ name, onClick, title }) {
  const tone = toneFor(name);
  const className = `envelope-chip tone-${tone}${onClick ? " is-button" : ""}`;
  if (onClick) {
    return (
      <button type="button" class={className} onClick={onClick} title={title}>
        {displayName(name)}
      </button>
    );
  }
  return (
    <span class={className} title={title ?? name}>
      {displayName(name)}
    </span>
  );
}

export function MonthSwitcher({ month, onChange, id }) {
  return (
    <div class="month-switcher" id={id}>
      <button
        type="button"
        class="icon-button"
        aria-label="Previous month"
        onClick={() => onChange(shiftMonth(month, -1))}
      >
        ‹
      </button>
      <span class="month-label">{monthLabel(month)}</span>
      <button
        type="button"
        class="icon-button"
        aria-label="Next month"
        onClick={() => onChange(shiftMonth(month, 1))}
      >
        ›
      </button>
    </div>
  );
}

function shiftMonth(month, delta) {
  const [year, index] = month.split("-").map(Number);
  const total = year * 12 + (index - 1) + delta;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}`;
}

export function Modal({
  title,
  subtitle,
  onClose,
  children,
  footer,
  wide = false,
  labelledBy = "dialog-title",
}) {
  const panelRef = useRef(null);
  const returnFocus = useRef(null);

  useEffect(() => {
    returnFocus.current = document.activeElement;
    const panel = panelRef.current;
    const first = panel?.querySelector(
      "input, select, textarea, button:not(.modal-close)",
    );
    first?.focus();
    const onKeyDown = (event) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.key !== "Tab" || !panel) return;
      const focusable = [
        ...panel.querySelectorAll(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ].filter((element) => element.offsetParent !== null);
      if (focusable.length === 0) return;
      const firstItem = focusable[0];
      const lastItem = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === firstItem) {
        event.preventDefault();
        lastItem.focus();
      } else if (!event.shiftKey && document.activeElement === lastItem) {
        event.preventDefault();
        firstItem.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      if (returnFocus.current instanceof HTMLElement)
        returnFocus.current.focus();
    };
  }, []);

  return (
    <div
      class="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={panelRef}
        class={`modal${wide ? " modal-wide" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
      >
        <header class="modal-header">
          <div>
            <h2 id={labelledBy}>{title}</h2>
            {subtitle ? <p class="modal-subtitle">{subtitle}</p> : null}
          </div>
          <button
            type="button"
            class="icon-button modal-close"
            onClick={onClose}
            aria-label="Close"
          >
            ×
          </button>
        </header>
        <div class="modal-body">{children}</div>
        {footer ? <footer class="modal-footer">{footer}</footer> : null}
      </section>
    </div>
  );
}

export function EmptyState({ title, children, actions }) {
  return (
    <div class="empty-state">
      <h3>{title}</h3>
      {children ? <div class="empty-body">{children}</div> : null}
      {actions ? <div class="empty-actions">{actions}</div> : null}
    </div>
  );
}

export function Sparkline({ series, precision = 2, currency = "" }) {
  const values = series
    .map((point) => point.minor)
    .filter((minor) => minor !== null);
  if (values.length < 2) return null;

  const min = Math.min(...values);
  const max = Math.max(...values);
  const flat = max === min;
  const span = flat ? Math.abs(max) || 1 : max - min;
  const width = 300;
  const height = 52;
  const step = width / Math.max(1, series.length - 1);
  const yFor = (minor) =>
    flat ? height / 2 : height - ((minor - min) / span) * (height - 10) - 5;

  const path = series
    .map((point, index) =>
      point.minor === null
        ? null
        : `${(index * step).toFixed(1)},${yFor(point.minor).toFixed(1)}`,
    )
    .filter(Boolean)
    .join(" ");

  const showZeroLine = min < 0 && max > 0;

  return (
    <div class="sparkline">
      <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none">
        {showZeroLine ? (
          <line
            x1="0"
            x2={width}
            y1={yFor(0)}
            y2={yFor(0)}
            class="sparkline-zero"
          />
        ) : null}
        <polyline points={path} class="sparkline-line" />
      </svg>
      <div class="sparkline-caption">
        {flat ? (
          <span>flat at {formatMoney(max, precision, currency)}</span>
        ) : (
          <>
            <span>{formatMoney(min, precision, currency)}</span>
            <span>{formatMoney(max, precision, currency)}</span>
          </>
        )}
      </div>
    </div>
  );
}
