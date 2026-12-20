/** Built-in agents and workflows. Structured workflows fix every action and recipient; planBy workflows let the department manager plan steps from its team's skills, then code validates and runs them. */
/** A department key, such as "admin" or "marketing". Add departments and agents in the app. */
export type Department = string;
export type Kind =
  | "draft_email" | "draft_document" | "draft_invite" | "file_document" | "create_task" | "update_crm"
  | "send_email" | "send_whatsapp" | "send_telegram" | "send_discord" | "post_threads" | "post_x" | "post_linkedin" | "send_social"
  | "post_entry" | "payment" | "bank_change" | "delete";
export type Level = "trainee" | "junior" | "senior";

export interface Agent { title: string; job: string; purpose?: string; department: Department; may: Kind[]; sensitive?: boolean; manager?: boolean }

const agent = (department: Department, title: string, job: string, may: Kind[], sensitive = false, purpose = ""): Agent =>
  ({ department, title, job, may, sensitive, purpose });

export const AGENTS: Record<string, Agent> = {
  lead: { ...agent("admin", "Team lead", "Split projects into tasks.", ["create_task"], false, "Turn a project into clear, assigned work."), manager: true },
  whatsapp_intake: agent("communications", "WhatsApp intake agent", "Classify incoming WhatsApp messages and prepare safe replies.", ["draft_document", "send_whatsapp"], false,
    "Own WhatsApp intake: read incoming client reports, classify them and prepare replies."),
  social_monitor: agent("communications", "Social media monitor", "Monitor social conversations and prepare response tasks.", ["file_document", "create_task"], false,
    "Watch social conversations and turn what matters into assigned work."),
  social_reply: agent("communications", "Social reply agent", "Prepare approved replies for WhatsApp and social channels.", ["draft_document", "send_whatsapp"], false,
    "Own WhatsApp and social replies, always waiting for human approval before sending."),
  telegram_media: agent("communications", "Telegram media relationship agent", "Monitor Telegram channels and groups, build media contacts and send approved updates.", ["draft_document", "send_telegram", "create_task"], false,
    "Own Telegram media relationships: watch channels and groups, build media contacts and send approved updates."),
  discord_media: agent("communications", "Discord media relationship agent", "Monitor Discord channels and send approved updates through a Discord bot.", ["draft_document", "send_discord", "create_task"], false,
    "Own Discord media relationships: watch channels, build media contacts and send approved updates."),
  threads_media: agent("communications", "Threads media relationship agent", "Monitor Threads conversations, build media contacts and publish approved posts.", ["draft_document", "post_threads", "create_task"], false,
    "Own Threads media relationships: engage media accounts and publish approved posts."),
  social_publisher: agent("communications", "Social channel publisher", "Publish approved posts to any social channel added in Settings.", ["draft_document", "send_social", "create_task"], false,
    "Publish approved posts to the social channels the office has configured."),
  intake: agent("admin", "Intake agent", "Collect client details.", ["draft_email", "send_email"], false, "Collect the details a client project needs."),
  documents: agent("admin", "Documents agent", "Prepare client folders.", ["draft_document", "file_document"], false, "Keep client documents prepared and filed."),
  scheduling: agent("admin", "Scheduling agent", "Propose meetings.", ["draft_invite"], false, "Propose meeting times and invites."),
  triage: agent("admin", "Inbox agent", "Sort mail and draft replies.", ["draft_email", "file_document"], false, "Sort incoming mail and draft replies."),
  invoices: agent("finance", "Invoice agent", "Extract invoice fields exactly as written.", ["post_entry"], true, "Read supplier invoices without changing any figure."),
  billing: agent("finance", "Billing agent", "Draft invoices.", ["draft_document"], true, "Draft client invoices for human review."),
  sales: agent("sales", "Sales agent", "Update the CRM and draft cover notes.", ["update_crm", "draft_email"], false, "Keep the CRM current and draft sales follow-ups."),
  it_manager: { ...agent("it", "IT Support Manager", "Plan and oversee IT repair tickets.", ["create_task", "draft_document", "file_document"], false, "Manage IT technician dispatch and repair workflow."), manager: true },
  it_triage: agent("it", "IT Support Technician", "Diagnose hardware/network issues and log repairs.", ["create_task", "file_document"], false, "Diagnose and log equipment repairs."),
  it_reply: agent("it", "IT Helpdesk Responder", "Send IT ticket resolution notices via WhatsApp.", ["draft_document", "send_whatsapp"], false, "Send resolution updates to users on WhatsApp."),
};

