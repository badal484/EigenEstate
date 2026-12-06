import {
  useId,
  useState,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";
import { Check, ChevronDown, Upload } from "lucide-react";
import { cn } from "./cn";

interface FieldShellProps {
  id: string;
  label?: string;
  hint?: string;
  error?: string;
  required?: boolean;
  children: ReactNode;
}

function FieldShell({ id, label, hint, error, required, children }: FieldShellProps) {
  return (
    <div className="space-y-1.5">
      {label ? (
        <label htmlFor={id} className="block body-strong text-ink">
          {label}
          {required ? (
            <span className="ml-0.5 text-danger" aria-hidden="true">
              *
            </span>
          ) : null}
        </label>
      ) : null}
      {children}
      {error ? (
        <p id={`${id}-error`} role="alert" className="caption text-danger">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="caption text-ink-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

const CONTROL_BASE =
  "w-full rounded-md border bg-surface-100 text-ink body transition-colors duration-150 placeholder:text-ink-muted disabled:opacity-40 disabled:cursor-not-allowed";

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  hint?: string;
  error?: string;
  controlSize?: "sm" | "md";
}

export function Input({
  id: propId,
  label,
  hint,
  error,
  required,
  controlSize = "md",
  className,
  ...props
}: InputProps) {
  const autoId = useId();
  const id = propId ?? autoId;
  return (
    <FieldShell id={id} label={label} hint={hint} error={error} required={required}>
      <input
        id={id}
        required={required}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
        className={cn(
          CONTROL_BASE,
          controlSize === "sm" ? "h-control-sm px-2.5" : "h-control-md px-3",
          error ? "border-danger" : "border-border-control",
          className,
        )}
        {...props}
      />
    </FieldShell>
  );
}

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  hint?: string;
  error?: string;
}

export function Textarea({
  id: propId,
  label,
  hint,
  error,
  required,
  className,
  rows = 3,
  ...props
}: TextareaProps) {
  const autoId = useId();
  const id = propId ?? autoId;
  return (
    <FieldShell id={id} label={label} hint={hint} error={error} required={required}>
      <textarea
        id={id}
        rows={rows}
        required={required}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
        className={cn(
          CONTROL_BASE,
          "p-3",
          error ? "border-danger" : "border-border-control",
          className,
        )}
        {...props}
      />
    </FieldShell>
  );
}

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  hint?: string;
  error?: string;
  options?: SelectOption[];
  controlSize?: "sm" | "md";
}

export function Select({
  id: propId,
  label,
  hint,
  error,
  required,
  options,
  controlSize = "md",
  className,
  children,
  ...props
}: SelectProps) {
  const autoId = useId();
  const id = propId ?? autoId;
  return (
    <FieldShell id={id} label={label} hint={hint} error={error} required={required}>
      <select
        id={id}
        required={required}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
        className={cn(
          CONTROL_BASE,
          controlSize === "sm" ? "h-control-sm px-2.5" : "h-control-md px-3",
          error ? "border-danger" : "border-border-control",
          className,
        )}
        {...props}
      >
        {options
          ? options.map((opt) => (
              <option key={opt.value} value={opt.value} disabled={opt.disabled}>
                {opt.label}
              </option>
            ))
          : children}
      </select>
    </FieldShell>
  );
}

export interface ComboboxProps {
  label?: string;
  hint?: string;
  error?: string;
  options: SelectOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyLabel?: string;
  disabled?: boolean;
}

export function Combobox({
  label,
  hint,
  error,
  options,
  value,
  onChange,
  placeholder = "",
  searchPlaceholder = "",
  emptyLabel = "—",
  disabled,
}: ComboboxProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const selected = options.find((o) => o.value === value);
  const filtered = options.filter((o) => o.label.toLowerCase().includes(query.toLowerCase()));

  return (
    <FieldShell id={id} label={label} hint={hint} error={error}>
      <div className="relative">
        <button
          id={id}
          type="button"
          disabled={disabled}
          aria-expanded={open}
          aria-haspopup="listbox"
          onClick={() => setOpen((o) => !o)}
          className={cn(
            CONTROL_BASE,
            "flex h-control-md items-center justify-between px-3 text-left cursor-pointer",
            error ? "border-danger" : "border-border-control",
          )}
        >
          <span className={selected ? "text-ink truncate" : "text-ink-muted truncate"}>
            {selected?.label ?? placeholder}
          </span>
          <ChevronDown className="h-4 w-4 text-ink-muted shrink-0" strokeWidth={1.5} />
        </button>

        {open ? (
          <div className="absolute left-0 right-0 z-50 mt-1 rounded-md border border-border bg-surface-100 p-1.5 shadow-2">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={searchPlaceholder}
              className="mb-1.5 h-control-sm w-full rounded-sm border border-border-control bg-surface-0 px-2.5 body text-ink"
              autoFocus
            />
            <ul role="listbox" className="max-h-52 overflow-y-auto space-y-0.5">
              {filtered.length === 0 ? (
                <li className="px-2.5 py-1.5 caption text-ink-muted">{emptyLabel}</li>
              ) : (
                filtered.map((opt) => (
                  <li key={opt.value}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={opt.value === value}
                      disabled={opt.disabled}
                      onClick={() => {
                        onChange(opt.value);
                        setOpen(false);
                        setQuery("");
                      }}
                      className={cn(
                        "flex w-full items-center justify-between rounded-sm px-2.5 py-1.5 text-left body cursor-pointer",
                        opt.value === value
                          ? "bg-surface-200 text-ink font-semibold"
                          : "text-ink hover:bg-surface-300",
                      )}
                    >
                      <span className="truncate">{opt.label}</span>
                      {opt.value === value ? (
                        <Check className="h-4 w-4 text-brand-marigold shrink-0" strokeWidth={1.5} />
                      ) : null}
                    </button>
                  </li>
                ))
              )}
            </ul>
          </div>
        ) : null}
      </div>
    </FieldShell>
  );
}

export function formatIndianWordsHint(amountRupees: number): string {
  if (!Number.isFinite(amountRupees) || amountRupees <= 0) return "";
  if (amountRupees >= 1_00_00_000) {
    return `₹${(amountRupees / 1_00_00_000).toFixed(2).replace(/\.00$/, "")} crore`;
  }
  if (amountRupees >= 1_00_000) {
    return `₹${(amountRupees / 1_00_000).toFixed(2).replace(/\.00$/, "")} lakh`;
  }
  return `₹${Math.round(amountRupees).toLocaleString("en-IN")}`;
}

export interface MoneyInputProps extends Omit<InputProps, "type" | "value" | "onChange"> {
  value: string;
  onChange: (value: string) => void;
}

export function MoneyInput({ value, onChange, hint, className, ...props }: MoneyInputProps) {
  const numeric = Number(value.replace(/,/g, ""));
  const spoken = Number.isFinite(numeric) && numeric > 0 ? formatIndianWordsHint(numeric) : "";
  const combinedHint = [spoken, hint].filter(Boolean).join(" · ") || undefined;
  return (
    <Input
      type="text"
      inputMode="numeric"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      hint={combinedHint}
      className={cn("font-mono tabular-nums", className)}
      {...props}
    />
  );
}

export type PhoneInputProps = Omit<InputProps, "type">;

export function PhoneInput({ placeholder = "+91 98765 43210", ...props }: PhoneInputProps) {
  return <Input type="tel" inputMode="tel" placeholder={placeholder} {...props} />;
}

export type DatePickerProps = Omit<InputProps, "type">;

export function DatePicker({ ...props }: DatePickerProps) {
  return <Input type="date" {...props} />;
}

export interface CheckboxProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  description?: string;
}

export function Checkbox({ id: propId, label, description, className, ...props }: CheckboxProps) {
  const autoId = useId();
  const id = propId ?? autoId;
  return (
    <label
      htmlFor={id}
      className={cn("inline-flex items-start gap-2.5 cursor-pointer select-none", className)}
    >
      <input
        id={id}
        type="checkbox"
        className="mt-0.5 h-4 w-4 rounded-sm border border-border-control accent-primary cursor-pointer"
        {...props}
      />
      <span className="space-y-0.5">
        <span className="block body text-ink">{label}</span>
        {description ? <span className="block caption text-ink-muted">{description}</span> : null}
      </span>
    </label>
  );
}

export interface RadioProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  description?: string;
}

