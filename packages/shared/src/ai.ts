/** Public chat contracts only. Provider credentials live exclusively in the Worker. */
export const AI_DEPARTMENTS = ["Marketing", "Creative", "Sales", "CRM", "Operaciones", "Finanzas", "Admin"] as const;
export type AiDepartment = (typeof AI_DEPARTMENTS)[number];
export type ReasoningEffort = "none" | "high" | "max";
export const AI_LIMITS = {
  messageChars: 4000,
  contextChars: 4000,
  inputBytes: 24000,
  bodyBytes: 40000,
  historyTurns: 10,
  dailyTokenBudget: 100000,
  dailyRequests: 50,
  intervalMs: 12000,
  timeoutMs: 90000,
  outputTokens: { none: 1024, high: 4096, max: 8192 },
} as const;

export interface AiChatInput {
  conversationId: string;
  requestId: string;
  message: string;
  effort: ReasoningEffort;
  context?: { department: AiDepartment; text: string; consent: true };
}
export interface AiTurn {
  id: string;
  message: string;
  answer: string;
  effort: ReasoningEffort;
  department?: AiDepartment;
  createdAt: number;
  usage: { promptTokens: number; completionTokens: number };
  truncated: boolean;
}
export interface AiStatus {
  ready: boolean;
  message: string;
  model: string;
  limits: typeof AI_LIMITS;
}
export interface AiHistory {
  ok: boolean;
  status: AiStatus;
  turns: AiTurn[];
  conversations: Array<{ id: string; title: string }>;
}
