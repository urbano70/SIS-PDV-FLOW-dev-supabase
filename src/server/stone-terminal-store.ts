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

export const STONE_POS_APP_PROVIDER = 'STONE_POS_APP';

export type StonePaymentMethod = 'CREDIT' | 'DEBIT' | 'PIX';
export type StonePaymentAttemptStatus = 'CREATED' | 'APPROVED' | 'DECLINED' | 'CANCELLED' | 'ABANDONED';
export type StonePaymentAttemptKind = 'salon' | 'delivery';

export type CreatePaymentAttemptInput = {
  tenantId: string;
  terminalId: string;
  userId: string;
  role?: 'waiter' | 'delivery';
  kind?: StonePaymentAttemptKind;
  orderId: string;
  deliveryOrderId?: string | null;
  amount: number;
  paymentMethod: StonePaymentMethod;
  installments?: number;
  idempotencyKey: string;
  /** Pagamento por itens: `{ itemId: quantidade }` (guardado em request_params). */
  selectedItems?: Record<string, number> | null;
  payerName?: string | null;
};

export type StonePaymentAttempt = {
  paymentAttemptId: string;
  tenantId: string;
  terminalId: string;
  userId: string;
  role: 'waiter' | 'delivery';
  kind: StonePaymentAttemptKind;
  orderId: string;
  deliveryOrderId: string | null;
  amount: number;
  amountCents: number;
  paymentMethod: StonePaymentMethod;
  installments: number;
  status: StonePaymentAttemptStatus;
  idempotencyKey: string;
  stoneOrderReference: string;
  result: Record<string, unknown> | null;
  transactionKey: string | null;
  paidAt: string | null;
  createdAt: string;
  selectedItems: Record<string, number> | null;
  payerName: string | null;
  reused?: boolean;
};

export type RecordPaymentResultInput = {
  status: Exclude<StonePaymentAttemptStatus, 'CREATED'>;
  result: Record<string, unknown>;
  transactionKey?: string | null;
  initiatorTransactionKey?: string | null;
  paidAt?: string | null;
};

const ATTEMPT_COLUMNS = 'id, tenant_id, order_id, status, amount_cents, payment_method, installments, request_params, response_data, idempotency_key, external_charge_id, paid_at, created_at';

/** Reference sent to the Stone Deeplink (`order_id` must be numeric). */
export const stoneOrderReferenceFor = (attemptId: string): string => {
  const digits = BigInt(`0x${createHash('sha256').update(attemptId, 'utf8').digest('hex').slice(0, 15)}`).toString();
  return digits.slice(-12).padStart(12, '1');
};

const jsonObject = (value: unknown): Record<string, any> => {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, any>;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
};

const selectedItemsFrom = (value: unknown): Record<string, number> | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const result: Record<string, number> = {};
  for (const [itemId, qty] of Object.entries(value as Record<string, unknown>)) {
    const quantity = Number(qty);
    if (itemId && Number.isInteger(quantity) && quantity > 0) result[itemId] = quantity;
  }
  return Object.keys(result).length > 0 ? result : null;
};

export const rowToPaymentAttempt = (row: any): StonePaymentAttempt => {
  const params = jsonObject(row?.request_params);
  const response = row?.response_data == null ? null : jsonObject(row.response_data);
  const amountCents = Number(row?.amount_cents) || 0;
  const id = String(row?.id ?? '');
  return {
    paymentAttemptId: id,
    tenantId: String(row?.tenant_id ?? ''),
    terminalId: String(params.terminalId ?? ''),
    userId: String(params.userId ?? ''),
    role: params.role === 'delivery' ? 'delivery' : 'waiter',
    kind: params.kind === 'delivery' ? 'delivery' : 'salon',
    orderId: String(row?.order_id ?? ''),
    deliveryOrderId: params.deliveryOrderId ? String(params.deliveryOrderId) : null,
    amount: amountCents / 100,
    amountCents,
    paymentMethod: (['CREDIT', 'DEBIT', 'PIX'].includes(String(row?.payment_method)) ? row.payment_method : 'CREDIT') as StonePaymentMethod,
    installments: Number(row?.installments) || 1,
    status: (String(row?.status || 'CREATED').toUpperCase()) as StonePaymentAttemptStatus,
    idempotencyKey: String(row?.idempotency_key ?? ''),
    stoneOrderReference: String(params.stoneOrderReference || stoneOrderReferenceFor(id)),
    result: response,
    transactionKey: row?.external_charge_id ? String(row.external_charge_id) : null,
    paidAt: row?.paid_at ? new Date(row.paid_at).toISOString() : null,
    createdAt: row?.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
    selectedItems: selectedItemsFrom(params.selectedItems),
    payerName: typeof params.payerName === 'string' && params.payerName ? params.payerName : null,
  };
};

