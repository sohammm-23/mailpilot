/**
 * A small, dependency-free XML reader for the RSS 2.0 / Atom subset used by
 * podcasts, blogs, Reddit and YouTube feeds.
 *
 * It is deliberately not a general XML parser: it builds a light element tree,
 * tolerates the common real-world sloppiness (unclosed tags at EOF, stray
 * ampersands, unknown entities, comments/PIs/doctypes) and then maps the tree
 * to a flat feed shape. It never uses regular expressions to tokenise markup,
 * so CDATA, attribute values containing `>` and nested HTML are handled safely.
 */
import { createHash } from "node:crypto";

export type ParsedFeedItem = {
  /** Stable id: Atom <id>, RSS <guid>, the link, or a hash fallback. */
  id: string;
  title: string;
  url: string;
  /** ISO 8601, or "" when the feed has no parseable date. */
  publishedAt: string;
  author: string;
  /** HTML stripped, entities decoded, whitespace collapsed, max 1000 chars. */
  summary: string;
  mediaThumbnail?: string;
};

export type ParsedFeed = {
  title: string;
  items: ParsedFeedItem[];
  format: "atom" | "rss";
};

export class FeedParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FeedParseError";
  }
}

// ---------------------------------------------------------------------------
// Entity decoding
// ---------------------------------------------------------------------------

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  hellip: "…",
  mdash: "—",
  ndash: "–",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  euro: "€",
  pound: "£",
  yen: "¥",
  copy: "©",
  reg: "®",
  trade: "™",
  times: "×",
  laquo: "«",
  raquo: "»",
};

function decodeEntity(body: string): string | null {
  if (body.startsWith("#x") || body.startsWith("#X")) {
    const code = Number.parseInt(body.slice(2), 16);
    return Number.isFinite(code) ? codePoint(code) : null;
  }
  if (body.startsWith("#")) {
    const code = Number.parseInt(body.slice(1), 10);
    return Number.isFinite(code) ? codePoint(code) : null;
  }
  const named = NAMED_ENTITIES[body.toLowerCase()];
  return named ?? null;
}

function codePoint(code: number): string | null {
  if (!Number.isInteger(code) || code <= 0 || code > 0x10ffff) return null;
  if (code >= 0xd800 && code <= 0xdfff) return null; // lone surrogate
  try {
    return String.fromCodePoint(code);
  } catch {
    return null;
  }
}

/** Decode `&amp;`, `&#39;`, `&#x27;` and common named entities once. */
export function decodeEntities(input: string): string {
  let output = "";
  let index = 0;

  while (index < input.length) {
    const amp = input.indexOf("&", index);
    if (amp === -1) {
      output += input.slice(index);
      break;
    }
    output += input.slice(index, amp);

    const semicolon = input.indexOf(";", amp + 1);
    if (semicolon === -1 || semicolon - amp > 16) {
      output += "&";
      index = amp + 1;
      continue;
    }

    const decoded = decodeEntity(input.slice(amp + 1, semicolon));
    if (decoded === null) {
      output += "&";
      index = amp + 1;
    } else {
      output += decoded;
      index = semicolon + 1;
    }
  }

  return output;
}

// ---------------------------------------------------------------------------
// Minimal XML tree
// ---------------------------------------------------------------------------

export type XmlElement = {
  name: string;
  attrs: Record<string, string>;
  children: XmlElement[];
  parts: Array<{ value: string; decode: boolean }>;
};

function isSpace(char: string): boolean {
  return char === " " || char === "\t" || char === "\r" || char === "\n";
}

function splitName(raw: string): string {
  let end = 0;
  while (end < raw.length && !isSpace(raw[end]!) && raw[end] !== "/" && raw[end] !== "=") {
    end += 1;
  }
  return raw.slice(0, end);
}

