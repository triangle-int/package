// Telegram Mini App adapter. The same PWA runs inside Telegram when opened from
// the bot's Play button; this file is the only place that knows about it.
//  - initTelegram(): loads Telegram's script (only inside Telegram), sets colors,
//    stops swipe-to-close from fighting map pans, and signs the player in.
//  - buyGems(): Telegram Stars purchase.
//  - backButton(): Telegram's native back button.
import type { EmailOtpType } from '@supabase/supabase-js';
import { writable } from 'svelte/store';
import { post } from '#lib/api.ts';
import { supabase } from '#lib/auth.ts';

type WebApp = {
	initData: string;
	initDataUnsafe: { user?: { id: number; allows_write_to_pm?: boolean } };
	version: string;
	platform: string;
	ready(): void;
	expand(): void;
	isVersionAtLeast(v: string): boolean;
	disableVerticalSwipes?(): void;
	setHeaderColor?(c: string): void;
	setBackgroundColor?(c: string): void;
	setBottomBarColor?(c: string): void;
	openInvoice(url: string, cb?: (status: InvoiceStatus) => void): void;
	openTelegramLink?(url: string): void;
	requestWriteAccess?(cb?: (granted: boolean) => void): void;
	isFullscreen?: boolean;
	safeAreaInset?: Insets;
	contentSafeAreaInset?: Insets;
	onEvent?(event: string, cb: () => void): void;
	BackButton: { show(): void; hide(): void; onClick(f: () => void): void; offClick(f: () => void): void };
	HapticFeedback?: { impactOccurred(s: 'light' | 'medium' | 'heavy'): void; notificationOccurred(t: 'error' | 'success' | 'warning'): void };
};
type Insets = { top: number; bottom: number; left: number; right: number };
export type InvoiceStatus = 'paid' | 'cancelled' | 'failed' | 'pending';

declare global {
	interface Window {
		Telegram?: { WebApp: WebApp };
	}
}

export type TelegramState = { active: boolean; signingIn: boolean; error: string | null };
export const telegram = writable<TelegramState>({ active: false, signingIn: false, error: null });

/** Website login error to show on the sign-in sheet. */
export const telegramLoginError = writable<string | null>(null);

let app: WebApp | null = null;
const BG = '#000000';
const FLAG = 'package.telegram';

/** Telegram puts launch params in the URL hash; remember them across in-app navigation. */
function launchedFromTelegram() {
	if (location.hash.includes('tgWebAppData') || location.search.includes('tgWebAppData')) {
		sessionStorage.setItem(FLAG, '1');
		return true;
	}
	return sessionStorage.getItem(FLAG) === '1';
}

function loadScript(): Promise<void> {
	return new Promise((resolve, reject) => {
		const s = document.createElement('script');
		s.src = 'https://telegram.org/js/telegram-web-app.js?59';
		s.onload = () => resolve();
		s.onerror = () => reject(new Error('Telegram script failed to load'));
		document.head.appendChild(s);
	});
}

export async function initTelegram() {
	if (app || typeof window === 'undefined' || !launchedFromTelegram()) return;
	try {
		await loadScript();
	} catch (e) {
		telegram.set({ active: false, signingIn: false, error: String(e) });
		return;
	}
	const wa = window.Telegram?.WebApp;
	if (!wa?.initData) return;
	app = wa;
	document.documentElement.classList.add('tg');
	wa.ready();
	wa.expand();
	// Swipe-down closes the Mini App on mobile, which clashes with dragging the map.
	if (wa.isVersionAtLeast('7.7')) wa.disableVerticalSwipes?.();
	if (wa.isVersionAtLeast('6.1')) {
		wa.setHeaderColor?.(BG);
		wa.setBackgroundColor?.(BG);
	}
	if (wa.isVersionAtLeast('7.10')) wa.setBottomBarColor?.(BG);
	// Fullscreen mode (BotFather launch mode): Telegram draws its Close and menu
	// buttons over the page, so top UI moves below them via --safe-top/--safe-bottom.
	applyInsets(wa);
	for (const e of ['safeAreaChanged', 'contentSafeAreaChanged', 'fullscreenChanged', 'viewportChanged'])
		wa.onEvent?.(e, () => applyInsets(wa));
	// Minimized or swiped away (Bot API 8.0): game notifications go to the bot chat meanwhile.
	const away = (v: boolean) => () => window.dispatchEvent(new CustomEvent('package:away', { detail: v }));
	wa.onEvent?.('deactivated', away(true));
	wa.onEvent?.('activated', away(false));
	telegram.set({ active: true, signingIn: false, error: null });
	// If the session gets dropped (e.g. the account was deleted), sign in as this Telegram user again.
	window.addEventListener('package:session-expired', () => signIn(wa));
	await signIn(wa);
	// Game notifications come as bot messages; ask once if the bot may write.
	if (!localStorage.getItem(ASKED_WRITE)) {
		localStorage.setItem(ASKED_WRITE, '1');
		void allowBotMessages();
	}
}

