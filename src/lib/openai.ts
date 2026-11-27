import OpenAI from "openai";
import type { RecommendationSet, SkinAnalysisResult } from "@/lib/types";
import { skinResponseSchema } from "@/lib/validators";

function getOpenAiClient() {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error("OPENAI_API_KEY is missing. Set it in your environment before using AI routes.");
  }
  return new OpenAI({ apiKey });
}

function parseJsonFromModelText(raw: string): unknown {
  const trimmed = raw.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (fence?.[1]) {
      try {
        return JSON.parse(fence[1].trim());
      } catch {
        /* fall through */
      }
    }
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(trimmed.slice(start, end + 1));
    }
    throw new Error("Model did not return valid JSON");
  }
}

export function formatSkinAnalysisMarkdown(
  analysis: Pick<SkinAnalysisResult, "isSkin" | "bodyArea" | "summary" | "conditions" | "recommendations">,
  recommendations?: RecommendationSet,
): string {
  const rec = recommendations ?? analysis.recommendations;
  const lines = ["🌸 **Skin check overview**", ""];

  if (analysis.bodyArea) {
    lines.push(`**Area in photo:** ${analysis.bodyArea}`);
    lines.push("");
  }

  lines.push(analysis.summary);
  lines.push("");

  if (!analysis.isSkin) {
    lines.push(
      "I don’t see clear human skin to assess here, so I’m not inventing concerns or a skincare routine.",
    );
    lines.push("");
    lines.push("> **Remember:** This is guidance only, not a medical diagnosis.");
    return lines.join("\n");
  }

  if (analysis.conditions.length) {
    lines.push("**What I can see:**");
    lines.push("");
    for (const c of analysis.conditions) {
      lines.push(
        `- **${c.condition}** (${Math.round(c.confidence * 100)}%, ${c.severity}) — ${c.notes}`,
      );
    }
    lines.push("");
  } else {
    lines.push("**What I can see:** No clear skin concerns stand out from this photo.");
    lines.push("");
  }

  if (rec.morning.length) {
    lines.push("**Morning**");
    lines.push(...rec.morning.map((step) => `- ${step}`));
    lines.push("");
  }
  if (rec.evening.length) {
    lines.push("**Evening**");
    lines.push(...rec.evening.map((step) => `- ${step}`));
    lines.push("");
  }
  if (rec.caution.length) {
    lines.push("> **Note:**");
    lines.push(...rec.caution.map((note) => `> ${note}`));
    lines.push("");
  }

  lines.push("> **Remember:** This is guidance only, not a medical diagnosis.");
  return lines.join("\n");
}

function mimeFromBase64Prefix(base64: string): "image/jpeg" | "image/png" | "image/gif" | "image/webp" | null {
  try {
    const head = Buffer.from(base64.slice(0, 64), "base64");
    if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "image/jpeg";
    if (head.length >= 8 && head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) {
      return "image/png";
    }
    if (head.length >= 6 && head[0] === 0x47 && head[1] === 0x49 && head[2] === 0x46) return "image/gif";
    if (
      head.length >= 12 &&
      head[0] === 0x52 &&
      head[1] === 0x49 &&
      head[2] === 0x46 &&
      head[3] === 0x46 &&
      head[8] === 0x57 &&
      head[9] === 0x45 &&
      head[10] === 0x42 &&
      head[11] === 0x50
    ) {
      return "image/webp";
    }
  } catch {
    /* ignore */
  }
  return null;
}

function resolveVisionImageUrl(input: { imageBase64?: string; imageUrl?: string }): string {
  if (input.imageUrl) return input.imageUrl;
  const raw = input.imageBase64?.trim();
  if (!raw) throw new Error("Provide imageBase64 or imageUrl");
  if (raw.startsWith("data:image/")) return raw;

  const mime = mimeFromBase64Prefix(raw) ?? "image/jpeg";
  return `data:${mime};base64,${raw}`;
}

