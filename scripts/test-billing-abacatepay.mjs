import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  calculateSignupBilling,
  formatBRL,
  formatCellphone,
  formatTaxId,
  getNextMonthlyDueDate,
  validateCNPJ,
  validateCPF,
  validateCellphone,
  validateEmail,
  validateTaxId,
} from '../src/lib/billingMath.ts';
import {
  decryptCheckoutSecret,
  encryptCheckoutSecret,
  verifyAbacatePayWebhook,
} from '../src/server/abacatepay.ts';

function dateSP(isoYmd) {
  // Meio-dia em São Paulo (-03:00) para evitar deslocamento de dia
  return new Date(`${isoYmd}T12:00:00-03:00`);
}

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

console.log('Executando testes do fluxo de planos, proporcional dia 10 e AbacatePay v2...');

test('Plano gratuito retorna chargeType=free e valor 0', () => {
  const calc = calculateSignupBilling(0, dateSP('2026-05-09'));
  assert.equal(calc.chargeType, 'free');
  assert.equal(calc.amountTodayCents, 0);
  assert.equal(calc.firstFullDueDateIso, null);
});

test('Pro (R$ 240,79) em 09/05 (1 dia -> R$ 8,03 < R$ 15,00): cobra R$ 1,00 hoje e 1ª cheia em 10/06 com desconto (R$ 239,79)', () => {
  const calc = calculateSignupBilling(24079, dateSP('2026-05-09'));
  assert.equal(calc.chargeType, 'validation_100');
  assert.equal(calc.prorataDays, 1);
  assert.equal(calc.prorataCents, 803);
  assert.equal(calc.amountTodayCents, 100);
  assert.equal(calc.validationCreditCents, 100);
  assert.equal(calc.firstFullDueDateIso, '2026-06-10');
  assert.equal(calc.firstFullAmountCents, 23979);
});

test('Pro (R$ 240,79) no próprio dia 10/05: cobra R$ 1,00 hoje e 1ª cheia no próximo ciclo 10/06 (R$ 239,79)', () => {
  const calc = calculateSignupBilling(24079, dateSP('2026-05-10'));
  assert.equal(calc.chargeType, 'validation_100');
  assert.equal(calc.prorataDays, 0);
  assert.equal(calc.amountTodayCents, 100);
  assert.equal(calc.validationCreditCents, 100);
  assert.equal(calc.firstFullDueDateIso, '2026-06-10');
  assert.equal(calc.firstFullAmountCents, 23979);
});

test('Pro (R$ 240,79) em 08/05 (2 dias -> R$ 16,05 >= R$ 15,00): cobra proporcional hoje e cheia em 10/05', () => {
  const calc = calculateSignupBilling(24079, dateSP('2026-05-08'));
  assert.equal(calc.chargeType, 'prorata');
  assert.equal(calc.prorataDays, 2);
  assert.equal(calc.amountTodayCents, 1605);
  assert.equal(calc.validationCreditCents, 0);
  assert.equal(calc.firstFullDueDateIso, '2026-05-10');
  assert.equal(calc.firstFullAmountCents, 24079);
});

test('Pro (R$ 240,79) em 25/05 (16 dias até 10/06 -> R$ 128,42): cobra proporcional hoje e cheia em 10/06', () => {
  const calc = calculateSignupBilling(24079, dateSP('2026-05-25'));
  assert.equal(calc.chargeType, 'prorata');
  assert.equal(calc.prorataDays, 16);
  assert.equal(calc.amountTodayCents, 12842);
  assert.equal(calc.firstFullDueDateIso, '2026-06-10');
  assert.equal(calc.firstFullAmountCents, 24079);
});

test('Virada de ano em 09/12/2026 (1 dia < R$ 15,00): 1ª cheia vence em 10/01/2027', () => {
  const calc = calculateSignupBilling(24079, dateSP('2026-12-09'));
  assert.equal(calc.chargeType, 'validation_100');
  assert.equal(calc.firstFullDueDateIso, '2027-01-10');
  assert.equal(calc.firstFullAmountCents, 23979);
});

test('Plano futuro de R$ 90,00: 4 dias (R$ 12,00 < R$ 15,00) isenta; 5 dias (R$ 15,00) cobra proporcional', () => {
  const exempt = calculateSignupBilling(9000, dateSP('2026-05-06'));
  assert.equal(exempt.chargeType, 'validation_100');
  assert.equal(exempt.amountTodayCents, 100);
  assert.equal(exempt.firstFullDueDateIso, '2026-06-10');
  assert.equal(exempt.firstFullAmountCents, 8900);

  const charged = calculateSignupBilling(9000, dateSP('2026-05-05'));
  assert.equal(charged.chargeType, 'prorata');
  assert.equal(charged.amountTodayCents, 1500);
  assert.equal(charged.firstFullDueDateIso, '2026-05-10');
  assert.equal(charged.firstFullAmountCents, 9000);
});

