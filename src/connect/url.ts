const ABSOLUTE_URL = /^[a-z][a-z0-9+.-]*:\/\//i;

/**
 * Resolves `url` against `origin`, or against the page's origin in a browser.
 *
 * The page origin is read when this runs, never at module load, so importing
 * the package is safe during server-side rendering and in tests.
 */
export function resolveUrl(url: string, origin: string | undefined, caller: string): string {
  if (ABSOLUTE_URL.test(url)) {
    return url;
  }
  const base = origin ?? (globalThis as { location?: { origin?: string } }).location?.origin;
  if (!base || base === "null") {
    throw new Error(
      `${caller} was called outside a browser with the relative URL "${url}". ` +
        `Pass an absolute URL, or pass the website's origin as "origin".`,
    );
  }
  return new URL(url, base).toString();
}