export async function analyzeSkinImage(input: {
  imageBase64?: string;
  imageUrl?: string;
  userNotes?: string;
}): Promise<SkinAnalysisResult> {
  const client = getOpenAiClient();
  const imageUrl = resolveVisionImageUrl(input);
  const notes = input.userNotes?.trim();
  const visionPrompt = notes
    ? `Describe only what is actually visible in this photo (any body area is fine: face, hand, arm, leg, back, ear, scalp, etc.). User note: ${notes}`
    : "Describe only what is actually visible in this photo. The subject may be any body area (face, hand, arm, leg, back, ear, scalp, torso, etc.).";

  const completion = await client.chat.completions.create({
    model: "gpt-4o-mini",
    response_format: { type: "json_object" },
    messages: [
      {
        role: "system",
        content: `You are an honest skin-photo observer for a wellness app—not a doctor.

Reply with ONLY valid JSON matching:
{"is_skin":boolean,"body_area":string,"summary":string at least 20 chars,"conditions":[{"condition":string,"confidence":number 0-1,"severity":"low"|"moderate"|"high","notes":string at least 5 chars}],"recommendations":{"morning":string[],"evening":string[],"caution":string[]}}

Rules:
- Be genuine. Only report what you can see. Never invent acne, oiliness, dryness, or other concerns without clear visual evidence.
- Photos may show face, hands, arms, legs, back, ears, scalp, neck, chest, or other skin—identify body_area as best you can (e.g. "left hand", "cheek", "shin", "unknown skin area").
- If the image is not human skin, is too blurry/dark, or you cannot assess skin: set is_skin=false, conditions=[], recommendations morning/evening/caution all [], and explain honestly in summary what you see instead.
- conditions may be empty when skin looks clear or nothing specific is visible. Use plain labels grounded in the photo (e.g. "redness", "dry patches", "bumps", "uneven tone")—not forced categories.
- recommendations.morning / evening: ONLY when is_skin=true AND there are real visible concerns that gentle skincare guidance would help. Tailor steps to the body area. If no routine is warranted, use [].
- Never claim a medical diagnosis. Prefer uncertainty over fabrication.`,
      },
      {
        role: "user",
        content: [
          { type: "text", text: visionPrompt },
          {
            type: "image_url",
            image_url: { url: imageUrl, detail: "auto" },
          },
        ],
      },
    ],
    max_tokens: 1600,
  });

  const rawText = completion.choices[0]?.message?.content;
  if (!rawText) throw new Error("Empty model response for skin analysis");

  const parsed = skinResponseSchema.parse(parseJsonFromModelText(rawText));
  const recommendations: RecommendationSet = parsed.is_skin
    ? {
        morning: parsed.recommendations.morning,
        evening: parsed.recommendations.evening,
        caution: parsed.recommendations.caution,
      }
    : { morning: [], evening: [], caution: [] };

  return {
    isSkin: parsed.is_skin,
    bodyArea: parsed.body_area,
    summary: parsed.summary,
    conditions: parsed.is_skin ? parsed.conditions : [],
    recommendations,
  };
}

export async function getSkincareChatReply(
  message: string,
  context: string,
  profileHint: string,
) {
  const client = getOpenAiClient();
  const completion = await client.chat.completions.create({
    model: "gpt-4o-mini",
    messages: [
      {
        role: "system",
        content: `You are Skin Aware AI, a warm skincare guide. ${profileHint}

Be honest and grounded. Do not invent skin concerns, diagnoses, or routines that are not supported by the user’s message or analysis context. If something is unclear or not skin-related, say so.

Always answer in **GitHub-flavored Markdown**:
- Start the first line with a single 🌸 when giving a friendly tip or overview.
- Use **bold** for important takeaway words (product types, key ingredients, warnings).
- Use *italics* for gentle emphasis or softer notes (renders in a rose tone).
- Use bullet lists (-) for steps or options; use numbered lists for routines in order.
- Use > blockquotes for safety / “patch test” / “see a dermatologist” notes.
- Keep paragraphs short and readable.

Context from the user’s latest analysis or chat (may be empty): ${context}`,
      },
      {
        role: "user",
        content: message,
      },
    ],
    // Long routines + markdown often exceeded 1200 and stopped mid-sentence.
    max_tokens: 4096,
  });

  const choice = completion.choices[0];
  const text = choice?.message?.content;
  if (!text) throw new Error("Empty chat response");
  if (choice.finish_reason === "length") {
    return `${text.trim()}\n\n> *(Reply was still long—ask me to continue if you need the rest.)*`;
  }
  return text.trim();
}
