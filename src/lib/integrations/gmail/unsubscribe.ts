/**
 * `List-Unsubscribe` / `List-Unsubscribe-Post` parsing (RFC 2369 + RFC 8058).
 *
 * Only https one-click endpoints and mailto: addresses are ever used. Plain
 * http links are recorded so the action can fail with a clear message instead
 * of silently doing nothing.
 */
export type UnsubscribeLinks = {
  https: string[];
  http: string[];
  mailto: string[];
};

export type MailtoUnsubscribe = {
  address: string;
  subject?: string;
  body?: string;
};

/** Extract `<...>` (and bare comma-separated) URIs from the header. */
export function parseUnsubscribeLinks(header: string): UnsubscribeLinks {
  const links: UnsubscribeLinks = { https: [], http: [], mailto: [] };
  if (!header.trim()) return links;

  const bracketed = [...header.matchAll(/<([^<>]+)>/g)].map((match) =>
    match[1].trim(),
  );
  const candidates =
    bracketed.length > 0
      ? bracketed
      : header
          .split(",")
          .map((part) => part.trim())
          .filter(Boolean);

  for (const candidate of candidates) {
    const lower = candidate.toLowerCase();
    if (lower.startsWith("https://")) links.https.push(candidate);
    else if (lower.startsWith("http://")) links.http.push(candidate);
    else if (lower.startsWith("mailto:")) links.mailto.push(candidate);
  }
  return links;
}

/** RFC 8058: true when `List-Unsubscribe-Post: List-Unsubscribe=One-Click`. */
export function isOneClickPost(header: string): boolean {
  return /list-unsubscribe\s*=\s*one-click/i.test(header);
}

/** Parse a `mailto:` unsubscribe URI into its address and optional subject/body. */
export function parseMailtoUnsubscribe(uri: string): MailtoUnsubscribe {
  const withoutScheme = uri.slice("mailto:".length);
  const [addressPart, queryPart = ""] = withoutScheme.split("?", 2);
  const params = new URLSearchParams(queryPart);
  const result: MailtoUnsubscribe = {
    address: decodeURIComponent(addressPart).trim(),
  };
  const subject = params.get("subject");
  const body = params.get("body");
  if (subject) result.subject = subject;
  if (body) result.body = body;
  return result;
}
