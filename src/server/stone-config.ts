const normalizedStoneAccount = (value: unknown): string => {
  const account = typeof value === 'string' ? value.trim() : '';
  return /^acc_[A-Za-z0-9_-]+$/.test(account) ? account.toLowerCase() : '';
};

function mappedStoneValue(mappings: unknown, accountId: string): unknown {
  if (!mappings || typeof mappings !== 'object' || Array.isArray(mappings)) return undefined;
  const normalized = normalizedStoneAccount(accountId);
  if (!normalized) return undefined;
  const entry = Object.entries(mappings as Record<string, unknown>)
    .find(([key]) => normalizedStoneAccount(key) === normalized);
  return entry?.[1];
}

export function stoneAccountBelongsToTenant(accountId: string, tenantId: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const normalizedAccount = normalizedStoneAccount(accountId);
  if (!normalizedAccount || !tenantId || tenantId === 'default') return false;
  try {
    const mappings = env.STONE_ACCOUNT_TENANTS_JSON ? JSON.parse(env.STONE_ACCOUNT_TENANTS_JSON) : {};
    if (mappedStoneValue(mappings, normalizedAccount) === tenantId) return true;
  } catch { return false; }
  return normalizedStoneAccount(env.STONE_ACCOUNT_ID) === normalizedAccount && env.STONE_TENANT_ID === tenantId;
}

export interface StonePosConfig {
  accountId: string;
  terminalSerial: string;
  terminalId: string;
  terminalName: string;
  terminalRole: 'waiter' | 'delivery' | 'cashier' | null;
  terminalWaiterId: string;
  mode: 'listed' | 'direct';
  serviceRefererName: string;
  missing: string[];
}

export interface StonePosOperator {
  userId?: string;
  role?: 'waiter' | 'delivery' | 'cashier' | 'admin';
  terminalId?: string;
}

const validSerial = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value.trim());

const validId = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value.trim());

function configuredTerminals(config: Record<string, unknown>): Array<{
  id: string; name: string; serial: string; role: 'waiter' | 'delivery' | 'cashier'; waiterId: string; active: boolean;
}> {
  if (!Array.isArray(config.stoneTerminals)) return [];
  return config.stoneTerminals.flatMap((raw) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [];
    const item = raw as Record<string, unknown>;
    const role = item.role;
    if (!validId(item.id) || !validSerial(item.serial) || typeof item.name !== 'string' ||
        !item.name.trim() || !['waiter', 'delivery', 'cashier'].includes(String(role))) return [];
    const waiterId = typeof item.waiterId === 'string' && item.waiterId.trim() ? item.waiterId.trim().slice(0, 160) : '';
    return [{ id: item.id.trim(), name: item.name.trim().slice(0, 128), serial: item.serial.trim(), role: role as 'waiter' | 'delivery' | 'cashier', waiterId, active: item.active !== false }];
  }).filter((terminal) => terminal.active);
}