const ASKED_WRITE = 'package.telegramWriteAsked';

/** Lets the bot message this player (Telegram asks once; no-op outside Telegram or if already allowed). */
export function allowBotMessages(): Promise<boolean> {
	const wa = app;
	if (!wa?.requestWriteAccess || !wa.isVersionAtLeast('6.9')) return Promise.resolve(false);
	if (wa.initDataUnsafe.user?.allows_write_to_pm) return Promise.resolve(true);
	return new Promise((resolve) => {
		try {
			wa.requestWriteAccess!((granted) => resolve(granted));
		} catch {
			resolve(false);
		}
	});
}

function applyInsets(wa: WebApp) {
	const top = (wa.safeAreaInset?.top ?? 0) + (wa.contentSafeAreaInset?.top ?? 0);
	const bottom = (wa.safeAreaInset?.bottom ?? 0) + (wa.contentSafeAreaInset?.bottom ?? 0);
	const root = document.documentElement.style;
	root.setProperty('--safe-top', `max(env(safe-area-inset-top), ${top}px)`);
	root.setProperty('--safe-bottom', `max(env(safe-area-inset-bottom), ${bottom}px)`);
}

const tgEmail = (id: number) => `tg${id}@telegram.packagegame.com`;

/** Signs in as this Telegram account, unless already signed in as it. */
async function signIn(wa: WebApp) {
	const tgId = wa.initDataUnsafe.user?.id;
	if (!tgId) return;
	const { data } = await supabase.auth.getSession();
	if (data.session?.user.email === tgEmail(tgId)) return;
	telegram.update((s) => ({ ...s, signingIn: true, error: null }));
	try {
		const res = await fetch('/api/telegram/auth', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ initData: wa.initData })
		});
		await useSignInToken(res);
		telegram.update((s) => ({ ...s, signingIn: false }));
	} catch (e) {
		console.error('[telegram] sign-in failed', e);
		telegram.update((s) => ({ ...s, signingIn: false, error: e instanceof Error ? e.message : String(e) }));
	}
}

/** Trades the server's one-time token ({ tokenHash, type }) for a Supabase session. */
async function useSignInToken(res: Response) {
	const body = await res.json().catch(() => null);
	if (!res.ok) throw new Error(body?.error ?? `HTTP ${res.status}`);
	const { error } = await supabase.auth.verifyOtp({ token_hash: body.tokenHash, type: body.type as EmailOtpType });
	if (error) throw error;
}

// ---- "Log in with Telegram" on the website (Telegram OpenID Connect, code + PKCE)

const LOGIN_KEY = 'package.telegramLogin';
const b64url = (bytes: Uint8Array) =>
	btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const randomString = () => b64url(crypto.getRandomValues(new Uint8Array(32)));

// Telegram only returns to the production site. A login started on a preview build
// (or locally) puts its origin in `state`; production bounces the code back there,
// and the preview finishes the login with its own PKCE verifier. PKCE keeps a leaked
// code useless, but not when an attacker started the login (they hold the verifier):
// a link with a localhost return can hand the code to whatever listens on that port,
// and a preview build can read it too. Accepted risk (Timur, 2026-12-13): it needs code
// on the victim's machine or a deployment in our Vercel team. The allow-list stops
// this being an open redirect.
const RETURN_ORIGINS = [/^https:\/\/package-web-[a-z0-9-]+-triangleint\.vercel\.app$/, /^http:\/\/localhost(:\d+)?$/];
function stateOrigin(state: string | null): string | null {
	const part = state?.split('.')[1];
	if (!part) return null;
	try {
		return atob(part.replace(/-/g, '+').replace(/_/g, '/'));
	} catch {
		return null;
	}
}

