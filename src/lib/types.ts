export type ConditionConfidence = {
  /** Free-text label grounded in what is visible in the photo. */
  condition: string;
  confidence: number;
  severity: "low" | "moderate" | "high";
  notes: string;
};

export type RecommendationSet = {
  morning: string[];
  evening: string[];
  caution: string[];
};

export type SkinAnalysisResult = {
  isSkin: boolean;
  bodyArea: string;
  summary: string;
  conditions: ConditionConfidence[];
  recommendations: RecommendationSet;
};

export type AnalysisPayload = {
  profileContext?: {
    skinType?: string;
    sensitivity?: string;
    goals?: string[];
  };
  imageBase64?: string;
  imageUrl?: string;
};