export function resolveStonePosConfig(
  tenantId: string,
  config: { stoneTerminalSerial?: unknown; stoneTerminals?: unknown; stoneTerminalAssignments?: unknown; stoneOrderMode?: unknown } = {},
  operator: StonePosOperator = {},
  env: NodeJS.ProcessEnv = process.env,
): StonePosConfig {
  // Compatibilidade com a assinatura anterior: resolveStonePosConfig(tenant, config, env).
  if (operator && typeof operator === 'object' &&
      ('STONE_ACCOUNT_ID' in operator || 'STONE_ACCOUNT_KEYS_JSON' in operator || 'STONE_ACCOUNT_TENANTS_JSON' in operator)) {
    env = operator as unknown as NodeJS.ProcessEnv;
    operator = {};
  }
  const accounts = new Set<string>();
  try {
    const mappings = JSON.parse(env.STONE_ACCOUNT_TENANTS_JSON || '{}');
    if (mappings && typeof mappings === 'object' && !Array.isArray(mappings)) {
      for (const [account, tenant] of Object.entries(mappings)) {
        if (tenant === tenantId && tenantId && tenantId !== 'default' && normalizedStoneAccount(account)) accounts.add(normalizedStoneAccount(account));
      }
    }
  } catch { /* Fail closed below; never use a browser-supplied Account. */ }
  // A managed database credential takes precedence over the legacy single-
  // account variable. This prevents a stale EasyPanel Account from creating
  // a false ambiguity after an establishment is migrated to the admin store.
  if (accounts.size === 0 && env.STONE_ACCOUNT_ID && stoneAccountBelongsToTenant(env.STONE_ACCOUNT_ID, tenantId, env)) {
    accounts.add(normalizedStoneAccount(env.STONE_ACCOUNT_ID));
  }
  const missing: string[] = [];
  const accountId = accounts.size === 1 ? [...accounts][0] : '';
  if (!accountId) missing.push(accounts.size > 1 ? 'STONE_ACCOUNT_AMBIGUOUS' : 'STONE_ACCOUNT_TENANT_BINDING');
  const terminals = configuredTerminals(config as Record<string, unknown>);
  const assignments = Array.isArray(config.stoneTerminalAssignments) ? config.stoneTerminalAssignments : [];
  const assignmentForUser = operator.userId && assignments.find((raw: any) => raw && typeof raw === 'object' && raw.userId === operator.userId);
  const assignmentForRole = operator.role && operator.role !== 'admin' && assignments.find((raw: any) => raw && typeof raw === 'object' && raw.role === operator.role && !raw.userId);
  const selectedAssignment: any = assignmentForUser || assignmentForRole;
  const assigned = selectedAssignment && terminals.find((terminal) => terminal.id === selectedAssignment.terminalId);
  const waiterTerminal = operator.userId ? terminals.find((terminal) => terminal.waiterId === operator.userId) : undefined;
  const roleDefault = operator.role && operator.role !== 'admin' ? terminals.find((terminal) => terminal.role === operator.role) : undefined;
  const explicitTerminal = operator.terminalId ? terminals.find((terminal) => terminal.id === operator.terminalId) : undefined;
  const adminSingleTerminal = operator.role === 'admin' && terminals.length === 1 ? terminals[0] : undefined;
  const legacySerial = typeof config.stoneTerminalSerial === 'string' ? config.stoneTerminalSerial.trim() : '';
  const selected = explicitTerminal || assigned || waiterTerminal || roleDefault || adminSingleTerminal;
  // Com múltiplos terminais cadastrados, ausência de associação deve bloquear
  // a cobrança em vez de encaminhá-la silenciosamente para o terminal antigo.
  const terminalSerial = selected?.serial || (terminals.length === 0 && validSerial(legacySerial) ? legacySerial : '');
  const terminalId = selected?.id || (terminalSerial ? 'legacy-default' : '');
  const terminalName = selected?.name || (terminalSerial ? 'Terminal padrão' : '');
  const terminalRole = selected?.role || null;
  const terminalWaiterId = selected?.waiterId || '';
  if (!terminalSerial) missing.push(terminals.length > 0 ? 'STONE_TERMINAL_ASSIGNMENT' : 'STONE_TERMINAL_SERIAL');
  const rawMode = config.stoneOrderMode;
  const mode = rawMode === 'direct' ? 'direct' : 'listed';
  if (rawMode !== undefined && rawMode !== 'listed' && rawMode !== 'direct') missing.push('STONE_ORDER_MODE');
  const serviceRefererName = (env.STONE_SERVICE_REFERER_NAME || '').trim();
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(serviceRefererName)) missing.push('STONE_SERVICE_REFERER_NAME');
  let key: unknown;
  try {
    const keyMappings = env.STONE_ACCOUNT_KEYS_JSON ? JSON.parse(env.STONE_ACCOUNT_KEYS_JSON) : null;
    key = mappedStoneValue(keyMappings, accountId)
      ?? (normalizedStoneAccount(env.STONE_ACCOUNT_ID) === accountId ? env.STONE_SECRET_KEY : null);
  } catch { /* Invalid map remains unconfigured. */ }
  if (typeof key !== 'string' || !/^sk_[A-Za-z0-9_-]+$/.test(key.trim())) missing.push('STONE_SECRET_KEY');
  else if (/^sk_test_/i.test(key.trim())) missing.push('STONE_POS_PRODUCTION_KEY');
  const username = env.STONE_WEBHOOK_USERNAME;
  const password = env.STONE_WEBHOOK_PASSWORD;
  if (!username || !password || username.includes(':') || /[\x00-\x1f\x7f]/.test(username + password) ||
      Buffer.byteLength(username) > 256 || Buffer.byteLength(password) > 4096) missing.push('STONE_WEBHOOK_CREDENTIALS');
  return { accountId, terminalSerial, terminalId, terminalName, terminalRole, terminalWaiterId, mode, serviceRefererName, missing };
}
