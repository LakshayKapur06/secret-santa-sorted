import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowRight, Bell, CalendarDays, CircleCheck, Gift, Mail, Plus, Users, Wallet } from 'lucide-react';
import { api, emailEnabled, emailSandbox, localMode } from './auth';
import { PixelSprite, WinterScene } from './pixel-art';
import { Back, budgetLabel, Countdown, dateLabel, Empty, ErrorBox, EventForm, Heading, Loading, StatusBadge, useAction, useData, useVisibleRefresh } from './ui';
import type { Group, Inbox, Preview, Profile, Summary } from './types';

export function Landing({ signedIn, snowfall }: { signedIn: boolean; snowfall: boolean }) {
  const create = signedIn ? '/groups/new' : '/signin?next=%2Fgroups%2Fnew';
  const features = [
    { icon: 'lock', title: 'Private by design', body: 'Each person unwraps just their own match. The organizer gets to enjoy the surprise too.' },
    { icon: 'swap', title: 'Plans can change', body: 'If someone has to leave, the exchange keeps as many of the original matches as possible.' },
    { icon: 'heart', title: 'Wishlists that help', body: 'Share a few gift ideas privately with the one person who needs them.' },
  ] as const;
  return <main className="landing">
    <section className="hero">
      <div className="hero-copy">
        <h1>Secret Santa,<br /><span>sorted.</span></h1>
        <p>Invite your favorite people, set the rules, and let every Santa unwrap their own private match.</p>
        <div className="actions"><Link className="button primary" to={create}>Create an exchange <ArrowRight size={18} /></Link>
          <Link className="button secondary" to="/join">Join a group</Link></div>
      </div>
      <WinterScene snowfall={snowfall} />
    </section>
    <section className="features" id="how-it-works">
      <h2>How the exchange works</h2>
      <div className="feature-grid">{features.map(({ icon, title, body }) =>
        <article key={title}><PixelSprite name={icon} /><div><h3>{title}</h3><p>{body}</p></div></article>)}</div>
    </section>
  </main>;
}

export function Privacy() {
  return <main className="page narrow">
    <Heading title="Privacy and data" />
    <div className="section-stack">
      <section className="panel"><h2>Your account</h2>
        <p>Amazon Cognito handles sign-in, verification, and password recovery. The exchange app stores your display name and notification preferences. Other participants can see your group display name.</p>
      </section>
      <section className="panel"><h2>Your exchanges</h2>
        <p>Group members can see the roster. Organizers can see withdrawal requests and any reason you include. After the draw, your current Secret Santa can see your wishlist. Anyone with an active invitation link can see the group name, registration deadline, gift date, and budget.</p>
      </section>
      <section className="panel"><h2>Notifications</h2>
        <p>Your inbox is private to your account. If you enable email, the delivery provider receives your verified address and notification content. Assignment emails link to the private reveal page. You can change your email preferences in <Link to="/settings">Account settings</Link>.</p>
      </section>
    </div>
  </main>;
}

export function Groups() {
  const [after, setAfter] = useState<string[]>([]);
  const cursor = after.at(-1);
  const { value, error, refresh } = useData<{ items: Summary[]; next: string | null }>('/groups/page' + (cursor ? '/' + cursor : ''));
  return <main className="page"><Heading title="My exchanges" details="Your upcoming gift exchanges and past celebrations.">
    <div className="actions"><Link to="/join" className="button secondary">Join a group</Link>
      <Link to="/groups/new" className="button primary"><Plus size={17} /> Create an exchange</Link></div>
  </Heading>
    {error ? <><ErrorBox error={error} /><button className="button secondary" onClick={refresh}>Retry</button></> :
      !value ? <Loading /> : value.items.length === 0 && !cursor && !value.next ? <Empty title="Your first exchange awaits">
        <p>Create an exchange or open an invitation from a friend.</p><Link className="button primary" to="/groups/new">Create an exchange</Link>
      </Empty> : <div className="group-grid">{value.items.map(group => <article className="panel group-card" key={group.id}>
        <div className="card-top"><span className="icon-tile"><PixelSprite name="blueGift" /></span>
          <StatusBadge status={group.status} accepting={Date.now() < group.joinAt} /></div>
        <h2><Link to={'/groups/' + group.id}>{group.name}</Link></h2>
        {group.description && <p>{group.description}</p>}
        <div className="group-card-meta"><span><CalendarDays size={16} /> {dateLabel(group.giftAt, group.timeZone, true)}</span>
          <span><Users size={16} /> {group.participantCount} {group.participantCount === 1 ? 'person' : 'people'}</span></div>
        <Countdown at={group.giftAt} />
        <Link className="text-link" to={'/groups/' + group.id}>Open exchange <ArrowRight size={16} /></Link>
      </article>)}</div>}
    {value && (cursor || value.next) && <nav className="group-pagination" aria-label="Exchange pages">
      {cursor && <button className="button secondary" onClick={() => setAfter(after.slice(0, -1))}>Previous exchanges</button>}
      {value.next && <button className="button secondary" onClick={() => setAfter([...after, value.next!])}>More exchanges</button>}
    </nav>}
  </main>;
}