function parseAttributes(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  let index = 0;

  while (index < raw.length) {
    while (index < raw.length && isSpace(raw[index]!)) index += 1;
    if (index >= raw.length) break;

    const nameStart = index;
    while (
      index < raw.length &&
      !isSpace(raw[index]!) &&
      raw[index] !== "=" &&
      raw[index] !== "/"
    ) {
      index += 1;
    }
    const name = raw.slice(nameStart, index);
    if (!name) {
      index += 1;
      continue;
    }

    while (index < raw.length && isSpace(raw[index]!)) index += 1;
    if (raw[index] !== "=") {
      attrs[name] = "";
      continue;
    }

    index += 1; // "="
    while (index < raw.length && isSpace(raw[index]!)) index += 1;

    const quote = raw[index];
    if (quote === '"' || quote === "'") {
      index += 1;
      const valueStart = index;
      while (index < raw.length && raw[index] !== quote) index += 1;
      attrs[name] = decodeEntities(raw.slice(valueStart, index));
      if (raw[index] === quote) index += 1;
    } else {
      const valueStart = index;
      while (index < raw.length && !isSpace(raw[index]!)) index += 1;
      attrs[name] = decodeEntities(raw.slice(valueStart, index));
    }
  }

  return attrs;
}

function addText(stack: XmlElement[], value: string, decode: boolean): void {
  if (!value) return;
  const parent = stack[stack.length - 1];
  if (!parent) return; // whitespace outside the root
  parent.parts.push({ value, decode });
}

/** Parse the document into its top-level elements. Throws on garbage. */
export function parseXmlDocument(source: string): XmlElement[] {
  const xml = source.startsWith("\uFEFF") ? source.slice(1) : source;
  const roots: XmlElement[] = [];
  const stack: XmlElement[] = [];
  let index = 0;

  const appendElement = (element: XmlElement): void => {
    const parent = stack[stack.length - 1];
    if (parent) parent.children.push(element);
    else roots.push(element);
  };

  while (index < xml.length) {
    if (xml[index] !== "<") {
      const next = xml.indexOf("<", index);
      const end = next === -1 ? xml.length : next;
      addText(stack, xml.slice(index, end), true);
      index = end;
      continue;
    }

    if (xml.startsWith("<!--", index)) {
      const end = xml.indexOf("-->", index + 4);
      index = end === -1 ? xml.length : end + 3;
      continue;
    }

    if (xml.startsWith("<![CDATA[", index)) {
      const end = xml.indexOf("]]>", index + 9);
      const value = end === -1 ? xml.slice(index + 9) : xml.slice(index + 9, end);
      addText(stack, value, false);
      index = end === -1 ? xml.length : end + 3;
      continue;
    }

    if (xml.startsWith("<?", index)) {
      const end = xml.indexOf("?>", index + 2);
      index = end === -1 ? xml.length : end + 2;
      continue;
    }

    if (xml.startsWith("<!", index)) {
      // Doctype (possibly with an internal subset in [ ... ]). Skip it.
      let depth = 0;
      let cursor = index + 2;
      for (; cursor < xml.length; cursor += 1) {
        const char = xml[cursor];
        if (char === "[") depth += 1;
        else if (char === "]") depth = Math.max(0, depth - 1);
        else if (char === ">" && depth === 0) {
          cursor += 1;
          break;
        }
      }
      index = cursor;
      continue;
    }

    if (xml.startsWith("</", index)) {
      const end = xml.indexOf(">", index + 2);
      if (end === -1) {
        index = xml.length;
        continue;
      }
      const name = splitName(xml.slice(index + 2, end).trim());
      if (name) {
        for (let cursor = stack.length - 1; cursor >= 0; cursor -= 1) {
          if (stack[cursor]!.name === name) {
            stack.length = cursor;
            break;
          }
        }
      }
      index = end + 1;
      continue;
    }

    // Start tag. Scan to the matching ">" but ignore ">" inside quotes.
    let cursor = index + 1;
    let quote: string | null = null;
    for (; cursor < xml.length; cursor += 1) {
      const char = xml[cursor]!;
      if (quote) {
        if (char === quote) quote = null;
      } else if (char === '"' || char === "'") {
        quote = char;
      } else if (char === ">") {
        break;
      }
    }
    if (cursor >= xml.length) {
      // Unterminated tag: treat the remainder as text and stop.
      addText(stack, xml.slice(index), true);
      index = xml.length;
      continue;
    }

    let raw = xml.slice(index + 1, cursor);
    index = cursor + 1;

    const selfClosing = raw.endsWith("/");
    if (selfClosing) raw = raw.slice(0, -1);

    const name = splitName(raw);
    if (!name) continue;

    const element: XmlElement = {
      name,
      attrs: parseAttributes(raw.slice(name.length)),
      children: [],
      parts: [],
    };
    appendElement(element);
    if (!selfClosing) stack.push(element);
  }

  return roots;
}

