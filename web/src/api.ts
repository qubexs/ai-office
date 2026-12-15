export interface Me { email: string; role: "admin" | "approver" | "staff"; department: string; floor: string; stopped: boolean }
export interface Workflow { key: string; title: string; fields: string[] }
export interface Action {
  id: number; case_id: number; agent: string; kind: string; status: string; note: string | null; floor: string; department: string;
  payload: { to?: string; subject?: string; body?: string; vendor?: string; invoice_no?: string; po?: string; amount?: number };
}
export interface Case { id: number; workflow: string; floor: string; department: string; status: string; error: string | null; created_at: string }
export interface Agent {
  id: string; title: string; job: string; department: string; level: string; may: string[];
  sensitive: boolean; active: boolean; builtin: boolean; trust: Record<string, { level: string; streak: number }>;
}
export interface Department { id: number; level: string; key: string; name: string; projects: number; open: number; agents: number }
export interface Level { code: string; name: string; departments: Department[] }
export interface Project {
  id: number; name: string; description: string; status: string; due: string | null; level: string;
  department_id: number; department: string; department_name: string; tasks: number; finished: number;
}
export interface Task {
  id: number; title: string; details: string; agent: string; agent_title: string | null; kind: string; recipient: string;
  case_id: number | null; case_status: string | null; action_status: string | null;
}
export interface LogEntry { at: string; actor: string; event: string; detail: unknown }
export interface PurchaseOrder { po: string; vendor: string; amount: string }
export interface DashboardData {
  pending: number; problems: number;
  summary: { queued: number; running: number; done: number; failed: number };
  cases: { id: number; workflow: string; floor: string; status: string; updated_at: string }[];
  actions: { id: number; case_id: number; agent: string; kind: string; status: string }[];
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
