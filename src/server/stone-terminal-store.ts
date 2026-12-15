import { createHash, randomBytes, randomUUID } from 'node:crypto';

export type StoneTerminalStoreOptions = {
  supabase?: any | null;
  pgPool?: any | null;
};

export type ActivationInput = {
  activationToken: string;
  deviceId: string;
  terminalSerial: string;
  model: string;
  appVersion: string;
};

export type ActivatedTerminal = {
  terminalId: string;
  tenantId: string;
  companyId: string;
  terminalSessionToken: string;
  expiresAt: string;
};

export type TerminalSession = {
  terminalId: string;
  tenantId: string;
  expiresAt: string;
};

export type StoneUserSession = TerminalSession & {
  userId: string;
  role: 'waiter' | 'delivery';
  userSessionToken: string;
};

export type ActivationTokenResult = {
  activationToken: string;
  tenantId: string;
  expiresAt: string;
};

const clean = (value: unknown, max: number): string => {
  if (typeof value !== 'string') throw new Error('STONE_TERMINAL_INPUT_INVALID');
  const result = value.trim().replace(/^['"]|['"]$/g, '').trim();
  if (!result || result.length > max || /[\u0000-\u001f\u007f]/.test(result)) {
    throw new Error('STONE_TERMINAL_INPUT_INVALID');
  }
  return result;
};

const extractActivationToken = (value: unknown): string => {
  const content = clean(value, 2048);
  try {
    const parsed = JSON.parse(content);
    if (typeof parsed?.activationToken === 'string' && parsed.activationToken.trim()) {
      return clean(parsed.activationToken, 512);
    }
  } catch {
    // QR text is normally a raw token or URL; JSON is optional.
  }
  try {
    const url = new URL(content);
    const token = url.searchParams.get('token') || url.searchParams.get('activationToken');
    if (token?.trim()) return clean(token, 512);
  } catch {
    // Raw token path.
  }
  return clean(content, 512);
};

export const normalizeActivationInput = (body: any): ActivationInput => ({
  activationToken: extractActivationToken(body?.activationToken),
  deviceId: clean(body?.deviceId, 160),
  terminalSerial: clean(body?.terminalSerial, 160),
  model: clean(body?.model, 80),
  appVersion: clean(body?.appVersion, 32),
});

export const hashToken = (token: string): string =>
  createHash('sha256').update(token, 'utf8').digest('hex');

const sessionToken = (): string => `st_${randomBytes(32).toString('base64url')}`;
const tokenExpired = (value: unknown): boolean => !value || new Date(String(value)).getTime() <= Date.now();

export class StoneTerminalStore {
  constructor(private readonly options: StoneTerminalStoreOptions) {}

  async createActivationToken(input: { tenantId: string; ttlMinutes: number; createdBy: string }): Promise<ActivationTokenResult> {
    const rawToken = `stqr_${randomBytes(32).toString('base64url')}`;
    const expiresAt = new Date(Date.now() + input.ttlMinutes * 60_000).toISOString();
    const row = {
      id: `activation-${randomUUID()}`,
      tenant_id: input.tenantId,
      token_hash: hashToken(rawToken),
      expires_at: expiresAt,
      created_by: input.createdBy.slice(0, 160),
    };
    if (this.options.pgPool) {
      await this.options.pgPool.query(
        `INSERT INTO public.stone_terminal_activation_tokens (id, tenant_id, token_hash, expires_at, created_by)
         VALUES ($1, $2, $3, $4, $5)`,
        [row.id, row.tenant_id, row.token_hash, row.expires_at, row.created_by],
      );
    } else if (this.options.supabase) {
      const { error } = await this.options.supabase.from('stone_terminal_activation_tokens').insert(row);
      if (error) throw new Error('STONE_TERMINAL_STORAGE_UNAVAILABLE');
    } else {
      throw new Error('STONE_TERMINAL_STORAGE_UNAVAILABLE');
    }
    return { activationToken: rawToken, tenantId: input.tenantId, expiresAt };
  }

  async activate(input: ActivationInput): Promise<ActivatedTerminal> {
    const tokenHash = hashToken(input.activationToken);
    if (this.options.pgPool) return this.activatePostgres(input, tokenHash);
    if (this.options.supabase) return this.activateSupabase(input, tokenHash);
    throw new Error('STONE_TERMINAL_STORAGE_UNAVAILABLE');
  }

  async getSession(rawToken: string): Promise<TerminalSession | null> {
    const tokenHash = hashToken(clean(rawToken, 512));
    if (this.options.pgPool) {
      const result = await this.options.pgPool.query(
        `SELECT s.terminal_id, t.tenant_id, s.expires_at
           FROM public.stone_terminal_sessions s
           JOIN public.stone_terminals t ON t.id = s.terminal_id
          WHERE s.token_hash = $1
            AND s.revoked_at IS NULL
            AND s.expires_at > now()
            AND t.status = 'ACTIVE'
          LIMIT 1`,
        [tokenHash],
      );
      const row = result.rows[0];
      return row ? { terminalId: String(row.terminal_id), tenantId: String(row.tenant_id), expiresAt: new Date(row.expires_at).toISOString() } : null;
    }
    if (!this.options.supabase) throw new Error('STONE_TERMINAL_STORAGE_UNAVAILABLE');
    const { data, error } = await this.options.supabase
      .from('stone_terminal_sessions')
      .select('terminal_id, expires_at, stone_terminals!inner(tenant_id, status)')
      .eq('token_hash', tokenHash)
      .is('revoked_at', null)
      .gt('expires_at', new Date().toISOString())
      .eq('stone_terminals.status', 'ACTIVE')
      .maybeSingle();
    if (error) throw new Error('STONE_TERMINAL_STORAGE_UNAVAILABLE');
    if (!data) return null;
    return {
      terminalId: String(data.terminal_id),
      tenantId: String(data.stone_terminals.tenant_id),
      expiresAt: new Date(data.expires_at).toISOString(),
    };
  }

  async createUserSession(rawTerminalToken: string, userId: string, role: 'waiter' | 'delivery'): Promise<StoneUserSession> {
    const terminal = await this.getSession(rawTerminalToken);
    if (!terminal) throw new Error('STONE_TERMINAL_SESSION_INVALID');
    const rawUserToken = `su_${randomBytes(32).toString('base64url')}`;
    const expiresAt = new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString();
    const row = { id: randomUUID(), terminal_id: terminal.terminalId, user_id: userId, role, token_hash: hashToken(rawUserToken), expires_at: expiresAt };
    if (this.options.pgPool) {
      await this.options.pgPool.query(
        `INSERT INTO public.stone_terminal_user_sessions (id, terminal_id, user_id, role, token_hash, expires_at) VALUES ($1,$2,$3,$4,$5,$6)`,
        [row.id, row.terminal_id, row.user_id, row.role, row.token_hash, row.expires_at],
      );
    } else if (this.options.supabase) {
      const { error } = await this.options.supabase.from('stone_terminal_user_sessions').insert(row);
      if (error) throw new Error('STONE_TERMINAL_STORAGE_UNAVAILABLE');
    } else throw new Error('STONE_TERMINAL_STORAGE_UNAVAILABLE');
    return { ...terminal, userId, role, userSessionToken: rawUserToken, expiresAt };
  }

  async getUserSession(rawToken: string): Promise<StoneUserSession | null> {
    const tokenHash = hashToken(clean(rawToken, 512));
    if (this.options.pgPool) {
      const result = await this.options.pgPool.query(
        `SELECT s.user_id, s.role, s.expires_at, s.terminal_id, t.tenant_id
           FROM public.stone_terminal_user_sessions s
           JOIN public.stone_terminals t ON t.id = s.terminal_id
          WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now() AND t.status = 'ACTIVE' LIMIT 1`, [tokenHash]);
      const row = result.rows[0];
      return row ? { terminalId: String(row.terminal_id), tenantId: String(row.tenant_id), userId: String(row.user_id), role: row.role, userSessionToken: rawToken, expiresAt: new Date(row.expires_at).toISOString() } : null;
    }
    if (!this.options.supabase) throw new Error('STONE_TERMINAL_STORAGE_UNAVAILABLE');
    const { data, error } = await this.options.supabase.from('stone_terminal_user_sessions').select('user_id, role, expires_at, terminal_id, stone_terminals!inner(tenant_id, status)').eq('token_hash', tokenHash).is('revoked_at', null).gt('expires_at', new Date().toISOString()).eq('stone_terminals.status', 'ACTIVE').maybeSingle();
    if (error) throw new Error('STONE_TERMINAL_STORAGE_UNAVAILABLE');
    return data ? { terminalId: String(data.terminal_id), tenantId: String(data.stone_terminals.tenant_id), userId: String(data.user_id), role: data.role, userSessionToken: rawToken, expiresAt: new Date(data.expires_at).toISOString() } : null;
  }

  private async activatePostgres(input: ActivationInput, tokenHash: string): Promise<ActivatedTerminal> {
    const pool = this.options.pgPool;
    const client = await pool.connect();
    const rawSessionToken = sessionToken();
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    try {
      await client.query('BEGIN');
      const tokenResult = await client.query(
        `SELECT id, tenant_id, expires_at, used_at, revoked_at
           FROM public.stone_terminal_activation_tokens
          WHERE token_hash = $1
          FOR UPDATE`,
        [tokenHash],
      );
      const activation = tokenResult.rows[0];
      if (!activation) throw new Error('STONE_ACTIVATION_TOKEN_NOT_FOUND');
      if (tokenExpired(activation.expires_at)) throw new Error('STONE_ACTIVATION_TOKEN_EXPIRED');
      if (activation.used_at) throw new Error('STONE_ACTIVATION_TOKEN_ALREADY_USED');
      if (activation.revoked_at) throw new Error('STONE_ACTIVATION_TOKEN_REVOKED');
      const terminalId = `terminal-${randomUUID()}`;
      await client.query(
        `UPDATE public.stone_terminal_activation_tokens SET used_at = now() WHERE id = $1`,
        [activation.id],
      );
      await client.query(
        `UPDATE public.stone_terminals SET status = 'INACTIVE', deactivated_at = now(), updated_at = now()
          WHERE device_id = $1 AND status = 'ACTIVE'`,
        [input.deviceId],
      );
      await client.query(
        `INSERT INTO public.stone_terminals
          (id, tenant_id, device_id, terminal_serial, model, status, app_version, activated_at, last_seen_at)
         VALUES ($1,$2,$3,$4,$5,'ACTIVE',$6,now(),now())`,
        [terminalId, activation.tenant_id, input.deviceId, input.terminalSerial, input.model, input.appVersion],
      );
      await client.query(
        `INSERT INTO public.stone_terminal_sessions
          (id, terminal_id, token_hash, expires_at) VALUES ($1,$2,$3,$4)`,
        [randomUUID(), terminalId, hashToken(rawSessionToken), expiresAt],
      );
      await client.query('COMMIT');
      return {
        terminalId,
        tenantId: String(activation.tenant_id),
        companyId: String(activation.tenant_id),
        terminalSessionToken: rawSessionToken,
        expiresAt: expiresAt.toISOString(),
      };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  private async activateSupabase(input: ActivationInput, tokenHash: string): Promise<ActivatedTerminal> {
    const supabase = this.options.supabase;
    const { data: activation, error: findError } = await supabase
      .from('stone_terminal_activation_tokens')
      .select('id, tenant_id, expires_at, used_at, revoked_at')
      .eq('token_hash', tokenHash)
      .maybeSingle();
    if (findError) throw new Error('STONE_TERMINAL_STORAGE_UNAVAILABLE');
    if (!activation) throw new Error('STONE_ACTIVATION_TOKEN_NOT_FOUND');
    if (tokenExpired(activation.expires_at)) throw new Error('STONE_ACTIVATION_TOKEN_EXPIRED');
    if (activation.used_at) throw new Error('STONE_ACTIVATION_TOKEN_ALREADY_USED');
    if (activation.revoked_at) throw new Error('STONE_ACTIVATION_TOKEN_REVOKED');

    await supabase.from('stone_terminals').update({ status: 'INACTIVE', deactivated_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('device_id', input.deviceId).eq('status', 'ACTIVE');
    const terminalId = `terminal-${randomUUID()}`;
    const rawSessionToken = sessionToken();
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    const { error: terminalError } = await supabase.from('stone_terminals').insert({
      id: terminalId,
      tenant_id: activation.tenant_id,
      device_id: input.deviceId,
      terminal_serial: input.terminalSerial,
      model: input.model,
      status: 'ACTIVE',
      app_version: input.appVersion,
      activated_at: new Date().toISOString(),
      last_seen_at: new Date().toISOString(),
    });
    if (terminalError) throw new Error('STONE_TERMINAL_STORAGE_UNAVAILABLE');
    const sessionId = randomUUID();
    const { error: sessionError } = await supabase.from('stone_terminal_sessions').insert({
      id: sessionId, terminal_id: terminalId, token_hash: hashToken(rawSessionToken), expires_at: expiresAt,
    });
    if (sessionError) {
      await supabase.from('stone_terminals').delete().eq('id', terminalId);
      throw new Error('STONE_TERMINAL_STORAGE_UNAVAILABLE');
    }
    const { data: claimed, error: claimError } = await supabase
      .from('stone_terminal_activation_tokens')
      .update({ used_at: new Date().toISOString() })
      .eq('id', activation.id)
      .is('used_at', null)
      .select('id')
      .maybeSingle();
    if (claimError || !claimed) {
      await supabase.from('stone_terminal_sessions').delete().eq('id', sessionId);
      await supabase.from('stone_terminals').delete().eq('id', terminalId);
      if (claimError) throw new Error('STONE_TERMINAL_STORAGE_UNAVAILABLE');
      throw new Error('STONE_ACTIVATION_TOKEN_ALREADY_USED');
    }
    return { terminalId, tenantId: String(activation.tenant_id), companyId: String(activation.tenant_id), terminalSessionToken: rawSessionToken, expiresAt };
  }
}