// ---------------------------------------------------------------------------
// Tree helpers
// ---------------------------------------------------------------------------

function localName(name: string): string {
  const colon = name.lastIndexOf(":");
  return colon === -1 ? name : name.slice(colon + 1);
}

function isCorePrefixed(name: string): boolean {
  return !name.includes(":") || name.startsWith("atom:");
}

/**
 * Direct child lookup. Exact names win; then an unprefixed/`atom:` local-name
 * match (default-namespaced Atom documents usually parse as unprefixed).
 */
function child(node: XmlElement, name: string): XmlElement | undefined {
  const exact = node.children.find((candidate) => candidate.name === name);
  if (exact) return exact;
  return node.children.find(
    (candidate) => localName(candidate.name) === name && isCorePrefixed(candidate.name),
  );
}

function children(node: XmlElement, name: string): XmlElement[] {
  return node.children.filter(
    (candidate) => localName(candidate.name) === name && isCorePrefixed(candidate.name),
  );
}

function descendants(node: XmlElement, name: string): XmlElement[] {
  const found: XmlElement[] = [];
  const visit = (current: XmlElement): void => {
    for (const candidate of current.children) {
      if (candidate.name === name || localName(candidate.name) === name) {
        found.push(candidate);
      }
      visit(candidate);
    }
  };
  visit(node);
  return found;
}

/** Concatenated text with XML entities decoded once. */
function text(node: XmlElement | undefined): string {
  if (!node) return "";
  let output = "";
  for (const part of node.parts) {
    output += part.decode ? decodeEntities(part.value) : part.value;
  }
  for (const candidate of node.children) output += text(candidate);
  return output;
}

/** Concatenated raw text: CDATA is untouched and normal text is undecoded. */
function rawText(node: XmlElement | undefined): string {
  if (!node) return "";
  let output = "";
  for (const part of node.parts) output += part.value;
  for (const candidate of node.children) output += rawText(candidate);
  return output;
}

// ---------------------------------------------------------------------------
// HTML → text
// ---------------------------------------------------------------------------

function removeTagBlocks(input: string, tag: string): string {
  const lower = input.toLowerCase();
  let output = "";
  let index = 0;

  for (;;) {
    const start = lower.indexOf(`<${tag}`, index);
    if (start === -1) {
      output += input.slice(index);
      break;
    }
    output += input.slice(index, start);
    const close = lower.indexOf(`</${tag}`, start + tag.length + 1);
    if (close === -1) break; // unclosed script/style: drop the tail
    const closeEnd = lower.indexOf(">", close);
    if (closeEnd === -1) break;
    index = closeEnd + 1;
  }

  return output;
}

function stripTags(input: string): string {
  let output = "";
  let index = 0;

  while (index < input.length) {
    const open = input.indexOf("<", index);
    if (open === -1) {
      output += input.slice(index);
      break;
    }
    output += input.slice(index, open);

    if (input.startsWith("<!--", open)) {
      const end = input.indexOf("-->", open + 4);
      index = end === -1 ? input.length : end + 3;
      continue;
    }

    const close = input.indexOf(">", open + 1);
    if (close === -1) {
      // A literal "<" with no closing angle bracket.
      output += input.slice(open);
      break;
    }
    index = close + 1;
  }

  return output;
}