export const KINDS: Kind[] = ["draft_email", "draft_document", "draft_invite", "file_document", "create_task", "update_crm",
  "send_email", "send_whatsapp", "send_telegram", "send_discord", "post_threads", "post_x", "post_linkedin", "send_social", "post_entry", "payment", "bank_change", "delete"];
/** Work that can be given to an agent from a project. Money and delete work needs the structured workflows. */
export const TASK_KINDS: Kind[] = ["draft_email", "draft_document", "draft_invite", "file_document", "create_task", "update_crm", "send_email", "send_whatsapp", "send_telegram", "send_discord", "post_threads", "post_x", "post_linkedin", "send_social"];
export const EMAIL_KINDS: Kind[] = ["draft_email", "send_email"];
/** Work that needs a recipient: email address, Telegram chat id, Discord channel id or social channel key. */
export const RECIPIENT_KINDS: Kind[] = [...EMAIL_KINDS, "send_telegram", "send_discord", "send_social"];
export const MONEY_KINDS: Kind[] = ["post_entry", "payment", "bank_change"];

/** Ready-made roles offered by "Hire agent". Departments can also be added in the Building page. */
export interface HireTemplate {
  key: string; label: string; title: string; purpose: string; job: string;
  department: string; level: string; may: Kind[]; sensitive?: boolean; manager?: boolean;
}
export const HIRE_TEMPLATES: HireTemplate[] = [
  { key: "department_manager", label: "Department manager", title: "Department manager",
    purpose: "Plan each project into tasks and give every task to the right agent in the department.",
    job: "Read the project, break it into small concrete tasks, and give each one to the agent whose purpose fits best. Never invent work nobody asked for.",
    department: "admin", level: "*", may: ["create_task", "draft_document"], manager: true },
  { key: "telegram_media", label: "Telegram media relationship", title: "Telegram media relationship agent",
    purpose: "Own Telegram media relationships: watch channels and groups, build media contacts and send approved updates.",
    job: "Monitor Telegram media channels and groups. Build and keep relationships with media contacts. Draft updates and replies, and send them only after approval.",
    department: "communications", level: "*", may: ["draft_document", "send_telegram", "create_task"] },
  { key: "discord_media", label: "Discord media relationship", title: "Discord media relationship agent",
    purpose: "Own Discord media relationships: watch channels, build media contacts and send approved updates.",
    job: "Monitor Discord channels. Build and keep relationships with media contacts. Draft updates and replies, and send them only after approval.",
    department: "communications", level: "*", may: ["draft_document", "send_discord", "create_task"] },
  { key: "threads_media", label: "Threads media relationship", title: "Threads media relationship agent",
    purpose: "Own Threads media relationships: engage media accounts and publish approved posts.",
    job: "Monitor Threads conversations and media accounts. Build relationships, draft posts and replies, and publish them only after approval.",
    department: "communications", level: "*", may: ["draft_document", "post_threads", "create_task"] },
  { key: "social_channel", label: "Social channel publisher", title: "Social channel publisher",
    purpose: "Publish approved posts to the social channels the office has configured.",
    job: "Draft posts for the configured social channels. Pick the channel the task names and publish only after approval. Add or change channels in Settings.",
    department: "communications", level: "*", may: ["draft_document", "send_social", "create_task"] },
  { key: "whatsapp_intake", label: "WhatsApp intake", title: "WhatsApp intake agent",
    purpose: "Own WhatsApp intake: read incoming client reports, classify them and prepare replies.",
    job: "Classify incoming WhatsApp reports, summarise what the client needs and prepare a short acknowledgment for approval.",
    department: "communications", level: "*", may: ["draft_document", "send_whatsapp"] },
  { key: "social_reply", label: "Social replies", title: "Social reply agent",
    purpose: "Own social replies across approved channels, always with human approval before sending.",
    job: "Draft safe replies for WhatsApp and social channels. Never change facts the client gave. Wait for approval before sending.",
    department: "communications", level: "*", may: ["draft_document", "send_whatsapp"] },
  { key: "finance_invoice", label: "Supplier invoices", title: "Invoice agent",
    purpose: "Read supplier invoices and post them only after a second person approves.",
    job: "Extract the vendor, invoice number, purchase order and total exactly as written. Never guess a missing field.",
    department: "finance", level: "*", may: ["post_entry"], sensitive: true },
  { key: "it_support_manager", label: "IT Support Manager", title: "IT Support Manager",
    purpose: "Plan every IT problem report into technician steps and keep the repair record until it is closed.",
    job: "Read incoming IT reports, break the work into concrete diagnostic, repair, recording and reply steps, and assign each step to the IT agent whose skills fit best. Never invent facts.",
    department: "it", level: "*", may: ["create_task", "draft_document", "file_document"], manager: true },
  { key: "it_support_agent", label: "IT Helpdesk Specialist", title: "IT Support Technician",
    purpose: "Diagnose hardware/network issues, log repairs, and dispatch technician tasks.",
    job: "Analyze incoming IT WhatsApp templates, extract Name, Department, Location, Ext/HP, and Issue description, and execute diagnostic and repair tasks.",
    department: "it", level: "*", may: ["create_task", "file_document", "draft_document", "send_whatsapp"] },
];