export function Radio({ id: propId, label, description, className, ...props }: RadioProps) {
  const autoId = useId();
  const id = propId ?? autoId;
  return (
    <label
      htmlFor={id}
      className={cn("inline-flex items-start gap-2.5 cursor-pointer select-none", className)}
    >
      <input
        id={id}
        type="radio"
        className="mt-0.5 h-4 w-4 border border-border-control accent-primary cursor-pointer"
        {...props}
      />
      <span className="space-y-0.5">
        <span className="block body text-ink">{label}</span>
        {description ? <span className="block caption text-ink-muted">{description}</span> : null}
      </span>
    </label>
  );
}

export interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
  id?: string;
}

export function Switch({ checked, onChange, label, disabled, id: propId }: SwitchProps) {
  const autoId = useId();
  const id = propId ?? autoId;
  return (
    <div className="inline-flex items-center gap-2.5">
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        // The button is a full-size touch target on phones; the track inside keeps its look.
        className="inline-flex min-h-control-md shrink-0 items-center cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed md:min-h-0"
      >
        <span
          className={cn(
            "relative inline-flex h-6 w-11 items-center rounded-pill border transition-colors duration-150",
            checked ? "bg-primary border-primary" : "bg-surface-200 border-border-control",
          )}
        >
          <span
            className={cn(
              "inline-block h-4 w-4 rounded-pill transition-transform duration-150",
              checked ? "translate-x-5.5 bg-on-primary" : "translate-x-1 bg-ink-muted",
            )}
          />
        </span>
      </button>
      <label htmlFor={id} className="body text-ink cursor-pointer">
        {label}
      </label>
    </div>
  );
}

export interface FileDropzoneProps {
  label: string;
  hint?: string;
  accept?: string;
  multiple?: boolean;
  disabled?: boolean;
  onFiles: (files: FileList) => void;
}

export function FileDropzone({
  label,
  hint,
  accept,
  multiple,
  disabled,
  onFiles,
}: FileDropzoneProps) {
  const id = useId();
  const [dragging, setDragging] = useState(false);

  return (
    <label
      htmlFor={id}
      onDragOver={(e) => {
        e.preventDefault();
        if (!disabled) setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        if (!disabled && e.dataTransfer.files.length > 0) onFiles(e.dataTransfer.files);
      }}
      className={cn(
        "flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-6 text-center transition-colors duration-150 cursor-pointer",
        dragging
          ? "border-brand-marigold bg-brand-marigold-soft"
          : "border-border-control bg-surface-100 hover:bg-surface-200",
        disabled ? "opacity-40 pointer-events-none" : "",
      )}
    >
      <Upload className="h-5 w-5 text-ink-muted" strokeWidth={1.5} aria-hidden="true" />
      <span className="body-strong text-ink">{label}</span>
      {hint ? <span className="caption text-ink-muted">{hint}</span> : null}
      <input
        id={id}
        type="file"
        accept={accept}
        multiple={multiple}
        disabled={disabled}
        className="sr-only"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) onFiles(e.target.files);
        }}
      />
    </label>
  );
}
