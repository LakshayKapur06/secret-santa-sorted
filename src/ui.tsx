import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { AlertCircle, ArrowRight, CalendarDays, LoaderCircle } from 'lucide-react';
import { PixelSprite } from './pixel-art';
import { Link } from 'react-router-dom';
import { api } from './auth';
import type { EventSettings, Status } from './types';

export function ErrorBox({ error }: { error: string }) {
  return error ? <p role="alert" className="message error"><AlertCircle size={18} />{error}</p> : null;
}

export function Loading() {
  return <p className="loading" role="status"><LoaderCircle size={18} className="spin" /> Loading exchange…</p>;
}

export function useData<T>(path: string) {
  const [result, setResult] = useState<{ path: string; value?: T; error?: string }>({ path });
  const [version, setVersion] = useState(0);
  const pending = useRef<{ path: string; controller: AbortController } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    pending.current = { path, controller };
    api<T>(path, 'GET', undefined, controller.signal).then(
      value => { if (!controller.signal.aborted) setResult({ path, value }); },
      error => { if (!controller.signal.aborted) setResult({ path, error: error.message }); },
    );
    return () => controller.abort();
  }, [path, version]);
  return { ...(result.path === path ? result : {}), refresh: () => setVersion(value => value + 1),
    replace: (value: T) => {
      const request = pending.current;
      if (request?.path !== path) return;
      request.controller.abort();
      setResult({ path, value });
    } };
}

export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try { await action(); }
    catch (problem) { setError(problem instanceof Error ? problem.message : 'Please try again.'); }
    finally { setBusy(false); }
  }
  return { busy, error, setError, run };
}

export function useVisibleRefresh(refresh: () => void, interval: number, enabled = true) {
  const refreshIfVisible = useEffectEvent(() => { if (!document.hidden) refresh(); });
  useEffect(() => {
    if (!enabled) return;
    const check = () => refreshIfVisible();
    const timer = window.setInterval(check, interval);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [interval, enabled]);
}

export function Heading({ title, details, children }: { title: string; details?: string; children?: ReactNode }) {
  return <div className="page-heading"><div><h1>{title}</h1>{details && <p>{details}</p>}</div>{children}</div>;
}

export function Empty({ title, children }: { title: string; children: ReactNode }) {
  return <section className="panel empty"><span className="empty-sprite"><PixelSprite name="snowman" scale={3} /></span>
    <h2>{title}</h2>{children}</section>;
}

export const statusLabel: Record<Status, string> = {
  REGISTRATION_OPEN: 'Registration open', DRAW_FAILED: 'Needs organizer review', DRAWN: 'Assignments ready',
  COMPLETED: 'Exchange complete', CANCELLED: 'Cancelled',
};

export function StatusBadge({ status, accepting = true }: { status: Status; accepting?: boolean }) {
  const label = status === 'REGISTRATION_OPEN' && !accepting ? 'Registration closed' : statusLabel[status];
  return <span className={'status status-' + status.toLowerCase()}>{label}</span>;
}

export function dateLabel(date: number, zone: string, short = false) {
  return new Intl.DateTimeFormat(undefined, { timeZone: zone, weekday: short ? undefined : 'short',
    month: 'short', day: 'numeric', ...(short ? {} : { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }),
  }).format(date);
}

export function budgetLabel(budget: number | null, currency: string) {
  return budget === null ? 'No budget set' : new Intl.NumberFormat(undefined, { style: 'currency', currency,
    maximumFractionDigits: 4 }).format(budget);
}

function wallTime(date: number, zone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit',
    day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date);
  const fields = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return fields.year + '-' + fields.month + '-' + fields.day + 'T' + fields.hour + ':' + fields.minute;
}

function timestamp(value: string, zone: string) {
  const intended = Date.parse(value + ':00Z');
  let guess = intended;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (!Number.isFinite(guess)) throw new Error('Choose a date and time for each deadline.');
    const label = wallTime(guess, zone);
    if (label === value) return guess;
    guess += intended - Date.parse(label + ':00Z');
  }
  throw new Error('This local time is skipped by a clock change. Choose a different time.');
}

const commonCurrencies = ['INR', 'USD', 'EUR', 'GBP', 'CAD', 'AUD', 'NZD', 'SGD', 'JPY', 'AED'];
const otherCurrencies = Intl.supportedValuesOf('currency').filter(code => !commonCurrencies.includes(code));
const currencyNames = new Intl.DisplayNames(undefined, { type: 'currency' });
const currencyOption = (code: string) => <option key={code} value={code}>{code} · {currencyNames.of(code)}</option>;

