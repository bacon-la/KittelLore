import QRCode from 'qrcode';
import jsQR from 'jsqr';

export const PACK_LEGENDS_NAME = 'Pack Legends';
export const QR_MAX_URL_LENGTH = 1100;
export const LINK_WARN_URL_LENGTH = 6000;
export const READ_ERROR_MESSAGE = "Couldn't read that deck link or file.";

const VALID_MODES = new Set(['', 'VOTE', 'SKETCH', 'FOREHEAD', 'TABOO', 'MIME', 'SOUND']);

export type CardType = 'thing' | 'story' | 'vote' | '';

export interface SharedCard {
  prompt: string;
  mode: string;
  kidsSafe: boolean;
  cardType?: CardType;
}

export interface SingleDeckPayload {
  format: 'packtails-deck';
  version: 1;
  exportedAt: string;
  deckName: string;
  isPackLegends: boolean;
  colorKey?: string;
  createdAt?: string;
  cards: SharedCard[];
}

export interface FullBackupPayload {
  format: 'packtails-backup';
  version: 1;
  exportedAt: string;
  deckCreatedAt?: Record<string, string>;
  decks: SingleDeckPayload[];
}

export type DecodedImportResult =
  | { kind: 'single'; deck: SingleDeckPayload }
  | { kind: 'backup'; decks: SingleDeckPayload[]; deckCreatedAt?: Record<string, string> };

export interface ShareFileOutcome {
  status: 'shared' | 'downloaded' | 'cancelled';
  filename: string;
}

export interface QrScannerController {
  stop: () => void;
}

export function isPackLegendsLikeName(name: string): boolean {
  const lower = String(name || '').trim().toLowerCase();
  return lower === 'pack legends' || lower === 'pack lore' || lower === 'all family lore';
}

export function normalizePromptForMatch(text: string): string {
  let str = String(text || '');
  if (typeof str.normalize === 'function') {
    str = str.normalize('NFKC');
  }
  return str
    .replace(/[\u2018\u2019\u201A\u201B\u2032\u2035]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F\u2033\u2036]/g, '"')
    .replace(/\u2026/g, '...')
    .replace(/[\u2013\u2014\u2212]/g, '-')
    .replace(/\r?\n|\r|\t/g, ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.+$/g, '')
    .trim();
}

export function sanitizeCardType(raw: unknown): CardType {
  const low = String(raw || '').trim().toLowerCase();
  if (low === 'thing' || low === 't') return 'thing';
  if (low === 'story' || low === 's') return 'story';
  if (low === 'vote' || low === 'v' || low === 'verdict') return 'vote';
  return '';
}

export function sanitizeYearMonth(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  const m = trimmed.match(/^(\d{4})-(\d{2})(?:$|[-T\s])/);
  if (!m) return undefined;
  const year = parseInt(m[1], 10);
  const month = parseInt(m[2], 10);
  if (year < 1970 || year > 9999 || month < 1 || month > 12) return undefined;
  return String(year) + '-' + String(month).padStart(2, '0');
}

function encodeCardTypeShort(ct?: CardType): '' | 't' | 's' | 'v' {
  if (ct === 'thing') return 't';
  if (ct === 'story') return 's';
  if (ct === 'vote') return 'v';
  return '';
}

export function sanitizeMode(rawMode: unknown): string {
  const up = String(rawMode || '').trim().toUpperCase();
  if (!up || up === 'ANY' || up === 'ALL' || up === 'ANY DOG') return '';
  if (up === 'PACK VERDICT' || up === 'VERDICT' || up === 'MUGGSY') return 'VOTE';
  if (up === 'DRAW' || up === 'MAJERLE') return 'SKETCH';
  if (up === 'PACK ACT' || up === 'ACT' || up === 'JAMIE') return 'FOREHEAD';
  if (up === 'FITZ') return 'TABOO';
  if (up === 'SOLO ACT' || up === 'SHINER') return 'MIME';
  if (up === 'SNIFF TEST' || up === 'SNIFF' || up === 'TATER') return 'SOUND';
  if (VALID_MODES.has(up)) return up;
  return '';
}

