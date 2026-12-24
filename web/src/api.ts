export interface Me { email: string; role: "admin" | "approver" | "staff"; department: string; floor: string; stopped: boolean }
export interface Workflow { key: string; title: string; fields: string[] }
export interface Action {
  id: number; case_id: number; agent: string; kind: string; status: string; note: string | null; floor: string; department: string;
  payload: { to?: string; subject?: string; body?: string; vendor?: string; invoice_no?: string; po?: string; amount?: number };
}
export interface Case { id: number; workflow: string; floor: string; department: string; status: string; error: string | null; created_at: string }
export interface Agent {
  id: string; title: string; job: string; purpose: string; department: string; level: string; may: string[];
  sensitive: boolean; active: boolean; builtin: boolean; manager: boolean; trust: Record<string, { level: string; streak: number }>;
  ai_provider: string; ai_model: string; ai_provider_label: string; ai_provider_active: boolean | null;
  avatar_glb?: string;
}
export interface SkillCollection {
  id: number; key: string; label: string; description: string; skills: string[];
  builtin: boolean; createdAt: string; updatedAt: string;
}
export interface Department { id: number; level: string; key: string; name: string; projects: number; open: number; agents: number }
export interface Level { code: string; name: string; departments: Department[] }
export interface Project {
  id: number; name: string; description: string; status: string; due: string | null; level: string;
  department_id: number; department: string; department_name: string; tasks: number; finished: number;
}
export interface Task {
  id: number; title: string; details: string; agent: string; agent_title: string | null; kind: string; recipient: string;
  case_id: number | null; case_status: string | null; action_status: string | null; proposed: number;
}
export interface LogEntry { at: string; actor: string; event: string; detail: unknown }
export interface PurchaseOrder { po: string; vendor: string; amount: string }
export interface MoneyMovement {
  id: number; direction: "in" | "out"; kind: string; status: string; amount: number;
  reference: string; counterparty: string; agent: string; case_id: number; at: string;
}
export interface MoneyFlow {
  inflow: number; outflow: number; netFlow: number; inflowCount: number; outflowCount: number;
  pendingIn: number; pendingOut: number; pendingTotal: number; problemsAmount: number;
  openPoAmount: number; openPoCount: number;
  trend: { date: string; inflow: number; outflow: number }[];
  movements: MoneyMovement[];
}
export interface ProgressRow { total: number; done: number; active: number; failed: number }
export interface DashboardData {
  pending: number; problems: number;
  summary: { queued: number; running: number; done: number; failed: number };
  cases: { id: number; workflow: string; floor: string; status: string; updated_at: string }[];
  actions: { id: number; case_id: number; agent: string; kind: string; status: string; updated_at: string }[];
  departmentProgress: (ProgressRow & { department: string })[];
  locationProgress: (ProgressRow & { floor: string; name: string })[];
  agentProgress: { agent: string; title: string | null; department: string | null; total: number; running: number; pending: number; done: number; problems: number }[];
  workers: WorkerNode[];
  workerSummary: WorkerSummary;
  stopped: boolean;
  money: MoneyFlow | null;
}

export interface ReportRow { total: number; done: number; failed: number; open: number; completionRate: number }
export interface DocumentItem { id: number; name: string; mimeType: string; size: number; department: string; floor: string; caseId: number | null; documentType: string; uploadedBy: string; createdAt: string }
export interface ReportsData {
  kpis: {
    totalCases: number; queuedCases: number; runningCases: number; doneCases: number; failedCases: number;
    completionRate: number; avgResolutionSeconds: number | null; waitingApproval: number; problems: number;
    totalActions: number; doneActions: number; activeAgents: number; totalAgents: number;
  };
  byDepartment: (ReportRow & { department: string })[];
  byWorkflow: (ReportRow & { workflow: string })[];
  byLocation: (ReportRow & { floor: string; name: string })[];
  byAgent: { agent: string; actions: number; done: number; pending: number; problems: number }[];
}

export interface WorkerNode {
  id: string; name: string; host: string; pid: number | null;
  departments: string[]; floors: string[]; status: "online" | "offline"; online: boolean;
  state: "running" | "evaluating" | "waiting" | "on_hold" | "inactive";
  currentAgent: string | null; currentTask: string | null; currentKind: string | null; currentPhase: string | null;
  currentCaseId: number | null; processed: number; startedAt: string; lastSeen: string; ageSeconds: number;
}
export interface WorkerSummary {
  total: number; active: number; inactive: number;
  running: number; evaluating: number; waiting: number; onHold: number;
}
export interface RuntimeData {
  workers: WorkerNode[];
  workerSummary: WorkerSummary;
  queues: {
    totalCases: number; queuedCases: number; runningCases: number; doneCases: number; failedCases: number;
    pendingApprovals: number; approvedActions: number; runningActions: number; doneActions: number; problems: number;
  };
  byDepartment: {
    department: string; total: number; queued: number; running: number; done: number; failed: number;
    pending: number; approved: number; runningActions: number; doneActions: number; problems: number;
    totalActions: number; completionRate: number;
  }[];
  byFloor: { floor: string; name: string; total: number; queued: number; running: number; done: number; failed: number; completionRate: number }[];
  agents: {
    agent: string; title: string | null; department: string; level: string | null; active: boolean;
    total: number; pending: number; approved: number; running: number; done: number; problems: number;
  }[];
  server: { node: string; platform: string; pid: number; uptimeSeconds: number };
}
export interface WhatsAppData {
  status: {
    webhookPath: string; webhookUrl: string; extensionActive: boolean;
    verifyTokenConfigured: boolean; appSecretConfigured: boolean; accessTokenConfigured: boolean;
    phoneNumberIdConfigured: boolean; phoneNumberId: string | null;
    floor: string; environment: string; replyNeedsApproval: boolean;
  };
  summary: {
    total: number; queued: number; running: number; done: number; failed: number;
    waitingApproval: number; problems: number; repliesSent: number;
  };
  messages: {
    messageId: string; from: string; name: string; body: string;
    caseId: number | null; caseStatus: string | null; floor: string | null; at: string;
  }[];
  actions: {
    id: number; caseId: number; agent: string; kind: string; status: string; note: string | null;
    to: string | null; preview: string; at: string;
  }[];
}

