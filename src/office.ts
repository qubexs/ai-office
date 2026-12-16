/** Built-in agents and workflows. Code, not the model, picks every action and recipient. */
/** A department key, such as "admin" or "marketing". Add departments and agents in the app. */
export type Department = string;
export type Kind =
  | "draft_email" | "draft_document" | "draft_invite" | "file_document" | "create_task" | "update_crm"
  | "send_email" | "send_whatsapp" | "post_entry" | "payment" | "bank_change" | "delete";
export type Level = "trainee" | "junior" | "senior";

export interface Agent { title: string; job: string; department: Department; may: Kind[]; sensitive?: boolean }

const agent = (department: Department, title: string, job: string, may: Kind[], sensitive = false): Agent =>
  ({ department, title, job, may, sensitive });

export const AGENTS: Record<string, Agent> = {
  lead: agent("admin", "Team lead", "Split projects into tasks.", ["create_task"]),
  whatsapp_intake: agent("communications", "WhatsApp intake agent", "Classify incoming WhatsApp messages and prepare safe replies.", ["draft_document", "send_whatsapp"]),
  social_monitor: agent("communications", "Social media monitor", "Monitor social conversations and prepare response tasks.", ["file_document", "create_task"]),
  social_reply: agent("communications", "Social reply agent", "Prepare approved replies for WhatsApp and social channels.", ["draft_document", "send_whatsapp"]),
  intake: agent("admin", "Intake agent", "Collect client details.", ["draft_email", "send_email"]),
  documents: agent("admin", "Documents agent", "Prepare client folders.", ["draft_document", "file_document"]),
  scheduling: agent("admin", "Scheduling agent", "Propose meetings.", ["draft_invite"]),
  triage: agent("admin", "Inbox agent", "Sort mail and draft replies.", ["draft_email", "file_document"]),
  invoices: agent("finance", "Invoice agent", "Extract invoice fields exactly as written.", ["post_entry"], true),
  billing: agent("finance", "Billing agent", "Draft invoices.", ["draft_document"], true),
  sales: agent("sales", "Sales agent", "Update the CRM and draft cover notes.", ["update_crm", "draft_email"]),
};

export const KINDS: Kind[] = ["draft_email", "draft_document", "draft_invite", "file_document", "create_task", "update_crm",
  "send_email", "send_whatsapp", "post_entry", "payment", "bank_change", "delete"];
/** Work that can be given to an agent from a project. Money and delete work needs the structured workflows. */
export const TASK_KINDS: Kind[] = ["draft_email", "draft_document", "draft_invite", "file_document", "create_task", "update_crm", "send_email", "send_whatsapp"];
export const EMAIL_KINDS: Kind[] = ["draft_email", "send_email"];
export const MONEY_KINDS: Kind[] = ["post_entry", "payment", "bank_change"];

export interface Step {
  agent: string; kind: Kind; task: string; reads: string[];
  to?: string; subject?: string; template?: string; output?: "invoice";
}
export interface Workflow { title: string; department: Department; fields: string[]; steps: Step[]; then?: string[] }

const s = (name: string, kind: Kind, task: string, reads: string[] = [], extra: Partial<Step> = {}): Step =>
  ({ agent: name, kind, task, reads, ...extra });

export const WORKFLOWS: Record<string, Workflow> = {
  onboarding: { title: "Onboard a client", department: "admin", fields: ["client", "email", "scope", "due"], steps: [
    s("lead", "create_task", "List the onboarding tasks", ["client", "scope", "due"]),
    s("intake", "draft_email", "Ask for missing client details", ["client", "scope"], { to: "email", subject: "Details needed: {client}" }),
    s("documents", "draft_document", "Prepare the client folder checklist", ["client", "scope"]),
    s("scheduling", "draft_invite", "Propose a kickoff meeting", ["client", "due"]),
    s("intake", "send_email", "Send welcome message", [], { to: "email", subject: "Welcome, {client}",
      template: "Hello {client},\n\nWelcome. We have opened your project and will contact you about the kickoff." }),
  ] },
  inbox: { title: "Handle an email", department: "admin", fields: ["from", "message"], steps: [
    s("triage", "file_document", "Label this message by topic and urgency", ["message"]),
    s("triage", "draft_email", "Draft a short reply", ["message"], { to: "from", subject: "Re: your message" }),
  ] },
  invoice: { title: "Process a supplier invoice", department: "finance", fields: ["invoice_text"], steps: [
    s("invoices", "post_entry", "Extract the invoice", ["invoice_text"], { output: "invoice" }),
  ] },
  billing: { title: "Draft a client invoice", department: "finance", fields: ["client", "scope"], steps: [
    s("billing", "draft_document", "Draft the first invoice", ["client", "scope"]),
  ] },
  proposal: { title: "Prepare a proposal", department: "sales", fields: ["client", "email", "scope"], steps: [
    s("sales", "update_crm", "Summarise the lead for the CRM", ["client", "scope"]),
    s("sales", "draft_email", "Draft a proposal cover note with no prices", ["client", "scope"], { to: "email", subject: "Proposal for {client}" }),
  ] },
  deal_closed: { title: "Deal closed", department: "sales", fields: ["client", "email", "scope", "due"], steps: [], then: ["onboarding", "billing"] },
  whatsapp_report: { title: "Handle a WhatsApp report", department: "communications", fields: ["from", "name", "message"], steps: [
    s("whatsapp_intake", "draft_document", "Summarise the WhatsApp report and classify what it is about", ["from", "name", "message"]),
    s("social_reply", "send_whatsapp", "Draft a short acknowledgment with the next step for the sender", ["name", "message"], { to: "from", subject: "WhatsApp reply" }),
  ] },
};