test('Próximo vencimento mensal avança corretamente inclusive virada de ano', () => {
  assert.equal(getNextMonthlyDueDate('2026-12-10', 10), '2027-01-10');
  assert.equal(getNextMonthlyDueDate('2026-06-10', 10), '2026-07-10');
});

test('Validação de CNPJ (incluindo CNPJ oficial da DELLI PIZZAS LRV LTDA), CPF, WhatsApp e e-mail', () => {
  assert.equal(validateCNPJ('70.042.847/0001-14'), true);
  assert.equal(validateTaxId('70.042.847/0001-14'), true);
  assert.equal(validateCNPJ('70.042.847/0001-15'), false);
  assert.equal(validateCNPJ('00.000.000/0000-00'), false);

  assert.equal(validateCPF('529.982.247-25'), true);
  assert.equal(validateCPF('111.111.111-11'), false);
  assert.equal(validateCPF('529.982.247-26'), false);

  assert.equal(validateCellphone('(65) 98401-0152'), true);
  assert.equal(validateCellphone('65 9 8401-0152'), true);
  assert.equal(validateCellphone('00984010152'), false);
  assert.equal(validateCellphone('11111111111'), false);

  assert.equal(validateEmail('suporte@fechaconta.app'), true);
  assert.equal(validateEmail('invalido@'), false);

  assert.equal(formatTaxId('70042847000114'), '70.042.847/0001-14');
  assert.equal(formatCellphone('65984010152'), '(65) 98401-0152');
  assert.equal(formatBRL(24079).replace(/\s/g, ' '), 'R$ 240,79');
});

test('Criptografia AES-256-GCM de credencial temporária de checkout funciona em roundtrip', () => {
  const cipher = encryptCheckoutSecret('SenhaSuperSegura#2026');
  assert.notEqual(cipher, 'SenhaSuperSegura#2026');
  assert.equal(decryptCheckoutSecret(cipher), 'SenhaSuperSegura#2026');
});

test('Verificação de webhook AbacatePay falha fechado sem secret, valida secret e assinatura HMAC-SHA256', () => {
  const prevSecret = process.env.ABACATEPAY_WEBHOOK_SECRET;
  const prevPub = process.env.ABACATEPAY_WEBHOOK_PUBLIC_KEY;
  try {
    delete process.env.ABACATEPAY_WEBHOOK_SECRET;
    delete process.env.ABACATEPAY_WEBHOOK_PUBLIC_KEY;
    assert.equal(verifyAbacatePayWebhook({ querySecret: 'x' }).ok, false);

    process.env.ABACATEPAY_WEBHOOK_SECRET = 'segredo_webhook_teste';
    assert.equal(verifyAbacatePayWebhook({ querySecret: 'errado' }).ok, false);
    assert.equal(verifyAbacatePayWebhook({ querySecret: 'segredo_webhook_teste' }).ok, true);
    assert.equal(verifyAbacatePayWebhook({ headerSecret: 'segredo_webhook_teste' }).ok, true);

    process.env.ABACATEPAY_WEBHOOK_PUBLIC_KEY = 'chave_hmac_teste';
    const raw = Buffer.from(JSON.stringify({ id: 'log_1', event: 'transparent.completed' }));
    const validSig = crypto.createHmac('sha256', 'chave_hmac_teste').update(raw).digest('base64');
    assert.equal(
      verifyAbacatePayWebhook({
        querySecret: 'segredo_webhook_teste',
        signatureHeader: validSig,
        rawBody: raw,
      }).ok,
      true
    );
    assert.equal(
      verifyAbacatePayWebhook({
        querySecret: 'segredo_webhook_teste',
        signatureHeader: 'assinatura_invalida',
        rawBody: raw,
      }).ok,
      false
    );
  } finally {
    if (prevSecret === undefined) delete process.env.ABACATEPAY_WEBHOOK_SECRET;
    else process.env.ABACATEPAY_WEBHOOK_SECRET = prevSecret;
    if (prevPub === undefined) delete process.env.ABACATEPAY_WEBHOOK_PUBLIC_KEY;
    else process.env.ABACATEPAY_WEBHOOK_PUBLIC_KEY = prevPub;
  }
});

console.log(`\nTodos os ${passed} testes passaram com sucesso!`);