export interface Overview {
  scope: { level: string; department: string | null; name: string; stopped: boolean };
  stats: {
    projects: number; openProjects: number; queued: number; running: number; failed: number;
    doneWeek: number; pending: number; problems: number; tokens: number; cost: number; calls: number; currency: string;
  };
  agents: {
    id: string; title: string; purpose: string; department: string; manager: boolean; state: string;
    task: string | null; caseId: number | null; node: string | null;
    pending: number; queued: number; doneWeek: number; problems: number;
  }[];
  nodes: {
    id: string; name: string; host: string; state: string; online: boolean; departments: string[];
    currentAgent: string | null; currentTask: string | null; processed: number; ageSeconds: number; startedAt: string;
  }[];
  server: {
    load: number; cores: number; memUsed: number; memTotal: number; processMem: number;
    uptime: number; dbBytes: number; queue: number; host: string;
  };
  activity: { at: string; actor: string; event: string; case_id: number; workflow: string }[];
}

export interface OfficeUser {
  id: number;
  email: string;
  role: "admin" | "approver" | "staff";
  department: string;
  floor: string;
  active: boolean;
}

export interface HireTemplate {
  key: string; label: string; title: string; purpose: string; job: string;
  department: string; level: string; may: string[]; sensitive?: boolean; manager?: boolean;
}
export interface AuthProviders {
  password: boolean; qr: boolean;
  oauth: { id: string; label: string; kind: "oauth" | "oidc" }[];
  ssoAutoCreate: boolean;
}

export interface SocialChannel {
  id: number; key: string; label: string; active: boolean; tokenSet: boolean;
}
export interface AdminChannel extends SocialChannel {
  endpoint: string; tokenHint: string; createdAt: string;
}
export interface ExtensionModule {
  id: number; key: string; label: string; category: string; description: string;
  endpoint: string; tokenSet: boolean; tokenHint: string; secretSet: boolean; secretHint: string;
  events: string[]; config: Record<string, unknown>; active: boolean; createdAt: string; updatedAt: string;
}
export interface ExtensionContentFile { name: string; size: number; modifiedAt: string }
export interface ExtensionContentResponse {
  extension: ExtensionModule;
  package: {
    installed: boolean;
    files: ExtensionContentFile[];
    meta: Record<string, unknown> | null;
    manifest: Record<string, unknown> | null;
    readme: { name: string; content: string } | null;
    html: { name: string; content: string } | null;
    content: string | null;
    markdown: string | null;
  };
}
export interface AIProvider {
  id: number; key: string; label: string; endpoint: string; keySet: boolean; keyHint: string;
  model: string; fallbackModel: string; autoRoute: boolean; failover: boolean; isLocal: boolean;
  active: boolean; createdAt: string; updatedAt: string;
}
export interface ModelPrice {
  model: string; input: number; output: number; currency: string; updatedAt?: string;
}
export interface BrandingData { officeName: string; officeIcon: string }
export interface SettingsData {
  app: { environment: string; origin: string; database: string };
  ai: {
    mode: "fake" | "live";
    currency: string;
    cloud: { configured: boolean; host: string | null; model: string | null; keySet: boolean };
    local: { configured: boolean; host: string | null; model: string | null; keySet: boolean; allowedHosts: string };
    usage: { firstAt: string | null; lastAt: string | null; calls: number };
  };
  prices: ModelPrice[];
  channels: AdminChannel[];
  users: OfficeUser[];
  integrations: {
    whatsapp: { configured: boolean; verifyTokenSet: boolean; appSecretSet: boolean; phoneNumberId: string | null; floor: string };
    telegram: { configured: boolean; botTokenSet: boolean };
    discord: { configured: boolean; botTokenSet: boolean };
    threads: { configured: boolean; accessTokenSet: boolean; userId: string | null };
    mail: { provider: string; gmailReady: boolean; outlookReady: boolean };
    webhook: { configured: boolean; host: string | null; secretSet: boolean };
  };
  signIn: {
    oauth: { id: string; label: string; kind: "oauth" | "oidc" }[];
    autoCreate: boolean;
    allowedDomains: string[];
    callbacks: string[];
  };
}

export interface UsageRow { calls: number; input: number; output: number; total: number; cost: number }
export interface AiUsageData {
  days: number;
  firstAt: string | null;
  lastAt: string | null;
  allCalls: number;
  totals: UsageRow;
  byDay: (UsageRow & { day: string })[];
  byModel: (UsageRow & { model: string; currency: string })[];
  byProvider: (UsageRow & { provider: string })[];
  byAgent: (UsageRow & { agent: string | null; title: string | null; department: string | null })[];
  recent: {
    id: number; at: string; provider: string; model: string; agent: string | null; department: string | null;
    case_id: number | null; input: number; output: number; total: number; cost: number; currency: string;
  }[];
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export async function api<T>(path: string, body?: object): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: body ? "POST" : "GET",
    headers: { "content-type": "application/json", "x-office": "1" },
    body: body && JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error ?? "request failed", res.status);
  return data as T;
}
