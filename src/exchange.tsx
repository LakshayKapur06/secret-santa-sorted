import { useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowRight, CalendarDays, Copy, ExternalLink, Gift, Heart as ListHeart, LockKeyhole, Plus, RotateCw, Share2, Trash2, Users, Wallet } from 'lucide-react';
import { api } from './auth';
import { PixelSprite } from './pixel-art';
import { Back, budgetLabel, Countdown, dateLabel, Empty, ErrorBox, EventForm, Heading, Loading, StatusBadge, useAction, useData, useVisibleRefresh } from './ui';
import type { EventSettings, Group, Reveal, Wishlist } from './types';

function Sections({ heading, children }: { heading: string; children: ReactNode }) {
  return <section className="panel exchange-section"><h2>{heading}</h2>{children}</section>;
}

function InvitationTools({ group, update, busy }: { group: Group; update: (path: string, payload?: object) => void; busy: boolean }) {
  const [feedback, setFeedback] = useState('');
  const urlField = useRef<HTMLInputElement>(null);
  const url = group.invite ? location.origin + '/join/' + group.invite : '';
  useEffect(() => setFeedback(''), [url]);
  if (!group.accepting) return null;
  async function copy() {
    try {
      if (!navigator.clipboard) throw new Error();
      await navigator.clipboard.writeText(url);
      setFeedback('Invitation copied.');
    } catch {
      urlField.current?.focus();
      urlField.current?.select();
      setFeedback('Link selected. Use your device’s copy command.');
    }
  }
  async function share() {
    try {
      await navigator.share({ title: group.name + ' · Secret Santa, Sorted', text: 'Join our Secret Santa exchange!', url });
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) setFeedback('Sharing is unavailable. Copy the invitation to send it.');
    }
  }
  return <Sections heading="Invitation link">
    {url ? <>
      <p className="muted">Anyone with this link can see the limited preview and sign in to join before registration closes.</p>
      <input aria-label="Invitation link" ref={urlField} readOnly value={url} onFocus={event => event.target.select()} />
      <div className="actions invitation-actions">
        <button type="button" className="button primary" onClick={copy}><Copy size={16} /> Copy link</button>
        {typeof navigator.share === 'function' && <button type="button" className="button secondary" onClick={share}><Share2 size={16} /> Share</button>}
        <button type="button" className="button secondary" disabled={busy} onClick={() => {
          if (confirm('Replace the invitation link? The old link will stop working.')) update('/invite', { regenerate: true });
        }}><RotateCw size={16} /> Replace link</button>
        <button type="button" className="text-link danger" disabled={busy} onClick={() => {
          if (confirm('Revoke this invitation link? You can create a new one later.')) update('/invite', { regenerate: false });
        }}>Revoke</button>
      </div>
      {feedback && <p className="small success" role="status">{feedback}</p>}
    </> : <><p className="muted">Create an active invitation link to welcome more people.</p>
      <button type="button" className="button primary" disabled={busy} onClick={() => update('/invite', { regenerate: true })}>Create invitation</button></>}
  </Sections>;
}

