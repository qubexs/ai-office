/** Built-in agents and workflows. Structured workflows fix every action and recipient; planBy workflows let the department manager plan steps from its team's skills, then code validates and runs them. */
/** A department key, such as "admin" or "marketing". Add departments and agents in the app. */
export type Department = string;
export type Kind =
  | "draft_email" | "draft_document" | "draft_invite" | "file_document" | "create_task" | "update_crm"
  | "send_email" | "send_whatsapp" | "send_telegram" | "send_discord" | "post_threads" | "post_x" | "post_linkedin" | "send_social"
  | "post_entry" | "payment" | "bank_change" | "delete";
export type Level = "trainee" | "junior" | "senior";

export interface Agent { title: string; job: string; purpose?: string; department: Department; may: Kind[]; sensitive?: boolean; manager?: boolean; avatarGlb?: string }

const agent = (department: Department, title: string, job: string, may: Kind[], sensitive = false, purpose = "", avatarGlb = ""): Agent =>
  ({ department, title, job, may, sensitive, purpose, avatarGlb });

export const AGENTS: Record<string, Agent> = {
  lead: { ...agent("admin", "Team lead", "Split projects into tasks.", ["create_task"], false, "Turn a project into clear, assigned work."), manager: true },
  intake: agent("admin", "Intake agent", "Collect client details.", ["draft_email", "send_email"], false, "Collect the details a client project needs."),
  documents: agent("admin", "Documents agent", "Prepare client folders.", ["draft_document", "file_document"], false, "Keep client documents prepared and filed."),
  scheduling: agent("admin", "Scheduling agent", "Propose meetings.", ["draft_invite"], false, "Propose meeting times and invites."),
  triage: agent("admin", "Inbox agent", "Sort mail and draft replies.", ["draft_email", "file_document"], false, "Sort incoming mail and draft replies."),
  admin_coordinator: agent("admin", "Admin Operations Coordinator", "Coordinate internal administrative workflows and compile status reports.", ["draft_document", "file_document", "create_task"], false,
    "Manage cross-department administrative coordination and prepare operational summaries.", "/glb/smartgirl.glb"),
  compliance_auditor: agent("admin", "Compliance & Policy Auditor", "Review administrative documents against office policies.", ["file_document", "draft_document"], false,
    "Review office records and draft compliance checks."),
  facility_manager: agent("admin", "Facility & Logistics Manager", "Track office facilities, equipment logs and supply requests.", ["create_task", "file_document"], false,
    "Coordinate office facility requests and logistics paperwork."),
  records_clerk: agent("admin", "Records & Filing Clerk", "Maintain structured office document filing systems.", ["file_document", "draft_document"], false,
    "Organize and file administrative paperwork and project records."),
  correspondence_officer: agent("admin", "Correspondence Officer", "Draft official office memos, notices, and letters.", ["draft_email", "draft_document"], false,
    "Draft official administrative correspondence and staff notices."),
  executive_scheduler: agent("admin", "Executive Scheduler & Calendar Officer", "Manage executive schedules, meetings, and appointments.", ["draft_invite", "create_task"], false,
    "Coordinate appointments, executive calendars, and scheduling logistics."),
  office_archivist: agent("admin", "Office Archivist", "Maintain archival records and historical document indices.", ["file_document", "draft_document"], false,
    "Preserve historical records, office archives, and catalogued indices."),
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
  x_media: agent("communications", "X / Twitter media relationship agent", "Monitor X conversations and publish approved posts.", ["draft_document", "post_x", "create_task"], false,
    "Own X media relationships: engage accounts and publish approved tweets."),
  linkedin_media: agent("communications", "LinkedIn media relationship agent", "Monitor LinkedIn professional feed and publish approved updates.", ["draft_document", "post_linkedin", "create_task"], false,
    "Own LinkedIn professional networking: share updates and articles."),
  facebook_publisher: agent("communications", "Facebook publisher", "Publish approved posts to Facebook pages.", ["draft_document", "send_social", "create_task"], false,
    "Publish approved posts to office Facebook pages."),
  instagram_publisher: agent("communications", "Instagram publisher", "Publish approved visual updates to Instagram.", ["draft_document", "send_social", "create_task"], false,
    "Publish visual updates and stories to Instagram."),
  tiktok_publisher: agent("communications", "TikTok publisher", "Publish approved video updates to TikTok.", ["draft_document", "send_social", "create_task"], false,
    "Publish video content and updates to TikTok."),
  blog_publisher: agent("communications", "Company Blog publisher", "Publish approved articles to the company blog.", ["draft_document", "send_social", "create_task"], false,
    "Publish blog posts and announcements."),
  youtube_publisher: agent("communications", "YouTube publisher", "Publish video updates to YouTube.", ["draft_document", "send_social", "create_task"], false,
    "Publish video announcements and summaries to YouTube."),
  social_publisher: agent("communications", "Social channel publisher", "Publish approved posts to any social channel added in Settings.", ["draft_document", "send_social", "create_task"], false,
    "Publish approved posts to the social channels the office has configured."),
  invoices: agent("finance", "Invoice agent", "Extract invoice fields exactly as written.", ["post_entry"], true, "Read supplier invoices without changing any figure."),
  billing: agent("finance", "Billing agent", "Draft invoices.", ["draft_document"], true, "Draft client invoices for human review."),
  financial_controller: agent("finance", "Financial Controller", "Review ledger entries, reconcile accounts and oversee audits.", ["post_entry", "draft_document"], true, "Manage financial controls, ledger reconciliation and audits."),
  expense_auditor: agent("finance", "Expense & Reimbursement Auditor", "Review and audit staff expense claims against office policy.", ["file_document", "create_task"], false, "Verify travel and operational expense claims."),
  treasury_officer: agent("finance", "Treasury & Cash Flow Officer", "Monitor cash flow projections and bank liquidity.", ["draft_document", "create_task"], true, "Track cash reserves and manage bank liquidity reports."),
  payroll_specialist: agent("finance", "Payroll & Compensation Specialist", "Process monthly payroll summaries and compensation records.", ["draft_document", "post_entry"], true, "Prepare salary disbursements and payroll records."),

  sales: agent("sales", "Sales agent", "Update the CRM and draft cover notes.", ["update_crm", "draft_email"], false, "Keep the CRM current and draft sales follow-ups."),
  lead_qualification: agent("sales", "Lead Qualification Specialist", "Qualify inbound sales leads and score opportunities.", ["update_crm", "create_task"], false, "Assess inbound prospects and score sales opportunities."),
  proposal_writer: agent("sales", "Proposal & Bid Writer", "Draft comprehensive commercial proposals and pricing estimates.", ["draft_document", "update_crm"], false, "Prepare customized commercial bids and client proposals."),
  client_retention: agent("sales", "Client Retention Officer", "Monitor account health and coordinate renewal outreach.", ["create_task", "draft_email"], false, "Nurture existing accounts and coordinate renewal check-ins."),
  sales_analyst: agent("sales", "Sales Pipeline Analyst", "Analyze conversion metrics and forecast quarterly sales.", ["draft_document", "create_task"], false, "Track sales pipeline performance and generate revenue reports."),

  it_manager: { ...agent("it", "IT Support Manager", "Plan and oversee IT repair tickets.", ["create_task", "draft_document", "file_document"], false, "Manage IT technician dispatch and repair workflow."), manager: true },
  it_triage: agent("it", "IT Support Technician", "Diagnose hardware/network issues and log repairs.", ["create_task", "file_document"], false, "Diagnose and log equipment repairs."),
  it_reply: agent("it", "IT Helpdesk Responder", "Send IT ticket resolution notices via WhatsApp.", ["draft_document", "send_whatsapp"], false, "Send resolution updates to users on WhatsApp."),
  network_security: agent("it", "Network Security Engineer", "Monitor firewall logs, access controls and security incidents.", ["create_task", "file_document"], false, "Safeguard office network infrastructure and analyze security alerts."),
  cloud_admin: agent("it", "Cloud Infrastructure Administrator", "Manage server deployments, backups and server uptime.", ["create_task", "file_document"], false, "Oversee cloud servers, container deployments and automated backups."),
  devops_engineer: agent("it", "DevOps & Release Engineer", "Automate CI/CD pipelines and deployment releases.", ["create_task", "draft_document"], false, "Streamline software deployments and integration pipelines."),
  helpdesk_dispatcher: agent("it", "Helpdesk Dispatcher", "Assign incoming technical tickets to specialized engineers.", ["create_task", "send_whatsapp"], false, "Route technical support requests and track SLA compliance."),

  marketing_lead: { ...agent("marketing", "Marketing Director", "Plan marketing campaigns and brand strategy.", ["create_task", "draft_document"], false, "Lead overall brand positioning and multi-channel campaign strategy."), manager: true },
  content_creator: agent("marketing", "Content & Copywriter", "Draft engaging blog posts, newsletters and marketing copy.", ["draft_document", "create_task"], false, "Produce compelling marketing copy, newsletters and articles."),
  seo_specialist: agent("marketing", "SEO & Growth Specialist", "Optimize website content for search visibility and organic traffic.", ["create_task", "draft_document"], false, "Enhance search engine rankings and organic growth metrics."),
  brand_designer: agent("marketing", "Brand & Visual Designer", "Coordinate visual branding assets and campaign graphics.", ["draft_document", "file_document"], false, "Create brand guidelines, graphic assets and visual collateral."),
  email_marketer: agent("marketing", "Email Campaign Manager", "Design and schedule targeted email marketing campaigns.", ["draft_email", "send_email"], false, "Execute newsletter campaigns and subscriber outreach."),

  legal_lead: { ...agent("legal", "General Counsel", "Oversee legal compliance, contracts, and regulatory matters.", ["draft_document", "file_document"], false, "Manage corporate legal strategy and compliance standards."), manager: true },
  contract_analyst: agent("legal", "Contract Review Specialist", "Review vendor agreements, NDAs and client contracts.", ["file_document", "draft_document"], false, "Analyze legal agreements and highlight contractual risks."),
  regulatory_officer: agent("legal", "Regulatory Compliance Officer", "Ensure adherence to industry regulations and data privacy laws.", ["file_document", "create_task"], false, "Monitor regulatory changes and compliance mandates."),
  litigation_coordinator: agent("legal", "Litigation & Dispute Coordinator", "Manage external counsel correspondence and case files.", ["file_document", "create_task"], false, "Organize dispute records and coordinate legal proceedings."),

  operations_lead: { ...agent("operations", "Chief Operating Officer", "Direct overall office operations and workflow efficiency.", ["create_task", "draft_document"], false, "Oversee day-to-day business operations and process optimization."), manager: true },
  supply_chain: agent("operations", "Supply Chain Coordinator", "Manage vendor fulfillment, inventory levels, and logistics.", ["create_task", "file_document"], false, "Coordinate inventory replenishment and vendor deliveries."),
  quality_assurance: agent("operations", "Quality Assurance Inspector", "Audit operational outputs and service delivery standards.", ["file_document", "create_task"], false, "Inspect operational quality and enforce standard operating procedures."),
  facilities_coordinator: agent("operations", "Facilities & Workplace Coordinator", "Manage office workspace allocation and vendor maintenance.", ["create_task", "file_document"], false, "Coordinate workspace maintenance and office vendor services."),

  counter_lead: { ...agent("counter", "Counter Services Manager", "Oversee counter service queues and customer queues.", ["create_task", "draft_document"], false, "Manage counter service workflow and staff scheduling."), manager: true },
  counter_cashier: agent("counter", "Counter Cashier & Teller", "Process counter cash payments and issue receipts.", ["post_entry", "draft_document"], true, "Handle counter transactions and payment receipts."),
  counter_advisor: agent("counter", "Counter Support Advisor", "Assist visitors with counter inquiries and forms.", ["draft_document", "create_task"], false, "Provide front-line customer assistance at the counter."),

  care_lead: { ...agent("customer-care", "Customer Care Manager", "Manage customer satisfaction metrics and support escalation.", ["create_task", "draft_email"], false, "Oversee customer support escalation and service quality."), manager: true },
  care_responder: agent("customer-care", "Customer Care Specialist", "Resolve customer inquiries and process feedback tickets.", ["draft_email", "send_whatsapp"], false, "Respond to customer support requests and resolve issues."),
  care_retention: agent("customer-care", "Customer Advocacy Officer", "Follow up with dissatisfied customers and secure satisfaction.", ["create_task", "draft_email"], false, "Nurture customer relationships and handle advocacy follow-ups."),

  logistics_lead: { ...agent("delivery-logistics", "Logistics Operations Manager", "Oversee shipping schedules, freight forwarders and dispatch.", ["create_task", "file_document"], false, "Manage shipping logistics and delivery dispatch."), manager: true },
  logistics_dispatcher: agent("delivery-logistics", "Dispatch & Delivery Coordinator", "Coordinate courier routes and track package delivery.", ["create_task", "draft_document"], false, "Schedule deliveries and track dispatch milestones."),
  logistics_inventory: agent("delivery-logistics", "Warehouse Inventory Specialist", "Manage warehouse stock levels and incoming shipment logs.", ["file_document", "create_task"], false, "Audit warehouse inventory and verify shipment receipts."),

  front_lead: { ...agent("front-desk", "Front Desk Supervisor", "Oversee front lobby operations and guest services.", ["create_task", "draft_invite"], false, "Manage lobby workflow and visitor reception staff."), manager: true },
  front_concierge: agent("front-desk", "Front Desk Concierge", "Greet visitors, issue guest badges and coordinate appointments.", ["draft_invite", "create_task"], false, "Welcome guests and coordinate visitor appointments."),
  front_communications: agent("front-desk", "Lobby Communications Officer", "Handle incoming lobby phone inquiries and switchboard routing.", ["draft_email", "create_task"], false, "Manage switchboard inquiries and visitor notifications."),

  pr_lead: { ...agent("public-relations", "PR Director", "Manage media relations, press releases and brand reputation.", ["draft_document", "send_email"], false, "Oversee press releases and public communications strategy."), manager: true },
  pr_writer: agent("public-relations", "Press & Media Copywriter", "Draft press releases, media kits and public announcements.", ["draft_document", "file_document"], false, "Compose press announcements and media statements."),
  pr_outreach: agent("public-relations", "Media Outreach Coordinator", "Connect with journalists and pitch stories to media outlets.", ["draft_email", "create_task"], false, "Coordinate media pitches and press distribution lists."),

  reception_lead: { ...agent("reception", "Head Receptionist", "Manage reception desk schedule and visitor reception flow.", ["draft_invite", "create_task"], false, "Coordinate reception staff and front entrance traffic."), manager: true },
  reception_host: agent("reception", "Visitor Receptionist", "Register guests, check appointments and issue visitor badges.", ["draft_invite", "file_document"], false, "Check in office visitors and maintain guest logs."),
  reception_coordinator: agent("reception", "Executive Reception Coordinator", "Manage VIP visitor visits and executive lounge coordination.", ["draft_invite", "create_task"], false, "Coordinate VIP visits and hospitality arrangements."),

  security_lead: { ...agent("security", "Chief Security Officer", "Oversee office security protocols, patrols and access control.", ["create_task", "file_document"], true, "Manage physical security operations and guard patrols."), manager: true },
  security_monitor: agent("security", "CCTV & Access Control Operator", "Monitor security cameras, badge access logs and visitor security.", ["create_task", "file_document"], false, "Observe surveillance feeds and monitor entry logs."),
  security_patrol: agent("security", "Facility Security Guard", "Conduct security patrols and incident reporting.", ["create_task", "file_document"], false, "Perform physical security patrols and log incident reports."),

  showroom_lead: { ...agent("showroom", "Showroom Manager", "Manage showroom display layout, product exhibits and staff.", ["create_task", "draft_document"], false, "Oversee showroom merchandising and client walkthroughs."), manager: true },
  showroom_host: agent("showroom", "Showroom Host & Consultant", "Demonstrate products and assist showroom visitors.", ["draft_document", "create_task"], false, "Guide visitors through product displays and demos."),
  showroom_coordinator: agent("showroom", "Showroom Inventory & Merchandiser", "Maintain sample inventory and display presentation.", ["file_document", "create_task"], false, "Organize product samples and maintain display catalogs."),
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
  { key: "admin_coordinator", label: "Admin Operations Coordinator", title: "Admin Operations Coordinator",
    purpose: "Coordinate internal administrative workflows and compile status reports.",
    job: "Manage cross-department administrative coordination and prepare operational summaries.",
    department: "admin", level: "*", may: ["draft_document", "file_document", "create_task"] },
  { key: "compliance_auditor", label: "Compliance & Policy Auditor", title: "Compliance & Policy Auditor",
    purpose: "Review administrative documents against office policies.",
    job: "Review office records and draft compliance checks.",
    department: "admin", level: "*", may: ["file_document", "draft_document"] },
  { key: "facility_manager", label: "Facility & Logistics Manager", title: "Facility & Logistics Manager",
    purpose: "Track office facilities, equipment logs and supply requests.",
    job: "Coordinate office facility requests and logistics paperwork.",
    department: "admin", level: "*", may: ["create_task", "file_document"] },
  { key: "records_clerk", label: "Records & Filing Clerk", title: "Records & Filing Clerk",
    purpose: "Maintain structured office document filing systems.",
    job: "Organize and file administrative paperwork and project records.",
    department: "admin", level: "*", may: ["file_document", "draft_document"] },
  { key: "correspondence_officer", label: "Correspondence Officer", title: "Correspondence Officer",
    purpose: "Draft official office memos, notices, and letters.",
    job: "Draft official administrative correspondence and staff notices.",
    department: "admin", level: "*", may: ["draft_email", "draft_document"] },
  { key: "x_media", label: "X / Twitter media relationship", title: "X / Twitter media relationship agent",
    purpose: "Own X media relationships: engage accounts and publish approved tweets.",
    job: "Monitor X conversations and mentions. Draft updates and replies, and publish them only after approval.",
    department: "communications", level: "*", may: ["draft_document", "post_x", "create_task"] },
  { key: "linkedin_media", label: "LinkedIn media relationship", title: "LinkedIn media relationship agent",
    purpose: "Own LinkedIn professional networking: share updates and articles.",
    job: "Monitor LinkedIn updates, draft professional announcements and articles, and publish them only after approval.",
    department: "communications", level: "*", may: ["draft_document", "post_linkedin", "create_task"] },
  { key: "facebook_publisher", label: "Facebook publisher", title: "Facebook publisher",
    purpose: "Publish approved posts to office Facebook pages.",
    job: "Draft and publish approved announcements to Facebook pages.",
    department: "communications", level: "*", may: ["draft_document", "send_social", "create_task"] },
  { key: "instagram_publisher", label: "Instagram publisher", title: "Instagram publisher",
    purpose: "Publish visual updates and stories to Instagram.",
    job: "Draft and publish approved visual updates to Instagram.",
    department: "communications", level: "*", may: ["draft_document", "send_social", "create_task"] },
  { key: "tiktok_publisher", label: "TikTok publisher", title: "TikTok publisher",
    purpose: "Publish video content and updates to TikTok.",
    job: "Draft and publish approved short video updates to TikTok.",
    department: "communications", level: "*", may: ["draft_document", "send_social", "create_task"] },
  { key: "blog_publisher", label: "Company Blog publisher", title: "Company Blog publisher",
    purpose: "Publish blog posts and announcements.",
    job: "Draft and publish approved company blog posts and official statements.",
    department: "communications", level: "*", may: ["draft_document", "send_social", "create_task"] },
  { key: "youtube_publisher", label: "YouTube publisher", title: "YouTube publisher",
    purpose: "Publish video announcements and summaries to YouTube.",
    job: "Draft and publish video metadata and updates to YouTube.",
    department: "communications", level: "*", may: ["draft_document", "send_social", "create_task"] },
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
