export type ConfigValue = string | number | boolean;
export type PluginConfig = Record<string, ConfigValue>;
export interface ConfigField {
  type: 'string' | 'number' | 'boolean';
  title: string;
  description?: string;
  default?: ConfigValue;
  enum?: string[];
  minimum?: number;
  maximum?: number;
  format?: 'uri';
}
export interface Manifest {
  id: string;
  name: string;
  version: string;
  author: string;
  description: string;
  entry: string;
  runtime: 'quickjs';
  permissions: { network: string[]; input?: boolean };
  configSchema: { type: 'object'; properties: Record<string, ConfigField>; required?: string[] };
  schedule: { intervalMinutes: number; cacheTtlSeconds: number };
  outputMapping: Record<string, string>;
  icon: string;
  license: string;
  category: string;
  homepage?: string;
}
export interface Plugin {
  id: string;
  manifest: Manifest;
  ownerId: string;
  status: 'published' | 'unlisted';
  activeVersion: string;
  verified: boolean;
  createdAt: string;
}
export interface PluginVersion {
  id: string;
  pluginId: string;
  manifest: Manifest;
  code: string;
  checksum: string;
  signature: string;
  status: 'draft' | 'pending' | 'approved' | 'rejected';
  reviewNote: string;
  createdAt: string;
}
export interface FeedItem {
  id: string;
  sourcePluginId: string;
  sourceName: string;
  title: string;
  summary: string;
  url: string;
  coverUrl?: string;
  author: string;
  publishedAt: string;
  tags: string[];
  hotScore: number;
  raw: Record<string, unknown>;
  demo: boolean;
  createdAt: string;
}
export interface Installation {
  id: string;
  userId: string;
  pluginId: string;
  version: string;
  enabled: boolean;
  config: PluginConfig;
  lastFetchedAt: string | null;
  nextRunAt: string;
  failures: number;
  lastError: string | null;
  refreshMinutes?: number | null;
  inputSnapshot?: Record<string, unknown> | null;
}
export interface User { id: string; name: string; email: string; passwordHash: string; role: 'reader' | 'admin'; createdAt: string }
export interface Session { id: string; userId: string; expiresAt: string }
export interface Interaction { id: string; userId: string; itemId: string; saved: boolean; liked: boolean; readAt: string | null }
export interface Delivery { id: string; installationId: string; itemId: string }
export interface FetchJob { id: string; installationId: string; pluginId: string; userId: string; status: 'queued' | 'running' | 'success' | 'failed'; count: number; duration: number; error: string | null; createdAt: string; finishedAt: string | null }
export interface FetchLog { id: string; jobId: string; level: string; message: string; createdAt: string }
export interface Report { id: string; userId: string; pluginId: string; reason: string; status: 'open' | 'resolved'; createdAt: string }
export interface Notification { id: string; userId: string; title: string; body: string; read: boolean; createdAt: string }
export interface Rating { id: string; userId: string; pluginId: string; score: number }
export interface AnalyticsEvent { id: string; userId: string; itemId: string; kind: 'impression' | 'click' | 'outbound'; createdAt: string }
export interface BlockedDomain { id: string; domain: string; reason: string; createdAt: string }
export interface State {
  users: User[]; sessions: Session[]; plugins: Plugin[]; versions: PluginVersion[];
  installations: Installation[]; items: FeedItem[]; deliveries: Delivery[]; interactions: Interaction[];
  jobs: FetchJob[]; logs: FetchLog[]; reports: Report[]; notifications: Notification[];
  ratings: Rating[]; events: AnalyticsEvent[]; blockedDomains: BlockedDomain[];
}
export interface PluginView extends Plugin {
  installation?: Installation;
  installs: number;
  rating: number;
  ratingCount: number;
}
export interface ItemView extends FeedItem { saved: boolean; liked: boolean; readAt: string | null }
export type PublicUser = Omit<User, 'passwordHash'>;

/** The complete host capability surface available to QuickJS plugin code. */
export interface PluginContext {
  input(): Promise<Record<string, unknown> | null>;
  fetch(url: string): Promise<{ ok: boolean; status: number; text(): Promise<string>; json(): Promise<unknown> }>;
  logger: { info(message: string): Promise<void>; warn(message: string): Promise<void>; error(message: string): Promise<void> };
  cache: { get(key: string): Promise<unknown | null>; set(key: string, value: unknown, ttlSeconds?: number): Promise<void> };
  parseFeed(xml: string): Promise<Record<string, unknown>[]>;
  env: Readonly<Record<string, never>>;
  timeout: number;
  rateLimit: Readonly<{ maxRequests: number }>;
}
export type FetchFeed = (config: PluginConfig, context: PluginContext) => Promise<Record<string, unknown>[]>;
