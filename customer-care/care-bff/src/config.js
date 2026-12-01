import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

const trim = (url) => (url || '').replace(/\/+$/, '');

/** A percentage 0-100. Empty or not a number gives 0. */
const percent = (v) => {
  const n = Number(v || 0);
  return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 0;
};

/**
 * Reads the settings from environment variables (ARCHITECTURE.md section 8).
 * COOKIE_SECRET, COOKIE_SECURE, ENV_NAME, PART_TIMEOUT_MS, WRITE_TIMEOUT_MS and CARE_NEXT_PERCENT are care-bff settings.
 */
export function loadConfig(env = process.env) {
  const jwtSecret = env.JWT_SECRET || 'dev-only-change-me';
  return {
    service: 'care-bff',
    version: env.SERVICE_VERSION || pkg.version,
    port: Number(env.PORT || 8080),
    host: env.HOST || '0.0.0.0',
    jwtSecret,
    cookieSecret: env.COOKIE_SECRET || `${jwtSecret}:care-bff-cookie`,
    cookieSecure: env.COOKIE_SECURE === 'true',
    envName: env.ENV_NAME || 'local',
    identityUrl: trim(env.IDENTITY_URL || 'http://identity-service:8080'),
    vehicleUrl: trim(env.VEHICLE_URL || 'http://vehicle-service:8080'),
    chargingUrl: trim(env.CHARGING_URL || 'http://charging-service:8080'),
    aftersalesUrl: trim(env.AFTERSALES_URL || 'http://aftersales-service:8080'),
    notificationUrl: trim(env.NOTIFICATION_URL || 'http://notification-service:8080'),
    // battery-insights-service is in development (vehicle-data/). Until it exists, a stand-in answers for it.
    batteryInsightsUrl: trim(env.BATTERY_INSIGHTS_URL || 'http://upstream-sim:8080'),
    crmBaseUrl: trim(env.CRM_BASE_URL || 'http://upstream-sim:8080'),
    crmApiToken: env.CRM_API_TOKEN || '',
    gatewayPublicUrl: trim(env.GATEWAY_PUBLIC_URL || 'http://localhost:8000'),
    partTimeoutMs: Number(env.PART_TIMEOUT_MS || 3000),
    writeTimeoutMs: Number(env.WRITE_TIMEOUT_MS || 15000),
    nextPercent: percent(env.CARE_NEXT_PERCENT),
  };
}
