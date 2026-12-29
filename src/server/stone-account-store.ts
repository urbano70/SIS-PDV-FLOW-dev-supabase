import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

type DbClient = { from(table: string): any };
type PgPool = { query(text: string, values?: unknown[]): Promise<{ rows: StoneAccountRow[] }> };

export type StoneAccountPublic = {
  tenantId: string; establishmentName: string; accountId: string; active: boolean;
  secretConfigured: boolean; updatedAt: string | null;
};
type StoneAccountRow = {
  tenant_id: string; establishment_name?: string; account_id: string;
  secret_key_ciphertext: string; active: boolean; updated_at?: string | null;
};
const text = (value: unknown): string => String(value ?? '').trim();
const accountPattern = /^acc_[A-Za-z0-9_-]{3,160}$/;
const secretPattern = /^sk_(?!test_)[A-Za-z0-9_-]{8,512}$/i;
function encryptionKey(env: NodeJS.ProcessEnv): Buffer {
  const configured = text(env.STONE_CREDENTIAL_ENCRYPTION_KEY);
  if (!configured) throw Object.assign(new Error('STONE_CREDENTIAL_ENCRYPTION_KEY_MISSING'), { code: 'STONE_CREDENTIAL_ENCRYPTION_KEY_MISSING' });
  return createHash('sha256').update(configured, 'utf8').digest();
}
function encryptSecret(value: string, env: NodeJS.ProcessEnv): string {
  const iv = randomBytes(12); const cipher = createCipheriv('aes-256-gcm', encryptionKey(env), iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return `v1:${iv.toString('base64url')}:${cipher.getAuthTag().toString('base64url')}:${encrypted.toString('base64url')}`;
}
function decryptSecret(value: string, env: NodeJS.ProcessEnv): string {
  const [version, ivText, tagText, encryptedText] = text(value).split(':');
  if (version !== 'v1' || !ivText || !tagText || !encryptedText) throw new Error('STONE_CREDENTIAL_CIPHERTEXT_INVALID');
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(env), Buffer.from(ivText, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagText, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(encryptedText, 'base64url')), decipher.final()]).toString('utf8');
}
const publicRow = (row: StoneAccountRow): StoneAccountPublic => ({
  tenantId: text(row.tenant_id), establishmentName: text(row.establishment_name), accountId: text(row.account_id),
  active: row.active !== false, secretConfigured: Boolean(text(row.secret_key_ciphertext)), updatedAt: row.updated_at || null,
});

