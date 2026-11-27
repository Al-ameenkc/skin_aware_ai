import type { RecommendationSet, SkinAnalysisResult } from "@/lib/types";

/** Soft profile hints only — never invent a full routine. */
export function applyProfileHintsToCaution(
  recommendations: RecommendationSet,
  profile?: { skinType?: string; sensitivity?: string; goals?: string[] },
): RecommendationSet {
  if (!recommendations.morning.length && !recommendations.evening.length) {
    return recommendations;
  }

  const caution = [...recommendations.caution];

  if (profile?.skinType?.toLowerCase().includes("combination")) {
    caution.push("Use lighter products on oilier zones and richer ones on drier zones.");
  }
  if (profile?.sensitivity?.toLowerCase().includes("high")) {
    caution.push("Keep active ingredients low-strength and increase slowly.");
  }

  return {
    morning: recommendations.morning,
    evening: recommendations.evening,
    caution: [...new Set(caution)],
  };
}

export function emptyRecommendations(): RecommendationSet {
  return { morning: [], evening: [], caution: [] };
}

/** Prefer model recommendations; strip routines when the image is not skin. */
export function finalizeRecommendations(
  analysis: Pick<SkinAnalysisResult, "isSkin" | "recommendations">,
  profile?: { skinType?: string; sensitivity?: string; goals?: string[] },
): RecommendationSet {
  if (!analysis.isSkin) return emptyRecommendations();
  return applyProfileHintsToCaution(analysis.recommendations, profile);
}