function collapseWhitespace(input: string): string {
  let output = "";
  let pendingSpace = false;

  for (const char of input) {
    if (isSpace(char)) {
      pendingSpace = output.length > 0;
      continue;
    }
    if (pendingSpace) output += " ";
    pendingSpace = false;
    output += char;
  }

  return output.trim();
}

/** Decode entities, strip HTML tags, then decode the HTML layer once more. */
export function htmlToText(input: string): string {
  const decoded = decodeEntities(input);
  const withoutBlocks = removeTagBlocks(removeTagBlocks(decoded, "script"), "style");
  return collapseWhitespace(decodeEntities(stripTags(withoutBlocks)));
}

function plainText(node: XmlElement | undefined): string {
  return htmlToText(rawText(node));
}

function summaryText(node: XmlElement | undefined): string {
  return plainText(node).slice(0, 1000);
}

// ---------------------------------------------------------------------------
// Attribute helpers
// ---------------------------------------------------------------------------

function attr(node: XmlElement, name: string): string {
  const value = node.attrs[name];
  if (value !== undefined) return value;
  const key = Object.keys(node.attrs).find(
    (candidate) => candidate.toLowerCase() === name.toLowerCase(),
  );
  return key ? (node.attrs[key] ?? "") : "";
}

function firstHref(node: XmlElement, rel?: string): string {
  const links = node.children.filter(
    (candidate) => candidate.name === "link" || localName(candidate.name) === "link",
  );

  const preferred = links.find((link) => {
    const value = attr(link, "rel").toLowerCase();
    if (rel) return value === rel;
    return value === "" || value === "alternate";
  });
  const fallback = links.find((link) => {
    const value = attr(link, "rel").toLowerCase();
    return value !== "self" && value !== "enclosure" && value !== "replies";
  });

  return attr(preferred ?? fallback ?? links[0] ?? node, "href");
}

function dateIso(raw: string): string {
  const value = raw.trim();
  if (!value) return "";
  const millis = Date.parse(value);
  return Number.isFinite(millis) ? new Date(millis).toISOString() : "";
}

function fallbackId(parts: Array<string | undefined>): string {
  return createHash("sha1").update(parts.join("\u0000")).digest("hex");
}

function thumbnailFrom(node: XmlElement): string | undefined {
  const thumbnails = descendants(node, "thumbnail");
  for (const thumbnail of thumbnails) {
    const url = attr(thumbnail, "url");
    if (url) return url;
  }

  for (const content of descendants(node, "content")) {
    const url = attr(content, "url");
    const type = attr(content, "type").toLowerCase();
    const medium = attr(content, "medium").toLowerCase();
    if (url && (medium === "image" || type.startsWith("image/"))) return url;
  }

  for (const enclosure of node.children) {
    if (localName(enclosure.name) !== "enclosure") continue;
    const url = attr(enclosure, "url");
    const type = attr(enclosure, "type").toLowerCase();
    if (url && type.startsWith("image/")) return url;
  }

  return undefined;
}

function mediaDescription(node: XmlElement): XmlElement | undefined {
  const groups = descendants(node, "group");
  for (const group of groups) {
    const description = group.children.find(
      (candidate) => candidate.name === "media:description" || localName(candidate.name) === "description",
    );
    if (description) return description;
  }
  return node.children.find((candidate) => candidate.name === "media:description");
}

// ---------------------------------------------------------------------------
// RSS 2.0
// ---------------------------------------------------------------------------