export function CreateGroup() {
  const action = useAction();
  const profile = useData<Profile>('/profile');
  const navigate = useNavigate();
  return <main className="page narrow"><Back to="/groups">My exchanges</Back>
    <Heading title="Plan an exchange" details="Choose when registration closes, when withdrawals lock, and when gifts are exchanged." />
    <section className="panel">
      <ErrorBox error={action.error || profile.error || ''} />
      {!profile.value && !profile.error ? <Loading /> : <EventForm defaultName={profile.value?.name} busy={action.busy} label="Create exchange"
        save={input => action.run(async () => {
          const group = await api<Group>('/groups', 'POST', input);
          navigate('/groups/' + group.id);
        })} />}
    </section>
  </main>;
}

export function JoinLink() {
  const navigate = useNavigate();
  const [error, setError] = useState('');
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const raw = String(new FormData(event.currentTarget).get('invite') || '').trim();
    const match = /^(?:https?:\/\/[^/?#]+)?\/join\/([A-Za-z0-9_-]{43})\/?(?:[?#].*)?$/.exec(raw);
    const token = match?.[1] ?? (/^[A-Za-z0-9_-]{43}$/.test(raw) ? raw : '');
    if (token) navigate('/join/' + token);
    else setError('Paste the invitation link shared by your organizer.');
  }
  return <main className="page narrow"><Back to="/">Home</Back><Heading title="Join an exchange" />
    <form className="panel form-stack" onSubmit={submit}><label>Invitation link<input name="invite" type="text" required autoComplete="off" placeholder="https://…/join/…" /></label>
      <ErrorBox error={error} /><button className="button primary">Open invitation <ArrowRight size={17} /></button></form>
  </main>;
}

export function Invite({ signedIn }: { signedIn: boolean }) {
  const { token = '' } = useParams();
  const { value, error } = useData<Preview>('/invites/' + token);
  const navigate = useNavigate();
  const action = useAction();
  const [name, setName] = useState('');
  const nameTouched = useRef(false);
  useEffect(() => {
    let mounted = true;
    if (signedIn) api<Profile>('/profile').then(profile => {
      if (mounted && !nameTouched.current) setName(profile.name);
    }, () => {});
    return () => { mounted = false; };
  }, [signedIn]);
  return <main className="page narrow"><Back to="/join">Join an exchange</Back>
    {error ? <Empty title="Invitation unavailable"><ErrorBox error={error} /></Empty> : !value ? <Loading /> :
      <section className="panel invitation-card">
        <div className="invitation-sprites"><PixelSprite name="elf" scale={3} /><PixelSprite name="gift" scale={2} /></div>
        <h1>{value.name}</h1><p>A Secret Santa invitation</p>
        <dl className="invite-details"><div><dt><CalendarDays size={16} /> Gifting day</dt><dd>{dateLabel(value.giftAt, value.timeZone)}</dd></div>
          <div><dt><Wallet size={16} /> Gift budget</dt><dd>{budgetLabel(value.budget, value.currency)}</dd></div></dl>
        <p>Join by {dateLabel(value.joinAt, value.timeZone)}.</p>
        {signedIn ? <form className="form-stack" onSubmit={event => {
          event.preventDefault();
          action.run(async () => {
            const group = await api<Group>('/invites/' + token + '/join', 'POST', { displayName: name });
            navigate('/groups/' + group.id);
          });
        }}><label>Your display name<input maxLength={50} value={name} required onChange={event => {
          nameTouched.current = true;
          setName(event.target.value);
        }} /></label>
          <ErrorBox error={action.error} /><button className="button primary" disabled={action.busy}>Join exchange <ArrowRight size={17} /></button>
        </form> : <Link className="button primary" to={'/signin?next=' + encodeURIComponent('/join/' + token)}>Sign in to join <ArrowRight size={17} /></Link>}
      </section>}
  </main>;
}

export function Notifications() {
  const { value, error, refresh } = useData<Inbox>('/notifications');
  const action = useAction();
  const navigate = useNavigate();
  useVisibleRefresh(refresh, 60_000);
  useEffect(() => {
    if (value) window.dispatchEvent(new CustomEvent('santa-inbox', { detail: value.unread }));
  }, [value]);
  return <main className="page narrow"><Back to="/groups">My exchanges</Back>
    <Heading title="Notifications" details={value?.unread ? value.unread + ' unread' : 'Updates from your exchanges'} />
    <ErrorBox error={action.error || error || ''} />
    {!value && !error ? <Loading /> : value?.items.length === 0 ? <Empty title="You’re all caught up">
      <p>Draws, withdrawal updates, and gifting reminders will appear here.</p>
    </Empty> : <div className="notice-list">{value?.items.map(notice => <article className={'panel notice' + (!notice.read ? ' unread' : '')} key={notice.id}>
      <span className="icon-tile">{notice.type === 'assignment' || notice.type === 'reassigned' ? <Gift size={20} /> : <Bell size={20} />}</span>
      <div><div className="notice-meta"><strong>{notice.groupName}</strong><time dateTime={new Date(notice.createdAt).toISOString()}>{new Date(notice.createdAt).toLocaleDateString()}</time></div>
        <h2>{notice.title}</h2><p>{notice.message}</p>
        <div className="actions">
          {notice.path !== '/notifications' && <button className="text-link" disabled={action.busy} onClick={() => action.run(async () => {
            if (!notice.read) await api('/notifications/' + encodeURIComponent(notice.id) + '/read', 'PUT');
            navigate(notice.path);
          })}>Open <ArrowRight size={16} /></button>}
          {!notice.read && <button className="text-link" disabled={action.busy} onClick={() => action.run(async () => {
            await api('/notifications/' + encodeURIComponent(notice.id) + '/read', 'PUT');
            refresh();
          })}>Mark as read</button>}
        </div>
      </div>
    </article>)}</div>}
  </main>;
}

const preferences = [
  { key: 'updates', label: 'Exchange and assignment updates', details: 'Registration, assignment availability, and recipient changes.' },
  { key: 'withdrawals', label: 'Withdrawal requests and decisions', details: 'Updates when a request is submitted, approved, or declined.' },
  { key: 'reminders', label: 'Gifting day reminders', details: 'A reminder in the 24 hours before gifting day.' },
] as const;

export function Settings({ signOut }: { signOut: () => Promise<void> }) {
  const data = useData<Profile>('/profile');
  const action = useAction();
  const [saved, setSaved] = useState(false);
  return <main className="page narrow"><Back to="/groups">My exchanges</Back><Heading title="Account settings" />
    <section className="panel"><div className="section-title"><span className="icon-tile"><Mail size={22} /></span><h2>Email preferences</h2></div>
      <p className="muted">Emails go to the verified address on your account. Your exchange contacts stay private.</p>
      {!emailEnabled() && <p className="message info">{localMode() ? 'Local preview does not send email.' : 'Email delivery is currently unavailable. You can still save your preferences.'} In-app notifications are active.</p>}
      {emailSandbox() && <p className="message info">Email delivery is limited to SES-verified test inboxes. In-app notifications are active for everyone.</p>}
      <ErrorBox error={action.error || data.error || ''} />
      {!data.value && !data.error ? <Loading /> : data.value && <form className="form-stack" onChange={() => setSaved(false)} onSubmit={event => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const prefs = Object.fromEntries(preferences.map(({ key }) => [key, form.has(key)]));
        action.run(async () => {
          const name = String(form.get('name') ?? '').trim();
          data.replace(await api<Profile>('/profile', 'PUT', { ...(name && { name }), prefs }));
          setSaved(true);
        });
      }}>
        <label>Default display name<input name="name" defaultValue={data.value.name} maxLength={50} /></label>
        {preferences.map(({ key, label, details }) => <label className="check preference" key={key}>
          <input name={key} type="checkbox" defaultChecked={data.value!.prefs[key]} /><span>{label}<small>{details}</small></span>
        </label>)}
        <div className="actions"><button className="button primary" disabled={action.busy}>Save preferences</button>
          {saved && <span role="status" className="success"><CircleCheck size={17} /> Preferences saved</span>}</div>
      </form>}
    </section>
    <button className="button secondary sign-out" onClick={() => action.run(signOut)}>Sign out</button>
  </main>;
}
