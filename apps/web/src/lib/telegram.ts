// Telegram Mini App adapter. The same PWA runs inside Telegram when opened from
// the bot's Play button; this file is the only place that knows about it.
//  - initTelegram(): loads Telegram's script (only inside Telegram), sets colors,
//    stops swipe-to-close from fighting map pans, and signs the player in.
//  - buyGems(): Telegram Stars purchase.
//  - backButton(): Telegram's native back button.
import type { EmailOtpType, Provider } from '@supabase/supabase-js';
import { writable } from 'svelte/store';
import { post } from '#lib/api.ts';
import { api, supabase } from '#lib/auth.ts';

type WebApp = {
	initData: string;
	initDataUnsafe: { user?: { id: number } };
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
	telegram.set({ active: true, signingIn: false, error: null });
	await signIn(wa);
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

// ---- "Log in with Telegram" on the website (Supabase custom provider custom:telegram)

/** Sends the player to Telegram (through Supabase); they come back to /auth/telegram/ on this site. */
export async function startTelegramLogin() {
	const { error } = await supabase.auth.signInWithOAuth({
		provider: 'custom:telegram' as Provider,
		options: { redirectTo: `${location.origin}/auth/telegram/`, scopes: 'openid profile' }
	});
	if (error) telegramLoginError.set('Telegram login failed. Please try again.');
}

/**
 * On /auth/telegram: finishes the login started above. Supabase has signed the
 * player in by now; the server then ties the login to their one Telegram account
 * (the Mini App's), which may mean switching to it. Returns an error message, or null.
 */
export async function completeTelegramLogin(): Promise<string | null> {
	const params = new URLSearchParams(location.search + '&' + location.hash.slice(1));
	if (params.get('error')) return params.get('error') === 'access_denied' ? null : 'Telegram login failed.';
	telegram.update((s) => ({ ...s, signingIn: true, error: null }));
	try {
		const { data } = await supabase.auth.getSession();
		if (!data.session) return 'Telegram login expired. Please try again.';
		const res = await api('/api/telegram/claim', { method: 'POST' });
		const body = await res.clone().json().catch(() => null);
		if (!res.ok) throw new Error(body?.error ?? `HTTP ${res.status}`);
		if (body?.tokenHash) await useSignInToken(res);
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
	login: boolean;
};
export async function telegramInfo(): Promise<TelegramInfo> {
	const res = await fetch('/api/telegram').catch(() => null);
	return res?.ok ? res.json() : { auth: false, payments: false, packs: [], login: false };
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
