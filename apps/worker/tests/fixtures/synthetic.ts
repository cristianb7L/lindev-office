import { BACKUP_FORMAT, BACKUP_VERSION, completeBackupChecksums } from "@office/shared/backup";

/** Solo datos ficticios. El prefijo permite reconocer cada ejecución remota futura. */
export function syntheticRecords(prefix = "d1-test") {
  const campaign = {
    id: `${prefix}-campaign`, name: `PRUEBA FICTICIA ${prefix}`, objective: "prueba",
    targetAudience: "ficticio", startDate: "2026-11-01", endDate: "2026-11-30",
    status: "Planificada", createdAt: 1000, updatedAt: 1000,
  };
  const design = {
    id: `${prefix}-design`, campaignId: campaign.id, title: "PRUEBA FICTICIA",
    format: "post", visualFamilyId: `${prefix}-family`,
    artDirection: {
      visualFamilyId: `${prefix}-family`,
      composition: { layout: "hero", density: "media", heroElement: "estrella" },
      colorStrategy: { accent: "#7dd3fc", secondary: "#0a0e14", glowIntensity: 0.6 },
      typographyHierarchy: { titleFont: "Inter", titleSizePx: 48, letterSpacingEm: -0.02, weight: 800 },
      visualAssets: { showLinDevStar: true, showHandleBadge: false, connectingLines: true, gridLines: true },
    },
    content: { eyebrow: "LINDEV", title: "PRUEBA FICTICIA", bodyText: "No publicar" },
    status: "Borrador", createdAt: 1000, updatedAt: 1000,
    syntheticMarker: prefix,
  };
  const content = {
    id: `${prefix}-content`, campaignId: campaign.id, designId: design.id,
    title: "PRUEBA FICTICIA", format: "post", status: "Borrador",
    scheduledDate: "2026-11-05", caption: "No publicar", createdAt: 1000, updatedAt: 1000,
  };
  const history = { format: "post", familyId: `${prefix}-family`, timestamp: 1000 };
  return { campaign, design, content, history };
}

export async function syntheticBackup(prefix = "d1-test") {
  const { campaign, design, content, history } = syntheticRecords(prefix);
  const entries = await completeBackupChecksums({
    lindev_marketing_campaigns: { raw: JSON.stringify([campaign]), checksum: "" },
    lindev_creative_designs: { raw: JSON.stringify([design]), checksum: "" },
    lindev_marketing_contents: { raw: JSON.stringify([content]), checksum: "" },
    lindev_creative_history: { raw: JSON.stringify([history]), checksum: "" },
  });
  return { format: BACKUP_FORMAT, version: BACKUP_VERSION, createdAt: new Date(1000).toISOString(), deviceLabel: "synthetic-only", entries };
}
