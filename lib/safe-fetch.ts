/**
 * Requests to URLs a user supplied. `validateBaseUrl` only sees the literal
 * host when the setting is saved; this covers request time: redirects are
 * refused, and a hostname that resolves into the private network is rejected.
 *
 * Not covered: DNS rebinding, where the name answers differently between this
 * lookup and the one `fetch` makes.
 */
import { lookup } from 'node:dns/promises';
import { isPrivateHost } from './ai-credentials.ts';

type Resolve = (hostname: string) => Promise<{ address: string }[]>;

const resolveAll: Resolve = (hostname) => lookup(hostname, { all: true });

export async function assertPublicHost(rawUrl: string, resolve: Resolve = resolveAll): Promise<void> {
  const hostname = new URL(rawUrl).hostname.replace(/^\[|\]$/g, '');
  // A name that does not resolve is left for fetch to report.
  const addresses = await resolve(hostname).catch(() => []);
  if (isPrivateHost(hostname) || addresses.some((a) => isPrivateHost(a.address))) {
    throw new Error(`Refusing to connect to a private address: ${hostname}`);
  }
}

/**
 * Fetch a provider endpoint. The private-address check applies to the user's own
 * endpoint only: the owner may deliberately run the shared gateway locally.
 */
export async function providerFetch(
  credential: { endpoint: string; source: string },
  init: RequestInit,
): Promise<Response> {
  if (credential.source === 'user') await assertPublicHost(credential.endpoint);
  return fetch(credential.endpoint, { ...init, redirect: 'error' });
}