export function slugifyDeckFilename(deckName: string): string {
  const clean = String(deckName || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return 'packtails-' + (clean || 'deck') + '.json';
}

function sanitizeCard(raw: unknown): SharedCard | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const prompt = String(rec.prompt ?? '').replace(/\r?\n|\r|\t/g, ' ').trim();
  if (!prompt) return null;
  const mode = sanitizeMode(rec.mode);
  const kidsSafe = rec.kidsSafe === undefined ? true : Boolean(rec.kidsSafe);
  const cardType = sanitizeCardType(rec.cardType);
  const card: SharedCard = { prompt, mode, kidsSafe };
  if (cardType) {
    card.cardType = cardType;
  }
  return card;
}

function dedupeCards(cards: SharedCard[]): SharedCard[] {
  const byKey = new Map<string, SharedCard>();
  const out: SharedCard[] = [];
  for (const c of cards) {
    const key = normalizePromptForMatch(c.prompt);
    if (!key) continue;
    const existing = byKey.get(key);
    if (!existing) {
      const copy: SharedCard = {
        prompt: c.prompt,
        mode: c.mode,
        kidsSafe: c.kidsSafe,
        ...(c.cardType ? { cardType: c.cardType } : {}),
      };
      byKey.set(key, copy);
      out.push(copy);
    } else {
      if (!existing.mode && c.mode) {
        existing.mode = c.mode;
      }
      if (!existing.cardType && c.cardType) {
        existing.cardType = c.cardType;
      }
      if (!c.kidsSafe) {
        existing.kidsSafe = false;
      }
    }
  }
  return out;
}

export function buildSingleDeckPayload(params: {
  deckName: string;
  isPackLegends: boolean;
  colorKey?: string;
  createdAt?: string;
  cards: SharedCard[];
}): SingleDeckPayload {
  const isPack = Boolean(params.isPackLegends) || isPackLegendsLikeName(params.deckName);
  const deckName = isPack ? PACK_LEGENDS_NAME : String(params.deckName || '').trim() || 'Shared Deck';
  const cleanCards = dedupeCards(
    (params.cards || [])
      .map((c) => sanitizeCard(c))
      .filter((c): c is SharedCard => c !== null)
  );
  const payload: SingleDeckPayload = {
    format: 'packtails-deck',
    version: 1,
    exportedAt: new Date().toISOString(),
    deckName,
    isPackLegends: isPack,
    cards: cleanCards,
  };
  if (params.colorKey && typeof params.colorKey === 'string' && params.colorKey.trim()) {
    payload.colorKey = params.colorKey.trim();
  }
  const cleanCreatedAt = sanitizeYearMonth(params.createdAt);
  if (cleanCreatedAt) {
    payload.createdAt = cleanCreatedAt;
  }
  return payload;
}