const isUniqueViolation = (error: any): boolean =>
  String(error?.code || '') === '23505' || /duplicate key|unique/i.test(String(error?.message || ''));

const uniqueViolationOn = (error: any, name: string): boolean =>
  isUniqueViolation(error) && String(error?.message || error?.constraint || '').includes(name);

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

  async createPaymentAttempt(input: CreatePaymentAttemptInput): Promise<StonePaymentAttempt> {
    const amountCents = Math.round(Number(input.amount) * 100);
    if (!Number.isInteger(amountCents) || amountCents <= 0) throw new Error('STONE_PAYMENT_ATTEMPT_INPUT_INVALID');
    const id = `stpos_${randomUUID()}`;
    const params = {
      terminalId: input.terminalId,
      userId: input.userId,
      role: input.role === 'delivery' ? 'delivery' : 'waiter',
      kind: input.kind === 'delivery' ? 'delivery' : 'salon',
      deliveryOrderId: input.deliveryOrderId || null,
      stoneOrderReference: stoneOrderReferenceFor(id),
      ...(input.selectedItems && Object.keys(input.selectedItems).length > 0 ? { selectedItems: input.selectedItems } : {}),
      ...(input.payerName ? { payerName: String(input.payerName).slice(0, 40) } : {}),
    };
    const row = {
      id,
      tenant_id: input.tenantId,
      order_id: input.orderId,
      provider: STONE_POS_APP_PROVIDER,
      status: 'CREATED',
      amount_cents: amountCents,
      payment_method: input.paymentMethod,
      installments: Math.max(1, Math.trunc(Number(input.installments) || 1)),
      request_params: params,
      idempotency_key: input.idempotencyKey,
      metadata: {},
    };
    let inserted: any = null;
    let duplicate = false;
    if (this.options.pgPool) {
      try {
        const result = await this.options.pgPool.query(
          `INSERT INTO public.payment_attempts
             (id, tenant_id, order_id, provider, status, amount_cents, payment_method, installments, request_params, idempotency_key, metadata)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,'{}'::jsonb)
           RETURNING ${ATTEMPT_COLUMNS}`,
          [row.id, row.tenant_id, row.order_id, row.provider, row.status, row.amount_cents, row.payment_method, row.installments, JSON.stringify(params), row.idempotency_key],
        );
        inserted = result.rows[0];
      } catch (error) {
        if (!isUniqueViolation(error)) throw new Error('STONE_TERMINAL_STORAGE_UNAVAILABLE');
        duplicate = true;
      }
    } else if (this.options.supabase) {
      const { data, error } = await this.options.supabase.from('payment_attempts').insert(row).select(ATTEMPT_COLUMNS).single();
      if (error) {
        if (!isUniqueViolation(error)) throw new Error('STONE_TERMINAL_STORAGE_UNAVAILABLE');
        duplicate = true;
      } else inserted = data;
    } else throw new Error('STONE_TERMINAL_STORAGE_UNAVAILABLE');

    if (!duplicate) return rowToPaymentAttempt(inserted);
    const existing = await this.findPaymentAttemptByIdempotencyKey(input.tenantId, input.idempotencyKey);
    if (!existing || existing.orderId !== input.orderId || existing.amountCents !== amountCents || existing.paymentMethod !== input.paymentMethod) {
      throw new Error('STONE_PAYMENT_ATTEMPT_IDEMPOTENCY_CONFLICT');
    }
    return { ...existing, reused: true };
  }

  async findPaymentAttemptByIdempotencyKey(tenantId: string, idempotencyKey: string): Promise<StonePaymentAttempt | null> {
    if (this.options.pgPool) {
      const result = await this.options.pgPool.query(
        `SELECT ${ATTEMPT_COLUMNS} FROM public.payment_attempts
          WHERE tenant_id = $1 AND provider = $2 AND idempotency_key = $3 LIMIT 1`,
        [tenantId, STONE_POS_APP_PROVIDER, idempotencyKey],
      );
      return result.rows[0] ? rowToPaymentAttempt(result.rows[0]) : null;
    }
    if (!this.options.supabase) throw new Error('STONE_TERMINAL_STORAGE_UNAVAILABLE');
    const { data, error } = await this.options.supabase.from('payment_attempts').select(ATTEMPT_COLUMNS)
      .eq('tenant_id', tenantId).eq('provider', STONE_POS_APP_PROVIDER).eq('idempotency_key', idempotencyKey).maybeSingle();
    if (error) throw new Error('STONE_TERMINAL_STORAGE_UNAVAILABLE');
    return data ? rowToPaymentAttempt(data) : null;
  }

  async getPaymentAttempt(tenantId: string, paymentAttemptId: string): Promise<StonePaymentAttempt | null> {
    if (this.options.pgPool) {
      const result = await this.options.pgPool.query(
        `SELECT ${ATTEMPT_COLUMNS} FROM public.payment_attempts WHERE tenant_id = $1 AND provider = $2 AND id = $3 LIMIT 1`,
        [tenantId, STONE_POS_APP_PROVIDER, paymentAttemptId],
      );
      return result.rows[0] ? rowToPaymentAttempt(result.rows[0]) : null;
    }
    if (!this.options.supabase) throw new Error('STONE_TERMINAL_STORAGE_UNAVAILABLE');
    const { data, error } = await this.options.supabase.from('payment_attempts').select(ATTEMPT_COLUMNS)
      .eq('tenant_id', tenantId).eq('provider', STONE_POS_APP_PROVIDER).eq('id', paymentAttemptId).maybeSingle();
    if (error) throw new Error('STONE_TERMINAL_STORAGE_UNAVAILABLE');
    return data ? rowToPaymentAttempt(data) : null;
  }

  /** Attempts still waiting for a Stone result, newest first. */
  async listOpenPaymentAttempts(tenantId: string, orderId: string): Promise<StonePaymentAttempt[]> {
    if (this.options.pgPool) {
      const result = await this.options.pgPool.query(
        `SELECT ${ATTEMPT_COLUMNS} FROM public.payment_attempts
          WHERE tenant_id = $1 AND provider = $2 AND order_id = $3 AND status = 'CREATED'
          ORDER BY created_at DESC LIMIT 20`,
        [tenantId, STONE_POS_APP_PROVIDER, orderId],
      );
      return result.rows.map(rowToPaymentAttempt);
    }
    if (!this.options.supabase) throw new Error('STONE_TERMINAL_STORAGE_UNAVAILABLE');
    const { data, error } = await this.options.supabase.from('payment_attempts').select(ATTEMPT_COLUMNS)
      .eq('tenant_id', tenantId).eq('provider', STONE_POS_APP_PROVIDER).eq('order_id', orderId).eq('status', 'CREATED')
      .order('created_at', { ascending: false }).limit(20);
    if (error) throw new Error('STONE_TERMINAL_STORAGE_UNAVAILABLE');
    return (data || []).map(rowToPaymentAttempt);
  }

  /**
   * Moves a CREATED attempt to its final state exactly once. When the attempt
   * is no longer CREATED the stored attempt is returned unchanged, so a repeated
   * result call never rewrites the first outcome.
   */
  async recordPaymentAttemptResult(tenantId: string, paymentAttemptId: string, input: RecordPaymentResultInput): Promise<{ attempt: StonePaymentAttempt; changed: boolean }> {
    const transactionKey = input.transactionKey ? String(input.transactionKey).slice(0, 160) : null;
    const reference = input.initiatorTransactionKey ? String(input.initiatorTransactionKey).slice(0, 160) : null;
    const paidAt = input.status === 'APPROVED' ? (input.paidAt || new Date().toISOString()) : null;
    let updated: any = null;
    try {
      if (this.options.pgPool) {
        const result = await this.options.pgPool.query(
          `UPDATE public.payment_attempts
              SET status = $4, response_data = $5::jsonb, external_charge_id = $6, external_reference = $7,
                  paid_at = $8, updated_at = now()
            WHERE tenant_id = $1 AND provider = $2 AND id = $3 AND status = 'CREATED'
            RETURNING ${ATTEMPT_COLUMNS}`,
          [tenantId, STONE_POS_APP_PROVIDER, paymentAttemptId, input.status, JSON.stringify(input.result), transactionKey, reference, paidAt],
        );
        updated = result.rows[0] || null;
      } else if (this.options.supabase) {
        const { data, error } = await this.options.supabase.from('payment_attempts')
          .update({ status: input.status, response_data: input.result, external_charge_id: transactionKey, external_reference: reference, paid_at: paidAt, updated_at: new Date().toISOString() })
          .eq('tenant_id', tenantId).eq('provider', STONE_POS_APP_PROVIDER).eq('id', paymentAttemptId).eq('status', 'CREATED')
          .select(ATTEMPT_COLUMNS).maybeSingle();
        if (error) throw error;
        updated = data || null;
      } else throw new Error('STONE_TERMINAL_STORAGE_UNAVAILABLE');
    } catch (error: any) {
      if (uniqueViolationOn(error, 'uq_stone_pos_app_attempt_atk')) throw new Error('STONE_PAYMENT_TRANSACTION_DUPLICATED');
      if (error instanceof Error && error.message.startsWith('STONE_')) throw error;
      throw new Error('STONE_TERMINAL_STORAGE_UNAVAILABLE');
    }
    if (updated) return { attempt: rowToPaymentAttempt(updated), changed: true };
    const current = await this.getPaymentAttempt(tenantId, paymentAttemptId);
    if (!current) throw new Error('STONE_PAYMENT_ATTEMPT_NOT_FOUND');
    return { attempt: current, changed: false };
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
