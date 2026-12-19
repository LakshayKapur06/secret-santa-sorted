import { UserManager, WebStorageStateStore } from 'oidc-client-ts';

interface AppConfig {
  api: string;
  local?: boolean;
  issuer?: string;
  cognito?: string;
  clientId?: string;
  google?: boolean;
  emailMode?: 'off' | 'ses' | 'resend';
  emailSandbox?: boolean;
}

let settings: AppConfig;
let manager: UserManager | undefined;
let callback: Promise<string> | undefined;
let mock: { token: string; name: string } | null = null;
const authListeners = new Set<() => void>();
export const notifyAuth = () => authListeners.forEach(listener => listener());
export const observeAuth = (listener: () => void) => {
  authListeners.add(listener);
  return () => { authListeners.delete(listener); };
};

export async function initialize() {
  const response = await fetch('/app-config.json', { cache: 'no-store' });
  if (!response.ok) throw new Error('App configuration could not be loaded.');
  settings = await response.json() as AppConfig;
  if (localMode()) {
    try { mock = JSON.parse(sessionStorage.getItem('santa-local') || 'null'); } catch { mock = null; }
    return;
  }
  if (!settings.issuer || !settings.cognito || !settings.clientId) throw new Error('Authentication is not configured.');
  const issuer = settings.issuer;
  const domain = settings.cognito;
  manager = new UserManager({
    authority: issuer,
    client_id: settings.clientId,
    redirect_uri: location.origin + '/auth/callback',
    post_logout_redirect_uri: location.origin + '/',
    response_type: 'code',
    scope: 'openid email profile',
    userStore: new WebStorageStateStore({ store: window.sessionStorage }),
    stateStore: new WebStorageStateStore({ store: window.sessionStorage }),
    automaticSilentRenew: true,
    loadUserInfo: false,
    metadata: { issuer, authorization_endpoint: domain + '/oauth2/authorize',
      token_endpoint: domain + '/oauth2/token', jwks_uri: issuer + '/.well-known/jwks.json',
      userinfo_endpoint: domain + '/oauth2/userInfo', revocation_endpoint: domain + '/oauth2/revoke' },
  });
  manager.events.addUserLoaded(notifyAuth);
  manager.events.addUserUnloaded(notifyAuth);
  manager.events.addAccessTokenExpired(notifyAuth);
}

export const localMode = () => import.meta.env.DEV && settings?.local === true;
export const googleEnabled = () => settings?.google === true;
export const emailEnabled = () => settings?.emailMode === 'ses' || settings?.emailMode === 'resend';
export const emailSandbox = () => settings?.emailMode === 'ses' && settings.emailSandbox === true;

export function safeReturn(path: unknown) {
  if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//') || path.includes('\\')) return '/groups';
  const url = new URL(path, location.origin);
  if (url.origin !== location.origin) return '/groups';
  return /^\/(groups(?:\/|$)|join(?:\/|$)|notifications$|settings$)/.test(url.pathname)
    ? url.pathname + url.search : '/groups';
}

export async function currentIdentity() {
  if (localMode()) return mock;
  const user = await manager?.getUser();
  if (!user || user.expired) return null;
  return { token: user.access_token, name: user.profile.name || user.profile.email || 'My account' };
}

export function startSignIn(returnTo: string, google = false) {
  return manager?.signinRedirect({ state: { returnTo: safeReturn(returnTo) },
    extraQueryParams: google ? { identity_provider: 'Google' } : undefined });
}

export function finishSignIn() {
  callback ??= (async () => {
    if (!manager) throw new Error('Sign-in is unavailable.');
    const user = await manager.signinRedirectCallback();
    notifyAuth();
    return safeReturn((user.state as { returnTo?: unknown })?.returnTo);
  })();
  return callback;
}

export async function signOut() {
  if (localMode()) {
    sessionStorage.removeItem('santa-local');
    mock = null;
    notifyAuth();
    return;
  }
  await manager?.revokeTokens(['refresh_token']).catch(() => {});
  await manager?.removeUser();
  const url = new URL('/logout', settings.cognito);
  url.searchParams.set('client_id', settings.clientId!);
  url.searchParams.set('logout_uri', location.origin + '/');
  location.assign(url);
}

export async function localAccounts() {
  if (!localMode()) return [];
  return api<{ name: string; token: string }[]>('/local/accounts');
}

export function setLocalAccount(account: { name: string; token: string }) {
  if (!localMode()) return;
  mock = account;
  sessionStorage.setItem('santa-local', JSON.stringify(account));
  notifyAuth();
}

export async function api<T>(path: string, method = 'GET', body?: object, signal?: AbortSignal): Promise<T> {
  const identity = await currentIdentity();
  const headers: Record<string, string> = {};
  if (identity) headers.Authorization = 'Bearer ' + identity.token;
  if (body) headers['Content-Type'] = 'application/json';
  const response = await fetch(settings.api + path, {
    method, headers, signal, redirect: 'error', cache: 'no-store', body: body && JSON.stringify(body),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || (response.status === 401 ? 'Your session expired. Sign in again.' :
    response.status === 429 ? 'Too many requests. Try again in a moment.' : 'The exchange is unavailable. Try again shortly.'));
  if (method !== 'GET') window.dispatchEvent(new Event('santa-change'));
  return result as T;
}
