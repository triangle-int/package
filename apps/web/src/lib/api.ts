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
export async function call<T = unknown>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
	const { data } = await supabase.auth.getSession();
	const headers: Record<string, string> = {};
	if (data.session) headers.Authorization = `Bearer ${data.session.access_token}`;
	if (body !== undefined) headers['Content-Type'] = 'application/json';
	const send = () => fetch(path, { method, headers, signal, body: body === undefined ? undefined : JSON.stringify(body) });
	let res: Response;
	try {
		res = await send().catch(async (e) => {
			// A dropped connection on a read: try once more before calling it offline.
			if (method !== 'GET' || signal?.aborted) throw e;
			await new Promise((r) => setTimeout(r, 400));
			return send();
		});
	} catch {
		// Cancelled on purpose (the sheet closed, a newer request replaced it): not an error to show.
		if (signal?.aborted) throw new ApiError('aborted', 0);
		throw new ApiError('network', 0);
	}
	// Reading the body can fail too: the request was cancelled halfway (the map moved again)
	// or the connection dropped. Treat that like a failed request, never as an empty answer.
	let json: any = null;
	try {
		json = await res.json();
	} catch {
		if (signal?.aborted) throw new ApiError('aborted', 0);
		if (res.ok) throw new ApiError('network', 0);
	}
	if (res.status === 401 && data.session) {
		// The session's user no longer exists (or the token was revoked). Drop it so the
		// app signs in again; in Telegram that happens on its own (see telegram.ts).
		await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
		window.dispatchEvent(new Event('package:session-expired'));
	}
	if (!res.ok) throw new ApiError(json?.error ?? `http${res.status}`, res.status);
	return json as T;
}

export const get = <T>(path: string, signal?: AbortSignal) => call<T>('GET', path, undefined, signal);
export const post = <T>(path: string, body: unknown = {}, signal?: AbortSignal) => call<T>('POST', path, body, signal);
export const del = <T>(path: string) => call<T>('DELETE', path);
