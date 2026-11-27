type TranscriptMessage = {
  role: "user" | "assistant";
  text: string;
  analysisId?: string;
  imageSrc?: string;
};

type CachedTranscript = {
  conversationId: string;
  messages: TranscriptMessage[];
  savedAt: number;
};

const MEMORY_TTL_MS = 1000 * 60 * 30;
const transcriptMemory = new Map<string, CachedTranscript>();
const imageMemory = new Map<string, string>();
const historyMemory = new Map<string, { payload: unknown; savedAt: number }>();

const TRANSCRIPT_PREFIX = "saai:transcript:";
const IMAGE_PREFIX = "saai:image:";

function canUseSessionStorage() {
  return typeof window !== "undefined" && typeof window.sessionStorage !== "undefined";
}

function readSession<T>(key: string): T | null {
  if (!canUseSessionStorage()) return null;
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeSession(key: string, value: unknown) {
  if (!canUseSessionStorage()) return;
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Quota exceeded — ignore; memory cache still helps.
  }
}

/** Strip heavy image payloads before caching transcript text. */
function lightMessages(messages: TranscriptMessage[]): TranscriptMessage[] {
  return messages.map((m) => ({
    role: m.role,
    text: m.text,
    ...(m.analysisId ? { analysisId: m.analysisId } : {}),
  }));
}

export function getCachedTranscript(conversationId: string): TranscriptMessage[] | null {
  const mem = transcriptMemory.get(conversationId);
  if (mem && Date.now() - mem.savedAt < MEMORY_TTL_MS) return mem.messages;

  const stored = readSession<CachedTranscript>(TRANSCRIPT_PREFIX + conversationId);
  if (!stored?.messages) return null;
  transcriptMemory.set(conversationId, { ...stored, savedAt: Date.now() });
  return stored.messages;
}

export function setCachedTranscript(conversationId: string, messages: TranscriptMessage[]) {
  const entry: CachedTranscript = {
    conversationId,
    messages: lightMessages(messages),
    savedAt: Date.now(),
  };
  transcriptMemory.set(conversationId, entry);
  writeSession(TRANSCRIPT_PREFIX + conversationId, entry);
}

export function getCachedImage(analysisId: string): string | null {
  const mem = imageMemory.get(analysisId);
  if (mem) return mem;
  const stored = readSession<string>(IMAGE_PREFIX + analysisId);
  if (!stored) return null;
  // Only cache http(s) in sessionStorage; data URLs are huge.
  if (stored.startsWith("http://") || stored.startsWith("https://")) {
    imageMemory.set(analysisId, stored);
    return stored;
  }
  imageMemory.set(analysisId, stored);
  return stored;
}

export function setCachedImage(analysisId: string, imageSrc: string) {
  imageMemory.set(analysisId, imageSrc);
  // Avoid blowing sessionStorage with multi-MB data URLs.
  if (imageSrc.startsWith("http://") || imageSrc.startsWith("https://")) {
    writeSession(IMAGE_PREFIX + analysisId, imageSrc);
  }
}

export function getCachedHistoryList<T>(userKey: string): T | null {
  const mem = historyMemory.get(userKey);
  if (mem && Date.now() - mem.savedAt < MEMORY_TTL_MS) return mem.payload as T;
  return null;
}

export function setCachedHistoryList(userKey: string, payload: unknown) {
  historyMemory.set(userKey, { payload, savedAt: Date.now() });
}

export type { TranscriptMessage };
