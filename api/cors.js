// Parses the optional CORS_ALLOWED_ORIGINS value (comma-separated origins).
// Unset or blank returns undefined (the default policy: any origin).
// A set but invalid value throws, so the caller can stop the start.
export function parseAllowedOrigins(raw) {
  if (raw === undefined || raw.trim() === '') {
    return undefined;
  }
  return raw.split(',').map((item) => {
    const entry = item.trim();
    let origin;
    try {
      const url = new URL(entry);
      if (url.protocol === 'http:' || url.protocol === 'https:') {
        origin = url.origin;
      }
    } catch {
      // handled below
    }
    if (!origin || origin !== entry) {
      throw new Error(
        `Invalid CORS_ALLOWED_ORIGINS entry "${entry}": expected an origin such as https://app.example.com (scheme, host, optional port, no path or trailing slash)`,
      );
    }
    return origin;
  });
}
