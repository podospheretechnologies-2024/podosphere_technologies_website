import 'server-only';
import { z } from 'zod';

const serverEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  APP_URL: z.url().default('http://localhost:3000'),
  // MySQL 8.4 (docker-compose). phpMyAdmin: http://localhost:8086
  DATABASE_URL: z.string().startsWith('mysql://', 'must be a mysql:// URL'),
  REDIS_URL: z.url(),
  STORAGE_PROVIDER: z.enum(['local']).default('local'),
  UPLOAD_DIRECTORY: z.string().min(1).default('uploads'),
  ENCRYPTION_KEY: z.string().min(32, 'must be at least 32 characters'),
  // Signs the login session cookie (HS256).
  SESSION_SECRET: z.string().min(32, 'must be at least 32 characters'),
  // Podo AI default text provider is Claude; switched off while no key is set. Admins can
  // override the provider + key per client / workspace in the UI (SocialAiSettings); these env
  // values are the final fallback and the defaults used when a stored config omits a model.
  ANTHROPIC_API_KEY: z.string().optional(),
  ANTHROPIC_MODEL: z.string().min(1).default('claude-opus-5'),
  AI_DEFAULT_MONTHLY_BUDGET_USD: z.coerce.number().positive().default(50),
  // OpenAI: image generation (always) + optional text provider. Optional.
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_MODEL: z.string().min(1).default('gpt-4o'),
  OPENAI_IMAGE_MODEL: z.string().min(1).default('gpt-image-1'),
  // Gemini (Google Generative Language): optional text + image provider.
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().min(1).default('gemini-3-flash-preview'),
  GEMINI_IMAGE_MODEL: z.string().min(1).default('gemini-2.5-flash-image'),
  // AI voice and AI clips. Prices for them are in config/ai-media.ts: change both together.
  GEMINI_TTS_MODEL: z.string().min(1).default('gemini-3.8-flash-tts'),
  GEMINI_VIDEO_MODEL: z.string().min(1).default('gemini-omni-1.2-flash'),
  // F13: vision alt + caption ideas on media upload. Soft-fails when off or when keys fail.
  // unset = on when ANTHROPIC_API_KEY or OPENAI_API_KEY is set.
  MEDIA_VISION_ENABLED: z.enum(['true', 'false']).optional(),
  // Meta (Facebook / Instagram). See PODO_SOCIAL.md sections 8–10.
  META_GRAPH_VERSION: z.string().default('v26.0'),
  META_APP_SECRET: z.string().optional(),
  META_PAGE_ID: z.string().optional(),
  META_AD_ACCOUNT_ID: z.string().optional(),
  // Bootstrap only: agency `me/adaccounts` sync. Per-account tokens live on AdAccount.accessTokenEncrypted;
  // the ads worker and live Graph reads never fall back to this env value.
  META_SYSTEM_USER_TOKEN: z.string().optional(),
  // Dev only: Graph API Explorer user token for quick testing. Ignored in production.
  META_TEST_USER_TOKEN: z.string().optional(),
  // Meta webhook verify token (WhatsApp + Page callbacks).
  META_WEBHOOK_VERIFY_TOKEN: z.string().optional(),
  // WhatsApp Cloud API: system user token with whatsapp_business_messaging + whatsapp_business_management.
  WHATSAPP_ACCESS_TOKEN: z.string().optional(),
  WHATSAPP_PHONE_NUMBER_ID: z.string().optional(),
  // Needed to list message templates; sending plain text works without it.
  WHATSAPP_WABA_ID: z.string().optional(),
  // Route B: forward Meta WhatsApp webhooks to PodoCRM (Meta URL stays on Social).
  PODOCRM_WHATSAPP_WEBHOOK_URL: z.url().optional(),
  // Set to "false" to disable forwarding. Default: on in production (uses URL or built-in default).
  PODOCRM_WHATSAPP_FORWARD: z.enum(['true', 'false']).optional(),
  // PodoCRM API base for WhatsApp sync link/ping/echo (no trailing slash required).
  PODOCRM_API_BASE_URL: z.url().optional(),
  // Google Sheets plug (OAuth). Optional — Connect stays disabled until both are set.
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  // Public YouTube videos on the Trends page. Optional: see docs/TRENDING_REELS.md.
  YOUTUBE_API_KEY: z.string().trim().optional(),
  // Google Ads connector. Set these to run Ads on its own OAuth client, so the Google Ads access
  // level can sit on a separate Cloud project without touching YouTube / GBP / Sheets. Unset falls
  // back to the GOOGLE_CLIENT_* pair above. Connect needs only a client id + secret.
  GOOGLE_ADS_CLIENT_ID: z.string().optional(),
  GOOGLE_ADS_CLIENT_SECRET: z.string().optional(),
  // Google Analytics (Growth Desk). Its own OAuth client on the company Cloud project (Internal
  // consent screen). Unset falls back to the GOOGLE_CLIENT_* pair above.
  GOOGLE_GA4_CLIENT_ID: z.string().optional(),
  GOOGLE_GA4_CLIENT_SECRET: z.string().optional(),
  // Google Sheets plug + content calendar. Its own OAuth client on the company Cloud project (Internal),
  // can be the same client as GA4. Unset falls back to the GOOGLE_CLIENT_* pair above.
  GOOGLE_SHEETS_CLIENT_ID: z.string().optional(),
  GOOGLE_SHEETS_CLIENT_SECRET: z.string().optional(),
  // Access level is granted per Google Cloud project; developer tokens were sunset 9 Sep 2026.
  // Keep this set only if a legacy token is still in use; it is sent as developer-token when present.
  GOOGLE_ADS_DEVELOPER_TOKEN: z.string().optional(),
  // Manager (MCC) customer id; sent as login-customer-id when accounts are reached through it. Google
  // shows it with dashes and wants digits only.
  GOOGLE_ADS_LOGIN_CUSTOMER_ID: z
    .string()
    .transform((id) => id.replace(/\D/g, ''))
    .optional(),
  GOOGLE_ADS_API_VERSION: z.string().optional(),
  // Shopify Admin GraphQL API version for the Growth Desk store connection (custom-app tokens per client).
  SHOPIFY_API_VERSION: z.string().regex(/^\d{4}-\d{2}$/).default('2026-07'),
  // Pinterest (OAuth + /v5/pins). Optional — Connect stays disabled until both are set.
  PINTEREST_CLIENT_ID: z.string().optional(),
  PINTEREST_CLIENT_SECRET: z.string().optional(),
  // LinkedIn company pages. An OAuth app of their own: LinkedIn does not allow the page permissions
  // on the app of the personal profile (LINKEDIN_CLIENT_*). Optional, like that one.
  LINKEDIN_PAGE_CLIENT_ID: z.string().optional(),
  LINKEDIN_PAGE_CLIENT_SECRET: z.string().optional(),
  // Meta app id for WhatsApp Embedded Signup (client-side FB.login).
  META_APP_ID: z.string().optional(),
  WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID: z.string().optional(),
  // Razorpay subscriptions / orders. Optional — checkout soft-fails until keys are set.
  // Webhook: /api/webhooks/razorpay (charged → active; halted → past_due; cancelled → cancelled). See ops-runbook.
  RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional(),
  // Razorpay Plan IDs (dashboard → Subscriptions → Plans). Set → real subscription; unset → one-time order.
  RAZORPAY_PLAN_SOLO: z.string().optional(),
  RAZORPAY_PLAN_AGENCY_STARTER: z.string().optional(),
  RAZORPAY_PLAN_AGENCY_GROWTH: z.string().optional(),
  RAZORPAY_PLAN_AGENCY_PRO: z.string().optional(),
  // GST invoices (seller GSTIN + optional state code for tax split + rate %).
  BILLING_SELLER_GSTIN: z.string().optional(),
  BILLING_SELLER_STATE: z.string().optional(),
  BILLING_GST_PERCENT: z.coerce.number().nonnegative().optional(),
  // WhatsApp broadcast cost estimate (paise per template message). Default 80 (₹0.80).
  WHATSAPP_BROADCAST_RATE_PAISE: z.coerce.number().nonnegative().optional(),
  // Local development only: "true" lets the Operations portal link use a localhost / private
  // address. See `allowPrivatePortalUrl`; any other value is off.
  OPS_PORTAL_ALLOW_PRIVATE_URL: z.string().optional(),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

let cachedEnv: ServerEnv | undefined;

/**
 * The Operations portal may live on a private address only in local development: the switch is
 * "true", NODE_ENV is not production, and this app itself is served from localhost.
 */
export function allowPrivatePortalUrl(): boolean {
  const env = getServerEnv();
  return (
    env.OPS_PORTAL_ALLOW_PRIVATE_URL === 'true' &&
    env.NODE_ENV !== 'production' &&
    ['localhost', '127.0.0.1'].includes(new URL(env.APP_URL).hostname)
  );
}

export function getServerEnv(): ServerEnv {
  if (cachedEnv) {
    return cachedEnv;
  }

  const parsed = serverEnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid server environment variables:\n${issues}`);
  }

  cachedEnv = parsed.data;
  return cachedEnv;
}