function Exclusions({ group, busy, save }: { group: Group; busy: boolean; save: (pairs: [string, string][]) => void }) {
  const [giver, setGiver] = useState('');
  const [receiver, setReceiver] = useState('');
  const [editing, setEditing] = useState<[string, string] | null>(null);
  const pairs = group.exclusions ?? [];
  const editedIndex = editing ? pairs.findIndex(([from, to]) => from === editing[0] && to === editing[1]) : -1;
  const removed = editing !== null && editedIndex < 0;
  const names = new Map(group.roster.map(person => [person.id, person.name]));
  return <Sections heading="Directional exclusions">
    <p className="muted">Choose who can’t buy for whom. Add a separate rule if you want to block the reverse direction too.</p>
    {group.roster.length < 2 ? <p>Two people need to join before you can add a restriction.</p> :
      <form className="form-stack" onSubmit={event => {
        event.preventDefault();
        if (removed) return;
        const next: [string, string][] = [...pairs];
        if (editing === null) next.push([giver, receiver]);
        else next[editedIndex] = [giver, receiver];
        save(next);
        setGiver('');
        setReceiver('');
        setEditing(null);
      }}>
        <div className="field-grid"><label>Gift giver<select value={giver} required onChange={event => setGiver(event.target.value)}>
          <option value="">Choose a participant</option>{group.roster.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
        </select></label>
          <label>Cannot gift to<select value={receiver} required onChange={event => setReceiver(event.target.value)}>
            <option value="">Choose a participant</option>{group.roster.filter(person => person.id !== giver).map(person =>
              <option key={person.id} value={person.id}>{person.name}</option>)}
          </select></label></div>
        {removed && <ErrorBox error="This restriction has changed. Cancel the edit and select a current restriction." />}
        <div className="actions"><button className="button secondary" disabled={busy || removed || giver === receiver}><Plus size={16} />{editing === null ? 'Add restriction' : 'Save restriction'}</button>
          {editing !== null && <button type="button" className="text-link" onClick={() => { setEditing(null); setGiver(''); setReceiver(''); }}>Cancel edit</button>}</div>
      </form>}
    {pairs.length > 0 && <ul className="detail-list">{pairs.map(([from, to], index) => <li key={from + to}>
      <span>{names.get(from)} <ArrowRight size={14} /> {names.get(to)}</span><span>
        <button className="text-link" disabled={busy} onClick={() => { setGiver(from); setReceiver(to); setEditing([from, to]); }}>Edit</button>
        <button className="icon-button danger" disabled={busy} aria-label={'Remove restriction for ' + names.get(from)} onClick={() => {
          setEditing(null);
          save(pairs.filter((_, position) => position !== index));
        }}><Trash2 size={17} /></button>
      </span></li>)}</ul>}
  </Sections>;
}

export function Exchange() {
  const { id = '' } = useParams();
  return <ExchangeDetails key={id} id={id} />;
}

function ExchangeDetails({ id }: { id: string }) {
  const endpoint = '/groups/' + id;
  const data = useData<Group>(endpoint);
  const action = useAction();
  const navigate = useNavigate();
  const [reason, setReason] = useState('');
  const [showWithdraw, setShowWithdraw] = useState(false);
  const [settingsDraft, setSettingsDraft] = useState<Group>();
  const [feedback, setFeedback] = useState('');
  useVisibleRefresh(data.refresh, 45_000, data.value?.status !== 'COMPLETED' && data.value?.status !== 'CANCELLED');
  const group = data.value;
  function update(path: string, payload?: object, method = 'POST') {
    action.run(async () => {
      setFeedback('');
      const result = await api<Group & { left?: boolean }>(endpoint + path, method, payload);
      if (result.left) return navigate('/groups');
      data.replace(result);
      if (path === '/withdraw') setShowWithdraw(false);
      if (path === '/settings') { setSettingsDraft(undefined); setFeedback('Exchange settings saved.'); }
    });
  }
  if (data.error || !group) return <main className="page narrow"><Back to="/groups">My exchanges</Back>
    {data.error ? <Empty title="Exchange unavailable"><ErrorBox error={data.error} /></Empty> : <Loading />}</main>;

  const locked = group.status !== 'REGISTRATION_OPEN' && group.status !== 'DRAW_FAILED';
  return <main className="page"><Back to="/groups">My exchanges</Back>
    <Heading title={group.name} details={group.description}>
      <StatusBadge status={group.status} accepting={group.accepting} />
    </Heading>
    {action.error && <div className="actions"><ErrorBox error={action.error} /><button className="text-link" onClick={() => {
      action.setError('');
      setSettingsDraft(undefined);
      data.refresh();
    }}>Refresh exchange</button></div>}
    {feedback && <p role="status" className="message info">{feedback}</p>}
    {group.failure && <ErrorBox error={group.failure} />}
    <div className="exchange-grid">
      <div className="section-stack">
        {group.canReveal && <section className="panel assignment-cta">
          <span className="icon-tile"><PixelSprite name="blueGift" /></span><div><h2>Your Secret Santa assignment</h2>
            <p>Unwrap your recipient and see their wishlist privately.</p>
            <Link to={endpoint + '/reveal'} className="button primary">Reveal my recipient <ArrowRight size={17} /></Link></div>
        </section>}
        <Sections heading="Exchange timeline">
          <Countdown at={group.giftAt} />
          <dl className="timeline">
            <div><dt>Registration closes</dt><dd>{dateLabel(group.joinAt, group.timeZone)}</dd></div>
            <div><dt>Withdrawal deadline</dt><dd>{dateLabel(group.withdrawAt, group.timeZone)}</dd></div>
            <div><dt>Gifting day</dt><dd>{dateLabel(group.giftAt, group.timeZone)}</dd></div>
          </dl>
          <p className="inline-icon"><Wallet size={17} /> {budgetLabel(group.budget, group.currency)}</p>
          {group.location && <p className="inline-icon"><CalendarDays size={17} /> {group.location}</p>}
        </Sections>
        {group.isOrganizer && <>
          <InvitationTools group={group} busy={action.busy} update={update} />
          {!locked && <Exclusions group={group} busy={action.busy}
            save={pairs => update('/exclusions', { pairs, revision: group.revision }, 'PUT')} />}
          {group.requests && group.requests.length > 0 && <Sections heading="Withdrawal requests">
            {group.requests.map(request => <article className="withdrawal-row" key={request.id}>
              <strong>{request.name}</strong><span className="small muted"> {request.status === 'resolution' ? 'Needs resolution' : request.status}</span>
              {request.reason && <p>{request.reason}</p>}
              {(request.status === 'pending' || request.status === 'resolution') && group.status === 'DRAWN' &&
                <div className="actions">
                  <button className="button secondary" disabled={action.busy}
                    onClick={() => update('/requests/' + request.id, { decision: 'approve' }, 'PUT')}>Approve</button>
                  <button className="text-link danger" disabled={action.busy}
                    onClick={() => update('/requests/' + request.id, { decision: 'reject' }, 'PUT')}>Decline</button>
                </div>}
            </article>)}
          </Sections>}
        </>}
      </div>
      <div className="section-stack">
        <Sections heading="Participants">
          <p className="inline-icon"><Users size={17} /> {group.participantCount} {group.participantCount === 1 ? 'participant' : 'participants'}</p>
          {group.participantCount > 0 && group.participantCount < 4 && <p className="small muted">In a small group, it may be easier to guess who drew whom.</p>}
          {group.roster.length ? <ul className="roster">{group.roster.map(person => <li key={person.id}><span className="avatar">{[...person.name][0]?.toUpperCase()}</span>{person.name}</li>)}</ul>
            : <p className="muted">Nobody has joined yet.</p>}
          {group.canEditWishlist && <Link className="button secondary" to={endpoint + '/wishlist'}><ListHeart size={17} /> Edit my wishlist</Link>}
        </Sections>
        {group.canLeave && <Sections heading="Participation">
          {group.status === 'DRAWN' && <p className="small muted">If you purchase a gift before the withdrawal deadline, your recipient could change.</p>}
          {group.request && <p className="message info">{group.request === 'resolution' ? 'Your withdrawal needs organizer review. Your assignment is still active.' :
            group.request === 'pending' ? 'Your withdrawal request is awaiting review.' : 'Your withdrawal request was ' + group.request + '.'}</p>}
          {!group.request && (showWithdraw ? <form className="form-stack" onSubmit={event => {
            event.preventDefault();
            update('/withdraw', { reason });
          }}>
            {group.needsApproval && <label>Reason <small>Optional · visible to the organizer</small>
              <textarea maxLength={180} value={reason} onChange={event => setReason(event.target.value)} /></label>}
            <div className="actions"><button className="button danger-button" disabled={action.busy}>{group.needsApproval ? 'Submit request' : 'Confirm withdrawal'}</button>
              <button type="button" className="text-link" onClick={() => setShowWithdraw(false)}>Keep participating</button></div>
          </form> : <button className="text-link danger" onClick={() => setShowWithdraw(true)}>{group.needsApproval ? 'Request withdrawal' : 'Withdraw from exchange'}</button>)}
        </Sections>}
        {group.isOrganizer && <Sections heading="Organizer controls">
          <div className="form-stack">
            {!locked && <>
              <button className="button primary" disabled={action.busy} onClick={() => {
                if (confirm('Close registration and attempt the draw now? A successful draw locks the roster and exclusions.')) update('/draw');
              }}>{group.status === 'DRAW_FAILED' ? 'Retry draw' : 'Close registration and draw'}</button>
              <button className="button secondary" onClick={() => setSettingsDraft(settingsDraft ? undefined : group)}>{settingsDraft ? 'Hide settings' : 'Edit exchange settings'}</button>
              {settingsDraft && <EventForm initial={settingsDraft} busy={action.busy} label="Save exchange settings"
                save={(input: EventSettings) => update('/settings', { ...input, revision: settingsDraft.revision }, 'PUT')} />}
            </>}
            {!['CANCELLED', 'COMPLETED'].includes(group.status) && <button className="text-link danger" disabled={action.busy} onClick={() => {
              if (confirm('Cancel this exchange? Participants will be notified and assignments will close.')) update('/cancel');
            }}>Cancel exchange</button>}
          </div>
          {locked && <p className="small muted"><LockKeyhole size={14} /> Draw and roster settings are locked.</p>}
        </Sections>}
      </div>
    </div>
  </main>;
}

const wishlistFields = [
  { key: 'interests', label: 'Hobbies and interests' }, { key: 'favorites', label: 'Favorite things' },
  { key: 'preferences', label: 'Gift preferences' }, { key: 'avoid', label: 'Things to avoid' },
] as const;

function WishlistContent({ wishlist }: { wishlist: Wishlist }) {
  const anything = wishlist.ideas.length > 0 || wishlistFields.some(({ key }) => !!wishlist[key]);
  if (!anything) return <p className="muted">Your recipient hasn’t added a wishlist yet.</p>;
  return <><ul className="wish-list">{wishlist.ideas.map((idea, index) => <li key={index}>
    {idea.link ? <a href={idea.link} target="_blank" rel="noopener noreferrer">{idea.label} <ExternalLink size={14} /></a> : idea.label}
  </li>)}</ul><dl className="wishlist-details">{wishlistFields.filter(({ key }) => wishlist[key]).map(({ key, label }) =>
    <div key={key}><dt>{label}</dt><dd>{wishlist[key]}</dd></div>)}</dl></>;
}

export function Recipient() {
  const { id = '' } = useParams();
  return <RecipientAssignment key={id} id={id} />;
}

function RecipientAssignment({ id }: { id: string }) {
  const [result, setResult] = useState<Reveal>();
  const action = useAction();
  const path = '/groups/' + id + '/my-assignment';
  const watching = !!result && result.group.status !== 'COMPLETED';
  useEffect(() => {
    if (!watching) return;
    let pending: AbortController | undefined;
    const refresh = () => {
      if (document.hidden) return;
      pending?.abort();
      const controller = new AbortController();
      pending = controller;
      api<Reveal>(path, 'GET', undefined, controller.signal).then(value => {
        if (!controller.signal.aborted) setResult(value);
      }, error => {
        if (!controller.signal.aborted) { setResult(undefined); action.setError(error.message); }
      });
    };
    const interval = window.setInterval(refresh, 30_000);
    document.addEventListener('visibilitychange', refresh);
    return () => { pending?.abort(); window.clearInterval(interval); document.removeEventListener('visibilitychange', refresh); };
  }, [path, watching]);
  return <main className="page narrow"><Back to={'/groups/' + id}>Back to exchange</Back>
    <Heading title="Your private assignment" />
    <ErrorBox error={action.error} />
    {!result ? <section className="panel reveal-sealed"><div className="wrapped-gift"><PixelSprite name="gift" scale={8} /></div>
      <h2>Ready to unwrap?</h2><p>Only you can open your assignment.</p>
      <button className="button primary" disabled={action.busy} onClick={() => action.run(async () => {
        setResult(await api<Reveal>(path));
      })}><Gift size={17} /> Unwrap my gift</button>
    </section> : <section className="panel recipient-result" key={result.version}>
      <span className="icon-tile"><PixelSprite name="blueGift" /></span><p className="eyebrow">You’re gifting to</p>
      <h2>{result.recipient.name}</h2>
      <p className="recipient-meta">{budgetLabel(result.group.budget, result.group.currency)} · {dateLabel(result.group.giftAt, result.group.timeZone)}</p>
      {result.version > 1 && <p className="small muted">This is your current assignment after the latest withdrawal repair.</p>}
      <div className="wishlist-visible"><h3>Their wishlist</h3><WishlistContent wishlist={result.recipient.wishlist} /></div>
    </section>}
  </main>;
}

export function WishlistPage() {
  const { id = '' } = useParams();
  const path = '/groups/' + id + '/wishlist';
  const data = useData<Wishlist>(path);
  return <main className="page narrow"><Back to={'/groups/' + id}>Back to exchange</Back>
    <Heading title="My wishlist" details="Your current Secret Santa can see this after the draw." />
    {data.error ? <ErrorBox error={data.error} /> : !data.value ? <Loading /> : <WishlistForm key={path} initial={data.value} path={path} />}
  </main>;
}

function WishlistForm({ initial, path }: { initial: Wishlist; path: string }) {
  const [wishlist, setWishlist] = useState(initial);
  const [feedback, setFeedback] = useState('');
  const nextKey = useRef(initial.ideas.length);
  const [keys, setKeys] = useState(initial.ideas.map((_, index) => index));
  const action = useAction();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    action.run(async () => {
      setWishlist(await api<Wishlist>(path, 'PUT', wishlist));
      setFeedback('Wishlist saved.');
    });
  }
  return <form className="panel form-stack" onSubmit={submit} onChange={() => setFeedback('')}>
    <h2>Gift ideas</h2>
    {wishlist.ideas.map((idea, index) => <div className="idea-row" key={keys[index]}>
      <label>Gift idea {index + 1}<input value={idea.label} required maxLength={65} onChange={event => setWishlist({
        ...wishlist, ideas: wishlist.ideas.map((entry, position) => position === index ? { ...entry, label: event.target.value } : entry),
      })} /></label>
      <label>Product link <small>Optional</small><input type="url" value={idea.link} maxLength={220} onChange={event => setWishlist({
        ...wishlist, ideas: wishlist.ideas.map((entry, position) => position === index ? { ...entry, link: event.target.value } : entry),
      })} /></label>
      <button type="button" className="icon-button danger" aria-label={'Remove idea ' + (index + 1)} onClick={() => {
        setWishlist({ ...wishlist, ideas: wishlist.ideas.filter((_, position) => position !== index) });
        setKeys(keys.filter((_, position) => position !== index));
        setFeedback('');
      }}><Trash2 size={17} /></button>
    </div>)}
    {wishlist.ideas.length < 5 && <button type="button" className="button secondary" onClick={() => {
      setWishlist({ ...wishlist, ideas: [...wishlist.ideas, { label: '', link: '' }] });
      setKeys([...keys, nextKey.current++]);
      setFeedback('');
    }}><Plus size={17} /> Add gift idea</button>}
    {wishlistFields.map(({ key, label }) => <label key={key}>{label}
      <textarea rows={2} maxLength={180} value={wishlist[key]} onChange={event => setWishlist({ ...wishlist, [key]: event.target.value })} /></label>)}
    <ErrorBox error={action.error} />
    <div className="actions"><button className="button primary" disabled={action.busy}>Save wishlist</button>
      {feedback && <p className="success" role="status">{feedback}</p>}</div>
  </form>;
}
