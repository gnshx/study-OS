export const API_ENV = Symbol('API_ENV');
export const API_LOGGER = Symbol('API_LOGGER');
export const DATABASE_SERVICE = Symbol('DATABASE_SERVICE');
export const REDIS_HEALTH = Symbol('REDIS_HEALTH');
export const AUTH_VERIFIER = Symbol('AUTH_VERIFIER');
export const STORAGE_SERVICE = Symbol('STORAGE_SERVICE');
export const AI_WORKER_CLIENT = Symbol('AI_WORKER_CLIENT');

export const API_VERSION = '0.1.0';
export const GLOBAL_API_PREFIX = 'api/v1';
export const DEFAULT_DEV_FIXTURE_ISSUER = 'https://dev-fixture.studyos.local';

export interface RedisHealthChecker {
  ping(): Promise<string>;
  quit?(): Promise<string>;
  disconnect?(): void;
}
