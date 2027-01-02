import { createHash, randomBytes, randomUUID } from 'node:crypto';

export const DELIVERY_MODULE_CONFIG_ID = 'fc:module-permissions';
export const DELIVERY_ACCESS_PREFIX = 'fc:delivery-access:';
export const DELIVERY_DEFAULT_URL = 'https://delivery.fechaconta.app';
export const DELIVERY_TICKET_TTL_MS = 90_000;

export class DeliveryAccessError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

type Db = any;
type Permissions = { version: number; delivery: boolean; access_version: string; [key: string]: unknown };
const record = (value: unknown): Record<string, any> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : {};
const tenantKey = (value: unknown): string => {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
    throw new DeliveryAccessError(400, 'TENANT_INVALID', 'Estabelecimento inválido.');
  }
  return value;
};
const unavailable = () => new DeliveryAccessError(503, 'DELIVERY_ACCESS_UNAVAILABLE', 'Não foi possível consultar o acesso ao Delivery. Tente novamente.');

export function deliveryManagerUrl(base = DELIVERY_DEFAULT_URL): URL {
  let url: URL;
  try { url = new URL(base); } catch { throw unavailable(); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
      (url.pathname !== '/' && url.pathname !== '/gestor')) throw unavailable();
  url.pathname = '/gestor';
  return url;
}

export function createDeliveryAccessService(db: Db, options: { appUrl?: string; now?: () => number } = {}) {
  const now = options.now || Date.now;
  const checkDb = () => { if (!db?.from) throw unavailable(); };
  const getPermissions = async (tenantId: string): Promise<Permissions> => {
    const tenant = tenantKey(tenantId);
    checkDb();
    const { data, error } = await db.from('config').select('data')
      .eq('tenant_id', tenant).eq('id', DELIVERY_MODULE_CONFIG_ID).maybeSingle();
    if (error) throw unavailable();
    const current = record(data?.data);
    return {
      ...current, version: 1,
      delivery: current.delivery === true && typeof current.access_version === 'string' && !!current.access_version,
      access_version: typeof current.access_version === 'string' ? current.access_version : '',
    };
  };
  const setPermissions = async (tenantId: string, body: unknown): Promise<Permissions> => {
    const tenant = tenantKey(tenantId);
    const input = record(body);
    if (typeof input.delivery !== 'boolean' || Object.keys(input).some(key => key !== 'delivery')) {
      throw new DeliveryAccessError(400, 'MODULE_INPUT_INVALID', 'Informe somente a permissão Módulo Delivery como verdadeiro ou falso.');
    }
    const current = await getPermissions(tenant);
    const next: Permissions = {
      ...current, version: 1, delivery: input.delivery,
      access_version: current.delivery === input.delivery && current.access_version ? current.access_version : randomUUID(),
      updated_at: new Date(now()).toISOString(), updated_by: 'dev',
    };
    const { data, error } = await db.from('config').upsert({
      tenant_id: tenant, id: DELIVERY_MODULE_CONFIG_ID, data: next,
    }, { onConflict: 'tenant_id,id' }).select('data').single();
    if (error || !data || record(data.data).delivery !== input.delivery) throw unavailable();
    return next;
  };
  const issueTicket = async (tenantId: string): Promise<{ url: string }> => {
    const tenant = tenantKey(tenantId);
    const target = deliveryManagerUrl(options.appUrl);
    const permissions = await getPermissions(tenant);
    if (!permissions.delivery) throw new DeliveryAccessError(403, 'DELIVERY_MODULE_DISABLED', 'O Módulo Delivery não está liberado para este estabelecimento.');
    const token = randomBytes(32).toString('base64url');
    const id = DELIVERY_ACCESS_PREFIX + createHash('sha256').update(token).digest('hex');
    const data = {
      kind: 'delivery-ticket', user_id: tenant, access_version: permissions.access_version,
      created_at: new Date(now()).toISOString(), expires_at: new Date(now() + DELIVERY_TICKET_TTL_MS).toISOString(),
    };
    const { error: insertErr } = await db.from('config').insert({ tenant_id: tenant, id, data });
    if (insertErr) {
      console.error('[delivery/issueTicket] erro ao inserir ticket:', insertErr.message, insertErr.code);
      throw unavailable();
    }
    console.log('[delivery/issueTicket] ticket inserido. id:', id, 'tenant:', tenant.slice(0, 8) + '...');
    // Apenas um ticket descartável no fragmento; nunca token Supabase ou segredo.
    target.hash = new URLSearchParams({ access: token }).toString();
    return { url: target.toString() };
  };
  return { getPermissions, setPermissions, issueTicket };
}