export function buildFullBackupPayload(
  decks: SingleDeckPayload[],
  deckCreatedAt?: Record<string, string>
): FullBackupPayload {
  const builtDecks = decks.map((d) =>
    buildSingleDeckPayload({
      deckName: d.deckName,
      isPackLegends: d.isPackLegends,
      colorKey: d.colorKey,
      createdAt: d.createdAt,
      cards: d.cards,
    })
  );
  const createdMap: Record<string, string> = {};
  if (deckCreatedAt && typeof deckCreatedAt === 'object') {
    Object.keys(deckCreatedAt).forEach((k) => {
      const cleanKey = isPackLegendsLikeName(k) ? PACK_LEGENDS_NAME : String(k || '').trim();
      const ym = sanitizeYearMonth(deckCreatedAt[k]);
      if (cleanKey && ym) {
        createdMap[cleanKey] = ym;
      }
    });
  }
  builtDecks.forEach((d) => {
    const key = d.isPackLegends ? PACK_LEGENDS_NAME : d.deckName;
    if (d.createdAt && !createdMap[key]) {
      createdMap[key] = d.createdAt;
    } else if (!d.createdAt && createdMap[key]) {
      d.createdAt = createdMap[key];
    }
  });
  const payload: FullBackupPayload = {
    format: 'packtails-backup',
    version: 1,
    exportedAt: new Date().toISOString(),
    decks: builtDecks,
  };
  if (Object.keys(createdMap).length > 0) {
    payload.deckCreatedAt = createdMap;
  }
  return payload;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(b64url: string): Uint8Array {
  const cleaned = String(b64url || '').trim().replace(/-/g, '+').replace(/_/g, '/');
  if (!cleaned || !/^[A-Za-z0-9+/]*=*$/.test(cleaned)) {
    throw new Error(READ_ERROR_MESSAGE);
  }
  const padLen = (4 - (cleaned.length % 4)) % 4;
  const padded = cleaned + '='.repeat(padLen);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function compressDeflateRaw(input: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream('deflate-raw');
  const writer = cs.writable.getWriter();
  const writePromise = writer.write(new Uint8Array(input)).then(() => writer.close());
  const chunks: Uint8Array[] = [];
  const reader = cs.readable.getReader();
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value) chunks.push(value);
  }
  await writePromise;
  const totalLen = chunks.reduce((sum, c) => sum + c.length, 0);
  const merged = new Uint8Array(totalLen);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.length;
  }
  return merged;
}

async function decompressDeflateRaw(input: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error(READ_ERROR_MESSAGE);
  }
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  const writePromise = writer.write(new Uint8Array(input)).then(() => writer.close());
  const chunks: Uint8Array[] = [];
  const reader = ds.readable.getReader();
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value) chunks.push(value);
  }
  await writePromise;
  const totalLen = chunks.reduce((sum, c) => sum + c.length, 0);
  const merged = new Uint8Array(totalLen);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.length;
  }
  return merged;
}

export async function encodeDeckToShareCode(deck: SingleDeckPayload): Promise<string> {
  const normalized = buildSingleDeckPayload(deck);
  const compact = {
    v: 1,
    n: normalized.deckName,
    l: normalized.isPackLegends ? 1 : 0,
    c: normalized.cards.map((card) => {
      const shortType = encodeCardTypeShort(card.cardType);
      return shortType
        ? [card.prompt, card.mode || '', card.kidsSafe ? 1 : 0, shortType]
        : [card.prompt, card.mode || '', card.kidsSafe ? 1 : 0];
    }),
  };
  const jsonBytes = new TextEncoder().encode(JSON.stringify(compact));

  if (typeof CompressionStream !== 'undefined') {
    try {
      const compressed = await compressDeflateRaw(jsonBytes);
      return 'v1.' + bytesToBase64Url(compressed);
    } catch {
      // Fall back to plain UTF-8 base64url when deflate-raw is unsupported
    }
  }
  return 'u1.' + bytesToBase64Url(jsonBytes);
}

export function buildShareUrl(code: string): string {
  const origin = window.location.origin || '';
  const pathname = window.location.pathname || '/';
  return origin + pathname + '#import=' + code;
}

