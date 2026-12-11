export function stoneAccountBelongsToTenant(accountId: string, tenantId: string, env: NodeJS.ProcessEnv = process.env): boolean {
  if (!accountId || !tenantId || tenantId === 'default') return false;
  try {
    const mappings = env.STONE_ACCOUNT_TENANTS_JSON ? JSON.parse(env.STONE_ACCOUNT_TENANTS_JSON) : {};
    if (mappings && typeof mappings === 'object' && !Array.isArray(mappings) && mappings[accountId] === tenantId) return true;
  } catch { return false; }
  return env.STONE_ACCOUNT_ID === accountId && env.STONE_TENANT_ID === tenantId;
}
