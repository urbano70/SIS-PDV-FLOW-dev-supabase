export const BILLING_DUE_DAY = 10;
export const MIN_PRORATA_CENTS = 1500; // R$ 15,00
export const VALIDATION_CHARGE_CENTS = 100; // R$ 1,00
export const BILLING_CYCLE_DAYS = 30;

export type SignupChargeType = 'free' | 'prorata' | 'validation_100';

export interface SignupBillingCalculation {
  chargeType: SignupChargeType;
  monthlyPriceCents: number;
  billingDueDay: number;
  signupDateIso: string; // YYYY-MM-DD (America/Sao_Paulo)
  prorataDays: number;
  prorataCents: number;
  amountTodayCents: number;
  validationCreditCents: number;
  firstFullDueDateIso: string | null; // YYYY-MM-DD
  firstFullAmountCents: number;
  headline: string;
  explanation: string;
}

export function onlyDigits(value: string): string {
  return (value || '').replace(/\D/g, '');
}

export function validateCPF(raw: string): boolean {
  const digits = onlyDigits(raw);
  if (digits.length !== 11) return false;
  if (/^(\d)\1{10}$/.test(digits)) return false;

  let sum = 0;
  for (let i = 0; i < 9; i++) {
    sum += Number(digits[i]) * (10 - i);
  }
  let check = (sum * 10) % 11;
  if (check === 10) check = 0;
  if (check !== Number(digits[9])) return false;

  sum = 0;
  for (let i = 0; i < 10; i++) {
    sum += Number(digits[i]) * (11 - i);
  }
  check = (sum * 10) % 11;
  if (check === 10) check = 0;
  return check === Number(digits[10]);
}

export function validateCNPJ(raw: string): boolean {
  const digits = onlyDigits(raw);
  if (digits.length !== 14) return false;
  if (/^(\d)\1{13}$/.test(digits)) return false;

  const weights1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const weights2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];

  let sum = 0;
  for (let i = 0; i < 12; i++) {
    sum += Number(digits[i]) * weights1[i];
  }
  let remainder = sum % 11;
  const digit1 = remainder < 2 ? 0 : 11 - remainder;
  if (digit1 !== Number(digits[12])) return false;

  sum = 0;
  for (let i = 0; i < 13; i++) {
    sum += Number(digits[i]) * weights2[i];
  }
  remainder = sum % 11;
  const digit2 = remainder < 2 ? 0 : 11 - remainder;
  return digit2 === Number(digits[13]);
}

export function validateTaxId(raw: string): boolean {
  const digits = onlyDigits(raw);
  if (digits.length === 11) return validateCPF(digits);
  if (digits.length === 14) return validateCNPJ(digits);
  return false;
}

export function formatTaxId(raw: string): string {
  const digits = onlyDigits(raw).slice(0, 14);
  if (digits.length <= 11) {
    return digits
      .replace(/^(\d{3})(\d)/, '$1.$2')
      .replace(/^(\d{3})\.(\d{3})(\d)/, '$1.$2.$3')
      .replace(/\.(\d{3})(\d)/, '.$1-$2');
  }
  return digits
    .replace(/^(\d{2})(\d)/, '$1.$2')
    .replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3')
    .replace(/\.(\d{3})(\d)/, '.$1/$2')
    .replace(/(\d{4})(\d)/, '$1-$2');
}

export function formatCellphone(raw: string): string {
  let digits = onlyDigits(raw);
  if (digits.length > 11 && digits.startsWith('55')) {
    digits = digits.slice(2);
  }
  digits = digits.slice(0, 11);
  if (digits.length <= 2) return digits;
  if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  if (digits.length <= 10) return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
}

export function normalizeBrazilianCellphone(raw: string): string {
  let digits = onlyDigits(raw);
  if (digits.length > 11 && digits.startsWith('55')) {
    digits = digits.slice(2);
  }
  return digits;
}

export function validateCellphone(raw: string): boolean {
  const digits = normalizeBrazilianCellphone(raw);
  if (digits.length !== 10 && digits.length !== 11) return false;
  const ddd = Number(digits.slice(0, 2));
  if (ddd < 11 || ddd > 99) return false;
  if (digits.length === 11 && digits[2] !== '9') return false;
  if (/^(\d)\1+$/.test(digits)) return false;
  return true;
}

export function validateEmail(raw: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test((raw || '').trim());
}