export function extractImportCode(rawInput: string): string {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) return '';
  const hashIdx = trimmed.indexOf('#import=');
  if (hashIdx !== -1) {
    const after = trimmed.slice(hashIdx + '#import='.length).trim();
    const stopIdx = after.search(/[\s#&]/);
    const extracted = stopIdx === -1 ? after : after.slice(0, stopIdx);
    try {
      return decodeURIComponent(extracted);
    } catch {
      return extracted;
    }
  }
  if (/^(v1|u1)\.[A-Za-z0-9_-]+$/.test(trimmed)) {
    return trimmed;
  }
  return '';
}

function validateSingleDeckObject(raw: unknown): SingleDeckPayload {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(READ_ERROR_MESSAGE);
  }
  const obj = raw as Record<string, unknown>;
  if (obj.format !== 'packtails-deck' || obj.version !== 1 || !Array.isArray(obj.cards)) {
    throw new Error(READ_ERROR_MESSAGE);
  }
  const deckNameRaw = typeof obj.deckName === 'string' ? obj.deckName.trim() : '';
  const isPack = Boolean(obj.isPackLegends) || isPackLegendsLikeName(deckNameRaw);
  const deckName = isPack ? PACK_LEGENDS_NAME : deckNameRaw.slice(0, 36);
  if (!deckName) {
    throw new Error(READ_ERROR_MESSAGE);
  }
  const cards = dedupeCards(
    obj.cards
      .map((item) => sanitizeCard(item))
      .filter((c): c is SharedCard => c !== null)
  );
  const colorKey =
    typeof obj.colorKey === 'string' && obj.colorKey.trim() ? obj.colorKey.trim() : undefined;
  const createdAt = sanitizeYearMonth(obj.createdAt);
  return {
    format: 'packtails-deck',
    version: 1,
    exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : new Date().toISOString(),
    deckName,
    isPackLegends: isPack,
    ...(colorKey ? { colorKey } : {}),
    ...(createdAt ? { createdAt } : {}),
    cards,
  };
}

export function parseDeckJsonText(rawText: string): DecodedImportResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(String(rawText || ''));
  } catch {
    throw new Error(READ_ERROR_MESSAGE);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(READ_ERROR_MESSAGE);
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.format === 'packtails-deck') {
    return { kind: 'single', deck: validateSingleDeckObject(obj) };
  }
  if (obj.format === 'packtails-backup' && obj.version === 1 && Array.isArray(obj.decks)) {
    const decks = obj.decks.map((d) => validateSingleDeckObject(d));
    if (decks.length === 0) {
      throw new Error(READ_ERROR_MESSAGE);
    }
    const deckCreatedAt: Record<string, string> = {};
    const lowerLookup = new Map<string, string>();
    if (obj.deckCreatedAt && typeof obj.deckCreatedAt === 'object' && !Array.isArray(obj.deckCreatedAt)) {
      const rawMap = obj.deckCreatedAt as Record<string, unknown>;
      Object.keys(rawMap).forEach((k) => {
        const cleanKey = isPackLegendsLikeName(k) ? PACK_LEGENDS_NAME : String(k || '').trim();
        const ym = sanitizeYearMonth(rawMap[k]);
        if (cleanKey && ym) {
          deckCreatedAt[cleanKey] = ym;
          lowerLookup.set(cleanKey.toLowerCase(), ym);
        }
      });
    }
    decks.forEach((d) => {
      const key = d.isPackLegends ? PACK_LEGENDS_NAME : d.deckName;
      if (!d.createdAt) {
        const fromMap = deckCreatedAt[key] || lowerLookup.get(key.toLowerCase());
        if (fromMap) {
          d.createdAt = fromMap;
        }
      } else if (!deckCreatedAt[key]) {
        deckCreatedAt[key] = d.createdAt;
      }
    });
    return {
      kind: 'backup',
      decks,
      ...(Object.keys(deckCreatedAt).length > 0 ? { deckCreatedAt } : {}),
    };
  }
  throw new Error(READ_ERROR_MESSAGE);
}

