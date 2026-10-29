"use client";

export type ContentFormat = "post" | "carousel" | "reel" | "story";

export type CommercialObjective =
  | "lead_generation"
  | "brand_authority"
  | "product_launch"
  | "technical_education"
  | "direct_response";

export type TargetAudience =
  | "founders_ceos"
  | "ctos_engineers"
  | "operations_directors"
  | "agency_owners";

export type ContentComplexity = "simple" | "moderate" | "complex";
export type CommunicationTone = "technical" | "visionary" | "direct" | "premium";

export type PostFamilyId =
  | "P01_editorial_impact"
  | "P02_digital_sculpture"
  | "P03_interface_showcase"
  | "P04_data_visualization"
  | "P05_minimal_statement"
  | "P06_conceptual_illustration"
  | "P07_product_spotlight"
  | "P08_split_composition";

export type CarouselFamilyId =
  | "C01_infinite_canvas"
  | "C02_editorial_magazine"
  | "C03_cinematic_storytelling"
  | "C04_interactive_interface"
  | "C05_visual_comparison"
  | "C06_process_journey"
  | "C07_abstract_tech"
  | "C08_modular_knowledge";

export type ReelFamilyId =
  | "R01_kinetic_typography"
  | "R02_ui_motion"
  | "R03_cinematic_tech"
  | "R04_fast_educational"
  | "R05_transformation"
  | "R06_product_demonstration"
  | "R07_motion_infographic"
  | "R08_brand_film";

export type StoryFamilyId =
  | "S01_quick_insight"
  | "S02_conversation"
  | "S03_interactive_question"
  | "S04_product_teaser"
  | "S05_direct_response"
  | "S06_behind_the_scenes"
  | "S07_animated_announcement"
  | "S08_story_sequence";

export type VisualFamilyId =
  | PostFamilyId
  | CarouselFamilyId
  | ReelFamilyId
  | StoryFamilyId;

export interface VisualFamilyDef {
  id: VisualFamilyId;
  code: string; // e.g. "P01", "C03", "R02", "S05"
  name: string;
  format: ContentFormat;
  description: string;
  compositionStyle: string;
  recommendedObjectives: CommercialObjective[];
  recommendedAudiences: TargetAudience[];
  colorStrategy: {
    primaryAccent: string; // e.g. #00C2FF or #7B2FFF
    secondaryAccent: string; // e.g. #A855F7, #00FF94, #FF3D8B
    backgroundTone: string; // e.g. "deep_obsidian", "dark_blue", "pure_black"
    contrastMode: "high" | "subtle" | "neon";
  };
  typographyHierarchy: {
    titleScale: "massive" | "large" | "medium";
    titleWeight: "light" | "bold" | "black";
    alignment: "left" | "center" | "asymmetric";
    spacing: "wide" | "tight" | "normal";
  };
}

export interface ArtDirectionConfig {
  visualFamilyId: VisualFamilyId;
  composition: {
    layout: "asymmetric" | "grid" | "centered" | "split" | "panoramic" | "hero_object";
    density: "spacious" | "balanced" | "dense";
    heroElement: "typography" | "mockup" | "geometric_shape" | "chart" | "code_window";
  };
  colorStrategy: {
    accent: string;
    secondary: string;
    glowIntensity: number; // 0 to 1
  };
  typographyHierarchy: {
    titleFont: string;
    titleSizePx: number;
    letterSpacingEm: number;
    weight: number;
  };
  visualAssets: {
    showLinDevStar: boolean;
    showHandleBadge: boolean;
    connectingLines: boolean;
    gridLines: boolean;
    techMockupType?: "chat" | "terminal" | "dashboard" | "flowchart";
  };
}

export interface StructuredContent {
  eyebrow: string;
  title: string;
  subtitle?: string;
  bodyText: string;
  badge?: string;
  ctaText?: string;
  dataPoints?: Array<{ label: string; value: string; unit?: string }>;
  codeSnippet?: string;
  chatMessages?: Array<{ sender: "user" | "lindev"; text: string }>;
  slides?: Array<{
    slideNumber: number;
    eyebrow: string;
    title: string;
    bodyText: string;
    visualHighlight: string;
  }>;
}

export interface CreativeProposal {
  id: string;
  format: ContentFormat;
  family: VisualFamilyDef;
  artDirection: ArtDirectionConfig;
  content: StructuredContent;
  confidenceScore: number;
  rationale: string;
}

export interface CreativeDesignRecord {
  id: string;
  title: string;
  format: ContentFormat;
  visualFamilyId: VisualFamilyId;
  artDirection: ArtDirectionConfig;
  content: StructuredContent;
  status: "Borrador" | "Revisión" | "Aprobado";
  createdAt: number;
  updatedAt: number;
  /** Campaign linked from Marketing Studio (optional integration field). */
  campaignId?: string;
  /** Scheduled publication date (YYYY-MM-DD) set from the library or calendar (optional integration field). */
  scheduledDate?: string;
}