/** On /auth/telegram: sends a login that started on a preview build back to it. */
export function bounceTelegramLogin(): boolean {
	const params = new URLSearchParams(location.search);
	const origin = stateOrigin(params.get('state'));
	if (!origin || origin === location.origin || !RETURN_ORIGINS.some((r) => r.test(origin))) return false;
	location.replace(`${origin}${location.pathname}${location.search}`);
	return true;
}

/** Sends the player to Telegram to approve the login; they come back to /auth/telegram. */
export async function startTelegramLogin(login: { clientId: string; redirectUri: string }) {
	const verifier = randomString();
	const state = `${randomString()}.${b64url(new TextEncoder().encode(location.origin))}`;
	const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
	// localStorage, not sessionStorage: on iOS the return can land in another browsing context.
	localStorage.setItem(LOGIN_KEY, JSON.stringify({ verifier, state, at: Date.now() }));
	const url = new URL('https://oauth.telegram.org/auth');
	url.search = new URLSearchParams({
		client_id: login.clientId,
		redirect_uri: login.redirectUri,
		response_type: 'code',
		scope: 'openid profile',
		state,
		code_challenge: challenge,
		code_challenge_method: 'S256'
	}).toString();
	location.assign(url);
}

/** On /auth/telegram: finishes the login started above. Returns an error message, or null. */
export async function completeTelegramLogin(): Promise<string | null> {
	const params = new URLSearchParams(location.search);
	const saved = JSON.parse(localStorage.getItem(LOGIN_KEY) ?? 'null') as { verifier: string; state: string; at: number } | null;
	localStorage.removeItem(LOGIN_KEY);
	if (params.get('error')) return params.get('error') === 'access_denied' ? null : 'Telegram login failed.';
	const code = params.get('code');
	if (!code || !saved || saved.state !== params.get('state') || Date.now() - saved.at > 15 * 60_000)
		return 'Telegram login expired. Please try again.';
	telegram.update((s) => ({ ...s, signingIn: true, error: null }));
	try {
		const res = await fetch('/api/telegram/login', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ code, codeVerifier: saved.verifier })
		});
		await useSignInToken(res);
		return null;
	} catch (e) {
		console.error('[telegram] login failed', e);
		return 'Telegram login failed. Please try again.';
	} finally {
		telegram.update((s) => ({ ...s, signingIn: false }));
	}
}

export type GemPack = { id: string; gems: number; stars: number };

/** Gem packs and which Telegram features the server has on. */
export type TelegramInfo = {
	auth: boolean;
	payments: boolean;
	packs: GemPack[];
	login: { clientId: string; redirectUri: string } | null;
};
export async function telegramInfo(): Promise<TelegramInfo> {
	const res = await fetch('/api/telegram').catch(() => null);
	return res?.ok ? res.json() : { auth: false, payments: false, packs: [], login: null };
}

/**
 * Buys a gem pack with Telegram Stars. Resolves with Telegram's status; gems arrive
 * through the usual live player update once Telegram confirms payment to the server.
 * Outside Telegram the invoice opens in the Telegram app instead.
 */
export async function buyGems(packId: string): Promise<InvoiceStatus> {
	const body = await post<{ link: string }>('/api/telegram/invoice', { pack: packId });
	if (!app) {
		window.open(body.link, '_blank');
		return 'pending';
	}
	const wa = app;
	return new Promise((resolve) => wa.openInvoice(body.link, resolve));
}

/** Shows Telegram's back button while `onBack` is set; returns a cleanup. No-op outside Telegram. */
export function backButton(onBack: () => void): () => void {
	if (!app) return () => {};
	const b = app.BackButton;
	b.onClick(onBack);
	b.show();
	return () => {
		b.offClick(onBack);
		b.hide();
	};
}

export function haptic(kind: 'light' | 'medium' | 'heavy' | 'success' | 'error' | 'warning' = 'light') {
	const h = app?.HapticFeedback;
	if (!h) return;
	if (kind === 'success' || kind === 'error' || kind === 'warning') h.notificationOccurred(kind);
	else h.impactOccurred(kind);
}

/** Opens a t.me link: inside Telegram without leaving the Mini App, elsewhere in a new tab. */
export function openTelegramLink(url: string) {
	if (app?.openTelegramLink) app.openTelegramLink(url);
	else window.open(url, '_blank', 'noopener');
}
