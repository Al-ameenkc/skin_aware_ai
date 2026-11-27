"use client";

import { useEffect, useState } from "react";
import { getCachedImage, setCachedImage } from "@/lib/chat-cache";
import { getBrowserSupabase } from "@/lib/supabase";

type LazyAnalysisImageProps = {
  analysisId: string;
  className?: string;
};

export function LazyAnalysisImage({ analysisId, className }: LazyAnalysisImageProps) {
  const [src, setSrc] = useState<string | null>(() => getCachedImage(analysisId));
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const cached = getCachedImage(analysisId);
    if (cached) {
      setSrc(cached);
      return;
    }

    void (async () => {
      const supabase = getBrowserSupabase();
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session || cancelled) return;

      try {
        const res = await fetch(`/api/analyses/${encodeURIComponent(analysisId)}/image`, {
          headers: { Authorization: `Bearer ${session.access_token}` },
        });
        const json = (await res.json()) as { imageSrc?: string | null };
        if (cancelled) return;
        if (!res.ok || !json.imageSrc) {
          setFailed(true);
          return;
        }
        setCachedImage(analysisId, json.imageSrc);
        setSrc(json.imageSrc);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [analysisId]);

  if (failed) return null;

  if (!src) {
    return (
      <div
        className={`animate-pulse rounded-xl bg-[#f3d6e0]/70 ${className ?? "h-36 w-full max-w-[min(100%,260px)]"}`}
        aria-hidden
      />
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt="Your skin photo"
      loading="lazy"
      decoding="async"
      className={
        className ??
        "max-h-60 w-full max-w-[min(100%,260px)] rounded-xl object-cover object-center shadow-md ring-1 ring-white/25"
      }
    />
  );
}
