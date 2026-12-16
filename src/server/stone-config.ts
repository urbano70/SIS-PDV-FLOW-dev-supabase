export function stoneAccountBelongsToTenant(accountId: string, tenantId: string, env: NodeJS.ProcessEnv = process.env): boolean {
  if (!accountId || !tenantId || tenantId === 'default') return false;
  try {
    const mappings = env.STONE_ACCOUNT_TENANTS_JSON ? JSON.parse(env.STONE_ACCOUNT_TENANTS_JSON) : {};
    if (mappings && typeof mappings === 'object' && !Array.isArray(mappings) && mappings[accountId] === tenantId) return true;
  } catch { return false; }
  return env.STONE_ACCOUNT_ID === accountId && env.STONE_TENANT_ID === tenantId;
}

export interface StonePosConfig {
  accountId: string;
  terminalSerial: string;
  mode: 'listed' | 'direct';
  serviceRefererName: string;
  missing: string[];
}

export function resolveStonePosConfig(
  tenantId: string,
  config: { stoneTerminalSerial?: unknown; stoneOrderMode?: unknown } = {},
  env: NodeJS.ProcessEnv = process.env,
): StonePosConfig {
  const accounts = new Set<string>();
  if (env.STONE_ACCOUNT_ID && stoneAccountBelongsToTenant(env.STONE_ACCOUNT_ID, tenantId, env)) accounts.add(env.STONE_ACCOUNT_ID);
  try {
    const mappings = JSON.parse(env.STONE_ACCOUNT_TENANTS_JSON || '{}');
    if (mappings && typeof mappings === 'object' && !Array.isArray(mappings)) {
      for (const [account, tenant] of Object.entries(mappings)) {
        if (tenant === tenantId && tenantId && tenantId !== 'default') accounts.add(account);
      }
    }
  } catch { /* Fail closed below; never use a browser-supplied Account. */ }
  const missing: string[] = [];
  const accountId = accounts.size === 1 ? [...accounts][0] : '';
  if (!accountId) missing.push(accounts.size > 1 ? 'STONE_ACCOUNT_AMBIGUOUS' : 'STONE_ACCOUNT_TENANT_BINDING');
  const terminalSerial = typeof config.stoneTerminalSerial === 'string' ? config.stoneTerminalSerial.trim() : '';
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(terminalSerial)) missing.push('STONE_TERMINAL_SERIAL');
  const rawMode = config.stoneOrderMode;
  const mode = rawMode === 'direct' ? 'direct' : 'listed';
  if (rawMode !== undefined && rawMode !== 'listed' && rawMode !== 'direct') missing.push('STONE_ORDER_MODE');
  const serviceRefererName = (env.STONE_SERVICE_REFERER_NAME || '').trim();
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(serviceRefererName)) missing.push('STONE_SERVICE_REFERER_NAME');
  let key: unknown;
  try {
    key = env.STONE_ACCOUNT_KEYS_JSON ? JSON.parse(env.STONE_ACCOUNT_KEYS_JSON)[accountId]
      : env.STONE_ACCOUNT_ID === accountId ? env.STONE_SECRET_KEY : null;
  } catch { /* Invalid map remains unconfigured. */ }
  if (typeof key !== 'string' || !/^sk_[A-Za-z0-9_-]+$/.test(key.trim())) missing.push('STONE_SECRET_KEY');
  else if (/^sk_test_/i.test(key.trim())) missing.push('STONE_POS_PRODUCTION_KEY');
  const username = env.STONE_WEBHOOK_USERNAME;
  const password = env.STONE_WEBHOOK_PASSWORD;
  if (!username || !password || username.includes(':') || /[\x00-\x1f\x7f]/.test(username + password) ||
      Buffer.byteLength(username) > 256 || Buffer.byteLength(password) > 4096) missing.push('STONE_WEBHOOK_CREDENTIALS');
  return { accountId, terminalSerial, mode, serviceRefererName, missing };
}
