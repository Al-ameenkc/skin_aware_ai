"use client";

import { Suspense, useCallback, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AiChatPanel } from "@/components/chat/ai-chat-panel";
import { BackToHomeButton } from "@/components/back-to-home-button";
import { LoginModal } from "@/components/auth/login-modal";

function ChatPageInner() {
  const searchParams = useSearchParams();
  const conversation = searchParams.get("conversation");

  const [showLogin, setShowLogin] = useState(false);
  const [sessionVersion, setSessionVersion] = useState(0);

  const handleLoggedIn = useCallback(() => {
    setSessionVersion((v) => v + 1);
  }, []);

  return (
    <>
      <AiChatPanel key={sessionVersion} initialConversationId={conversation} onRequireLogin={() => setShowLogin(true)} />
      <LoginModal open={showLogin} onClose={() => setShowLogin(false)} onLoggedIn={handleLoggedIn} />
    </>
  );
}

export default function ChatPage() {
  return (
    <main className="mx-auto flex w-full min-w-0 max-w-7xl flex-1 flex-col px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 sm:px-6 sm:pb-8 sm:pt-6">
      <BackToHomeButton className="mb-2 shrink-0 sm:mb-4" />
      <Suspense fallback={<p className="text-sm text-[#6a4a50]">Loading chat…</p>}>
        <div className="flex min-h-0 flex-1 flex-col">
          <ChatPageInner />
        </div>
      </Suspense>
    </main>
  );
}
