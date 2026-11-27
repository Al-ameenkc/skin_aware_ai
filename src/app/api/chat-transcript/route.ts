import { NextRequest, NextResponse } from "next/server";
import { getAccessToken, requireUser } from "@/lib/auth";
import { getSupabaseForUser } from "@/lib/supabase";

export async function GET(request: NextRequest) {
  const token = getAccessToken(request);
  const user = await requireUser(request);
  if (!user || !token) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const conversationId = request.nextUrl.searchParams.get("conversationId");
  if (!conversationId) {
    return NextResponse.json({ error: "conversationId query parameter is required" }, { status: 400 });
  }

  const supabase = getSupabaseForUser(token);

  const { data: conv, error: convErr } = await supabase
    .from("conversations")
    .select("id")
    .eq("id", conversationId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (convErr || !conv) return NextResponse.json({ error: "Conversation not found" }, { status: 404 });

  // Text only — do not join analyses.image_url (often multi-MB base64).
  const { data, error } = await supabase
    .from("chat_messages")
    .select("message, response, created_at, analysis_id")
    .eq("conversation_id", conversationId)
    .eq("user_id", user.id)
    .order("created_at", { ascending: true })
    .limit(200);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  type Row = {
    message: string;
    response: string;
    analysis_id: string | null;
  };

  type Msg = { role: "user" | "assistant"; text: string; analysisId?: string };
  const messages: Msg[] = [];
  for (const row of (data ?? []) as Row[]) {
    messages.push({
      role: "user",
      text: row.message,
      ...(row.analysis_id ? { analysisId: row.analysis_id } : {}),
    });
    messages.push({ role: "assistant", text: row.response });
  }

  return NextResponse.json(
    { messages, conversationId },
    {
      headers: {
        "Cache-Control": "private, max-age=60, stale-while-revalidate=300",
      },
    },
  );
}