export class StoneAccountStore {
  private readonly legacyTenants: Record<string, string>;
  private readonly legacyKeys: Record<string, string>;
  constructor(private readonly db: DbClient | null, private readonly pgPool: PgPool | null = null, private readonly env: NodeJS.ProcessEnv = process.env) {
    try { this.legacyTenants = JSON.parse(text(this.env.STONE_ACCOUNT_TENANTS_JSON) || '{}'); } catch { this.legacyTenants = {}; }
    try { this.legacyKeys = JSON.parse(text(this.env.STONE_ACCOUNT_KEYS_JSON) || '{}'); } catch { this.legacyKeys = {}; }
  }
  private requireDb(): DbClient {
    if (!this.db) throw Object.assign(new Error('STONE_ACCOUNT_STORE_UNAVAILABLE'), { code: 'STONE_ACCOUNT_STORE_UNAVAILABLE' });
    return this.db;
  }
  private async rowsForTenant(tenantId: string): Promise<StoneAccountRow[]> {
    if (this.pgPool) return (await this.pgPool.query('SELECT tenant_id, establishment_name, account_id, secret_key_ciphertext, active, updated_at FROM public.stone_account_credentials WHERE tenant_id = $1 ORDER BY updated_at DESC', [tenantId])).rows;
    const result = await this.requireDb().from('stone_account_credentials').select('tenant_id, establishment_name, account_id, secret_key_ciphertext, active, updated_at').eq('tenant_id', tenantId).order('updated_at', { ascending: false });
    if (result.error) throw result.error;
    return result.data || [];
  }
  async list(tenantId: string): Promise<StoneAccountPublic[]> { return (await this.rowsForTenant(tenantId)).map(publicRow); }
  async upsert(input: { tenantId: string; establishmentName: string; accountId: string; secretKey: string }): Promise<StoneAccountPublic> {
    const tenantId = text(input.tenantId), establishmentName = text(input.establishmentName), accountId = text(input.accountId), secretKey = text(input.secretKey);
    if (!tenantId || establishmentName.length < 2 || establishmentName.length > 160 || !accountPattern.test(accountId) || !secretPattern.test(secretKey)) throw Object.assign(new Error('STONE_ACCOUNT_INPUT_INVALID'), { code: 'STONE_ACCOUNT_INPUT_INVALID' });
    const ciphertext = encryptSecret(secretKey, this.env); let data: StoneAccountRow;
    if (this.pgPool) {
      const result = await this.pgPool.query(`INSERT INTO public.stone_account_credentials (tenant_id, establishment_name, account_id, secret_key_ciphertext, active, updated_at) VALUES ($1,$2,$3,$4,TRUE,now()) ON CONFLICT (tenant_id) DO UPDATE SET establishment_name=EXCLUDED.establishment_name, account_id=EXCLUDED.account_id, secret_key_ciphertext=EXCLUDED.secret_key_ciphertext, active=TRUE, updated_at=now() RETURNING tenant_id, establishment_name, account_id, secret_key_ciphertext, active, updated_at`, [tenantId, establishmentName, accountId, ciphertext]);
      data = result.rows[0];
    } else {
      const result = await this.requireDb().from('stone_account_credentials').upsert({ tenant_id: tenantId, establishment_name: establishmentName, account_id: accountId, secret_key_ciphertext: ciphertext, active: true, updated_at: new Date().toISOString() }, { onConflict: 'tenant_id' }).select('tenant_id, establishment_name, account_id, secret_key_ciphertext, active, updated_at').single();
      if (result.error) throw result.error; data = result.data;
    }
    await this.reloadEnvironment(); return publicRow(data);
  }
  async remove(tenantId: string): Promise<void> {
    if (this.pgPool) await this.pgPool.query('DELETE FROM public.stone_account_credentials WHERE tenant_id = $1', [tenantId]);
    else { const result = await this.requireDb().from('stone_account_credentials').delete().eq('tenant_id', tenantId); if (result.error) throw result.error; }
    await this.reloadEnvironment();
  }
  async setActive(tenantId: string, active: boolean): Promise<StoneAccountPublic> {
    let data: StoneAccountRow;
    if (this.pgPool) data = (await this.pgPool.query('UPDATE public.stone_account_credentials SET active=$2, updated_at=now() WHERE tenant_id=$1 RETURNING tenant_id, establishment_name, account_id, secret_key_ciphertext, active, updated_at', [tenantId, active])).rows[0];
    else { const result = await this.requireDb().from('stone_account_credentials').update({ active, updated_at: new Date().toISOString() }).eq('tenant_id', tenantId).select('tenant_id, establishment_name, account_id, secret_key_ciphertext, active, updated_at').single(); if (result.error) throw result.error; data = result.data; }
    await this.reloadEnvironment(); return publicRow(data);
  }
  async reloadEnvironment(): Promise<void> {
    let data: StoneAccountRow[];
    if (this.pgPool) data = (await this.pgPool.query('SELECT tenant_id, account_id, secret_key_ciphertext, active FROM public.stone_account_credentials WHERE active=TRUE')).rows;
    else { const result = await this.requireDb().from('stone_account_credentials').select('tenant_id, account_id, secret_key_ciphertext, active').eq('active', true); if (result.error) throw result.error; data = result.data || []; }
    const accountTenants: Record<string, string> = { ...this.legacyTenants }, accountKeys: Record<string, string> = { ...this.legacyKeys };
    for (const row of data) {
      for (const [legacyAccount, legacyTenant] of Object.entries(accountTenants)) if (legacyTenant === text(row.tenant_id)) { delete accountTenants[legacyAccount]; delete accountKeys[legacyAccount]; }
      const accountId = text(row.account_id); accountTenants[accountId] = text(row.tenant_id); accountKeys[accountId] = decryptSecret(row.secret_key_ciphertext, this.env);
    }
    this.env.STONE_ACCOUNT_TENANTS_JSON = JSON.stringify(accountTenants); this.env.STONE_ACCOUNT_KEYS_JSON = JSON.stringify(accountKeys);
  }
}