/** Built-in skill collections offered when hiring or updating an agent. Custom ones are saved in SQLite. */
export interface SkillCollectionPreset { key: string; label: string; description: string; skills: Kind[] }
export const SKILL_COLLECTIONS: SkillCollectionPreset[] = [
  { key: "client_communication", label: "Client communication",
    description: "Draft and send email, and prepare documents for clients.",
    skills: ["draft_email", "send_email", "draft_document"] },
  { key: "social_media", label: "Social media desk",
    description: "Run Telegram, Discord, Threads and any configured social channel with assigned tasks.",
    skills: ["draft_document", "send_telegram", "send_discord", "post_threads", "send_social", "create_task"] },
  { key: "documents", label: "Documents & filing",
    description: "Prepare documents, file paperwork and draft meeting invites.",
    skills: ["draft_document", "file_document", "draft_invite"] },
  { key: "sales", label: "Sales follow-up",
    description: "Keep the CRM current and draft client follow-ups and proposals.",
    skills: ["update_crm", "draft_email", "draft_document", "create_task"] },
  { key: "finance", label: "Finance desk",
    description: "Post accounting entries and make payments, always with human approval.",
    skills: ["post_entry", "payment", "draft_document"] },
  { key: "full_office", label: "Full office desk",
    description: "Every office skill, including sensitive finance work that still needs approval.",
    skills: [...KINDS] },
];

export interface Step {
  agent: string; kind: Kind; task: string; reads: string[];
  to?: string; subject?: string; template?: string; output?: "invoice";
}
export interface Workflow { title: string; department: Department; fields: string[]; steps: Step[]; then?: string[]; planBy?: string }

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
  whatsapp_report: { title: "Handle an IT WhatsApp report", department: "it", fields: ["from", "name", "message"], steps: [], planBy: "it_manager" },
  it_support_ticket: { title: "Handle IT Support Ticket", department: "it", fields: ["from", "name", "message"], steps: [], planBy: "it_manager" },
};
