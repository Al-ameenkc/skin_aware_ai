"use client";

import { ChangeEvent, FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Camera,
  Flower2,
  History as HistoryIcon,
  LogOut,
  MessageCircle,
  MessageSquarePlus,
  SendHorizontal,
  Sparkles,
  UserRound,
  X,
} from "lucide-react";
import { BrandLogo } from "@/components/brand-logo";
import { CustomSelect } from "@/components/custom-select";
import { ChatTypingIndicator } from "@/components/chat/chat-typing-indicator";
import { LazyAnalysisImage } from "@/components/chat/lazy-analysis-image";
import { MarkdownMessage } from "@/components/chat/markdown-message";
import { analysisRecordToChatMessages, type AnalysisRecord } from "@/lib/analysis-format";
import {
  getCachedHistoryList,
  getCachedTranscript,
  setCachedHistoryList,
  setCachedTranscript,
} from "@/lib/chat-cache";
import { pickThreeRandomFromPool } from "@/lib/chat-suggestion-prompts";
import {
  fileToJpegDataUrl,
  isLikelySupportedImage,
  jpegBase64FromDataUrl,
} from "@/lib/image-for-analysis";
import { getBrowserSupabase } from "@/lib/supabase";

type Message = {
  role: "user" | "assistant";
  text: string;
  /** Immediate preview (e.g. just uploaded) */
  imageSrc?: string;
  /** Lazy-load photo from analyses after text is shown */
  analysisId?: string;
};

type HistoryEntry = {
  key: string;
  kind: "conversation" | "analysis";
  entityId: string;
  label: string;
  sub: string;
  sortTime: number;
};

type ProfilePayload = {
  email: string | null;
  fullName: string | null;
  profile: {
    skin_type: string | null;
    sensitivity: string | null;
    goals: string[] | null;
  };
};

type AiChatPanelProps = {
  onRequireLogin?: () => void;
  /** Open a saved thread from `/chat?conversation=…` */
  initialConversationId?: string | null;
};

async function fetchHistoryEntries(opts?: { bypassCache?: boolean }): Promise<HistoryEntry[]> {
  const supabase = getBrowserSupabase();
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) return [];

  const cacheKey = session.user.id;
  if (!opts?.bypassCache) {
    const cached = getCachedHistoryList<HistoryEntry[]>(cacheKey);
    if (cached?.length) return cached;
  }

  const headers = { Authorization: `Bearer ${session.access_token}` };
  const [anRes, convRes] = await Promise.all([
    fetch("/api/analyses", { headers }),
    fetch("/api/conversations", { headers }),
  ]);
  const anPayload = (await anRes.json()) as {
    analyses?: Array<{ id: string; raw_model_output?: string; created_at: string }>;
  };
  const convPayload = (await convRes.json()) as {
    conversations?: Array<{ id: string; title: string; updated_at: string }>;
  };
  const analyses = anPayload.analyses ?? [];
  const conversations = convPayload.conversations ?? [];

  const merged: HistoryEntry[] = [
    ...conversations.map((c) => ({
      key: `conv-${c.id}`,
      kind: "conversation" as const,
      entityId: c.id,
      label: c.title,
      sub: `Chat · ${new Date(c.updated_at).toLocaleString()}`,
      sortTime: new Date(c.updated_at).getTime(),
    })),
    ...analyses.map((a) => ({
      key: `analysis-${a.id}`,
      kind: "analysis" as const,
      entityId: a.id,
      label: (a.raw_model_output ?? "Skin analysis").slice(0, 72),
      sub: `Photo check · ${new Date(a.created_at).toLocaleString()}`,
      sortTime: new Date(a.created_at).getTime(),
    })),
  ].sort((a, b) => b.sortTime - a.sortTime);

  const result = merged.slice(0, 35);
  setCachedHistoryList(cacheKey, result);
  return result;
}

