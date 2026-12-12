// The iOS/Android app (apps/native) is a Tauri shell that loads this same site.
// This file is the only place that talks to it; in a browser every export is a no-op.
import { post } from '#lib/api.ts';
import { session } from '#lib/auth.ts';

const PUSH_KEY = 'native-push';

/** True inside the iOS/Android app. */
export const isNative = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
export const nativePlatform = (): 'ios' | 'android' => (/iPad|iPhone|iPod/.test(navigator.userAgent) ? 'ios' : 'android');

/** Whether the player turned app notifications on (on this install). */
export const nativePushOn = () => isNative() && localStorage.getItem(PUSH_KEY) === '1';

/** Asks for permission (call from a tap), then sends the device token to the server. */
export async function enableNativePush(): Promise<'granted' | 'denied'> {
	const n = await import('@choochmeque/tauri-plugin-notifications-api');
	if (!(await n.isPermissionGranted()) && (await n.requestPermission()) !== 'granted') return 'denied';
	await sendToken();
	localStorage.setItem(PUSH_KEY, '1');
	return 'granted';
}

async function sendToken() {
	const n = await import('@choochmeque/tauri-plugin-notifications-api');
	const token = await n.registerForPushNotifications();
	await post('/api/push/native', { token, platform: nativePlatform() });
}

/** Opens a link in the system browser or the app it belongs to (Telegram for t.me). */
export async function openExternal(url: string) {
	const { openUrl } = await import('@tauri-apps/plugin-opener');
	await openUrl(url);
}

/** At startup in the app: tokens can change, so send the current one again once signed in. */
export function initNative() {
	if (!isNative()) return;
	document.documentElement.classList.add('native');
	let sent = false;
	session.subscribe((s) => {
		if (!s || sent || !nativePushOn()) return;
		sent = true;
		sendToken().catch((e) => console.warn('[native] push token', e));
	});
}
