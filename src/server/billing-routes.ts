import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  BILLING_DUE_DAY,
  calculateSignupBilling,
  formatBRL,
  formatCellphone,
  formatDatePtBr,
  getNextMonthlyDueDate,
  normalizeBrazilianCellphone,
  onlyDigits,
  validateCellphone,
  validateEmail,
  validateTaxId,
} from '../lib/billingMath';
import { COMPANY_INFO, TERMS_VERSION, getCanonicalTermsText } from '../lib/companyInfo';
import { DEFAULT_PLANS, mapDbPlanRow, type PlanDefinition } from '../lib/planCatalog';
import {
  AbacatePayError,
  checkTransparentCharge,
  createTransparentCard,
  createTransparentPix,
  decryptCheckoutSecret,
  encryptCheckoutSecret,
  getAbacatePayClientConfig,
  isAbacatePayDevMode,
  isAbacatePayStatusPaid,
  sha256Hex,
  simulateTransparentPixPayment,
  verifyAbacatePayWebhook,
} from './abacatepay';

export interface BillingRoutesDeps {
  app: Express;
  db: SupabaseClient | null;
  sendEmailViaResend: (to: string, subject: string, html: string) => Promise<boolean>;
  activationEmailHtml: (name: string, code: string, plan: string) => string;
  emailShell: (title: string, body: string) => string;
  requireDevToken: (req: Request, res: Response) => boolean;
}

const ACTIVATION_TTL_MS = 24 * 60 * 60 * 1000;
const CHECKOUT_TTL_MS = 6 * 60 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
const resendCooldownByEmail = new Map<string, number>();

function generateActivationCode(): string {
  return String(crypto.randomInt(1000, 10000));
}

function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim();
  if (Array.isArray(fwd) && fwd[0]) return fwd[0].trim();
  return req.socket?.remoteAddress || '';
}

