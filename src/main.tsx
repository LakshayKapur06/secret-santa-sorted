import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { ArrowRight, Bell, LayoutGrid, Settings2 } from 'lucide-react';
import { api, currentIdentity, finishSignIn, googleEnabled, initialize, localAccounts, localMode, observeAuth,
  safeReturn, setLocalAccount, signOut, startSignIn } from './auth';
import { CreateGroup, Groups, Invite, JoinLink, Landing, Notifications, Privacy, Settings } from './pages';
import { Exchange, Recipient, WishlistPage } from './exchange';
import { PixelSnow, PixelSprite } from './pixel-art';
import { Empty, ErrorBox, Loading, useAction, useData, useVisibleRefresh } from './ui';
import type { Inbox } from './types';
import './styles.css';

type Identity = Awaited<ReturnType<typeof currentIdentity>>;

function Brand() {
  return <Link to="/" className="brand"><PixelSprite name="blueGift" /><span>Secret Santa<span className="brand-accent">, Sorted</span></span></Link>;
}

function AccountNavigation() {
  const data = useData<Pick<Inbox, 'unread'>>('/notifications/status');
  const { pathname } = useLocation();
  useVisibleRefresh(data.refresh, 60_000, pathname !== '/notifications');
  useEffect(() => {
    const refresh = () => { if (!document.hidden) data.refresh(); };
    const update = (event: Event) => data.replace({ unread: (event as CustomEvent<number>).detail });
    window.addEventListener('santa-change', refresh);
    window.addEventListener('santa-inbox', update);
    return () => {
      window.removeEventListener('santa-change', refresh);
      window.removeEventListener('santa-inbox', update);
    };
  }, []);
  const unread = data.value?.unread ?? 0;
  return <nav aria-label="Account">
    <Link to="/groups" className="nav-groups" aria-label="My exchanges">
      <LayoutGrid size={17} aria-hidden="true" /><span className="nav-groups-label">My exchanges</span>
    </Link>
    <Link className="icon-button bell" to="/notifications" aria-label={unread ? 'Notifications, ' + unread + ' unread' : 'Notifications'}>
      <Bell size={20} />{unread > 0 && <span className="unread-dot" />}
    </Link>
    <Link className="icon-button" aria-label="Account settings" to="/settings"><Settings2 size={20} /></Link>
  </nav>;
}

function Gate({ identity, children }: { identity: Identity | undefined; children: ReactNode }) {
  const location = useLocation();
  if (identity === undefined) return <Loading />;
  return identity ? children : <Navigate replace to={'/signin?next=' + encodeURIComponent(location.pathname + location.search)} />;
}

function SignIn({ identity }: { identity: Identity | undefined }) {
  const location = useLocation();
  const navigate = useNavigate();
  const next = safeReturn(new URLSearchParams(location.search).get('next'));
  const [accounts, setAccounts] = useState<Awaited<ReturnType<typeof localAccounts>>>([]);
  const action = useAction();
  useEffect(() => {
    if (localMode()) localAccounts().then(setAccounts).catch(error => action.setError(error.message));
  }, []);
  if (identity) return <Navigate to={next} replace />;
  return <main className="page narrow sign-in"><section className="panel auth-card">
    <PixelSprite name="santa" scale={4} />
    <h1>Welcome to the exchange</h1>
    <p>Sign in to create an exchange, join your group, or unwrap your assignment.</p>
    {localMode() ? <>
      <p className="local-label">Local preview · fictional test accounts</p>
      <div className="actions">{accounts.map(account => <button className="button secondary" key={account.name} onClick={() => {
        setLocalAccount(account);
        navigate(next);
      }}>{account.name}</button>)}</div>
    </> : <>
      <button className="button primary" disabled={action.busy} onClick={() => action.run(async () => { await startSignIn(next); })}>
        Continue to sign in <ArrowRight size={17} />
      </button>
      {googleEnabled() && <button className="button secondary" disabled={action.busy}
        onClick={() => action.run(async () => { await startSignIn(next, true); })}>Continue with Google</button>}
      <p className="muted small">You can create an account or reset your password on the sign-in page.</p>
    </>}
    <ErrorBox error={action.error} />
  </section></main>;
}

