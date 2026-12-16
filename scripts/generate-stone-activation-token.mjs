#!/usr/bin/env node
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import process from 'node:process';
import { createClient } from '@supabase/supabase-js';
import pg from 'pg';

const { Pool } = pg;
const [tenantId, ttlArg = '30', createdBy = 'admin-script'] = process.argv.slice(2);
const ttlMinutes = Number(ttlArg);

if (!tenantId || !Number.isInteger(ttlMinutes) || ttlMinutes < 5 || ttlMinutes > 24 * 60) {
  console.error('Uso: node scripts/generate-stone-activation-token.mjs <tenantId> [ttlMinutos] [createdBy]');
  console.error('ttl permitido: entre 5 e 1440 minutos. O token bruto é exibido uma única vez.');
  process.exit(2);
}

const rawToken = `stqr_${randomBytes(32).toString('base64url')}`;
const tokenHash = createHash('sha256').update(rawToken, 'utf8').digest('hex');
const expiresAt = new Date(Date.now() + ttlMinutes * 60_000).toISOString();
const row = {
  id: `activation-${randomUUID()}`,
  tenant_id: tenantId,
  token_hash: tokenHash,
  expires_at: expiresAt,
  created_by: createdBy.slice(0, 160),
};

if (process.env.DATABASE_URL) {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : undefined });
  try {
    await pool.query(
      `INSERT INTO public.stone_terminal_activation_tokens
         (id, tenant_id, token_hash, expires_at, created_by)
       VALUES ($1, $2, $3, $4, $5)`,
      [row.id, row.tenant_id, row.token_hash, row.expires_at, row.created_by],
    );
  } finally {
    await pool.end();
  }
} else if (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) {
  const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error } = await supabase.from('stone_terminal_activation_tokens').insert(row);
  if (error) throw new Error(`Falha ao inserir token no Supabase: ${error.message}`);
} else {
  console.error('Configure DATABASE_URL ou SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY.');
  process.exit(2);
}

console.log(JSON.stringify({ activationToken: rawToken, tenantId, expiresAt, warning: 'Armazene/entregue este valor como QR Code. Ele não poderá ser recuperado depois desta execução.' }, null, 2));
