/**
 * Geração e normalização de slugs para subdomínios de estabelecimentos.
 * Exemplo: "Bella Massa Pizzaria!" → "bellamassa"
 */

const RESERVED_SLUGS = new Set([
  'www', 'app', 'api', 'mail', 'smtp', 'ftp', 'admin', 'painel',
  'portal', 'login', 'cadastro', 'suporte', 'help', 'docs',
  'fechaconta', 'static', 'assets', 'cdn', 'media', 'img',
]);

/**
 * Converte um nome de estabelecimento em slug de subdomínio.
 * Apenas letras ASCII e dígitos. Max 40 chars.
 */
export function nameToSlug(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')   // remove acentos
    .replace(/[^a-z0-9]/g, '')         // só alfanumérico
    .replace(/^[^a-z]+/, '')           // começa com letra
    .slice(0, 40);
}

/**
 * Dado o slug base, retorna candidatos em ordem de preferência:
 * "bellamassa", "bellamassa2", "bellamassa3", ...
 */
export function slugCandidates(base: string, max = 10): string[] {
  const candidates: string[] = [];
  if (base) candidates.push(base);
  for (let i = 2; i <= max; i++) candidates.push(`${base}${i}`);
  return candidates;
}

export function isReservedSlug(slug: string): boolean {
  return RESERVED_SLUGS.has(slug);
}

/** Valida formato de slug antes de salvar. */
export function isValidSlug(slug: string): boolean {
  return /^[a-z][a-z0-9]{1,39}$/.test(slug) && !isReservedSlug(slug);
}