function getTodayIsoBrazil(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

async function listActivePlans(db: SupabaseClient | null): Promise<PlanDefinition[]> {
  if (!db) return DEFAULT_PLANS;
  try {
    const { data, error } = await db
      .from('subscription_plans')
      .select('*')
      .eq('active', true)
      .order('sort_order', { ascending: true });
    if (error || !data || data.length === 0) return DEFAULT_PLANS;
    return data.map(mapDbPlanRow);
  } catch {
    return DEFAULT_PLANS;
  }
}

async function findAuthUserByEmail(db: SupabaseClient, email: string): Promise<any | null> {
  const normalized = email.trim().toLowerCase();
  let page = 1;
  const perPage = 500;
  while (page <= 10) {
    const { data, error } = await (db.auth as any).admin.listUsers({ page, perPage });
    if (error) throw new Error(error.message || 'Erro ao consultar usuários');
    const users = data?.users || [];
    const found = users.find((u: any) => String(u.email || '').toLowerCase() === normalized);
    if (found) return found;
    if (users.length < perPage) break;
    page++;
  }
  return null;
}

function monthlyPixInvoiceEmailHtml(
  emailShell: (title: string, body: string) => string,
  params: {
    name: string;
    planName: string;
    amountCents: number;
    dueDateIso: string;
    brCode: string;
    discountCents: number;
  }
): string {
  const discountNote =
    params.discountCents > 0
      ? `<p style="margin:0 0 18px;font-size:13px;color:#8ff607;text-align:center;">Desconto aplicado: ${formatBRL(params.discountCents)} referente à validação inicial.</p>`
      : '';
  const body = `
    <p style="margin:0 0 6px;font-size:11px;font-weight:700;color:#8ff607;text-transform:uppercase;letter-spacing:3px;text-align:center;">Fatura Mensal Pix</p>
    <h1 style="margin:0 0 18px;font-family:Georgia,serif;font-size:24px;font-weight:800;font-style:italic;color:#ffffff;text-align:center;">Olá, ${params.name}!</h1>
    <p style="margin:0 0 18px;font-size:15px;color:#c7ccc8;line-height:1.65;text-align:center;">
      Sua fatura do <strong style="color:#fff;">Plano ${params.planName}</strong> com vencimento em <strong style="color:#fff;">${formatDatePtBr(params.dueDateIso)}</strong> já está disponível.
    </p>
    <table width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-bottom:18px;">
      <tr><td style="background-color:#0d110d;border-radius:10px;padding:18px;text-align:center;border:1px solid #365323;">
        <div style="font-size:12px;color:#9a9f9a;text-transform:uppercase;letter-spacing:1.5px;margin-bottom:4px;">Valor a pagar</div>
        <div style="font-size:34px;font-weight:900;color:#8ff607;">${formatBRL(params.amountCents)}</div>
      </td></tr>
    </table>
    ${discountNote}
    <p style="margin:0 0 8px;font-size:13px;color:#c7ccc8;text-align:center;">Copie o código Pix abaixo no app do seu banco:</p>
    <div style="background:#0d110d;border:1px solid #2a302a;border-radius:8px;padding:12px;word-break:break-all;font-family:'Courier New',monospace;font-size:11px;color:#e7ebe1;margin-bottom:20px;">
      ${params.brCode}
    </div>
    <p style="margin:0;font-size:12px;color:#506050;text-align:center;border-top:1px solid #2a302a;padding-top:16px;">
      Dúvidas? Fale conosco em ${COMPANY_INFO.supportEmail} ou WhatsApp ${COMPANY_INFO.whatsappDisplay} (${COMPANY_INFO.supportHours}).
    </p>`;
  return emailShell(`Fatura FechaConta — Vencimento ${formatDatePtBr(params.dueDateIso)}`, body);
}

export function registerBillingRoutes(deps: BillingRoutesDeps) {
  const { app, db, sendEmailViaResend, activationEmailHtml, emailShell, requireDevToken } = deps;

  async function provisionUserAndSendActivation(params: {
    session: any;
    plan: PlanDefinition;
    chargeData?: {
      chargeId?: string;
      customerId?: string;
      cardToken?: string;
      brand?: string;
      lastFour?: string;
      paymentMethod: 'PIX' | 'CARD' | 'FREE';
    };
  }): Promise<{ tenantId: string; emailSent: boolean }> {
    if (!db) throw new Error('Banco de dados indisponível.');

    const { session, plan, chargeData } = params;
    const email = String(session.email).trim().toLowerCase();
    const paymentMethod = chargeData?.paymentMethod || (plan.isFree ? 'FREE' : session.payment_method || 'PIX');

    // Se já foi provisionado anteriormente (idempotência de webhook + polling)
    if (session.tenant_id && session.activation_email_sent_at) {
      return { tenantId: session.tenant_id, emailSent: true };
    }

    const activationCode = generateActivationCode();
    const activationExpiresAt = new Date(Date.now() + ACTIVATION_TTL_MS).toISOString();

    const userMetadata = {
      establishment_name: session.establishment_name,
      customer_name: session.customer_name,
      cpf_cnpj: session.tax_id,
      whatsapp: session.cellphone,
      plan: plan.id,
      plan_name: plan.name,
      max_tables: plan.maxTables,
      trial_days: plan.trialDays,
      billing_due_day: BILLING_DUE_DAY,
      terms_version: session.terms_version,
      terms_accepted_at: session.terms_accepted_at,
      activation_code: activationCode,
      activation_code_expires_at: activationExpiresAt,
    };

    let tenantId: string = session.tenant_id || '';
    if (!tenantId) {
      const existing = await findAuthUserByEmail(db, email);
      if (existing) {
        const alreadyConfirmed = Boolean(existing.email_confirmed_at);
        if (alreadyConfirmed) {
          tenantId = existing.id;
          await (db.auth as any).admin.updateUserById(existing.id, {
            user_metadata: { ...(existing.user_metadata || {}), ...userMetadata },
          });
        } else {
          // Conta pendente antiga abandonada antes da confirmação -> atualiza senha/metadata com segurança
          const plainPassword = session.password_encrypted
            ? decryptCheckoutSecret(session.password_encrypted)
            : undefined;
          const { error: updErr } = await (db.auth as any).admin.updateUserById(existing.id, {
            ...(plainPassword ? { password: plainPassword } : {}),
            email_confirm: false,
            user_metadata: { ...(existing.user_metadata || {}), ...userMetadata },
          });
          if (updErr) throw new Error(updErr.message || 'Erro ao atualizar conta pendente.');
          tenantId = existing.id;
        }
      } else {
        if (!session.password_encrypted) {
          throw new Error('Sessão de checkout sem senha criptografada para provisionar usuário.');
        }
        const plainPassword = decryptCheckoutSecret(session.password_encrypted);
        const { data: created, error: createErr } = await (db.auth as any).admin.createUser({
          email,
          password: plainPassword,
          email_confirm: false,
          user_metadata: userMetadata,
        });
        if (createErr || !created?.user?.id) {
          throw new Error(createErr?.message || 'Não foi possível criar a conta no Supabase Auth.');
        }
        tenantId = created.user.id;
      }
    } else {
      await (db.auth as any).admin.updateUserById(tenantId, {
        user_metadata: userMetadata,
      });
    }

    const nowIso = new Date().toISOString();
    const todayIso = getTodayIsoBrazil();
    const trialEndsAt = plan.isFree
      ? new Date(Date.now() + (plan.trialDays || 30) * 86_400_000).toISOString()
      : null;

    // Cria/atualiza assinatura do tenant
    const { data: subRow } = await db
      .from('subscriptions')
      .upsert(
        {
          tenant_id: tenantId,
          plan_id: plan.id,
          status: plan.isFree ? 'trialing' : 'active',
          billing_due_day: BILLING_DUE_DAY,
          payment_method: paymentMethod,
          customer_name: session.customer_name,
          tax_id: session.tax_id,
          cellphone: session.cellphone,
          abacatepay_customer_id: chargeData?.customerId || session.abacatepay_customer_id || null,
          abacatepay_card_token: chargeData?.cardToken || session.abacatepay_card_token || null,
          card_brand: chargeData?.brand || session.card_brand || null,
          card_last_four: chargeData?.lastFour || session.card_last_four || null,
          monthly_price_cents: plan.priceCents,
          validation_credit_cents: Number(session.validation_credit_cents || 0),
          next_due_date: plan.isFree ? null : session.first_full_due_date || null,
          current_period_start: todayIso,
          current_period_end: plan.isFree ? addDaysIso(todayIso, plan.trialDays || 30) : session.first_full_due_date || null,
          trial_ends_at: trialEndsAt,
          updated_at: nowIso,
        },
        { onConflict: 'tenant_id' }
      )
      .select('id')
      .maybeSingle();

    // Atualiza fatura inicial (se paga) e vincula tenant_id + subscription_id
    if (!plan.isFree && (chargeData?.chargeId || session.abacatepay_charge_id)) {
      const chargeId = chargeData?.chargeId || session.abacatepay_charge_id;
      await db
        .from('subscription_invoices')
        .update({
          subscription_id: subRow?.id || null,
          tenant_id: tenantId,
          status: 'paid',
          paid_at: nowIso,
          updated_at: nowIso,
        })
        .eq('abacatepay_charge_id', chargeId);
    }

    // Vincula aceite dos termos ao tenant_id criado
    await db
      .from('terms_acceptances')
      .update({ tenant_id: tenantId })
      .eq('checkout_session_id', session.id);

    // Sincroniza dia_vencimento_mensalidade = 10 na ficha do cliente (não destrutivo)
    if (!plan.isFree) {
      try {
        await db.from('admin_fichas_clientes').upsert(
          {
            tenant_id: tenantId,
            dia_vencimento_mensalidade: BILLING_DUE_DAY,
            updated_at: nowIso,
          },
          { onConflict: 'tenant_id' }
        );
      } catch (e: any) {
        console.warn('[billing] aviso ao sincronizar admin_fichas_clientes:', e?.message);
      }
    }

    // Envia código de ativação via Resend
    const displayName = session.establishment_name || session.customer_name || email;
    const emailSent = await sendEmailViaResend(
      email,
      'Seu código de ativação — FechaConta',
      activationEmailHtml(displayName, activationCode, plan.id)
    );

    // Limpa password_encrypted assim que o usuário é criado e marca sessão como paga/pronta
    await db
      .from('checkout_sessions')
      .update({
        tenant_id: tenantId,
        password_encrypted: null,
        status: 'paid',
        abacatepay_customer_id: chargeData?.customerId || session.abacatepay_customer_id || null,
        abacatepay_card_token: chargeData?.cardToken || session.abacatepay_card_token || null,
        card_brand: chargeData?.brand || session.card_brand || null,
        card_last_four: chargeData?.lastFour || session.card_last_four || null,
        activation_email_sent_at: emailSent ? nowIso : session.activation_email_sent_at,
        updated_at: nowIso,
      })
      .eq('id', session.id);

    console.log(
      `[billing] conta provisionada para ${email} (tenant=${tenantId}, plan=${plan.id}, method=${paymentMethod}, emailSent=${emailSent})`
    );
    return { tenantId, emailSent };
  }

  // ── GET /api/plans — catálogo dinâmico + configuração pública de pagamento ──
  app.get('/api/plans', async (_req, res) => {
    const plans = await listActivePlans(db);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      plans,
      paymentConfig: getAbacatePayClientConfig(),
    });
  });

  // ── POST /api/checkout/preview — cálculo autoritativo do proporcional / dia 10 ──
  app.post('/api/checkout/preview', async (req, res) => {
    const planId = String(req.body?.planId || '').trim();
    const plans = await listActivePlans(db);
    const plan = plans.find(p => p.id === planId || p.slug === planId);
    if (!plan) {
      res.status(404).json({ error: 'Plano não encontrado ou inativo.' });
      return;
    }
    const billing = calculateSignupBilling(plan.isFree ? 0 : plan.priceCents, new Date());
    res.json({
      plan,
      billing,
      paymentConfig: getAbacatePayClientConfig(),
    });
  });

  // ── POST /api/checkout/start — valida dados, registra aceite dos Termos e cria sessão ──
  app.post('/api/checkout/start', async (req, res) => {
    if (!db) {
      res.status(503).json({ error: 'Banco de dados indisponível no momento.' });
      return;
    }
    try {
      const {
        establishmentName,
        customerName,
        taxId,
        email,
        cellphone,
        password,
        planId,
        termsAccepted,
        termsVersion,
      } = req.body || {};

      const cleanEstablishment = String(establishmentName || '').trim();
      const cleanCustomer = String(customerName || '').trim();
      const cleanEmail = String(email || '').trim().toLowerCase();
      const cleanTaxId = onlyDigits(String(taxId || ''));
      const cleanCell = normalizeBrazilianCellphone(String(cellphone || ''));
      const cleanPassword = String(password || '');

      if (cleanEstablishment.length < 2) {
        res.status(400).json({ error: 'Informe o nome do estabelecimento.' });
        return;
      }
      if (cleanCustomer.length < 3) {
        res.status(400).json({ error: 'Informe o nome completo ou razão social do responsável.' });
        return;
      }
      if (!validateTaxId(cleanTaxId)) {
        res.status(400).json({ error: 'Informe um CPF ou CNPJ válido.' });
        return;
      }
      if (!validateEmail(cleanEmail)) {
        res.status(400).json({ error: 'Informe um endereço de e-mail válido.' });
        return;
      }
      if (!validateCellphone(cleanCell)) {
        res.status(400).json({ error: 'Informe um número de WhatsApp/celular válido com DDD.' });
        return;
      }
      if (cleanPassword.length < 6) {
        res.status(400).json({ error: 'A senha deve ter pelo menos 6 caracteres.' });
        return;
      }
      if (termsAccepted !== true) {
        res.status(400).json({ error: 'Você precisa concordar com os Termos de Uso e Compromisso de Adesão.' });
        return;
      }

      const plans = await listActivePlans(db);
      const plan = plans.find(p => p.id === planId || p.slug === planId);
      if (!plan) {
        res.status(404).json({ error: 'Plano selecionado não está disponível.' });
        return;
      }

      // Verifica se já existe conta CONFIRMADA para esse e-mail
      const existingUser = await findAuthUserByEmail(db, cleanEmail);
      if (existingUser && existingUser.email_confirmed_at) {
        res.status(409).json({
          error: 'Este e-mail já possui uma conta ativa no FechaConta. Faça login ou use "Esqueci a senha".',
          code: 'EMAIL_ALREADY_ACTIVE',
        });
        return;
      }

      // Marca sessões anteriores abandonadas/pendentes do mesmo e-mail como abandoned (sem travar retomada!)
      const nowIso = new Date().toISOString();
      await db
        .from('checkout_sessions')
        .update({ status: 'abandoned', password_encrypted: null, updated_at: nowIso })
        .eq('email', cleanEmail)
        .in('status', ['terms_accepted', 'payment_pending', 'failed']);

      const billing = calculateSignupBilling(plan.isFree ? 0 : plan.priceCents, new Date());
      const acceptedVersion = String(termsVersion || TERMS_VERSION);
      const termsHash = sha256Hex(getCanonicalTermsText());
      const ipAddress = getClientIp(req);
      const userAgent = String(req.headers['user-agent'] || '').slice(0, 500);
      const expiresAt = new Date(Date.now() + CHECKOUT_TTL_MS).toISOString();

      const { data: session, error: insertErr } = await db
        .from('checkout_sessions')
        .insert({
          email: cleanEmail,
          establishment_name: cleanEstablishment,
          customer_name: cleanCustomer,
          tax_id: cleanTaxId,
          cellphone: cleanCell,
          password_encrypted: encryptCheckoutSecret(cleanPassword),
          plan_id: plan.id,
          terms_version: acceptedVersion,
          terms_accepted_at: nowIso,
          terms_accepted_ip: ipAddress,
          terms_accepted_user_agent: userAgent,
          billing_due_day: BILLING_DUE_DAY,
          charge_type: billing.chargeType,
          prorata_days: billing.prorataDays,
          prorata_cents: billing.prorataCents,
          amount_cents: billing.amountTodayCents,
          first_full_due_date: billing.firstFullDueDateIso,
          first_full_amount_cents: billing.firstFullAmountCents,
          validation_credit_cents: billing.validationCreditCents,
          payment_method: plan.isFree ? 'FREE' : null,
          status: 'terms_accepted',
          expires_at: expiresAt,
        })
        .select('*')
        .single();

      if (insertErr || !session) {
        console.error('[billing] erro ao criar checkout_session:', insertErr?.message);
        res.status(503).json({
          error: 'Não foi possível iniciar o cadastro. Verifique se as tabelas de faturamento já foram criadas no banco.',
        });
        return;
      }

      // Grava registro imutável de aceite dos Termos
      await db.from('terms_acceptances').insert({
        checkout_session_id: session.id,
        email: cleanEmail,
        tax_id: cleanTaxId,
        plan_id: plan.id,
        terms_version: acceptedVersion,
        terms_hash: termsHash,
        accepted_at: nowIso,
        ip_address: ipAddress,
        user_agent: userAgent,
      });

      // Plano gratuito: pula tela de pagamento, provisiona conta e envia código imediatamente
      if (plan.isFree) {
        const result = await provisionUserAndSendActivation({
          session,
          plan,
          chargeData: { paymentMethod: 'FREE' },
        });
        res.json({
          sessionId: session.id,
          flow: 'free',
          status: 'paid',
          tenantId: result.tenantId,
          emailSent: result.emailSent,
          email: cleanEmail,
          plan,
          billing,
        });
        return;
      }

      res.json({
        sessionId: session.id,
        flow: 'paid',
        status: session.status,
        email: cleanEmail,
        plan,
        billing,
        paymentConfig: getAbacatePayClientConfig(),
      });
    } catch (err: any) {
      console.error('[billing] /api/checkout/start error:', err);
      res.status(500).json({ error: err?.message || 'Erro interno ao iniciar cadastro.' });
    }
  });

  // ── POST /api/checkout/:sessionId/pay — inicia pagamento Pix ou Cartão na AbacatePay v2 ──
  app.post('/api/checkout/:sessionId/pay', async (req, res) => {
    if (!db) {
      res.status(503).json({ error: 'Banco de dados indisponível.' });
      return;
    }
    try {
      const { sessionId } = req.params;
      const method = String(req.body?.method || '').toUpperCase();
      const cardTokenTemp = typeof req.body?.token === 'string' ? req.body.token.trim() : '';

      if (method !== 'PIX' && method !== 'CARD') {
        res.status(400).json({ error: 'Forma de pagamento inválida. Escolha Pix ou Cartão de Crédito.' });
        return;
      }

      const { data: session, error: sessErr } = await db
        .from('checkout_sessions')
        .select('*')
        .eq('id', sessionId)
        .maybeSingle();

      if (sessErr || !session) {
        res.status(404).json({ error: 'Sessão de contratação não encontrada.' });
        return;
      }

      if (session.status === 'paid' || session.status === 'activated') {
        res.json({
          sessionId: session.id,
          status: session.status,
          alreadyPaid: true,
          emailSent: Boolean(session.activation_email_sent_at),
          email: session.email,
        });
        return;
      }

      if (new Date(session.expires_at).getTime() < Date.now()) {
        res.status(410).json({ error: 'Esta sessão de contratação expirou. Reinicie o cadastro.' });
        return;
      }

      const plans = await listActivePlans(db);
      const plan = plans.find(p => p.id === session.plan_id);
      if (!plan || plan.isFree) {
        res.status(400).json({ error: 'Este plano não requer pagamento.' });
        return;
      }

      const amountCents = Number(session.amount_cents || 0);
      if (amountCents < 100) {
        res.status(400).json({ error: 'Valor de cobrança inválido.' });
        return;
      }

      const description =
        session.charge_type === 'validation_100'
          ? `FechaConta ${plan.name} - Validação de assinatura (descontado na 1ª fatura)`
          : `FechaConta ${plan.name} - 1ª parcela proporcional (${session.prorata_days} dias até dia 10)`;

      const externalId = `fc_chk_${session.id}`;
      const customer = {
        name: session.customer_name,
        email: session.email,
        cellphone: session.cellphone,
        taxId: session.tax_id,
      };
      const metadata = {
        checkoutSessionId: session.id,
        planId: plan.id,
        chargeType: session.charge_type,
        establishmentName: session.establishment_name.slice(0, 80),
      };

      const nowIso = new Date().toISOString();
      const todayIso = getTodayIsoBrazil();
      const referenceMonth = todayIso.slice(0, 7);

      if (method === 'PIX') {
        // Reutiliza Pix ainda válido se o cliente clicar novamente sem expirar
        if (
          session.payment_method === 'PIX' &&
          session.abacatepay_charge_id &&
          session.pix_br_code &&
          session.pix_expires_at &&
          new Date(session.pix_expires_at).getTime() > Date.now() + 60_000
        ) {
          res.json({
            sessionId: session.id,
            method: 'PIX',
            status: 'payment_pending',
            chargeId: session.abacatepay_charge_id,
            amountCents,
            brCode: session.pix_br_code,
            brCodeBase64: session.pix_br_code_base64,
            expiresAt: session.pix_expires_at,
            devMode: isAbacatePayDevMode(),
          });
          return;
        }

        const pixCharge = await createTransparentPix({
          amount: amountCents,
          expiresIn: 1800,
          description,
          externalId,
          customer,
          metadata,
        });

        await db
          .from('checkout_sessions')
          .update({
            payment_method: 'PIX',
            abacatepay_customer_id: pixCharge.customerId || null,
            abacatepay_charge_id: pixCharge.id,
            pix_br_code: pixCharge.brCode || null,
            pix_br_code_base64: pixCharge.brCodeBase64 || null,
            pix_expires_at: pixCharge.expiresAt || new Date(Date.now() + 1800_000).toISOString(),
            status: 'payment_pending',
            updated_at: nowIso,
          })
          .eq('id', session.id);

        await db.from('subscription_invoices').upsert(
          {
            checkout_session_id: session.id,
            plan_id: plan.id,
            invoice_type: session.charge_type === 'validation_100' ? 'validation_100' : 'prorata',
            reference_month: referenceMonth,
            due_date: todayIso,
            amount_cents: amountCents,
            discount_cents: 0,
            payment_method: 'PIX',
            status: 'pending',
            abacatepay_charge_id: pixCharge.id,
            pix_br_code: pixCharge.brCode || null,
            pix_br_code_base64: pixCharge.brCodeBase64 || null,
            pix_expires_at: pixCharge.expiresAt || null,
            metadata,
            updated_at: nowIso,
          },
          { onConflict: 'abacatepay_charge_id' }
        );

        res.json({
          sessionId: session.id,
          method: 'PIX',
          status: 'payment_pending',
          chargeId: pixCharge.id,
          amountCents,
          brCode: pixCharge.brCode,
          brCodeBase64: pixCharge.brCodeBase64,
          expiresAt: pixCharge.expiresAt,
          devMode: pixCharge.devMode,
        });
        return;
      }

      // ── CARTÃO DE CRÉDITO (Checkout Transparente) ──
      if (!cardTokenTemp) {
        res.status(400).json({
          error: 'Token do cartão não recebido. Recarregue a página e tente novamente.',
        });
        return;
      }

      const cardCharge = await createTransparentCard({
        amount: amountCents,
        token: cardTokenTemp,
        installmentCount: 1,
        description,
        externalId,
        customer,
        metadata,
      });

      const paidNow = isAbacatePayStatusPaid(cardCharge.status);
      const failedNow = cardCharge.status === 'FAILED' || cardCharge.status === 'CANCELED' || cardCharge.status === 'REFUSED';

      const { data: updatedSession } = await db
        .from('checkout_sessions')
        .update({
          payment_method: 'CARD',
          abacatepay_customer_id: cardCharge.customerId || null,
          abacatepay_charge_id: cardCharge.id,
          abacatepay_card_token: cardCharge.cardToken || null,
          card_brand: cardCharge.brand || null,
          card_last_four: cardCharge.lastFour || null,
          status: failedNow ? 'failed' : paidNow ? 'paid' : 'payment_pending',
          updated_at: nowIso,
        })
        .eq('id', session.id)
        .select('*')
        .single();

      await db.from('subscription_invoices').upsert(
        {
          checkout_session_id: session.id,
          plan_id: plan.id,
          invoice_type: session.charge_type === 'validation_100' ? 'validation_100' : 'prorata',
          reference_month: referenceMonth,
          due_date: todayIso,
          amount_cents: amountCents,
          discount_cents: 0,
          payment_method: 'CARD',
          status: failedNow ? 'failed' : paidNow ? 'paid' : 'pending',
          abacatepay_charge_id: cardCharge.id,
          paid_at: paidNow ? nowIso : null,
          metadata: {
            ...metadata,
            cardBrand: cardCharge.brand || null,
            cardLastFour: cardCharge.lastFour || null,
          },
          updated_at: nowIso,
        },
        { onConflict: 'abacatepay_charge_id' }
      );

      if (failedNow) {
        res.status(402).json({
          error: 'Pagamento com cartão não aprovado pela operadora. Verifique os dados ou tente outro cartão/Pix.',
          status: cardCharge.status,
        });
        return;
      }

      if (paidNow) {
        const result = await provisionUserAndSendActivation({
          session: updatedSession || session,
          plan,
          chargeData: {
            chargeId: cardCharge.id,
            customerId: cardCharge.customerId,
            cardToken: cardCharge.cardToken,
            brand: cardCharge.brand,
            lastFour: cardCharge.lastFour,
            paymentMethod: 'CARD',
          },
        });
        res.json({
          sessionId: session.id,
          method: 'CARD',
          status: 'paid',
          chargeId: cardCharge.id,
          amountCents,
          tenantId: result.tenantId,
          emailSent: result.emailSent,
          email: session.email,
          cardBrand: cardCharge.brand,
          cardLastFour: cardCharge.lastFour,
        });
        return;
      }

      res.json({
        sessionId: session.id,
        method: 'CARD',
        status: 'payment_pending',
        chargeId: cardCharge.id,
        amountCents,
        devMode: cardCharge.devMode,
      });
    } catch (err: any) {
      if (err instanceof AbacatePayError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      console.error('[billing] /api/checkout/:sessionId/pay error:', err);
      res.status(500).json({ error: err?.message || 'Erro ao processar pagamento.' });
    }
  });

  // ── GET /api/checkout/:sessionId/status — polling enquanto aguarda confirmação/webhook ──
  app.get('/api/checkout/:sessionId/status', async (req, res) => {
    if (!db) {
      res.status(503).json({ error: 'Banco de dados indisponível.' });
      return;
    }
    try {
      const { sessionId } = req.params;
      const { data: session, error } = await db
        .from('checkout_sessions')
        .select('*')
        .eq('id', sessionId)
        .maybeSingle();

      if (error || !session) {
        res.status(404).json({ error: 'Sessão não encontrada.' });
        return;
      }

      // Fallback resiliente: se o webhook ainda não chegou, consulta o status direto na AbacatePay
      if (session.status === 'payment_pending' && session.abacatepay_charge_id) {
        try {
          const check = await checkTransparentCharge(session.abacatepay_charge_id);
          if (isAbacatePayStatusPaid(check.status)) {
            const plans = await listActivePlans(db);
            const plan = plans.find(p => p.id === session.plan_id);
            if (plan) {
              const result = await provisionUserAndSendActivation({
                session,
                plan,
                chargeData: {
                  chargeId: session.abacatepay_charge_id,
                  customerId: check.customerId || session.abacatepay_customer_id,
                  cardToken: check.cardToken || session.abacatepay_card_token,
                  brand: check.brand || session.card_brand,
                  lastFour: check.lastFour || session.card_last_four,
                  paymentMethod: session.payment_method || 'PIX',
                },
              });
              res.json({
                sessionId: session.id,
                status: 'paid',
                tenantId: result.tenantId,
                emailSent: result.emailSent,
                email: session.email,
                planId: session.plan_id,
              });
              return;
            }
          }
        } catch (checkErr: any) {
          console.warn('[billing] fallback checkTransparentCharge aviso:', checkErr?.message);
        }
      }

      res.json({
        sessionId: session.id,
        status: session.status,
        tenantId: session.tenant_id || null,
        emailSent: Boolean(session.activation_email_sent_at),
        email: session.email,
        planId: session.plan_id,
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Erro ao verificar status do pagamento.' });
    }
  });

  // ── POST /api/checkout/:sessionId/simulate-pix — simulação segura em Modo Teste (abc_dev_) ──
  app.post('/api/checkout/:sessionId/simulate-pix', async (req, res) => {
    if (!isAbacatePayDevMode()) {
      res.status(403).json({ error: 'Simulação disponível apenas no Modo Teste da AbacatePay.' });
      return;
    }
    if (!db) {
      res.status(503).json({ error: 'Banco de dados indisponível.' });
      return;
    }
    try {
      const { sessionId } = req.params;
      const { data: session } = await db
        .from('checkout_sessions')
        .select('*')
        .eq('id', sessionId)
        .maybeSingle();

      if (!session || !session.abacatepay_charge_id) {
        res.status(404).json({ error: 'Cobrança Pix não encontrada para esta sessão.' });
        return;
      }

      const sim = await simulateTransparentPixPayment(session.abacatepay_charge_id);
      if (isAbacatePayStatusPaid(sim.status)) {
        const plans = await listActivePlans(db);
        const plan = plans.find(p => p.id === session.plan_id);
        if (plan) {
          const result = await provisionUserAndSendActivation({
            session,
            plan,
            chargeData: {
              chargeId: session.abacatepay_charge_id,
              customerId: sim.customerId || session.abacatepay_customer_id,
              paymentMethod: 'PIX',
            },
          });
          res.json({ ok: true, status: 'paid', tenantId: result.tenantId, emailSent: result.emailSent });
          return;
        }
      }
      res.json({ ok: true, status: sim.status });
    } catch (err: any) {
      const status = err instanceof AbacatePayError ? err.status : 500;
      res.status(status).json({ error: err?.message || 'Falha ao simular pagamento Pix.' });
    }
  });

  // ── POST /api/webhooks/abacatepay — recebe notificações oficiais da API v2 ──
  app.post('/api/webhooks/abacatepay', async (req: any, res) => {
    const authCheck = verifyAbacatePayWebhook({
      querySecret: typeof req.query?.webhookSecret === 'string' ? req.query.webhookSecret : undefined,
      headerSecret: typeof req.headers?.['x-webhook-secret'] === 'string' ? req.headers['x-webhook-secret'] : undefined,
      signatureHeader: typeof req.headers?.['x-webhook-signature'] === 'string' ? req.headers['x-webhook-signature'] : undefined,
      rawBody: req.rawBody || JSON.stringify(req.body || {}),
    });

    if (!authCheck.ok) {
      console.warn('[webhook:abacatepay] rejeitado:', authCheck.reason);
      res.status(authCheck.status).json({ error: authCheck.reason });
      return;
    }

    if (!db) {
      res.status(503).json({ error: 'Banco de dados indisponível.' });
      return;
    }

    try {
      const body = req.body || {};
      const eventType = String(body.event || '');
      const payloadData = body.data || {};
      const entity =
        payloadData.transparent ||
        payloadData.pixQrCode ||
        payloadData.charge ||
        payloadData.billing ||
        payloadData;
      const chargeId = String(entity?.id || '');
      const eventId = String(
        body.id ||
          sha256Hex(`${eventType}:${chargeId}:${JSON.stringify(payloadData)}`)
      );

      // Idempotência: ignora evento já processado
      const { data: existingEvent } = await db
        .from('abacatepay_webhook_events')
        .select('event_id')
        .eq('event_id', eventId)
        .maybeSingle();

      if (existingEvent) {
        res.status(200).json({ received: true, duplicate: true });
        return;
      }

      await db.from('abacatepay_webhook_events').insert({
        event_id: eventId,
        event_type: eventType || 'unknown',
        charge_id: chargeId || null,
        dev_mode: Boolean(body.devMode),
        payload: body,
      });

      const nowIso = new Date().toISOString();

      if (eventType === 'transparent.completed' || eventType === 'billing.paid') {
        if (chargeId) {
          // 1) Verifica se pertence a uma sessão de checkout inicial
          const { data: session } = await db
            .from('checkout_sessions')
            .select('*')
            .eq('abacatepay_charge_id', chargeId)
            .maybeSingle();

          if (session) {
            const plans = await listActivePlans(db);
            const plan = plans.find(p => p.id === session.plan_id);
            if (plan) {
              await provisionUserAndSendActivation({
                session,
                plan,
                chargeData: {
                  chargeId,
                  customerId: entity?.customerId || entity?.customer?.id || session.abacatepay_customer_id,
                  cardToken: entity?.cardToken || session.abacatepay_card_token,
                  brand: entity?.brand || session.card_brand,
                  lastFour: entity?.lastFour || session.card_last_four,
                  paymentMethod: session.payment_method || (entity?.cardToken ? 'CARD' : 'PIX'),
                },
              });
            }
          } else {
            // 2) Fatura mensal recorrente (dia 10)
            const { data: invoice } = await db
              .from('subscription_invoices')
              .select('*')
              .eq('abacatepay_charge_id', chargeId)
              .maybeSingle();

            if (invoice && invoice.status !== 'paid') {
              await db
                .from('subscription_invoices')
                .update({ status: 'paid', paid_at: nowIso, updated_at: nowIso })
                .eq('id', invoice.id);

              if (invoice.subscription_id) {
                const nextDueDate = getNextMonthlyDueDate(invoice.due_date, BILLING_DUE_DAY);
                await db
                  .from('subscriptions')
                  .update({
                    status: 'active',
                    validation_credit_cents: 0,
                    current_period_start: invoice.due_date,
                    current_period_end: nextDueDate,
                    next_due_date: nextDueDate,
                    updated_at: nowIso,
                  })
                  .eq('id', invoice.subscription_id);
              }
            }
          }
        }
      } else if (
        eventType === 'transparent.refunded' ||
        eventType === 'transparent.disputed' ||
        eventType === 'transparent.lost'
      ) {
        if (chargeId) {
          const mappedStatus =
            eventType === 'transparent.refunded' ? 'refunded' : 'disputed';
          const { data: invoice } = await db
            .from('subscription_invoices')
            .update({ status: mappedStatus, updated_at: nowIso })
            .eq('abacatepay_charge_id', chargeId)
            .select('subscription_id')
            .maybeSingle();

          if (invoice?.subscription_id && mappedStatus === 'disputed') {
            await db
              .from('subscriptions')
              .update({ status: 'past_due', updated_at: nowIso })
              .eq('id', invoice.subscription_id);
          }
        }
      }

      res.status(200).json({ received: true });
    } catch (err: any) {
      console.error('[webhook:abacatepay] erro ao processar evento:', err);
      // Retorna 500 para a AbacatePay tentar reentrega se falhou antes de concluir
      res.status(500).json({ error: 'Erro interno ao processar webhook.' });
    }
  });

  // ── POST /api/auth/resend-activation — reenvia código com nova validade de 24h (somente conta já confirmada/paga) ──
  app.post('/api/auth/resend-activation', async (req, res) => {
    if (!db) {
      res.status(503).json({ error: 'Banco de dados indisponível.' });
      return;
    }
    try {
      const email = String(req.body?.email || '').trim().toLowerCase();
      if (!validateEmail(email)) {
        res.status(400).json({ error: 'Informe um e-mail válido.' });
        return;
      }

      const lastSent = resendCooldownByEmail.get(email) || 0;
      const waitMs = RESEND_COOLDOWN_MS - (Date.now() - lastSent);
      if (waitMs > 0) {
        res.status(429).json({
          error: `Aguarde ${Math.ceil(waitMs / 1000)}s para solicitar um novo código.`,
        });
        return;
      }

      const user = await findAuthUserByEmail(db, email);
      if (!user) {
        res.status(404).json({
          error: 'Nenhuma conta pendente de ativação encontrada para este e-mail. Conclua o cadastro e o pagamento primeiro.',
        });
        return;
      }
      if (user.email_confirmed_at) {
        res.status(400).json({ error: 'Esta conta já está ativada. Faça login normalmente.' });
        return;
      }

      const code = generateActivationCode();
      const expiresAt = new Date(Date.now() + ACTIVATION_TTL_MS).toISOString();
      const { error: updErr } = await (db.auth as any).admin.updateUserById(user.id, {
        user_metadata: {
          ...(user.user_metadata || {}),
          activation_code: code,
          activation_code_expires_at: expiresAt,
        },
      });
      if (updErr) {
        res.status(500).json({ error: updErr.message || 'Falha ao gerar novo código.' });
        return;
      }

      resendCooldownByEmail.set(email, Date.now());
      const plan = user.user_metadata?.plan || 'free';
      const displayName = user.user_metadata?.establishment_name || email;
      const sent = await sendEmailViaResend(
        email,
        'Seu novo código de ativação — FechaConta',
        activationEmailHtml(displayName, code, plan)
      );

      res.json({ ok: true, emailSent: sent });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Erro ao reenviar código.' });
    }
  });

  // ── GET /api/account/subscription — resumo da assinatura e faturas do proprietário autenticado ──
  app.get('/api/account/subscription', async (req, res) => {
    if (!db) {
      res.status(503).json({ error: 'Banco de dados indisponível.' });
      return;
    }
    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
    if (!token) {
      res.status(401).json({ error: 'Não autenticado.' });
      return;
    }
    try {
      const { data: { user }, error: authErr } = await (db.auth as any).getUser(token);
      if (authErr || !user) {
        res.status(401).json({ error: 'Token inválido.' });
        return;
      }

      const { data: subscription } = await db
        .from('subscriptions')
        .select('id, plan_id, status, billing_due_day, payment_method, card_brand, card_last_four, monthly_price_cents, validation_credit_cents, next_due_date, current_period_start, current_period_end, trial_ends_at')
        .eq('tenant_id', user.id)
        .maybeSingle();

      const { data: invoices } = await db
        .from('subscription_invoices')
        .select('id, plan_id, invoice_type, reference_month, due_date, amount_cents, discount_cents, payment_method, status, pix_br_code, pix_expires_at, paid_at')
        .eq('tenant_id', user.id)
        .order('due_date', { ascending: false })
        .limit(12);

      res.json({
        subscription: subscription || null,
        invoices: invoices || [],
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Erro ao consultar assinatura.' });
    }
  });

  // ── Motor de cobrança recorrente todo dia 10 (Cartão One Click Buy + Fatura Pix antecipada) ──
  async function runRecurringBillingCycle(): Promise<{
    processed: number;
    chargedCards: number;
    issuedPix: number;
    errors: string[];
  }> {
    const summary = { processed: 0, chargedCards: 0, issuedPix: 0, errors: [] as string[] };
    if (!db || !getAbacatePayClientConfig().enabled) return summary;

    const todayIso = getTodayIsoBrazil();
    const pixWindowIso = addDaysIso(todayIso, 5); // Gera fatura Pix até 5 dias antes do dia 10

    const { data: subs, error } = await db
      .from('subscriptions')
      .select('*')
      .eq('status', 'active')
      .neq('payment_method', 'FREE')
      .not('next_due_date', 'is', null)
      .lte('next_due_date', pixWindowIso);

    if (error || !subs || subs.length === 0) return summary;
    const plans = await listActivePlans(db);

    for (const sub of subs) {
      const dueDateIso = String(sub.next_due_date);
      const referenceMonth = dueDateIso.slice(0, 7);

      // Cartão cobra somente a partir do próprio dia de vencimento (dia 10)
      if (sub.payment_method === 'CARD' && dueDateIso > todayIso) {
        continue;
      }

      // Evita duplicidade para a mesma assinatura e mês de referência
      const { data: existingInv } = await db
        .from('subscription_invoices')
        .select('id')
        .eq('subscription_id', sub.id)
        .eq('reference_month', referenceMonth)
        .eq('invoice_type', 'monthly')
        .maybeSingle();

      if (existingInv) continue;

      const plan = plans.find(p => p.id === sub.plan_id);
      const monthlyCents = Number(sub.monthly_price_cents || plan?.priceCents || 0);
      if (monthlyCents < 100) continue;

      const discountCents = Math.min(Number(sub.validation_credit_cents || 0), Math.max(0, monthlyCents - 100));
      const amountToCharge = Math.max(100, monthlyCents - discountCents);

      try {
        const { data: userData } = await (db.auth as any).admin.getUserById(sub.tenant_id);
        const owner = userData?.user;
        if (!owner?.email) continue;

        const customer = {
          name: sub.customer_name || owner.user_metadata?.customer_name || owner.user_metadata?.establishment_name || owner.email,
          email: owner.email,
          cellphone: sub.cellphone || owner.user_metadata?.whatsapp || COMPANY_INFO.whatsappDisplay,
          taxId: sub.tax_id || owner.user_metadata?.cpf_cnpj || '',
        };
        if (!customer.taxId) continue;

        const externalId = `fc_rec_${sub.id}_${referenceMonth}`;
        const metadata = {
          subscriptionId: sub.id,
          tenantId: sub.tenant_id,
          planId: sub.plan_id,
          referenceMonth,
          type: 'monthly_day_10',
        };
        const description = `FechaConta ${plan?.name || sub.plan_id} - Mensalidade ${referenceMonth}`;
        const nowIso = new Date().toISOString();

        if (sub.payment_method === 'CARD' && sub.abacatepay_card_token) {
          const charge = await createTransparentCard({
            amount: amountToCharge,
            cardToken: sub.abacatepay_card_token,
            installmentCount: 1,
            description,
            externalId,
            customer,
            metadata,
          });
          const paidNow = isAbacatePayStatusPaid(charge.status);
          await db.from('subscription_invoices').insert({
            subscription_id: sub.id,
            tenant_id: sub.tenant_id,
            plan_id: sub.plan_id,
            invoice_type: 'monthly',
            reference_month: referenceMonth,
            due_date: dueDateIso,
            amount_cents: amountToCharge,
            discount_cents: discountCents,
            payment_method: 'CARD',
            status: paidNow ? 'paid' : charge.status === 'FAILED' ? 'failed' : 'pending',
            abacatepay_charge_id: charge.id,
            paid_at: paidNow ? nowIso : null,
            metadata,
          });

          if (paidNow) {
            const nextDue = getNextMonthlyDueDate(dueDateIso, sub.billing_due_day || BILLING_DUE_DAY);
            await db
              .from('subscriptions')
              .update({
                validation_credit_cents: 0,
                current_period_start: dueDateIso,
                current_period_end: nextDue,
                next_due_date: nextDue,
                updated_at: nowIso,
              })
              .eq('id', sub.id);
          }
          summary.chargedCards++;
          summary.processed++;
        } else if (sub.payment_method === 'PIX') {
          const charge = await createTransparentPix({
            amount: amountToCharge,
            expiresIn: 6 * 24 * 60 * 60, // 6 dias de validade até o vencimento
            description,
            externalId,
            customer,
            metadata,
          });

          await db.from('subscription_invoices').insert({
            subscription_id: sub.id,
            tenant_id: sub.tenant_id,
            plan_id: sub.plan_id,
            invoice_type: 'monthly',
            reference_month: referenceMonth,
            due_date: dueDateIso,
            amount_cents: amountToCharge,
            discount_cents: discountCents,
            payment_method: 'PIX',
            status: 'pending',
            abacatepay_charge_id: charge.id,
            pix_br_code: charge.brCode || null,
            pix_br_code_base64: charge.brCodeBase64 || null,
            pix_expires_at: charge.expiresAt || null,
            metadata,
          });

          if (charge.brCode) {
            await sendEmailViaResend(
              owner.email,
              `Fatura FechaConta — Vencimento ${formatDatePtBr(dueDateIso)}`,
              monthlyPixInvoiceEmailHtml(emailShell, {
                name: owner.user_metadata?.establishment_name || customer.name,
                planName: plan?.name || sub.plan_id,
                amountCents: amountToCharge,
                dueDateIso,
                brCode: charge.brCode,
                discountCents,
              })
            );
          }
          summary.issuedPix++;
          summary.processed++;
        }
      } catch (err: any) {
        summary.errors.push(`sub=${sub.id}: ${err?.message || 'erro desconhecido'}`);
      }
    }

    return summary;
  }

  // Trigger manual protegido para o painel dev (/admin)
  app.post('/api/dev/billing/run-cycle', async (req, res) => {
    if (!requireDevToken(req, res)) return;
    try {
      const result = await runRecurringBillingCycle();
      res.json({ ok: true, ...result });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Erro ao executar ciclo de faturamento.' });
    }
  });

  // Executa verificação de recorrência a cada 6 horas em background (idempotente)
  const BILLING_INTERVAL_MS = 6 * 60 * 60 * 1000;
  setInterval(() => {
    runRecurringBillingCycle()
      .then(r => {
        if (r.processed > 0 || r.errors.length > 0) {
          console.log('[billing:scheduler]', JSON.stringify(r));
        }
      })
      .catch(err => console.error('[billing:scheduler] erro:', err?.message));
  }, BILLING_INTERVAL_MS);
}
