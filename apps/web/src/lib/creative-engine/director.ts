"use client";

import {
  ContentFormat,
  CommercialObjective,
  TargetAudience,
  ContentComplexity,
  CommunicationTone,
  VisualFamilyDef,
  CreativeProposal,
  ArtDirectionConfig,
  StructuredContent,
  VisualFamilyId,
} from "./types";
import { getFamiliesByFormat, getFamilyById } from "./families";
import { getRecentFamilyUsage } from "./storage";

const OBJECTIVE_LABELS: Record<CommercialObjective, string> = {
  lead_generation: "generación de contactos", brand_authority: "autoridad de marca",
  product_launch: "lanzamiento", technical_education: "educación técnica", direct_response: "respuesta directa",
};
const AUDIENCE_LABELS: Record<TargetAudience, string> = {
  founders_ceos: "fundadores y dirección", ctos_engineers: "equipos de ingeniería",
  operations_directors: "dirección de operaciones", agency_owners: "agencias",
};

export interface CreativeBriefInput {
  format: ContentFormat;
  topic: string;
  objective: CommercialObjective;
  audience: TargetAudience;
  complexity?: ContentComplexity;
  tone?: CommunicationTone;
  manualFamilyId?: VisualFamilyId;
  existingContent?: Partial<StructuredContent>;
  /** Limit recommendations to renderers available in the consuming editor. */
  availableFamilyIds?: readonly VisualFamilyId[];
}

export class CreativeDirectorEngine {
  /**
   * Evaluates candidates, applies penalty to recently used styles,
   * and generates 2-3 contrasted visual proposals for the user.
   */
  public generateProposals(brief: CreativeBriefInput): CreativeProposal[] {
    const candidates = getFamiliesByFormat(brief.format).filter(
      (family) => !brief.availableFamilyIds || brief.availableFamilyIds.includes(family.id)
    );
    const recentUsage = getRecentFamilyUsage(brief.format, 4);

    // If a manual family is specified, create proposal for that family first
    if (brief.manualFamilyId) {
      const family = getFamilyById(brief.manualFamilyId);
      if (family && candidates.some((candidate) => candidate.id === family.id)) {
        return [this.buildProposal(family, brief, 99, "Selección manual por el usuario")];
      }
      return [];
    }

    // Score all candidates
    const scored = candidates.map((family) => {
      let score = 50;
      let rationaleParts: string[] = [];

      // 1. Objective match (+25)
      if (family.recommendedObjectives.includes(brief.objective)) {
        score += 25;
        rationaleParts.push(`Alineado con el objetivo de ${OBJECTIVE_LABELS[brief.objective]}`);
      }

      // 2. Audience match (+20)
      if (family.recommendedAudiences.includes(brief.audience)) {
        score += 20;
        rationaleParts.push(`Recomendado para ${AUDIENCE_LABELS[brief.audience]}`);
      }

      // 3. Complexity heuristic
      if (brief.complexity === "complex" && family.id.includes("visualization")) {
        score += 15;
        rationaleParts.push("Capacidad de sintetizar datos complejos");
      }
      if (brief.complexity === "simple" && family.id.includes("minimal")) {
        score += 15;
        rationaleParts.push("Enfoque minimalista directo para mensaje simple");
      }

      // 4. Tone heuristic
      if (brief.tone === "technical" && (family.id.includes("interface") || family.id.includes("tech") || family.id.includes("editorial"))) {
        score += 15;
        rationaleParts.push("Estética de alta ingeniería para tono técnico");
      }

      // 5. PENALTY: Recently used styles (-35)
      const recentIndex = recentUsage.indexOf(family.id);
      if (recentIndex !== -1) {
        const penalty = (4 - recentIndex) * 10;
        score -= penalty;
        rationaleParts.push(`Penalización (-${penalty}pts): Utilizado recientemente para evitar repetición`);
      }

      return {
        family,
        score,
        rationale: rationaleParts.join(". ") || "Recomendación balanceada según parámetros de marca.",
      };
    });

    // Sort by highest score
    scored.sort((a, b) => b.score - a.score);

    // Pick top 3 diverse proposals
    const topCandidates = scored.slice(0, 3);

    return topCandidates.map((c, index) =>
      this.buildProposal(c.family, brief, c.score, c.rationale, index)
    );
  }

  private buildProposal(
    family: VisualFamilyDef,
    brief: CreativeBriefInput,
    confidenceScore: number,
    rationale: string,
    variantIndex: number = 0
  ): CreativeProposal {
    const artDirection = this.synthesizeArtDirection(family, brief, variantIndex);
    const content = this.synthesizeContent(family, brief);

    return {
      id: `prop_${family.code.toLowerCase()}_${Date.now()}_${variantIndex}`,
      format: brief.format,
      family,
      artDirection,
      content,
      confidenceScore,
      rationale,
    };
  }