function parseRssItem(item: XmlElement, feedTitle: string): ParsedFeedItem {
  const linkNode = child(item, "link");
  const guidNode = child(item, "guid");
  const guid = text(guidNode).trim();
  const link = plainText(linkNode);
  const title = plainText(child(item, "title"));

  const author =
    plainText(child(item, "author")) ||
    plainText(item.children.find((candidate) => localName(candidate.name) === "creator"));

  const publishedRaw =
    text(child(item, "pubDate")) ||
    text(item.children.find((candidate) => localName(candidate.name) === "date")) ||
    text(child(item, "updated"));
  const publishedAt = dateIso(publishedRaw);

  const summaryNode =
    child(item, "description") ??
    item.children.find((candidate) => candidate.name === "content:encoded") ??
    mediaDescription(item);
  const summary = summaryText(summaryNode);

  const url = link || (/^https?:\/\//i.test(guid) ? guid : "");
  const id = guid || url || fallbackId([title, publishedAt, summary || feedTitle]);

  const result: ParsedFeedItem = {
    id,
    title,
    url,
    publishedAt,
    author,
    summary,
  };
  const thumbnail = thumbnailFrom(item);
  if (thumbnail) result.mediaThumbnail = thumbnail;
  return result;
}

function parseRss(root: XmlElement): ParsedFeed {
  const channel = child(root, "channel");
  if (!channel) throw new FeedParseError("RSS document has no <channel>.");
  const title = plainText(child(channel, "title"));
  // RSS 2.0 keeps items inside <channel>; RSS 1.0 (RDF) keeps them beside it.
  const itemParent = localName(root.name) === "rdf" ? root : channel;
  const items = children(itemParent, "item").map((item) =>
    parseRssItem(item, title),
  );
  return { title, items, format: "rss" };
}

// ---------------------------------------------------------------------------
// Atom (including YouTube and Reddit)
// ---------------------------------------------------------------------------

function atomId(entry: XmlElement): string {
  const id = text(child(entry, "id")).trim();
  if (id) return id;

  const videoId = text(
    entry.children.find((candidate) => candidate.name === "yt:videoId"),
  ).trim();
  if (videoId) return `yt:video:${videoId}`;
  return "";
}

function parseAtomEntry(entry: XmlElement, feedTitle: string): ParsedFeedItem {
  const title = plainText(child(entry, "title"));
  const url = firstHref(entry);
  const authorNode = child(entry, "author");
  const author = authorNode ? plainText(child(authorNode, "name")) : "";

  const publishedRaw =
    text(child(entry, "published")) || text(child(entry, "updated"));
  const publishedAt = dateIso(publishedRaw);

  const summaryNode =
    child(entry, "summary") ?? child(entry, "content") ?? mediaDescription(entry);
  const summary = summaryText(summaryNode);

  const id = atomId(entry) || url || fallbackId([title, publishedAt, summary || feedTitle]);

  const result: ParsedFeedItem = {
    id,
    title,
    url,
    publishedAt,
    author,
    summary,
  };
  const thumbnail = thumbnailFrom(entry);
  if (thumbnail) result.mediaThumbnail = thumbnail;
  return result;
}

function parseAtom(root: XmlElement): ParsedFeed {
  const title = plainText(child(root, "title"));
  const entries = children(root, "entry").map((entry) =>
    parseAtomEntry(entry, title),
  );
  return { title, items: entries, format: "atom" };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Parse an RSS 2.0 or Atom document. Throws `FeedParseError` when the input is
 * not a feed at all (unknown root, empty document). Recognisable feeds with
 * missing closing tags are accepted on a best-effort basis.
 */
export function parseFeed(source: string): ParsedFeed {
  if (typeof source !== "string" || source.trim() === "") {
    throw new FeedParseError("Feed is empty.");
  }

  let roots: XmlElement[];
  try {
    roots = parseXmlDocument(source);
  } catch (error) {
    throw new FeedParseError(
      `Could not parse the feed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const root = roots.find((candidate) => {
    const name = localName(candidate.name);
    return name === "rss" || name === "feed" || name === "rdf";
  });
  if (!root) throw new FeedParseError("Not an RSS or Atom feed.");

  const name = localName(root.name);
  if (name === "rss" || name === "rdf") return parseRss(root);
  return parseAtom(root);
}

/** Resolve a relative feed link against the feed's own URL. */
export function absolutizeUrl(url: string, base: string): string {
  if (!url) return "";
  try {
    return new URL(url, base).toString();
  } catch {
    return url;
  }
}
