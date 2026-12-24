/**
 * Where to go after signing in: a path inside this app, or home. The address is read the way
 * the browser will read it, so "//evil.example", "/\evil.example" and "/<tab>/evil.example"
 * (browsers drop tabs and newlines from addresses, which turns that last one into
 * "//evil.example") can't send someone to another site.
 */
export function safeNext(next: string | null): string {
  if (!next || !next.startsWith('/')) return '/';
  const origin = 'https://confluence.invalid';
  let url: URL;
  try {
    url = new URL(next, origin);
  } catch {
    return '/';
  }
  return url.origin === origin ? `${url.pathname}${url.search}${url.hash}` : '/';
}