function Callback() {
  const [error, setError] = useState('');
  const navigate = useNavigate();
  useEffect(() => {
    finishSignIn().then(path => navigate(path, { replace: true }), () => setError('Sign-in did not finish. Start again from the sign-in page.'));
  }, [navigate]);
  return <main className="page narrow">{error ? <><ErrorBox error={error} /><Link to="/signin" className="button primary">Sign in again</Link></> : <Loading />}</main>;
}

function App() {
  const [identity, setIdentity] = useState<Identity | undefined>(undefined);
  const [snowfall, setSnowfall] = useState(true);
  const location = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    const refresh = () => { currentIdentity().then(setIdentity, () => setIdentity(null)); };
    refresh();
    return observeAuth(refresh);
  }, []);
  useEffect(() => { window.scrollTo(0, 0); }, [location.pathname]);
  const protectedPage = (page: ReactNode) => <Gate identity={identity}>{page}</Gate>;
  return <>
    {snowfall && <div className="winter-night" aria-hidden="true"><PixelSnow /></div>}
    <a className="skip" href="#main-content">Skip to content</a>
    <header className="site-header"><div className="header-inner"><Brand />
      {identity ? <AccountNavigation /> : <nav aria-label="Main">
        {location.pathname === '/' && <a className="how-link" href="#how-it-works">How it works</a>}
        <Link className="button tiny secondary" to="/signin">Sign in <ArrowRight size={15} /></Link>
      </nav>}
    </div></header>
    <div id="main-content" tabIndex={-1} className="app-content">
      <Routes>
        <Route path="/" element={<Landing signedIn={!!identity} snowfall={snowfall} />} />
        <Route path="/privacy" element={<Privacy />} />
        <Route path="/signin" element={<SignIn identity={identity} />} />
        <Route path="/auth/callback" element={<Callback />} />
        <Route path="/join" element={<JoinLink />} />
        <Route path="/join/:token" element={<Invite signedIn={!!identity} />} />
        <Route path="/groups" element={protectedPage(<Groups />)} />
        <Route path="/groups/new" element={protectedPage(<CreateGroup />)} />
        <Route path="/groups/:id" element={protectedPage(<Exchange />)} />
        <Route path="/groups/:id/reveal" element={protectedPage(<Recipient />)} />
        <Route path="/groups/:id/wishlist" element={protectedPage(<WishlistPage />)} />
        <Route path="/notifications" element={protectedPage(<Notifications />)} />
        <Route path="/settings" element={protectedPage(<Settings signOut={async () => { await signOut(); navigate('/'); }} />)} />
        <Route path="*" element={<main className="page narrow"><Empty title="This page wandered off"><Link className="button primary" to="/">Back to home</Link></Empty></main>} />
      </Routes>
    </div>
    <footer className="site-footer"><div><Brand /><div className="footer-links">
      <label><input type="checkbox" checked={snowfall} onChange={event => setSnowfall(event.target.checked)} /> Show snowfall</label>
      <Link to="/privacy">Privacy and data</Link>
      <Link to={identity ? '/groups' : '/join'}>{identity ? 'My exchanges' : 'Join with an invitation'}</Link>
    </div></div></footer>
  </>;
}

const root = createRoot(document.getElementById('root')!);
initialize()
  .then(() => root.render(<BrowserRouter><App /></BrowserRouter>))
  .catch(error => root.render(<main className="page narrow"><h1>Secret Santa, Sorted</h1><ErrorBox error={error.message} />
    <button className="button primary" onClick={() => location.reload()}>Retry</button></main>));
