import { NextRequest, NextResponse } from "next/server";
import { getAccessToken, requireUser } from "@/lib/auth";
import { getSupabaseForUser } from "@/lib/supabase";

type Params = {
  params: Promise<{ id: string }>;
};

function imageSrcFromAnalysis(url: string | null | undefined): string | null {
  if (!url || url === "uploaded-via-base64") return null;
  if (url.startsWith("data:") || url.startsWith("http://") || url.startsWith("https://")) return url;
  return null;
}

/** Lazy image fetch — kept separate so transcript text can load without huge base64 payloads. */
export async function GET(request: NextRequest, { params }: Params) {
  const token = getAccessToken(request);
  const user = await requireUser(request);
  if (!user || !token) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const supabase = getSupabaseForUser(token);
  const { data, error } = await supabase
    .from("analyses")
    .select("image_url")
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (error || !data) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const imageSrc = imageSrcFromAnalysis(data.image_url);
  if (!imageSrc) return NextResponse.json({ imageSrc: null }, { status: 200 });

  return NextResponse.json(
    { imageSrc },
    {
      headers: {
        "Cache-Control": "private, max-age=3600, stale-while-revalidate=86400",
      },
    },
  );
}