export function formatBRL(cents: number): string {
  const safe = Number.isFinite(cents) ? cents : 0;
  return (safe / 100).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  });
}

export function formatPriceDigitsPtBr(cents: number): string {
  const safe = Number.isFinite(cents) ? cents : 0;
  if (safe === 0) return '0';
  return (safe / 100).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function formatDatePtBr(isoDate: string | null): string {
  if (!isoDate) return '';
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return isoDate;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

function getBrazilDateParts(referenceDate: Date): { year: number; month: number; day: number } {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const parts = fmt.formatToParts(referenceDate);
  const year = Number(parts.find(p => p.type === 'year')?.value);
  const month = Number(parts.find(p => p.type === 'month')?.value);
  const day = Number(parts.find(p => p.type === 'day')?.value);
  return { year, month, day };
}

function toIsoDate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function addMonthsToDay(year: number, month: number, monthsToAdd: number, targetDay: number): { year: number; month: number; day: number } {
  const zeroMonth = (month - 1) + monthsToAdd;
  const nextYear = year + Math.floor(zeroMonth / 12);
  const nextMonth = ((zeroMonth % 12) + 12) % 12 + 1;
  return { year: nextYear, month: nextMonth, day: targetDay };
}

function diffCalendarDays(
  from: { year: number; month: number; day: number },
  to: { year: number; month: number; day: number }
): number {
  const utcFrom = Date.UTC(from.year, from.month - 1, from.day);
  const utcTo = Date.UTC(to.year, to.month - 1, to.day);
  return Math.round((utcTo - utcFrom) / 86_400_000);
}

/**
 * Calcula a cobrança inicial e o próximo vencimento fixo no dia 10:
 * - Plano gratuito (0 centavos): sem cobrança.
 * - Contratação no próprio dia 10: cobra apenas R$ 1,00 de validação hoje;
 *   1ª mensalidade cheia vence no dia 10 do mês seguinte, descontando o R$ 1,00.
 * - Demais dias: calcula dias faltantes até o próximo dia 10 (base 30 dias).
 *   - Se proporcional >= R$ 15,00: cobra o proporcional agora e mensalidade cheia no próximo dia 10.
 *   - Se proporcional < R$ 15,00: dias residuais são cortesia; cobra apenas R$ 1,00 de validação hoje
 *     e a 1ª mensalidade cheia vence somente no ciclo seguinte (dia 10 do mês após o próximo dia 10),
 *     descontando o R$ 1,00 pago na validação.
 */
export function calculateSignupBilling(
  monthlyPriceCents: number,
  referenceDate: Date = new Date()
): SignupBillingCalculation {
  const today = getBrazilDateParts(referenceDate);
  const signupDateIso = toIsoDate(today.year, today.month, today.day);

  if (!monthlyPriceCents || monthlyPriceCents <= 0) {
    return {
      chargeType: 'free',
      monthlyPriceCents: 0,
      billingDueDay: BILLING_DUE_DAY,
      signupDateIso,
      prorataDays: 0,
      prorataCents: 0,
      amountTodayCents: 0,
      validationCreditCents: 0,
      firstFullDueDateIso: null,
      firstFullAmountCents: 0,
      headline: 'Plano Gratuito — R$ 0,00 por 30 dias',
      explanation: 'Teste gratuito de 30 dias com até 10 mesas. Nenhuma cobrança será realizada nesta etapa.',
    };
  }

  // Contratação no próprio dia 10 -> cobrança cheia apenas no próximo ciclo (dia 10 do mês seguinte)
  if (today.day === BILLING_DUE_DAY) {
    const nextCycle = addMonthsToDay(today.year, today.month, 1, BILLING_DUE_DAY);
    const firstFullDueDateIso = toIsoDate(nextCycle.year, nextCycle.month, nextCycle.day);
    const firstFullAmountCents = Math.max(VALIDATION_CHARGE_CENTS, monthlyPriceCents - VALIDATION_CHARGE_CENTS);
    return {
      chargeType: 'validation_100',
      monthlyPriceCents,
      billingDueDay: BILLING_DUE_DAY,
      signupDateIso,
      prorataDays: 0,
      prorataCents: 0,
      amountTodayCents: VALIDATION_CHARGE_CENTS,
      validationCreditCents: VALIDATION_CHARGE_CENTS,
      firstFullDueDateIso,
      firstFullAmountCents,
      headline: `Validação hoje: ${formatBRL(VALIDATION_CHARGE_CENTS)}`,
      explanation: `Como hoje é dia 10 (data de vencimento), sua assinatura será cobrada apenas no próximo ciclo em ${formatDatePtBr(firstFullDueDateIso)} no valor de ${formatBRL(firstFullAmountCents)} (já com o desconto do ${formatBRL(VALIDATION_CHARGE_CENTS)} pago hoje na validação).`,
    };
  }

  const nextDay10 = today.day < BILLING_DUE_DAY
    ? { year: today.year, month: today.month, day: BILLING_DUE_DAY }
    : addMonthsToDay(today.year, today.month, 1, BILLING_DUE_DAY);

  const prorataDays = Math.max(1, diffCalendarDays(today, nextDay10));
  const rawProrataCents = Math.round((monthlyPriceCents * prorataDays) / BILLING_CYCLE_DAYS);
  const prorataCents = Math.min(monthlyPriceCents, rawProrataCents);

  if (prorataCents < MIN_PRORATA_CENTS) {
    // Opção B: dias até o dia 10 imediato em cortesia; 1ª cheia no dia 10 do mês seguinte ao próximo dia 10
    const followingCycle = addMonthsToDay(nextDay10.year, nextDay10.month, 1, BILLING_DUE_DAY);
    const firstFullDueDateIso = toIsoDate(followingCycle.year, followingCycle.month, followingCycle.day);
    const firstFullAmountCents = Math.max(VALIDATION_CHARGE_CENTS, monthlyPriceCents - VALIDATION_CHARGE_CENTS);
    const nextDay10Iso = toIsoDate(nextDay10.year, nextDay10.month, nextDay10.day);

    return {
      chargeType: 'validation_100',
      monthlyPriceCents,
      billingDueDay: BILLING_DUE_DAY,
      signupDateIso,
      prorataDays,
      prorataCents,
      amountTodayCents: VALIDATION_CHARGE_CENTS,
      validationCreditCents: VALIDATION_CHARGE_CENTS,
      firstFullDueDateIso,
      firstFullAmountCents,
      headline: `Validação hoje: ${formatBRL(VALIDATION_CHARGE_CENTS)} (proporcional isento)`,
      explanation: `O proporcional dos ${prorataDays} dia(s) até ${formatDatePtBr(nextDay10Iso)} (${formatBRL(prorataCents)}) ficou abaixo de ${formatBRL(MIN_PRORATA_CENTS)} e não será cobrado. Hoje você paga apenas ${formatBRL(VALIDATION_CHARGE_CENTS)} para validar o meio de pagamento e ativar a conta; a 1ª mensalidade vencerá em ${formatDatePtBr(firstFullDueDateIso)} por ${formatBRL(firstFullAmountCents)} (já descontando o ${formatBRL(VALIDATION_CHARGE_CENTS)}).`,
    };
  }

  const firstFullDueDateIso = toIsoDate(nextDay10.year, nextDay10.month, nextDay10.day);
  return {
    chargeType: 'prorata',
    monthlyPriceCents,
    billingDueDay: BILLING_DUE_DAY,
    signupDateIso,
    prorataDays,
    prorataCents,
    amountTodayCents: prorataCents,
    validationCreditCents: 0,
    firstFullDueDateIso,
    firstFullAmountCents: monthlyPriceCents,
    headline: `1ª parcela proporcional hoje: ${formatBRL(prorataCents)}`,
    explanation: `Vencimento fixo todo dia 10. O valor de hoje refere-se a ${prorataDays} dia(s) proporcionais até ${formatDatePtBr(firstFullDueDateIso)}. A partir de ${formatDatePtBr(firstFullDueDateIso)}, a mensalidade integral será de ${formatBRL(monthlyPriceCents)} todo dia 10.`,
  };
}

export function getNextMonthlyDueDate(fromDueDateIso: string, dueDay: number = BILLING_DUE_DAY): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fromDueDateIso);
  if (!match) {
    const today = getBrazilDateParts(new Date());
    const next = addMonthsToDay(today.year, today.month, 1, dueDay);
    return toIsoDate(next.year, next.month, next.day);
  }
  const next = addMonthsToDay(Number(match[1]), Number(match[2]), 1, dueDay);
  return toIsoDate(next.year, next.month, next.day);
}
