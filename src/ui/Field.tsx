import {
  useId,
  useState,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { t } from '../lib/strings';
import { IconEye, IconEyeOff } from './Icons';

interface FieldProps {
  label: string;
  help?: ReactNode;
  error?: string | null;
}

const BOX =
  'w-full rounded-[10px] border-2 bg-surface-2 px-4 text-base text-ink placeholder:text-muted focus:border-accent-ui focus:outline-none disabled:opacity-60';

function FieldShell({
  id,
  label,
  help,
  error,
  children,
}: FieldProps & { id: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label
        htmlFor={id}
        className="text-[13px] font-medium uppercase tracking-[0.08em] text-ink-2"
      >
        {label}
      </label>
      {children}
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-sm font-medium text-danger">
          {error}
        </p>
      ) : help ? (
        <p id={`${id}-help`} className="text-sm text-muted">
          {help}
        </p>
      ) : null}
    </div>
  );
}

function describedBy(id: string, error?: string | null, help?: ReactNode) {
  return error ? `${id}-error` : help ? `${id}-help` : undefined;
}

export function Input({
  label,
  help,
  error,
  id: idProp,
  className = '',
  trailing,
  ...rest
}: FieldProps & InputHTMLAttributes<HTMLInputElement> & { trailing?: ReactNode }) {
  const auto = useId();
  const id = idProp ?? auto;
  return (
    <FieldShell id={id} label={label} help={help} error={error}>
      <div className="relative">
        <input
          id={id}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(id, error, help)}
          className={`${BOX} min-h-12 ${trailing ? 'pr-14' : ''} ${error ? 'border-danger' : 'border-transparent'} ${className}`}
          {...rest}
        />
        {trailing && <div className="absolute inset-y-0 right-1 flex items-center">{trailing}</div>}
      </div>
    </FieldShell>
  );
}

/** Password field with the Figma kit's eye button to show/hide what was typed. */
export function PasswordInput(props: FieldProps & InputHTMLAttributes<HTMLInputElement>) {
  const [visible, setVisible] = useState(false);
  return (
    <Input
      {...props}
      type={visible ? 'text' : 'password'}
      trailing={
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? t.hidePassword : t.showPassword}
          aria-pressed={visible}
          className="grid h-11 w-11 place-items-center rounded-full text-muted hover:text-ink"
        >
          {visible ? <IconEyeOff size={20} /> : <IconEye size={20} />}
        </button>
      }
    />
  );
}

export function Textarea({
  label,
  help,
  error,
  id: idProp,
  className = '',
  ...rest
}: FieldProps & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const auto = useId();
  const id = idProp ?? auto;
  return (
    <FieldShell id={id} label={label} help={help} error={error}>
      <textarea
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, error, help)}
        className={`${BOX} min-h-24 py-2.5 ${error ? 'border-danger' : 'border-transparent'} ${className}`}
        {...rest}
      />
    </FieldShell>
  );
}

export function Select({
  label,
  help,
  error,
  id: idProp,
  className = '',
  children,
  ...rest
}: FieldProps & SelectHTMLAttributes<HTMLSelectElement>) {
  const auto = useId();
  const id = idProp ?? auto;
  return (
    <FieldShell id={id} label={label} help={help} error={error}>
      <select
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, error, help)}
        className={`${BOX} min-h-12 ${error ? 'border-danger' : 'border-transparent'} ${className}`}
        {...rest}
      >
        {children}
      </select>
    </FieldShell>
  );
}
