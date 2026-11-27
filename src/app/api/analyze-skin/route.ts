import { NextRequest, NextResponse } from "next/server";
import { analyzeSkinImage, formatSkinAnalysisMarkdown } from "@/lib/openai";
import { finalizeRecommendations } from "@/lib/recommendation-engine";
import { getAccessToken, requireUser } from "@/lib/auth";
import { conversationTitleFromMessage } from "@/lib/conversation-title";
import { getSupabaseForUser } from "@/lib/supabase";
import { analyzeSchema } from "@/lib/validators";

function mimeFromBase64Prefix(base64: string): string {
  try {
    const head = Buffer.from(base64.slice(0, 64), "base64");
    if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "image/jpeg";
    if (head.length >= 8 && head[0] === 0x89 && head[1] === 0x50) return "image/png";
    if (head.length >= 6 && head[0] === 0x47 && head[1] === 0x49) return "image/gif";
    if (head.length >= 12 && head[0] === 0x52 && head[8] === 0x57) return "image/webp";
  } catch {
    /* ignore */
  }
  return "image/jpeg";
}

function persistedAnalysisImageUrl(payload: {
  imageBase64?: string;
  imageUrl?: string;
}): string {
  if (payload.imageUrl) return payload.imageUrl;
  if (payload.imageBase64?.startsWith("data:image/")) return payload.imageBase64;
  if (payload.imageBase64) {
    return `data:${mimeFromBase64Prefix(payload.imageBase64)};base64,${payload.imageBase64}`;
  }
  return "uploaded-via-base64";
}

export async function POST(request: NextRequest) {
  try {
    const token = getAccessToken(request);
    const user = await requireUser(request);
    if (!user || !token) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const body = await request.json();
    const payload = analyzeSchema.parse(body);
    const result = await analyzeSkinImage({
      imageBase64: payload.imageBase64,
      imageUrl: payload.imageUrl,
      userNotes: payload.userNotes,
    });
    const recommendations = finalizeRecommendations(result, payload.profileContext);
    const supabase = getSupabaseForUser(token);

    const imageUrlForRow = persistedAnalysisImageUrl(payload);
    const summaryForStore = result.isSkin
      ? `${result.summary}${result.bodyArea ? ` (area: ${result.bodyArea})` : ""}`
      : result.summary;

    const { data: analysis, error: analysisError } = await supabase
      .from("analyses")
      .insert({
        user_id: user.id,
        image_url: imageUrlForRow,
        detected_conditions: result.conditions,
        confidence: result.conditions.reduce<Record<string, number>>((acc, item) => {
          acc[item.condition] = item.confidence;
          return acc;
        }, {}),
        raw_model_output: summaryForStore,
      })
      .select("id")
      .single();

    if (analysisError) {
      return NextResponse.json({ error: analysisError.message }, { status: 500 });
    }

    const { error: recommendationError } = await supabase.from("recommendations").insert({
      analysis_id: analysis.id,
      morning_routine: recommendations.morning,
      evening_routine: recommendations.evening,
      caution_notes: recommendations.caution,
    });

    if (recommendationError) {
      return NextResponse.json({ error: recommendationError.message }, { status: 500 });
    }

    const assistantMarkdown = formatSkinAnalysisMarkdown(result, recommendations);

    const userLine = payload.userNotes?.trim() || "Skin photo for analysis.";

    let conversationId = payload.conversationId ?? null;

    if (conversationId) {
      const { data: existingConv } = await supabase
        .from("conversations")
        .select("id")
        .eq("id", conversationId)
        .eq("user_id", user.id)
        .maybeSingle();
      if (!existingConv) {
        return NextResponse.json({ error: "Invalid conversation" }, { status: 403 });
      }
    } else {
      const title = conversationTitleFromMessage(userLine);
      const { data: insertedConv, error: convInsertErr } = await supabase
        .from("conversations")
        .insert({ user_id: user.id, title })
        .select("id")
        .single();

      if (convInsertErr || !insertedConv) {
        return NextResponse.json({ error: convInsertErr?.message ?? "Could not start conversation" }, { status: 500 });
      }
      conversationId = insertedConv.id;
    }

    const { error: msgErr } = await supabase.from("chat_messages").insert({
      user_id: user.id,
      conversation_id: conversationId,
      analysis_id: analysis.id,
      message: userLine,
      response: assistantMarkdown,
    });

    if (msgErr) {
      return NextResponse.json({ error: msgErr.message }, { status: 500 });
    }

    await supabase.from("conversations").update({ updated_at: new Date().toISOString() }).eq("id", conversationId);

    return NextResponse.json({
      analysisId: analysis.id,
      conversationId,
      isSkin: result.isSkin,
      bodyArea: result.bodyArea,
      conditions: result.conditions,
      confidence: result.conditions.reduce<Record<string, number>>((acc, item) => {
        acc[item.condition] = item.confidence;
        return acc;
      }, {}),
      recommendations,
      assistantMarkdown,
      disclaimer:
        "This is an AI-supported skincare guide and not a medical diagnosis. Please consult a dermatologist for persistent concerns.",
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unexpected error";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