export async function decodeShareInput(rawInput: string): Promise<DecodedImportResult> {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) {
    throw new Error(READ_ERROR_MESSAGE);
  }

  // Allow pasting raw .json deck/backup payloads directly too
  if (trimmed.startsWith('{')) {
    return parseDeckJsonText(trimmed);
  }

  const code = extractImportCode(trimmed);
  if (!code) {
    throw new Error(READ_ERROR_MESSAGE);
  }

  let jsonBytes: Uint8Array;
  try {
    if (code.startsWith('v1.')) {
      const compressed = base64UrlToBytes(code.slice(3));
      jsonBytes = await decompressDeflateRaw(compressed);
    } else if (code.startsWith('u1.')) {
      jsonBytes = base64UrlToBytes(code.slice(3));
    } else {
      throw new Error(READ_ERROR_MESSAGE);
    }
  } catch {
    throw new Error(READ_ERROR_MESSAGE);
  }

  let compact: unknown;
  try {
    const jsonStr = new TextDecoder().decode(jsonBytes);
    compact = JSON.parse(jsonStr);
  } catch {
    throw new Error(READ_ERROR_MESSAGE);
  }

  if (!compact || typeof compact !== 'object' || Array.isArray(compact)) {
    throw new Error(READ_ERROR_MESSAGE);
  }
  const rec = compact as Record<string, unknown>;
  if (rec.v !== 1 || typeof rec.n !== 'string' || !Array.isArray(rec.c)) {
    throw new Error(READ_ERROR_MESSAGE);
  }

  const isPack = rec.l === 1 || rec.l === true || isPackLegendsLikeName(rec.n);
  const deckName = isPack ? PACK_LEGENDS_NAME : rec.n.trim().slice(0, 36);
  if (!deckName) {
    throw new Error(READ_ERROR_MESSAGE);
  }

  const cards: SharedCard[] = [];
  for (const row of rec.c) {
    if (!Array.isArray(row) || row.length < 1) continue;
    const prompt = String(row[0] ?? '').replace(/\r?\n|\r|\t/g, ' ').trim();
    if (!prompt) continue;
    const mode = sanitizeMode(row[1]);
    const kidsSafe = row.length >= 3 ? row[2] === 1 || row[2] === true : true;
    const cardType = row.length >= 4 ? sanitizeCardType(row[3]) : '';
    const card: SharedCard = { prompt, mode, kidsSafe };
    if (cardType) {
      card.cardType = cardType;
    }
    cards.push(card);
  }

  return {
    kind: 'single',
    deck: buildSingleDeckPayload({
      deckName,
      isPackLegends: isPack,
      cards,
    }),
  };
}

export async function renderQrToCanvas(canvas: HTMLCanvasElement, text: string): Promise<void> {
  const ecLevel = text.length > 750 ? 'L' : 'M';
  await QRCode.toCanvas(canvas, text, {
    width: 248,
    margin: 4,
    errorCorrectionLevel: ecLevel,
    color: {
      dark: '#000000',
      light: '#FFFFFF',
    },
  });
}

export async function shareOrDownloadJsonFile(
  payload: SingleDeckPayload | FullBackupPayload,
  filename: string,
  shareTitle: string
): Promise<ShareFileOutcome> {
  const jsonText = JSON.stringify(payload, null, 2);
  const blob = new Blob([jsonText], { type: 'application/json' });

  if (typeof File !== 'undefined' && typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      const file = new File([blob], filename, { type: 'application/json' });
      const shareData: ShareData = { files: [file], title: shareTitle };
      if (typeof navigator.canShare === 'function' && navigator.canShare(shareData)) {
        await navigator.share(shareData);
        return { status: 'shared', filename };
      }
    } catch (err: unknown) {
      if (err && typeof err === 'object' && 'name' in err && (err as { name?: string }).name === 'AbortError') {
        return { status: 'cancelled', filename };
      }
      // Fall through to standard file download when native file share isn't accepted
    }
  }

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  return { status: 'downloaded', filename };
}