  private synthesizeArtDirection(
    family: VisualFamilyDef,
    brief: CreativeBriefInput,
    variantIndex: number
  ): ArtDirectionConfig {
    // Variations in composition even within the same family
    const layouts: ArtDirectionConfig["composition"]["layout"][] = [
      "asymmetric",
      "centered",
      "grid",
      "split",
    ];
    const layout =
      family.typographyHierarchy.alignment === "center"
        ? "centered"
        : family.id.includes("split")
        ? "split"
        : layouts[variantIndex % layouts.length];

    let heroElement: ArtDirectionConfig["composition"]["heroElement"] = "typography";
    if (family.id.includes("interface") || family.id.includes("conversation")) {
      heroElement = "mockup";
    } else if (family.id.includes("data") || family.id.includes("infographic")) {
      heroElement = "chart";
    } else if (family.id.includes("sculpture") || family.id.includes("abstract")) {
      heroElement = "geometric_shape";
    }

    return {
      visualFamilyId: family.id,
      composition: {
        layout: family.id === "C01_infinite_canvas" ? "panoramic" : layout,
        density: brief.complexity === "complex" ? "dense" : "spacious",
        heroElement,
      },
      colorStrategy: {
        accent: family.colorStrategy.primaryAccent,
        secondary: family.colorStrategy.secondaryAccent,
        glowIntensity: family.colorStrategy.contrastMode === "neon" ? 0.75 : 0.35,
      },
      typographyHierarchy: {
        titleFont: "Montserrat",
        titleSizePx:
          family.typographyHierarchy.titleScale === "massive"
            ? 56
            : family.typographyHierarchy.titleScale === "large"
            ? 42
            : 32,
        letterSpacingEm:
          family.typographyHierarchy.spacing === "wide"
            ? 0.15
            : family.typographyHierarchy.spacing === "tight"
            ? -0.02
            : 0.02,
        weight: family.typographyHierarchy.titleWeight === "bold" ? 700 : 300,
      },
      visualAssets: {
        showLinDevStar: true,
        showHandleBadge: true,
        connectingLines: family.format === "carousel" || family.id.includes("journey"),
        gridLines: family.id.includes("tech") || family.id.includes("interface"),
        techMockupType: family.id.includes("interface")
          ? "terminal"
          : family.id.includes("conversation")
          ? "chat"
          : undefined,
      },
    };
  }

  private synthesizeContent(
    family: VisualFamilyDef,
    brief: CreativeBriefInput
  ): StructuredContent {
    // If existing content was passed (e.g. user editing and switching family), preserve it!
    if (brief.existingContent) {
      return {
        ...brief.existingContent,
        eyebrow: brief.existingContent.eyebrow ?? "LINDEV AI STUDIO",
        title: brief.existingContent.title ?? brief.topic,
        subtitle: brief.existingContent.subtitle,
        bodyText: brief.existingContent.bodyText ?? "",
        badge: brief.existingContent.badge ?? "INGENIERÍA APLICADA",
        ctaText: brief.existingContent.ctaText ?? "Descubre más en lindev.ai",
        dataPoints: brief.existingContent.dataPoints,
        slides: brief.existingContent.slides,
      };
    }

    // Otherwise, generate structured content tailored to the topic and family
    const topic = brief.topic.trim() || "Sistemas Autónomos de IA";

    return {
      eyebrow: "LINDEV AI STUDIO // INGENIERÍA",
      title: topic,
      subtitle: "Arquitectura privada de agentes y automatización sin fricción.",
      bodyText:
        "Diseñamos flujos de software y agentes de inteligencia artificial que ejecutan procesos complejos con memoria persistente y validación automática.",
      badge: `${family.code} // ${family.name.toUpperCase()}`,
      ctaText: "Explora la arquitectura en lindev.ai",
      slides: [
        {
          slideNumber: 1,
          eyebrow: "01 // INTRODUCCIÓN",
          title: topic,
          bodyText: "Cómo transformar procesos manuales en infraestructuras autónomas de alta confiabilidad.",
          visualHighlight: "ARQUITECTURA HEROICA",
        },
        {
          slideNumber: 2,
          eyebrow: "02 // EL DESAFÍO",
          title: "El costo del software no estructurado",
          bodyText: "Sin protocolos estrictos de memoria ni aislamiento de git, los agentes se vuelven inconsistentes.",
          visualHighlight: "PUNTO DE DOLOR",
        },
        {
          slideNumber: 3,
          eyebrow: "03 // LA SOLUCIÓN",
          title: "Orquestación en Ramas Físicas",
          bodyText: "Nuestros agentes operan en directorios aislados con revisión automática previa al merge.",
          visualHighlight: "INGENIERÍA LINDEV",
        },
        {
          slideNumber: 4,
          eyebrow: "04 // MÉTRICAS",
          title: "Telemetría y Control Local",
          bodyText: "Monitoreo en tiempo real de tokens, estados de procesos y consumo en red local 127.0.0.1.",
          visualHighlight: "DATOS VERIFICABLES",
        },
        {
          slideNumber: 5,
          eyebrow: "05 // ACCIÓN",
          title: "Comienza con LinDev Office",
          bodyText: "Dirige tu agencia de inteligencia artificial con precisión técnica sin depender de plantillas.",
          visualHighlight: "VISITA LINDEV.AI",
        },
      ],
    };
  }
}

export const creativeDirector = new CreativeDirectorEngine();
