/**
 * Pure helpers for the Plainview Sunday Song Picker.
 * No DOM, no network — safe to import from the static page and from Node tests.
 */

export const MAX_SLOTS = 4;

export const SLOT_LABELS = [
  "Song 1",
  "Song 2",
  "Offering",
  "Altar Call",
];

const MEDIA_EXT = /\.(mp4|m4v|mov|webm|mkv)$/i;

/**
 * Parse one Church Music filename.
 * Shape: `Title - Artist - CCLI <digits>.mp4`
 * The artist is the segment after the last " - " before CCLI. Extra " - " stays in the title.
 * Returns null when the line has no usable title, artist, and CCLI number.
 */
export function parseFilename(line) {
  const raw = String(line ?? "")
    .replace(/^\uFEFF/, "")
    .trim();
  if (!raw) return null;

  const base = raw.split(/[/\\]/).pop().trim();
  const withoutExt = base.replace(MEDIA_EXT, "");
  const ccliMatch = withoutExt.match(/^(?<body>.*) - CCLI\s+(?<ccli>\d+)\s*$/i);
  if (!ccliMatch) return null;

  const body = ccliMatch.groups.body;
  const splitAt = body.lastIndexOf(" - ");
  if (splitAt <= 0) return null;

  const title = body.slice(0, splitAt).trim();
  const artist = body.slice(splitAt + 3).trim();
  if (!title || !artist) return null;

  return {
    title,
    artist,
    ccli: ccliMatch.groups.ccli,
    filename: base,
  };
}

/**
 * Parse a newline-delimited filename list.
 * Blank lines and `#` comments are ignored.
 * Lines without `CCLI <digits>` are skipped.
 * Lines that look like they have a CCLI number but don't match the naming convention are errors.
 * Successful songs are de-duplicated and sorted by title.
 */
export function parseFilenameList(text) {
  const songs = [];
  const skipped = [];
  const errors = [];

  for (const line of String(text ?? "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    if (!/CCLI\s+\d+/i.test(trimmed)) {
      skipped.push(trimmed);
      continue;
    }
    const song = parseFilename(trimmed);
    if (!song) errors.push(trimmed);
    else songs.push(song);
  }

  return { songs: sortSongs(dedupeSongs(songs)), skipped, errors };
}

