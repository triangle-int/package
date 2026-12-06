import { distance } from '@package/game';
import { post } from './api';
import { game } from './game.svelte';

const KEY = 'package:walk-gps';

/**
 * Optional GPS walking. Off by default (geolocation doesn't work for everyone);
 * when on, the character follows the phone, except during a taxi or flight.
 */
class Walk {
	on = $state(typeof localStorage !== 'undefined' && localStorage.getItem(KEY) === '1');
	private watch: number | null = null;
	private sentAt = 0;

	/** Starts watching if it was left on. Call once the player is loaded. */
	resume() {
		if (this.on) this.start();
	}

	toggle() {
		if (this.on) this.stop();
		else this.start();
	}

	private start() {
		if (!('geolocation' in navigator)) return game.toast('This device has no GPS.', 'error');
		this.on = true;
		localStorage.setItem(KEY, '1');
		if (this.watch != null) return;
		this.watch = navigator.geolocation.watchPosition(
			(p) => this.moved({ lat: p.coords.latitude, lng: p.coords.longitude }),
			(e) => {
				game.toast(e.code === e.PERMISSION_DENIED ? 'Location is blocked for this app.' : 'Can’t get your location.', 'error');
				if (e.code === e.PERMISSION_DENIED) this.stop();
			},
			{ enableHighAccuracy: true, maximumAge: 5000 }
		);
	}

	private stop() {
		this.on = false;
		localStorage.removeItem(KEY);
		if (this.watch != null) navigator.geolocation.clearWatch(this.watch);
		this.watch = null;
	}

	private async moved(at: { lat: number; lng: number }) {
		if (game.travel || !game.me) return;
		const now = Date.now();
		if (now - this.sentAt < 5000) return;
		if (game.position && distance(game.position, at) < 15) return;
		this.sentAt = now;
		try {
			await post('/api/me/location', at);
			game.me.lat = at.lat;
			game.me.lng = at.lng;
		} catch {
			// Travelling or offline: the next fix tries again.
		}
	}
}

export const walk = new Walk();