export function AiChatPanel({ onRequireLogin, initialConversationId = null }: AiChatPanelProps) {
  const router = useRouter();
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [historyItems, setHistoryItems] = useState<HistoryEntry[]>([]);
  const [profileOpen, setProfileOpen] = useState(false);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileData, setProfileData] = useState<ProfilePayload | null>(null);
  const [editSkinType, setEditSkinType] = useState("combination");
  const [editSensitivity, setEditSensitivity] = useState("moderate");
  const [editGoals, setEditGoals] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conversationId, setConversationId] = useState<string | null>(initialConversationId ?? null);
  const [welcomeFirstName, setWelcomeFirstName] = useState<string | null>(null);
  const uploadRef = useRef<HTMLInputElement>(null);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const prevConversationUrlRef = useRef<string | null>(null);
  const [composerPreviewUrl, setComposerPreviewUrl] = useState<string | null>(null);
  const [suggestedQuestions, setSuggestedQuestions] = useState<string[]>(() => pickThreeRandomFromPool());
  /** Sync session so Snap skin can open the file picker synchronously (required on iOS Safari). */
  const [hasSession, setHasSession] = useState(false);

  const chatStarted = messages.length > 0;

  const refreshSuggestions = useCallback(async () => {
    try {
      const res = await fetch("/api/chat-suggestions");
      const json = (await res.json()) as { questions?: string[] };
      if (Array.isArray(json.questions) && json.questions.length === 3) {
        setSuggestedQuestions(json.questions);
      } else {
        setSuggestedQuestions(pickThreeRandomFromPool());
      }
    } catch {
      setSuggestedQuestions(pickThreeRandomFromPool());
    }
  }, []);

  useEffect(() => {
    if (chatStarted) return;
    void refreshSuggestions();
  }, [chatStarted, refreshSuggestions]);

  useEffect(() => {
    const supabase = getBrowserSupabase();
    void supabase.auth.getSession().then(({ data: { session } }) => setHasSession(!!session));
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      setHasSession(!!session);
    });
    return () => subscription.unsubscribe();
  }, []);

  const refreshHistory = useCallback(async () => {
    setHistoryItems(await fetchHistoryEntries({ bypassCache: true }));
  }, []);

  useEffect(() => {
    let cancelled = false;
    void fetchHistoryEntries().then((items) => {
      if (!cancelled) setHistoryItems(items);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    setConversationId(initialConversationId ?? null);
  }, [initialConversationId]);

  useEffect(() => {
    const supabase = getBrowserSupabase();

    const resolveWelcomeName = async () => {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session) {
        setWelcomeFirstName(null);
        return;
      }
      const meta = session.user.user_metadata as { full_name?: string } | undefined;
      const fromMeta = meta?.full_name?.trim();
      if (fromMeta) {
        setWelcomeFirstName(fromMeta.split(/\s+/)[0] ?? null);
        return;
      }
      const res = await fetch("/api/profile", { headers: { Authorization: `Bearer ${session.access_token}` } });
      if (!res.ok) {
        setWelcomeFirstName(session.user.email?.split("@")[0] ?? null);
        return;
      }
      const data = (await res.json()) as { fullName?: string | null };
      const fn = data.fullName?.trim();
      setWelcomeFirstName(fn ? (fn.split(/\s+/)[0] ?? null) : session.user.email?.split("@")[0] ?? null);
    };

    void resolveWelcomeName();
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(() => {
      void resolveWelcomeName();
    });
    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    const id = initialConversationId?.trim() || null;
    if (!id) {
      prevConversationUrlRef.current = null;
      setMessages([]);
      return;
    }

    const prev = prevConversationUrlRef.current;
    prevConversationUrlRef.current = id;
    if (prev !== null && prev !== id) {
      setMessages([]);
    }

    let cancelled = false;
    void (async () => {
      const cached = getCachedTranscript(id);
      if (cached?.length && !cancelled) {
        setMessages(cached as Message[]);
        setLoading(false);
      } else if (!cancelled) {
        setLoading(true);
      }
      setError(null);

      const supabase = getBrowserSupabase();
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session || cancelled) return;

      try {
        const res = await fetch(`/api/chat-transcript?conversationId=${encodeURIComponent(id)}`, {
          headers: { Authorization: `Bearer ${session.access_token}` },
        });
        const json = (await res.json()) as { messages?: Message[]; error?: string };
        if (!res.ok) {
          if (!cancelled) {
            if (!cached?.length) setMessages([]);
            setError(json.error ?? "Could not load this conversation.");
          }
          return;
        }
        const next = json.messages ?? [];
        setCachedTranscript(id, next);
        if (!cancelled) setMessages(next);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [initialConversationId]);

  useEffect(() => {
    const container = messagesContainerRef.current;
    if (!container) return;
    // Scroll the transcript itself (scrollIntoView often scrolls the wrong parent on mobile).
    container.scrollTo({ top: container.scrollHeight, behavior: "smooth" });
  }, [messages, loading]);

  useEffect(() => {
    if (!selectedFile) {
      setComposerPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(selectedFile);
    setComposerPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [selectedFile]);

  const loadProfile = useCallback(async () => {
    const supabase = getBrowserSupabase();
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session) return;
    setProfileLoading(true);
    const res = await fetch("/api/profile", { headers: { Authorization: `Bearer ${session.access_token}` } });
    const data = (await res.json()) as ProfilePayload & { error?: string };
    setProfileLoading(false);
    if (!res.ok) {
      setProfileData(null);
      return;
    }
    setProfileData(data);
    setEditSkinType(data.profile?.skin_type ?? "combination");
    setEditSensitivity(data.profile?.sensitivity ?? "moderate");
    setEditGoals((data.profile?.goals ?? []).join(", "));
  }, []);

  const loadHistoryThread = useCallback(
    async (entry: HistoryEntry) => {
      const supabase = getBrowserSupabase();
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session) {
        onRequireLogin?.();
        return;
      }
      setSidebarOpen(false);
      setError(null);
      if (entry.kind === "conversation") {
        router.replace(`/chat?conversation=${encodeURIComponent(entry.entityId)}`, { scroll: false });
        return;
      }
      setLoading(true);
      try {
        const res = await fetch(`/api/analyses/${entry.entityId}`, {
          headers: { Authorization: `Bearer ${session.access_token}` },
        });
        const json = (await res.json()) as { analysis?: AnalysisRecord };
        if (json.analysis) setMessages(analysisRecordToChatMessages(json.analysis));
        else setError("Could not load this analysis.");
      } finally {
        setLoading(false);
      }
    },
    [onRequireLogin, router],
  );

  const startNewChat = useCallback(() => {
    setSidebarOpen(false);
    setError(null);
    router.replace("/chat", { scroll: false });
  }, [router]);

  const clearSelectedFile = () => {
    setSelectedFile(null);
    if (uploadRef.current) uploadRef.current.value = "";
  };

  const openProfileOrLogin = async () => {
    const supabase = getBrowserSupabase();
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session) {
      onRequireLogin?.();
      return;
    }
    setProfileOpen(true);
    void loadProfile();
  };

  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (!input.trim() && !selectedFile) return;

    const supabase = getBrowserSupabase();
    const {
      data: { session },
    } = await supabase.auth.getSession();

    if (!session) {
      setError(null);
      onRequireLogin?.();
      return;
    }

    const caption = input.trim();
    const displayLine =
      caption || (selectedFile ? "Skin photo for analysis." : "Analyze this uploaded skin image.");
    const userText = caption || (selectedFile ? "Skin photo for analysis." : "Analyze this uploaded skin image.");

    let outgoingImageSrc: string | undefined;
    let imageBase64: string | undefined;
    if (selectedFile) {
      try {
        outgoingImageSrc = await fileToJpegDataUrl(selectedFile);
        imageBase64 = jpegBase64FromDataUrl(outgoingImageSrc);
      } catch (prepErr) {
        setError(prepErr instanceof Error ? prepErr.message : "Could not prepare this image.");
        return;
      }
    }

    setMessages((prev) => [...prev, { role: "user", text: displayLine, imageSrc: outgoingImageSrc }]);
    setInput("");
    setLoading(true);
    setError(null);

    try {
      if (selectedFile && imageBase64) {
        const analyzeResponse = await fetch("/api/analyze-skin", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({
            imageBase64,
            ...(caption ? { userNotes: caption } : {}),
            ...(conversationId ? { conversationId } : {}),
          }),
        });
        const analyzePayload = (await analyzeResponse.json()) as {
          error?: string;
          assistantMarkdown?: string;
          conversationId?: string;
        };

        if (!analyzeResponse.ok || !analyzePayload.assistantMarkdown) {
          setMessages((prev) => prev.slice(0, -1));
          const raw =
            typeof analyzePayload.error === "string"
              ? analyzePayload.error
              : "Failed to analyze image. Please try another photo.";
          setError(
            /unsupported image/i.test(raw)
              ? "Couldn’t use that photo. Try again, or export it as JPEG/PNG."
              : raw,
          );
          return;
        }
        clearSelectedFile();
        if (analyzePayload.conversationId) {
          setConversationId(analyzePayload.conversationId);
          router.replace(`/chat?conversation=${encodeURIComponent(analyzePayload.conversationId)}`, { scroll: false });
        }
        setMessages((prev) => {
          const next = [...prev, { role: "assistant" as const, text: analyzePayload.assistantMarkdown! }];
          if (analyzePayload.conversationId) setCachedTranscript(analyzePayload.conversationId, next);
          return next;
        });
        await refreshHistory();
        return;
      }

      const response = await fetch("/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          message: userText,
          ...(conversationId ? { conversationId } : {}),
        }),
      });
      const payload = (await response.json()) as { reply?: string; conversationId?: string; error?: string };

      if (!response.ok || !payload.reply) {
        setMessages((prev) => prev.slice(0, -1));
        setError(payload.error ?? "Failed to get AI reply.");
        return;
      }

      if (payload.conversationId) {
        setConversationId(payload.conversationId);
        router.replace(`/chat?conversation=${encodeURIComponent(payload.conversationId)}`, { scroll: false });
      }

      setMessages((prev) => {
        const next = [...prev, { role: "assistant" as const, text: payload.reply ?? "" }];
        if (payload.conversationId) setCachedTranscript(payload.conversationId, next);
        return next;
      });
      await refreshHistory();
    } finally {
      setLoading(false);
    }
  };

  const onPickFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    if (file && !isLikelySupportedImage(file)) {
      setSelectedFile(null);
      if (uploadRef.current) uploadRef.current.value = "";
      setError("Please choose an image file (JPEG, PNG, HEIC, WebP, etc.).");
      return;
    }
    setError(null);
    setSelectedFile(file);
  };

  /** Must stay synchronous after tap — iOS Safari blocks file input if opened after `await`. */
  const openSnapPicker = () => {
    setError(null);
    if (!hasSession) {
      onRequireLogin?.();
      return;
    }
    uploadRef.current?.click();
  };

  const saveProfile = async () => {
    const supabase = getBrowserSupabase();
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session) return;
    setProfileSaving(true);
    const goals = editGoals
      .split(",")
      .map((g) => g.trim())
      .filter(Boolean);
    const res = await fetch("/api/profile", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({
        skinType: editSkinType,
        sensitivity: editSensitivity,
        goals,
      }),
    });
    setProfileSaving(false);
    if (res.ok) await loadProfile();
  };

  const logout = async () => {
    const supabase = getBrowserSupabase();
    await supabase.auth.signOut();
    setProfileOpen(false);
    setProfileData(null);
    setMessages([]);
    setHistoryItems([]);
    router.replace("/chat", { scroll: false });
  };

  return (
    <div className="relative flex h-[calc(100dvh-6.5rem)] w-full min-w-0 flex-col sm:h-[calc(100dvh-9rem)]">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 gap-y-3 pb-2 sm:flex-nowrap sm:gap-4 sm:pb-3">
        <BrandLogo className="min-w-0 shrink-0" />
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={() => startNewChat()}
            className="group rounded-full border border-white/70 bg-white/80 px-2.5 py-2 text-sm font-medium text-[#6f3f45] transition duration-200 ease-out hover:scale-[1.02] hover:border-[#e8b8c8] hover:bg-white hover:shadow-md active:scale-95 sm:px-3"
            title="Start a fresh conversation"
          >
            <span className="inline-flex items-center gap-1.5">
              <MessageSquarePlus size={17} className="shrink-0 transition duration-200 group-hover:scale-110" />
              <span className="hidden sm:inline">New chat</span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => void openProfileOrLogin()}
            className="group rounded-full border border-white/70 bg-white/80 p-2 text-[#6f3f45] transition duration-200 ease-out hover:scale-110 hover:border-[#e8b8c8] hover:bg-white hover:shadow-md active:scale-95"
          >
            <UserRound size={18} className="transition duration-200 group-hover:scale-110" />
          </button>
        </div>
      </header>

      {!chatStarted && (
        <div className="mx-auto mb-3 w-full max-w-3xl shrink-0 px-1 text-center sm:mb-4 sm:px-0">
          <h1 className="section-title px-1 text-3xl leading-tight text-[#5d3439] sm:text-4xl md:text-5xl">
            {welcomeFirstName ? `Hi ${welcomeFirstName}, welcome back` : "Hi, welcome back"}
          </h1>
          <p className="mx-auto mt-3 max-w-xl px-1 text-sm leading-relaxed text-[#6c4b51] sm:text-base">
            Ask anything about your skin routine, concerns, and next steps. Tap Snap skin to add a photo for analysis.
          </p>
          <div className="relative mt-6 grid grid-cols-1 gap-3 sm:mt-8 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
            {suggestedQuestions.map((question, i) => (
              <button
                type="button"
                key={`${question}-${i}`}
                onClick={() => setInput(question)}
                className="rounded-2xl border border-white/70 bg-white/75 p-3 text-left text-sm text-[#5f3e44] shadow-md transition duration-300 ease-out hover:-translate-y-1 hover:border-[#e8b0c4] hover:bg-white/90 hover:shadow-lg active:scale-[0.99] sm:rounded-3xl sm:p-4 sm:text-[15px]"
              >
                {question}
              </button>
            ))}
          </div>
          <p className="mt-3 text-xs text-[#8a6f73] sm:text-sm">Fresh AI suggestions load when you open or reload this page.</p>
        </div>
      )}

      {!chatStarted && (
        <div className="mb-2 w-full shrink-0 rounded-xl border border-[#e8c4d0]/60 bg-white/70 px-4 py-3 text-left text-sm leading-relaxed text-[#7f5b62] shadow-sm sm:py-3.5 sm:text-[15px]">
          <span className="font-semibold text-[#6f3f45]">Tip:</span>{" "}
          ask a question or upload an image to begin analysis.
        </div>
      )}

      <div
        ref={messagesContainerRef}
        className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain rounded-2xl border border-white/70 bg-white/62 px-2 py-3 [scrollbar-gutter:stable] [scrollbar-width:thin] sm:px-3 sm:scrollbar-hide"
      >
        {messages.map((message, index) => (
          <article
            key={`${message.role}-${index}`}
            className={`mb-3 rounded-2xl px-3 py-3 sm:px-4 ${
              message.role === "user"
                ? "ml-auto max-w-[min(94%,20rem)] bg-[#6f3f45] text-white sm:max-w-[min(88%,22rem)]"
                : "w-full max-w-[min(100%,42rem)] border border-white/70 bg-white/95 text-[#5d3c42] sm:max-w-[92%]"
            }`}
          >
            {message.role === "user" ? (
              <div className="min-w-0 space-y-2">
                {message.imageSrc ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={message.imageSrc}
                    alt="Your skin photo"
                    loading="lazy"
                    decoding="async"
                    className="max-h-60 w-full max-w-[min(100%,260px)] rounded-xl object-cover object-center shadow-md ring-1 ring-white/25"
                  />
                ) : message.analysisId ? (
                  <LazyAnalysisImage analysisId={message.analysisId} />
                ) : null}
                <p className="whitespace-pre-wrap break-words text-sm [overflow-wrap:anywhere]">{message.text}</p>
              </div>
            ) : (
              <div className="flex min-w-0 gap-2">
                <Flower2 className="mt-0.5 h-4 w-4 shrink-0 text-[#d88ca9]" aria-hidden />
                <div className="min-w-0 flex-1">
                  <MarkdownMessage content={message.text} />
                </div>
              </div>
            )}
          </article>
        ))}
        {loading && (
          <div className="mb-3">
            <ChatTypingIndicator />
          </div>
        )}
        <div ref={bottomRef} className="h-3 shrink-0" aria-hidden />
      </div>

      <div className="relative z-10 mt-2 flex min-w-0 shrink-0 touch-manipulation flex-col gap-2 sm:mt-3 sm:flex-row sm:items-end sm:gap-3">
        <button
          type="button"
          onClick={() => {
            setSidebarOpen(true);
            void refreshHistory();
          }}
          className="group/toggle mb-0 flex h-11 w-11 shrink-0 items-center justify-center self-start rounded-full border border-white/70 bg-white/90 text-[#6f3f45] shadow-md transition duration-300 ease-out hover:scale-105 hover:border-[#e8c4d0] hover:bg-white hover:shadow-lg active:scale-95 sm:mb-[5px]"
          title="Conversation history"
        >
          <HistoryIcon className="transition duration-300 ease-out group-hover/toggle:text-[#5d343a]" size={18} />
        </button>

        <div className="flex min-w-0 w-full flex-1 sm:justify-end">
          <form
            onSubmit={send}
            className="flex w-full min-w-0 max-w-full flex-col gap-2 rounded-2xl border border-white/70 bg-white/88 p-2 transition duration-300 ease-out hover:border-[#e8c4d0] hover:bg-white/95 hover:shadow-md sm:max-w-[min(100%,28rem)] md:max-w-[50%]"
          >
            {selectedFile && composerPreviewUrl ? (
              <div className="flex items-center gap-2 px-0.5 pt-0.5">
                <img
                  src={composerPreviewUrl}
                  alt=""
                  className="h-11 w-11 shrink-0 rounded-lg object-cover ring-1 ring-[#e8c4d0]"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs text-[#7a5158]">{selectedFile.name}</p>
                  <button
                    type="button"
                    onClick={() => clearSelectedFile()}
                    className="mt-0.5 text-xs font-medium text-[#9b5d62] underline-offset-2 hover:underline"
                  >
                    Remove photo
                  </button>
                </div>
              </div>
            ) : null}
            {selectedFile ? (
              <textarea
                value={input}
                onChange={(event) => setInput(event.target.value)}
                placeholder="Describe what you want analyzed (optional)…"
                rows={2}
                className="min-h-[2.75rem] w-full resize-none rounded-xl border border-white/60 bg-white px-3 py-2.5 text-sm text-[#5d4146] outline-none transition duration-200 hover:border-[#e8b8c8] focus:ring-2 focus:ring-[#d88ca9]"
              />
            ) : (
              <input
                value={input}
                onChange={(event) => setInput(event.target.value)}
                placeholder="Ask Skin Aware AI anything…"
                className="w-full rounded-xl border border-white/60 bg-white px-3 py-2.5 text-sm outline-none transition duration-200 hover:border-[#e8b8c8] focus:ring-2 focus:ring-[#d88ca9]"
              />
            )}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={openSnapPicker}
                className="group/snap inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-2 rounded-xl border border-[#efc6d5] bg-[#fff0f5] px-3 py-2 text-sm font-medium text-[#6f3f45] transition duration-200 ease-out hover:scale-[1.02] hover:border-[#e8a8be] hover:bg-[#ffe4ef] hover:shadow-md active:scale-95"
                title="Snap or upload a skin photo"
              >
                <Camera size={17} className="shrink-0 transition duration-200 group-hover/snap:scale-110 group-hover/snap:-rotate-6" aria-hidden />
                <span>Snap skin</span>
              </button>
              <button
                type="submit"
                disabled={loading}
                className="group/send ml-auto min-h-[44px] shrink-0 rounded-xl bg-[#d88ca9] px-4 py-2 text-sm font-semibold text-white shadow-md transition duration-200 ease-out hover:scale-[1.02] hover:bg-[#c97a9a] hover:shadow-lg active:scale-95 disabled:opacity-50 disabled:hover:scale-100"
              >
                <span className="inline-flex items-center gap-1">
                  Send{" "}
                  <SendHorizontal size={14} className="transition duration-200 group-hover/send:translate-x-0.5 group-hover/send:-translate-y-0.5" />
                </span>
              </button>
            </div>
            <input
              ref={uploadRef}
              type="file"
              accept="image/*,.heic,.heif,image/heic,image/heif"
              className="sr-only"
              aria-hidden
              tabIndex={-1}
              onChange={onPickFile}
            />
          </form>
        </div>
      </div>

      {sidebarOpen && (
        <button
          type="button"
          className="fixed inset-0 z-40 bg-[#2f1f23]/25 backdrop-blur-[2px]"
          aria-label="Close history"
          onClick={() => setSidebarOpen(false)}
        />
      )}
      <aside
        className={`fixed left-0 top-0 z-50 flex h-full w-[min(100vw,19rem)] flex-col border-r border-white/70 bg-[#fffaf8]/98 p-4 shadow-2xl backdrop-blur-xl transition-transform duration-300 ease-out ${
          sidebarOpen ? "translate-x-0" : "-translate-x-full pointer-events-none"
        }`}
      >
        <div className="mb-3 flex items-center justify-between">
          <h3 className="section-title flex items-center gap-2 text-xl text-[#5f343a]">
            <MessageCircle size={18} className="text-[#d88ca9]" />
            History
          </h3>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="rounded-full p-2 text-[#6f3f45] hover:bg-[#fff0f4]"
            aria-label="Close"
          >
            <X size={18} />
          </button>
        </div>
        <p className="text-xs text-[#8a656b]">Tap an item to load it into the chat and keep messaging.</p>
        <div className="mt-3 flex-1 space-y-2 overflow-y-auto text-sm text-[#6c4a50]">
          {historyItems.length === 0 && <p>No history yet — send a message or analyze a photo.</p>}
          {historyItems.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => void loadHistoryThread(item)}
              className="w-full rounded-xl bg-[#fff4f8] px-3 py-2.5 text-left transition duration-200 hover:-translate-y-0.5 hover:bg-white hover:shadow-md"
            >
              <p className="font-medium text-[#5d3c42]">{item.label}</p>
              <p className="mt-0.5 text-xs text-[#8a656b]">{item.sub}</p>
            </button>
          ))}
        </div>
      </aside>

      {error && <p className="mt-2 shrink-0 text-center text-sm text-red-600">{error}</p>}

      {profileOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-[#2f1f23]/45 px-4 backdrop-blur-sm">
          <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-3xl border border-[#f0ccd8] bg-gradient-to-b from-[#fff8fb] to-[#ffeef5] p-6 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="section-title flex items-center gap-2 text-2xl text-[#6f3f45]">
                <Sparkles className="h-6 w-6 text-[#d88ca9]" />
                Your profile
              </h3>
              <button type="button" onClick={() => setProfileOpen(false)} className="rounded-full p-2 text-[#6f3f45] transition hover:bg-[#fff0f4]">
                <X size={20} />
              </button>
            </div>
            {profileLoading ? (
              <p className="text-sm text-[#6a4a50]">Loading…</p>
            ) : !profileData ? (
              <p className="text-sm text-[#6a4a50]">Could not load your profile. Close and try again.</p>
            ) : (
              <div className="space-y-4">
                <div className="rounded-2xl border border-white/80 bg-white/80 p-3 text-sm">
                  <p className="text-xs font-medium uppercase tracking-wide text-[#9b5d62]">Email</p>
                  <p className="mt-1 break-all text-[#5d3c42]">{profileData.email}</p>
                  {profileData.fullName && (
                    <>
                      <p className="mt-2 text-xs font-medium uppercase tracking-wide text-[#9b5d62]">Name</p>
                      <p className="mt-1 text-[#5d3c42]">{profileData.fullName}</p>
                    </>
                  )}
                </div>
                <CustomSelect
                  label="Skin type"
                  value={editSkinType}
                  onChange={setEditSkinType}
                  options={[
                    { value: "dry", label: "Dry" },
                    { value: "oily", label: "Oily" },
                    { value: "combination", label: "Combination" },
                    { value: "normal", label: "Normal" },
                  ]}
                />
                <CustomSelect
                  label="Sensitivity"
                  value={editSensitivity}
                  onChange={setEditSensitivity}
                  options={[
                    { value: "low", label: "Low sensitivity" },
                    { value: "moderate", label: "Moderate sensitivity" },
                    { value: "high", label: "High sensitivity" },
                  ]}
                />
                <div>
                  <p className="mb-1.5 text-xs font-medium text-[#7a5158]">Skin goals (comma separated)</p>
                  <input
                    value={editGoals}
                    onChange={(e) => setEditGoals(e.target.value)}
                    className="w-full rounded-xl border border-[#f1c5d3] bg-white px-4 py-3 text-[#5d4146] outline-none focus:ring-2 focus:ring-[#d88ca9]"
                    placeholder="e.g. reduce redness, even tone"
                  />
                </div>
                <button
                  type="button"
                  disabled={profileSaving}
                  onClick={() => void saveProfile()}
                  className="w-full rounded-xl bg-[#6f3f45] py-3 text-sm font-semibold text-white shadow-md transition hover:bg-[#5d343a] disabled:opacity-60"
                >
                  {profileSaving ? "Saving…" : "Save changes"}
                </button>
                <button
                  type="button"
                  onClick={() => void logout()}
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#e8b8c8] bg-white/90 py-3 text-sm font-medium text-[#6f3f45] transition hover:bg-[#fff0f5]"
                >
                  <LogOut size={18} />
                  Log out
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