export async function startQrScanner(
  videoEl: HTMLVideoElement,
  onDecoded: (rawText: string) => void,
  onError: (message: string) => void
): Promise<QrScannerController> {
  let stopped = false;
  let rafId = 0;
  let stream: MediaStream | null = null;
  let lastScanAt = 0;

  const stop = () => {
    if (stopped) return;
    stopped = true;
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    try {
      videoEl.pause();
    } catch {
      // ignore
    }
    if (stream) {
      stream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // ignore
        }
      });
      stream = null;
    }
    try {
      videoEl.srcObject = null;
    } catch {
      // ignore
    }
  };

  if (
    typeof navigator === 'undefined' ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.getUserMedia !== 'function'
  ) {
    onError('Camera scanning is unavailable on this browser. Choose a .json file or paste a share link instead.');
    return { stop };
  }

  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' } },
      audio: false,
    });
  } catch (err: unknown) {
    const name = err && typeof err === 'object' && 'name' in err ? String((err as { name?: string }).name) : '';
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      onError('Camera permission was denied. Allow camera access or use a .json file / share link below.');
    } else {
      onError('Could not access the camera on this device. Choose a .json file or paste a share link instead.');
    }
    return { stop };
  }

  if (stopped) {
    if (stream) {
      stream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // ignore
        }
      });
      stream = null;
    }
    return { stop };
  }

  videoEl.srcObject = stream;
  videoEl.setAttribute('playsinline', 'true');
  videoEl.muted = true;
  try {
    await videoEl.play();
  } catch {
    // ignore autoplay quirks once stream is bound
  }

  const scanCanvas = document.createElement('canvas');
  const scanCtx = scanCanvas.getContext('2d', { willReadFrequently: true });

  const tick = (now: number) => {
    if (stopped) return;
    if (
      scanCtx &&
      videoEl.readyState >= videoEl.HAVE_ENOUGH_DATA &&
      videoEl.videoWidth > 0 &&
      videoEl.videoHeight > 0 &&
      now - lastScanAt >= 90
    ) {
      lastScanAt = now;
      const maxDim = 640;
      const scale = Math.min(1, maxDim / Math.max(videoEl.videoWidth, videoEl.videoHeight));
      const w = Math.max(1, Math.floor(videoEl.videoWidth * scale));
      const h = Math.max(1, Math.floor(videoEl.videoHeight * scale));
      if (scanCanvas.width !== w || scanCanvas.height !== h) {
        scanCanvas.width = w;
        scanCanvas.height = h;
      }
      scanCtx.drawImage(videoEl, 0, 0, w, h);
      try {
        const imgData = scanCtx.getImageData(0, 0, w, h);
        const found = jsQR(imgData.data, w, h, { inversionAttempts: 'dontInvert' });
        if (found && found.data && found.data.trim()) {
          stop();
          onDecoded(found.data.trim());
          return;
        }
      } catch {
        // continue scanning
      }
    }
    rafId = requestAnimationFrame(tick);
  };

  rafId = requestAnimationFrame(tick);
  return { stop };
}

export const PackTailsSharingAPI = {
  PACK_LEGENDS_NAME,
  QR_MAX_URL_LENGTH,
  LINK_WARN_URL_LENGTH,
  READ_ERROR_MESSAGE,
  isPackLegendsLikeName,
  normalizePromptForMatch,
  sanitizeCardType,
  sanitizeYearMonth,
  sanitizeMode,
  slugifyDeckFilename,
  buildSingleDeckPayload,
  buildFullBackupPayload,
  encodeDeckToShareCode,
  buildShareUrl,
  extractImportCode,
  parseDeckJsonText,
  decodeShareInput,
  renderQrToCanvas,
  shareOrDownloadJsonFile,
  startQrScanner,
};

declare global {
  interface Window {
    PackTailsSharing?: typeof PackTailsSharingAPI;
    __packTailsOnSharingReady?: () => void;
  }
}

if (typeof window !== 'undefined') {
  window.PackTailsSharing = PackTailsSharingAPI;
  if (typeof window.__packTailsOnSharingReady === 'function') {
    window.__packTailsOnSharingReady();
  }
}
