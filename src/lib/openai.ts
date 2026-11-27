import OpenAI from "openai";
import type { ConditionConfidence, RecommendationSet } from "@/lib/types";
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
  summary: string,
  conditions: ConditionConfidence[],
  recommendations?: RecommendationSet,
): string {
  const lines = [
    "🌸 **Skin check overview**",
    "",
    summary,
    "",
    "**Detected concerns:**",
    "",
    ...conditions.map(
      (c) =>
        `- **${c.condition}** (${Math.round(c.confidence * 100)}%, ${c.severity}) — ${c.notes}`,
    ),
    "",
  ];

  if (recommendations?.morning.length) {
    lines.push("**Morning**");
    lines.push(...recommendations.morning.map((step) => `- ${step}`));
    lines.push("");
  }
  if (recommendations?.evening.length) {
    lines.push("**Evening**");
    lines.push(...recommendations.evening.map((step) => `- ${step}`));
    lines.push("");
  }
  if (recommendations?.caution.length) {
    lines.push("> **Note:**");
    lines.push(...recommendations.caution.map((note) => `> ${note}`));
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
}) {
  const client = getOpenAiClient();
  const imageUrl = resolveVisionImageUrl(input);
  const notes = input.userNotes?.trim();
  const visionPrompt = notes
    ? `Analyze this skin photo for visible concerns. The user added this context—take it into account: ${notes}`
    : "Analyze this skin photo for visible concerns.";

  const completion = await client.chat.completions.create({
    model: "gpt-4o-mini",
    response_format: { type: "json_object" },
    messages: [
      {
        role: "system",
        content: `You are a skincare image assistant. Reply with ONLY valid JSON (no markdown fence) matching this shape:
{"conditions":[{"condition":"acne"|"dryness"|"hyperpigmentation"|"sensitivity"|"oiliness","confidence":number 0-1,"severity":"low"|"moderate"|"high","notes":"string at least 5 chars"}],"summary":"string at least 20 chars"}
Include 1-5 conditions you can justify from the image. Never claim a medical diagnosis.`,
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
    max_tokens: 800,
  });

  const rawText = completion.choices[0]?.message?.content;
  if (!rawText) throw new Error("Empty model response for skin analysis");

  const parsed = parseJsonFromModelText(rawText);
  return skinResponseSchema.parse(parsed) as {
    conditions: ConditionConfidence[];
    summary: string;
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
