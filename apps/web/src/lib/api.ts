import { supabase } from './auth';

export class ApiError extends Error {
	constructor(
		public code: string,
		public status: number
	) {
		super(code);
	}
}

/** Calls the game API with the current access token. Throws ApiError with the server's code. */
export async function call<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
	const { data } = await supabase.auth.getSession();
	const headers: Record<string, string> = {};
	if (data.session) headers.Authorization = `Bearer ${data.session.access_token}`;
	if (body !== undefined) headers['Content-Type'] = 'application/json';
	let res: Response;
	try {
		res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
	} catch {
		throw new ApiError('network', 0);
	}
	const json = await res.json().catch(() => null);
	if (res.status === 401 && data.session) {
		// The session's user no longer exists (or the token was revoked). Drop it so the
		// app signs in again; in Telegram that happens on its own (see telegram.ts).
		await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
		window.dispatchEvent(new Event('package:session-expired'));
	}
	if (!res.ok) throw new ApiError(json?.error ?? `http${res.status}`, res.status);
	return json as T;
}

export const get = <T>(path: string) => call<T>('GET', path);
export const post = <T>(path: string, body: unknown = {}) => call<T>('POST', path, body);
export const del = <T>(path: string) => call<T>('DELETE', path);
