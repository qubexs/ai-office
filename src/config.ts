import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().default(3000),
  HOST: z.string().default("127.0.0.1"),
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  APP_ORIGIN: z.url().default("http://localhost:3000"),
  // Encrypts saved API keys and tokens; read directly by secrets.ts.
  OFFICE_SECRET_KEY: z.string().min(32, "must be at least 32 characters").optional(),
  DATABASE_URL: z.string().startsWith("sqlite://", "must start with sqlite://"),
  MODEL_MODE: z.enum(["fake", "live"]).default("live"),
  ALLOW_FAKE_IN_PRODUCTION: z.string().optional(),
  LOCAL_URL: z.string().optional(),
  LOCAL_MODEL: z.string().optional(),
  LOCAL_KEY: z.string().optional(),
  LOCAL_ALLOWED_HOSTS: z.string().default(""),
  CLOUD_URL: z.string().optional(),
  CLOUD_MODEL: z.string().optional(),
  CLOUD_KEY: z.string().optional(),
  MAIL_PROVIDER: z.enum(["record", "gmail", "outlook"]).default("record"),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  GOOGLE_REFRESH_TOKEN: z.string().optional(),
  MS_TENANT_ID: z.string().min(1, "MS_TENANT_ID is required for Microsoft sign-in").optional(),
  MS_CLIENT_ID: z.string().optional(),
  MS_CLIENT_SECRET: z.string().optional(),
  MS_REFRESH_TOKEN: z.string().optional(),
  WEBHOOK_URL: z.string().optional(),
  WEBHOOK_SECRET: z.string().optional(),
  WHATSAPP_VERIFY_TOKEN: z.string().optional(),
  WHATSAPP_APP_SECRET: z.string().optional(),
  WHATSAPP_TOKEN: z.string().optional(),
  WHATSAPP_PHONE_NUMBER_ID: z.string().optional(),
  WHATSAPP_FLOOR: z.string().default("ground"),
  TELEGRAM_BOT_TOKEN: z.string().optional(),
  DISCORD_BOT_TOKEN: z.string().optional(),
  THREADS_ACCESS_TOKEN: z.string().optional(),
  THREADS_USER_ID: z.string().optional(),
  X_ACCESS_TOKEN: z.string().optional(),
  X_USER_ID: z.string().optional(),
  X_CLIENT_ID: z.string().optional(),
  LINKEDIN_ACCESS_TOKEN: z.string().optional(),
  LINKEDIN_USER_ID: z.string().optional(),
  LINKEDIN_CLIENT_ID: z.string().optional(),
  // Sign-in: Google and Microsoft reuse the app credentials above; generic OIDC has its own.
  OIDC_ISSUER: z.string().optional(),
  OIDC_CLIENT_ID: z.string().optional(),
  OIDC_CLIENT_SECRET: z.string().optional(),
  OIDC_LABEL: z.string().optional(),
  SSO_AUTO_CREATE: z.enum(["yes", "no"]).default("no"),
  SSO_DEFAULT_DEPARTMENT: z.string().default("admin"),
  SSO_DEFAULT_FLOOR: z.string().default("*"),
  OAUTH_ALLOWED_DOMAINS: z.string().default(""),
  WORKER_NAME: z.string().optional(),
  WORKER_DEPARTMENT: z.string().default("*"),
  WORKER_FLOOR: z.string().default("*"),
  // Dedicated background Node service for social / messaging extension sessions.
  EXTENSION_SERVICE_PORT: z.coerce.number().int().min(1).max(65535).default(3100),
  EXTENSION_SERVICE_URL: z.string().optional(),
  EXTENSION_SERVICE_SECRET: z.string().min(32).optional(),
  EXTENSION_SERVICE_AUTOSTART: z.enum(["yes", "no"]).default("yes"),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  // Empty values in .env mean "not set".
  const clean = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== ""));
  const config = schema.parse(clean);
  if (config.NODE_ENV === "production" && config.MODEL_MODE === "fake" && config.ALLOW_FAKE_IN_PRODUCTION !== "yes")
    throw new Error("MODEL_MODE=fake is not allowed in production");
  if (config.WEBHOOK_URL && (config.WEBHOOK_SECRET?.length ?? 0) < 32)
    throw new Error("WEBHOOK_SECRET must be at least 32 characters");
  return config;
}
