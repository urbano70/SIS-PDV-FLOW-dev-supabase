export const DELIVERY_MODULE_ENDPOINT = '/api/delivery/module';
export const DELIVERY_LAUNCH_ENDPOINT = '/api/delivery/launch';
export const DEFAULT_DELIVERY_APP_ORIGIN = 'https://fechaconta-delivery.vercel.app';
export const DEFAULT_DELIVERY_APP_PATH = '/gestor';

export interface DeliveryPermissions {
  delivery: boolean;
}

export interface DeliveryModuleResponse {
  ok: true;
  permissions: DeliveryPermissions;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/**
 * Keeps the browser contract narrow: only the exact boolean flag is accepted.
 * Missing/partial payloads fail closed instead of enabling a module by accident.
 */
export function parseDeliveryModuleResponse(value: unknown): DeliveryModuleResponse {
  if (!isRecord(value) || value.ok !== true || !isRecord(value.permissions) ||
      typeof value.permissions.delivery !== 'boolean') {
    throw new Error('Resposta inválida do módulo Delivery.');
  }
  return {
    ok: true,
    permissions: { delivery: value.permissions.delivery },
  };
}

/**
 * The launch URL is a capability-bearing fragment, not a general redirect.
 * Accept only the production Delivery origin/path and the expected opaque
 * 32-byte base64url token (43 characters). The server-side DELIVERY_APP_URL
 * may be changed only alongside this explicit allowlist/configuration.
 */
export function validateDeliveryLaunchUrl(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error('URL de acesso ao Delivery inválida.');
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('URL de acesso ao Delivery inválida.');
  }

  if (url.protocol !== 'https:' ||
      url.origin !== DEFAULT_DELIVERY_APP_ORIGIN ||
      url.pathname !== DEFAULT_DELIVERY_APP_PATH ||
      url.username || url.password || url.port || url.search ||
      !/^#access=[A-Za-z0-9_-]{43}$/.test(url.hash)) {
    throw new Error('URL de acesso ao Delivery não confiável.');
  }

  return url.href;
}

export function parseDeliveryLaunchResponse(value: unknown): string {
  if (!isRecord(value) || value.ok !== true) {
    throw new Error('Resposta inválida ao abrir o Delivery.');
  }
  return validateDeliveryLaunchUrl(value.url);
}