interface RouteDependencies {
  app: any;
  getDb: () => Db;
  json: any;
  appUrl?: string;
}
const sendError = (res: any, error: unknown) => {
  const failure = error instanceof DeliveryAccessError ? error : unavailable();
  return res.status(failure.status).json({ ok: false, code: failure.code, error: failure.message });
};
const noStore = (res: any) => res.setHeader('Cache-Control', 'no-store');

export function registerDeliveryOwnerRoutes(deps: RouteDependencies & { requireOwner: (req: any, res: any, tenants: unknown[], requireTenant: boolean) => Promise<any> }) {
  const { app, getDb, requireOwner, json } = deps;
  const authorize = (req: any, res: any) => requireOwner(req, res,
    [req.query?.tenantId, req.query?.tenant, req.body?.tenantId, req.body?.tenant, req.headers?.['x-tenant-id']], false);
  app.get('/api/delivery/module', async (req: any, res: any) => {
    noStore(res);
    const auth = await authorize(req, res);
    if (!auth) return;
    try {
      const permissions = await createDeliveryAccessService(getDb()).getPermissions(auth.userId);
      return res.json({ ok: true, permissions: { delivery: permissions.delivery } });
    } catch (error) { return sendError(res, error); }
  });
  app.post('/api/delivery/launch', json, async (req: any, res: any) => {
    noStore(res);
    console.log('[delivery/launch] request recebido de', req.headers['x-forwarded-for'] || req.socket?.remoteAddress);
    const auth = await authorize(req, res);
    if (!auth) return;
    try {
      if (record(auth.user?.user_metadata).disabled === true) {
        throw new DeliveryAccessError(403, 'ACCOUNT_DISABLED', 'Esta conta está desativada.');
      }
      const result = await createDeliveryAccessService(getDb(), { appUrl: deps.appUrl }).issueTicket(auth.userId);
      return res.json({ ok: true, ...result });
    } catch (error) { return sendError(res, error); }
  });
}

export function registerDeliveryDevRoutes(deps: RouteDependencies & { requireDev: (req: any, res: any) => boolean }) {
  const { app, getDb, requireDev, json } = deps;
  const checkTenant = async (id: string) => {
    tenantKey(id);
    const db = getDb();
    if (!db?.auth?.admin?.getUserById) throw unavailable();
    const { data, error } = await db.auth.admin.getUserById(id);
    if (error || !data?.user || data.user.id !== id) {
      throw new DeliveryAccessError(404, 'TENANT_NOT_FOUND', 'Estabelecimento não encontrado.');
    }
  };
  app.get('/api/dev/tenants/:id/modules', async (req: any, res: any) => {
    noStore(res);
    if (!requireDev(req, res)) return;
    try {
      await checkTenant(req.params.id);
      const permissions = await createDeliveryAccessService(getDb()).getPermissions(req.params.id);
      return res.json({ ok: true, permissions: { delivery: permissions.delivery } });
    } catch (error) { return sendError(res, error); }
  });
  app.put('/api/dev/tenants/:id/modules', json, async (req: any, res: any) => {
    noStore(res);
    if (!requireDev(req, res)) return;
    try {
      await checkTenant(req.params.id);
      const permissions = await createDeliveryAccessService(getDb()).setPermissions(req.params.id, req.body);
      return res.json({ ok: true, permissions: { delivery: permissions.delivery } });
    } catch (error) { return sendError(res, error); }
  });
}
