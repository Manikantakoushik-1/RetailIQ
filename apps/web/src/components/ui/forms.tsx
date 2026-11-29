import { useId, type ComponentProps } from 'react'
import { cn } from '@/lib/utils'

type FieldProps = { label: string; hint?: string; error?: string }

export function InputField({
  label,
  hint,
  error,
  id,
  className,
  ...props
}: FieldProps & ComponentProps<'input'>) {
  const generatedId = useId()
  const fieldId = id ?? generatedId
  return (
    <div className="riq-field">
      <label htmlFor={fieldId}>
        {label}
        {props.required && <span aria-hidden="true"> *</span>}
      </label>
      <input
        {...props}
        id={fieldId}
        className={cn('riq-control', className)}
        aria-invalid={!!error}
        aria-describedby={
          [hint && `${fieldId}-hint`, error && `${fieldId}-error`].filter(Boolean).join(' ') ||
          undefined
        }
      />
      {hint && <small id={`${fieldId}-hint`}>{hint}</small>}
      {error && (
        <small id={`${fieldId}-error`} className="riq-error">
          {error}
        </small>
      )}
    </div>
  )
}

export function SelectField({
  label,
  hint,
  error,
  id,
  className,
  children,
  ...props
}: FieldProps & ComponentProps<'select'>) {
  const generatedId = useId()
  const fieldId = id ?? generatedId
  return (
    <div className="riq-field">
      <label htmlFor={fieldId}>
        {label}
        {props.required && <span aria-hidden="true"> *</span>}
      </label>
      <select
        {...props}
        id={fieldId}
        className={cn('riq-control', className)}
        aria-invalid={!!error}
        aria-describedby={
          [hint && `${fieldId}-hint`, error && `${fieldId}-error`].filter(Boolean).join(' ') ||
          undefined
        }
      >
        {children}
      </select>
      {hint && <small id={`${fieldId}-hint`}>{hint}</small>}
      {error && (
        <small id={`${fieldId}-error`} className="riq-error">
          {error}
        </small>
      )}
    </div>
  )
}

export function CheckboxField({
  label,
  id,
  className,
  ...props
}: { label: string } & Omit<ComponentProps<'input'>, 'type'>) {
  const generatedId = useId()
  const fieldId = id ?? generatedId
  return (
    <label className="riq-checkbox" htmlFor={fieldId}>
      <input {...props} type="checkbox" id={fieldId} className={className} />
      <span>{label}</span>
    </label>
  )
}
