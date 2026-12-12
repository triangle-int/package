import { api } from '#lib/auth.ts';
import { enableNativePush, isNative, nativePushOn } from '#lib/native.ts';

export type PushState = 'unsupported' | 'needs-install' | 'default' | 'denied' | 'granted';

export const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent);
export const isStandalone = () =>
	isNative() ||
	window.matchMedia('(display-mode: standalone)').matches ||
	(navigator as unknown as { standalone?: boolean }).standalone === true;

export function pushState(): PushState {
	if (isNative()) return nativePushOn() ? 'granted' : 'default';
	if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
		// iOS only exposes web push to apps added to the home screen.
		return isIOS() && !isStandalone() ? 'needs-install' : 'unsupported';
	}
	return Notification.permission as PushState;
}

function urlBase64ToUint8Array(base64: string) {
	const padding = '='.repeat((4 - (base64.length % 4)) % 4);
	const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
	return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

// Must be called from a user tap (iOS requires a gesture for the prompt).
export async function enablePush(): Promise<PushState> {
	if (isNative()) return enableNativePush();
	const permission = await Notification.requestPermission();
	if (permission !== 'granted') return permission as PushState;

	const { publicKey } = await fetch('/api/push/vapid').then((r) => r.json());
	if (!publicKey) throw new Error('Server has no VAPID key configured');

	const reg = await navigator.serviceWorker.ready;
	const sub =
		(await reg.pushManager.getSubscription()) ??
		(await reg.pushManager.subscribe({
			userVisibleOnly: true,
			applicationServerKey: urlBase64ToUint8Array(publicKey)
		}));

	const res = await api('/api/push/subscribe', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(sub.toJSON())
	});
	if (!res.ok) throw new Error(`Subscribe failed: ${res.status}`);
	return 'granted';
}