export function EventForm({ initial, defaultName = '', busy, save, label }: {
  initial?: EventSettings; defaultName?: string; busy: boolean;
  save: (input: EventSettings & { displayName?: string; participates?: boolean }) => void; label: string;
}) {
  const zone = initial?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const defaultCurrency = initial?.currency ?? (/^Asia\/(Kolkata|Calcutta)$/.test(zone) ||
    new Intl.Locale(navigator.language).region === 'IN' ? 'INR' : 'USD');
  const now = Date.now();
  const [error, setError] = useState('');
  const [participates, setParticipates] = useState(true);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    const data = new FormData(event.currentTarget);
    const value = (field: string) => String(data.get(field) ?? '').trim();
    const timeZone = value('timeZone');
    try {
      const budget = value('budget');
      const payload = { name: value('name'), description: value('description'), location: value('location'),
        joinAt: timestamp(value('joinAt'), timeZone), withdrawAt: timestamp(value('withdrawAt'), timeZone),
        giftAt: timestamp(value('giftAt'), timeZone), timeZone, budget: budget === '' ? null : Number(budget),
        currency: value('currency'), ...(initial ? {} : { displayName: value('displayName'), participates }) };
      save(payload);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Check the dates and time zone.');
    }
  }
  return <form className="form-stack" onSubmit={submit}>
    <label>Group name<input name="name" required maxLength={70} defaultValue={initial?.name} placeholder="The Christmas Gang" /></label>
    {!initial && <label>Your display name<input name="displayName" required={participates} maxLength={50} defaultValue={defaultName} placeholder="First name or nickname" /></label>}
    <label>Description <small>Optional</small><textarea name="description" maxLength={320} defaultValue={initial?.description} rows={3} placeholder="A little about your exchange" /></label>
    <label>Event time zone<input name="timeZone" list="timezones" required defaultValue={zone} />
      <datalist id="timezones">{[...new Set(['UTC', zone, ...Intl.supportedValuesOf('timeZone')])].map(item => <option key={item} value={item} />)}</datalist></label>
    <div className="field-grid">
      <label>Joining deadline<input type="datetime-local" name="joinAt" required defaultValue={wallTime(initial?.joinAt ?? now + 3 * 86_400_000, zone)} /></label>
      <label>Withdrawal deadline<input type="datetime-local" name="withdrawAt" required defaultValue={wallTime(initial?.withdrawAt ?? now + 5 * 86_400_000, zone)} /></label>
      <label>Gifting date<input type="datetime-local" name="giftAt" required defaultValue={wallTime(initial?.giftAt ?? now + 7 * 86_400_000, zone)} /></label>
    </div>
    <div className="field-grid">
      <label>Gift budget <small>Optional</small><input name="budget" type="number" min="0" max="1000000" step="any" defaultValue={initial?.budget ?? ''} /></label>
      <label>Currency<select name="currency" defaultValue={defaultCurrency} required>
        <optgroup label="Common currencies">{commonCurrencies.map(currencyOption)}</optgroup>
        <optgroup label="Other currencies">{otherCurrencies.map(currencyOption)}</optgroup>
      </select></label>
    </div>
    <label>Location or gifting instructions <small>Optional</small><textarea name="location" rows={2} maxLength={180} defaultValue={initial?.location} /></label>
    {!initial && <label className="check"><input type="checkbox" checked={participates} onChange={event => setParticipates(event.target.checked)} /> Include me in the gift exchange</label>}
    <ErrorBox error={error} />
    <button className="button primary" disabled={busy}>{label}<ArrowRight size={17} /></button>
  </form>;
}

export function Countdown({ at }: { at: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);
  const minutes = Math.ceil((at - now) / 60_000);
  if (minutes <= 0) return null;
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const parts = [days ? days + 'd' : '', hours ? hours + 'h' : ''].filter(Boolean);
  return <span className="countdown"><CalendarDays size={17} /> Gifting in {parts.join(' ') || minutes % 60 + 'm'}</span>;
}

export function Back({ to, children }: { to: string; children: ReactNode }) {
  return <Link to={to} className="back">← {children}</Link>;
}
