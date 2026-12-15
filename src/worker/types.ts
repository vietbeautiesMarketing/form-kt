import type { AuthUser } from '../shared/schema';

export interface Env {
  DB: D1Database;
  BUCKET: R2Bucket;
  ASSETS: Fetcher;
  ENVIRONMENT?: string;
  APP_BASE_URL?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
  TELEGRAM_THREAD_ID?: string;
  GOOGLE_CLIENT_ID?: string;
  ADMIN_EMAILS?: string;
  SESSION_SECRET?: string;
}

export interface AppVariables {
  user: AuthUser;
}
