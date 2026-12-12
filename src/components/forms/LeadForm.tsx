import { useEffect, useState, type FormEvent } from 'react';
import { CheckCircle2, Loader2, Send } from 'lucide-react';
import { api, ApiError, type LeadReceipt } from '../../lib/api';
import { cn } from '../../lib/cn';
import Button from '../ui/Button';

export type Field = {
  name: string;
  label: string;
  type?: 'text' | 'email' | 'tel' | 'url' | 'number' | 'select' | 'textarea' | 'checkbox';
  required?: boolean;
  options?: Array<{ value: string; label: string }>;
  autoComplete?: string;
  maxLength?: number;
  placeholder?: string;
  /** Half width on larger screens */
  half?: boolean;
};

type Props = {
  endpoint: string;
  fields: Field[];
  submitLabel: string;
  successTitle: string;
  onDone: () => void;
};

const inputClass =
  'mt-1.5 w-full rounded-xl border border-line bg-white px-3.5 py-2.5 text-[15px] text-navy placeholder:text-ink-muted/60 focus:border-gold focus:outline-none focus:ring-2 focus:ring-gold/40 aria-[invalid=true]:border-crimson';

/** Generic form that posts to a public SWISF endpoint and shows field errors from the API. */
export default function LeadForm({ endpoint, fields, submitLabel, successTitle, onDone }: Props) {
  const [values, setValues] = useState<Record<string, string | boolean>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [status, setStatus] = useState<'idle' | 'sending' | 'done'>('idle');
  const [receipt, setReceipt] = useState<{ message: string; ref: string | null } | null>(null);

  useEffect(() => setErrors({}), [endpoint]);

  const set = (name: string, value: string | boolean) => {
    setValues((v) => ({ ...v, [name]: value }));
    if (errors[name]) setErrors(({ [name]: _gone, ...rest }) => rest);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const payload: Record<string, unknown> = {};
    for (const f of fields) {
      const v = values[f.name];
      if (f.type === 'checkbox') payload[f.name] = v === true;
      else if (typeof v === 'string' && v.trim() !== '') payload[f.name] = f.type === 'number' ? Number(v) : v.trim();
    }
    payload.nickname = values.nickname || undefined; // honeypot
    setStatus('sending');
    try {
      const { data, message } = await api.post<LeadReceipt>(endpoint, payload);
      setReceipt({ message, ref: data.referenceNumber });
      setStatus('done');
    } catch (err) {
      setStatus('idle');
      if (err instanceof ApiError) {
        const byField: Record<string, string> = {};
        for (const fe of err.errors) {
          const key = fe.field.split('.').pop() ?? '';
          if (fields.some((f) => f.name === key)) byField[key] = fe.message === 'Unknown field' ? 'Not accepted' : humanise(fe.message);
        }
        setErrors(byField);
        setFormError(Object.keys(byField).length ? 'Please check the highlighted fields.' : err.message);
      } else {
        setFormError('Something went wrong. Please try again.');
      }
    }
  };

  if (status === 'done' && receipt) {
    return (
      <div className="py-6 text-center" role="status">
        <CheckCircle2 className="mx-auto text-teal" size={48} strokeWidth={1.5} aria-hidden="true" />
        <h3 className="mt-4 text-xl font-medium text-navy">{successTitle}</h3>
        <p className="mt-2 text-ink-muted">{receipt.message}</p>
        {receipt.ref && (
          <p className="mt-4 inline-block rounded-full border border-gold/60 bg-white px-4 py-1.5 text-[13px] tracking-[0.12em] text-navy">
            Reference <strong className="font-semibold">{receipt.ref}</strong>
          </p>
        )}
        <p className="mt-2 text-[13px] text-ink-muted">We have emailed you a copy.</p>
        <div className="mt-6 flex justify-center">
          <Button variant="primary" onClick={onDone}>
            Close
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={submit} noValidate className="grid grid-cols-1 gap-x-4 gap-y-4 sm:grid-cols-2">
      {/* Honeypot: hidden from people and screen readers; bots fill it in. */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <label>
          Leave this empty
          <input tabIndex={-1} autoComplete="off" value={String(values.nickname ?? '')} onChange={(e) => set('nickname', e.target.value)} />
        </label>
      </div>

      {fields.map((f) => {
        const id = `f-${f.name}`;
        const err = errors[f.name];
        const common = {
          id,
          name: f.name,
          required: f.required,
          'aria-invalid': err ? true : undefined,
          'aria-describedby': err ? `${id}-err` : undefined,
        };
        if (f.type === 'checkbox') {
          return (
            <div key={f.name} className="sm:col-span-2">
              <label htmlFor={id} className="flex cursor-pointer items-start gap-3 text-[14px] text-ink-muted">
                <input {...common} type="checkbox" checked={values[f.name] === true} onChange={(e) => set(f.name, e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 rounded border-line accent-saffron" />
                <span>
                  {f.label}
                  {f.required && <span className="text-crimson"> *</span>}
                </span>
              </label>
              {err && <p id={`${id}-err`} className="mt-1 text-[13px] text-crimson">{err}</p>}
            </div>
          );
        }
        return (
          <div key={f.name} className={cn(!f.half && 'sm:col-span-2')}>
            <label htmlFor={id} className="text-[13px] font-medium uppercase tracking-[0.12em] text-navy">
              {f.label}
              {f.required && <span className="text-crimson"> *</span>}
            </label>
            {f.type === 'select' ? (
              <select {...common} value={String(values[f.name] ?? '')} onChange={(e) => set(f.name, e.target.value)} className={inputClass}>
                <option value="">Choose…</option>
                {f.options?.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            ) : f.type === 'textarea' ? (
              <textarea {...common} rows={4} maxLength={f.maxLength} placeholder={f.placeholder} value={String(values[f.name] ?? '')} onChange={(e) => set(f.name, e.target.value)} className={inputClass} />
            ) : (
              <input
                {...common}
                type={f.type ?? 'text'}
                inputMode={f.type === 'number' ? 'numeric' : undefined}
                autoComplete={f.autoComplete}
                maxLength={f.maxLength}
                placeholder={f.placeholder}
                value={String(values[f.name] ?? '')}
                onChange={(e) => set(f.name, e.target.value)}
                className={inputClass}
              />
            )}
            {err && <p id={`${id}-err`} className="mt-1 text-[13px] text-crimson">{err}</p>}
          </div>
        );
      })}

      {formError && (
        <p role="alert" className="rounded-xl border border-crimson/30 bg-crimson/5 px-4 py-3 text-[14px] text-crimson sm:col-span-2">
          {formError}
        </p>
      )}

      <div className="sm:col-span-2">
        <button
          type="submit"
          disabled={status === 'sending'}
          className="btn-sun inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full border border-gold-soft/60 px-7 py-3 text-[13px] font-semibold uppercase tracking-[0.14em] text-navy-deep transition disabled:cursor-wait disabled:opacity-70"
        >
          {status === 'sending' ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Send size={16} strokeWidth={1.75} aria-hidden="true" />}
          <span>{status === 'sending' ? 'Sending…' : submitLabel}</span>
        </button>
      </div>
    </form>
  );
}

function humanise(message: string) {
  if (/must match format "email"/.test(message)) return 'Enter a valid email address';
  if (/must match format "uri"|must match pattern "\^https/.test(message)) return 'Enter a full web address starting with https://';
  if (/must match pattern/.test(message)) return 'Check the format';
  if (/must NOT have fewer than/.test(message)) return 'Too short';
  if (/must NOT have more than/.test(message)) return 'Too long';
  if (/must be equal to constant/.test(message)) return 'Required';
  if (/must have required property/.test(message)) return 'Required';
  return message.charAt(0).toUpperCase() + message.slice(1);
}
