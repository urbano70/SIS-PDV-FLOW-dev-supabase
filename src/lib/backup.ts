// Backup automático das tabelas críticas para o Supabase Storage
// Roda no servidor Node.js — nunca expor ao browser.
// Bucket: "backups" (criado automaticamente se não existir)
// Estrutura: backups/{tenantId}/backup-{timestamp}.json

import type { SupabaseClient } from '@supabase/supabase-js';

const BUCKET = 'backups';

// Todas as tabelas com dados operacionais do tenant
const TABELAS_CRITICAS = [
  'orders',
  'fiscal_notes',
  'config',
  'tables',
  'comandas',
  'menu',
  'stock',
  'waiters',
  'pizza_flavors',
  'pizza_crusts',
  'cash_register_reports',
  'fin_employees',
  'fin_payments',
  'fin_expenses',
];

const RETENCAO_DIAS = 7;

export interface BackupResult {
  arquivo: string;
  tamanho: number;
  tabelas: Record<string, number>; // tabela → quantidade de linhas
  erros: string[];
}

export async function executarBackup(db: SupabaseClient, tenantId: string): Promise<BackupResult> {
  const agora = new Date();
  const timestamp = agora.toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const nomeArquivo = `backup-${timestamp}.json`;
  const caminho = `${tenantId}/${nomeArquivo}`;

  const snapshot: Record<string, unknown[]> = {};
  const contagens: Record<string, number> = {};
  const erros: string[] = [];

  for (const tabela of TABELAS_CRITICAS) {
    try {
      let todas: unknown[] = [];
      let pagina = 0;
      const TAMANHO_PAGINA = 1000;

      while (true) {
        const { data, error } = await db
          .from(tabela)
          .select('*')
          .eq('tenant_id', tenantId)
          .range(pagina * TAMANHO_PAGINA, (pagina + 1) * TAMANHO_PAGINA - 1);

        if (error) { erros.push(`${tabela}: ${error.message}`); break; }
        if (!data || data.length === 0) break;

        todas = todas.concat(data);
        if (data.length < TAMANHO_PAGINA) break;
        pagina++;
      }

      snapshot[tabela] = todas;
      contagens[tabela] = todas.length;
    } catch (e: any) {
      erros.push(`${tabela}: ${e.message}`);
    }
  }

  const payload = JSON.stringify({
    geradoEm: agora.toISOString(),
    versao: 2,
    tenantId,
    tabelas: snapshot,
  });

  const bytes = Buffer.from(payload, 'utf8');

  const { error: uploadError } = await db.storage
    .from(BUCKET)
    .upload(caminho, bytes, {
      contentType: 'application/json',
      upsert: false,
    });

  if (uploadError) {
    if (uploadError.message?.includes('not found') || uploadError.message?.includes('Bucket')) {
      await db.storage.createBucket(BUCKET, { public: false });
      await db.storage.from(BUCKET).upload(caminho, bytes, { contentType: 'application/json', upsert: false });
    } else {
      erros.push(`upload: ${uploadError.message}`);
    }
  }

  await limparBackupsAntigos(db, tenantId, agora);

  return { arquivo: nomeArquivo, tamanho: bytes.length, tabelas: contagens, erros };
}

async function limparBackupsAntigos(db: SupabaseClient, tenantId: string, agora: Date): Promise<void> {
  try {
    const { data: lista } = await db.storage.from(BUCKET).list(tenantId, { limit: 200 });
    if (!lista) return;

    const limite = new Date(agora.getTime() - RETENCAO_DIAS * 24 * 60 * 60 * 1000);
    const expirados = lista
      .filter(f => f.created_at && new Date(f.created_at) < limite)
      .map(f => `${tenantId}/${f.name}`);

    if (expirados.length > 0) {
      await db.storage.from(BUCKET).remove(expirados);
      console.log(`[backup][${tenantId}] ${expirados.length} arquivo(s) antigo(s) removido(s)`);
    }
  } catch {
    // falha na limpeza não é crítica
  }
}

/** Agenda backup diário para todos os tenants. Chame no startup do servidor. */
export function agendarBackupDiario(db: SupabaseClient): void {
  const INTERVALO_MS = 24 * 60 * 60 * 1000;

  setTimeout(async () => {
    await rodarBackupTodosTenants(db);
    setInterval(() => rodarBackupTodosTenants(db), INTERVALO_MS);
  }, 5 * 60 * 1000);

  console.log('[backup] Agendado por tenant: próximo em ~5 min, depois a cada 24h');
}

async function rodarBackupTodosTenants(db: SupabaseClient): Promise<void> {
  console.log('[backup] Iniciando ciclo de backup de todos os tenants...');
  try {
    const tenantIds: string[] = [];
    let page = 1;
    while (true) {
      const { data, error } = await (db.auth.admin as any).listUsers({ page, perPage: 1000 });
      if (error || !data?.users?.length) break;
      tenantIds.push(...data.users.map((u: any) => u.id));
      if (data.users.length < 1000) break;
      page++;
    }

    console.log(`[backup] ${tenantIds.length} tenant(s) encontrado(s)`);

    for (const tenantId of tenantIds) {
      try {
        const resultado = await executarBackup(db, tenantId);
        const linhas = Object.entries(resultado.tabelas)
          .map(([t, n]) => `${t}:${n}`)
          .join(', ');
        console.log(`[backup][${tenantId.slice(0, 8)}] ${resultado.arquivo} (${(resultado.tamanho / 1024).toFixed(1)} KB) | ${linhas}`);
        if (resultado.erros.length > 0) {
          console.warn(`[backup][${tenantId.slice(0, 8)}] Avisos:`, resultado.erros.join('; '));
        }
      } catch (e: any) {
        console.error(`[backup][${tenantId.slice(0, 8)}] Falha:`, e.message);
      }
      // pausa entre tenants para não estourar rate limit do Storage
      await new Promise(r => setTimeout(r, 300));
    }

    console.log('[backup] Ciclo completo.');
  } catch (e: any) {
    console.error('[backup] Falha no ciclo:', e.message);
  }
}