export function dedupeSongs(songs) {
  const seen = new Set();
  const unique = [];
  for (const song of songs) {
    const key = `${song.title}\0${song.artist}\0${song.ccli}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(song);
  }
  return unique;
}

/** Code-point order, which keeps the Church Music list stable ('Tis, then 10,000, then letters). */
export function compareTitles(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

export function sortSongs(songs) {
  return songs.slice().sort((a, b) => {
    const byTitle = compareTitles(a.title, b.title);
    if (byTitle) return byTitle;
    const byArtist = compareTitles(a.artist, b.artist);
    if (byArtist) return byArtist;
    return compareTitles(String(a.ccli), String(b.ccli));
  });
}

/** Lowercase, drop apostrophes and commas, and turn other punctuation into spaces. */
function searchableText(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/['’.,]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/**
 * Live search. Each word may match anywhere in the title, artist, or CCLI number.
 * Matching is case-insensitive and ignores apostrophes, commas, and other punctuation.
 * Word order does not matter. The word "ccli" is ignored so "ccli 22025" still matches.
 */
export function searchSongs(songs, query) {
  const words = searchableText(query)
    .split(" ")
    .filter((word) => word && word !== "ccli");
  if (!words.length) return songs.slice();

  return songs.filter((song) => {
    const haystack = searchableText(`${song.title} ${song.artist} ${song.ccli}`);
    const compact = haystack.replace(/ /g, "");
    return words.every((word) => haystack.includes(word) || compact.includes(word));
  });
}

export function emptySlots() {
  return Array.from({ length: MAX_SLOTS }, () => null);
}

export function slotLabel(index) {
  return SLOT_LABELS[index] ?? `Song ${index + 1}`;
}

function readFirestoreString(field) {
  if (!field || typeof field !== "object") return "";
  if (typeof field.stringValue === "string") return field.stringValue.trim();
  if (field.integerValue != null && String(field.integerValue).trim() !== "") return String(field.integerValue).trim();
  return "";
}

/**
 * Parse one Firestore REST document from churchSongs/catalog.
 * Returns null when the payload is missing, empty, or has no usable songs,
 * so the page can keep the built-in catalog.
 */
export function songsFromFirestoreDocument(doc) {
  const values = doc?.fields?.songs?.arrayValue?.values;
  if (!Array.isArray(values)) return null;

  const songs = [];
  for (const entry of values) {
    const fields = entry?.mapValue?.fields;
    if (!fields) continue;
    const title = readFirestoreString(fields.title);
    const artist = readFirestoreString(fields.artist);
    const ccli = readFirestoreString(fields.ccli);
    const filename = readFirestoreString(fields.filename);
    if (!title || !artist || !ccli) continue;
    songs.push({ title, artist, ccli, filename });
  }
  if (!songs.length) return null;

  const countField = doc.fields?.count?.integerValue;
  const count = countField == null || String(countField).trim() === "" ? songs.length : Number(countField);
  const updatedAt = typeof doc.fields?.updatedAt?.timestampValue === "string" ? doc.fields.updatedAt.timestampValue : "";

  return {
    songs: sortSongs(dedupeSongs(songs)),
    updatedAt,
    count: Number.isFinite(count) ? count : songs.length,
  };
}

/** "28 songs · Live catalog" or "28 songs · Built-in catalog". */
export function catalogLabel(count, source) {
  const total = Number(count) || 0;
  const noun = total === 1 ? "song" : "songs";
  const kind = source === "live" ? "Live catalog" : "Built-in catalog";
  return `${total} ${noun} · ${kind}`;
}

/**
 * Swap in a live catalog without touching songs already placed in the Sunday set.
 * A null, failed, or empty Firestore payload leaves the current list in place.
 */
export function applyCatalogRefresh({ slots, songs, source = "builtin", incoming = null }) {
  const live = incoming == null ? null : songsFromFirestoreDocument(incoming);
  if (!live) return { slots, songs, source };
  return { slots, songs: live.songs, source: "live", updatedAt: live.updatedAt, count: live.count };
}

/**
 * GET the public Firestore REST document. Network errors, timeouts, and non-200
 * responses return null so the caller keeps the built-in catalog.
 * A 200 body is returned unparsed; songsFromFirestoreDocument decides if it is usable.
 */
export async function fetchFirestoreDocument(url, { fetchImpl, timeoutMs = 6000 } = {}) {
  const doFetch = fetchImpl ?? globalThis.fetch;
  if (typeof doFetch !== "function") return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await doFetch(url, { cache: "no-store", signal: controller.signal });
    if (!response?.ok) return null;
    return await response.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function nextOpenSlot(slots) {
  return slots.findIndex((slot) => slot == null);
}

export function addToNextSlot(slots, song) {
  const index = nextOpenSlot(slots);
  if (index === -1) return { slots: slots.slice(), added: false, index: -1 };
  const next = slots.slice();
  next[index] = song;
  return { slots: next, added: true, index };
}

export function removeSlot(slots, index) {
  if (!Number.isInteger(index) || index < 0 || index >= slots.length) return slots.slice();
  const next = slots.slice();
  next[index] = null;
  return next;
}

export function moveSlot(slots, index, direction) {
  const target = index + direction;
  if (!Number.isInteger(index) || index < 0 || index >= slots.length || target < 0 || target >= slots.length) {
    return slots.slice();
  }
  const next = slots.slice();
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

export function attachedArtCount(slots) {
  return slots.filter((song) => song?.kind === "request" && song.image).length;
}

export function formatISODate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function parseISODate(isoDate) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate ?? ""));
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (date.getFullYear() !== Number(match[1]) || date.getMonth() !== Number(match[2]) - 1 || date.getDate() !== Number(match[3])) {
    return null;
  }
  return date;
}

export function formatLongDate(isoDate) {
  const date = parseISODate(isoDate);
  if (!date) return "";
  return new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(date);
}

export function isSunday(isoDate) {
  const date = parseISODate(isoDate);
  return Boolean(date) && date.getDay() === 0;
}

/** Sunday on or after the given calendar date. Sundays stay put. */
export function sundayOnOrAfter(isoDate) {
  const date = parseISODate(isoDate);
  if (!date) return "";
  const day = date.getDay();
  if (day !== 0) date.setDate(date.getDate() + (7 - day));
  return formatISODate(date);
}

/** The coming Sunday, including today when today is Sunday. */
export function upcomingSunday(now = new Date()) {
  const iso = formatISODate(new Date(now.getFullYear(), now.getMonth(), now.getDate()));
  return sundayOnOrAfter(iso);
}

function requestName(song) {
  const parts = [song.title, song.artist].map((part) => String(part ?? "").trim()).filter(Boolean);
  return parts.join(" — ");
}

export function formatSlotLine(index, song) {
  if (!song) return "";
  const label = slotLabel(index);
  if (song.kind === "request") {
    const name = requestName(song);
    const head = name
      ? `${label}: ${name} (New song — album art attached)`
      : `${label}: (New song — album art attached)`;
    const note = String(song.note ?? "").trim();
    return note ? `${head}\nNote: ${note}` : head;
  }
  return `${label}: ${song.title} — ${song.artist} (CCLI ${song.ccli})`;
}

/** Text body sent to Ronald. Empty when nothing is selected. */
export function formatMessage({ isoDate, slots }) {
  const lines = [];
  for (let index = 0; index < slots.length; index += 1) {
    const line = formatSlotLine(index, slots[index]);
    if (line) lines.push(line);
  }
  if (!lines.length) return "";
  return ["Plainview Baptist Church", formatLongDate(isoDate), "", ...lines].join("\n");
}

/** Keep a leading + and digits. Strips formatting so the value cannot change the sms: URL shape. */
export function normalizePhone(value) {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) return "";
  const digits = trimmed.replace(/\D/g, "");
  if (!digits) return "";
  return trimmed.startsWith("+") ? `+${digits}` : digits;
}

/**
 * Read one query-style value. A raw "+" is kept (URLSearchParams would turn it into a space),
 * and "%2B" is decoded back to "+".
 */
function readToParam(serialized) {
  const query = String(serialized ?? "")
    .replace(/^[?#]/, "")
    .replace(/\+/g, "%2B");
  const value = new URLSearchParams(query).get("to");
  return value ? normalizePhone(value) : "";
}

/**
 * Recipient from a shared link.
 * `#to=` wins over `?to=` because the hash is not sent to the host.
 */
export function readRecipient({ search = "", hash = "" } = {}) {
  return readToParam(hash) || readToParam(search);
}

/**
 * Page link Ronald can text. The number lives in the hash, so it is not sent to the host.
 * "+" is encoded as %2B so iPhone and Android keep the country code.
 */
export function buildShareLink(href, phone) {
  const url = new URL(href, "https://songs.local");
  url.searchParams.delete("to");
  const bare = url.toString().replace(/#.*$/, "");
  const to = normalizePhone(phone);
  if (!to) return bare;
  return `${bare}#to=${encodeURIComponent(to)}`;
}

/**
 * iOS Messages uses `sms:NUM&body=`. Android uses `sms:NUM?body=`.
 * iPadOS desktop mode reports as a Mac with a touch screen.
 */
export function detectSmsPlatform({ userAgent = "", platform = "", maxTouchPoints = 0 } = {}) {
  if (/iPad|iPhone|iPod/i.test(userAgent)) return "ios";
  if (platform === "MacIntel" && Number(maxTouchPoints) > 1) return "ios";
  return "other";
}

/**
 * With no number, always `sms:&body=` so the sender can pick Ronald in Messages.
 * iOS uses `&body=` and other platforms use `?body=` when a number is present.
 */
export function buildSmsUrl({ phone, body, platform }) {
  const encoded = encodeURIComponent(String(body ?? ""));
  const to = normalizePhone(phone);
  if (!to) return `sms:&body=${encoded}`;
  const separator = platform === "ios" ? "&" : "?";
  return `sms:${to}${separator}body=${encoded}`;
}

/** Share sheet when album art is attached and the browser can share files; otherwise the sms: link. */
export function sendMode({ artCount, canShareFiles }) {
  if (artCount > 0 && canShareFiles) return "share";
  return "sms";
}
