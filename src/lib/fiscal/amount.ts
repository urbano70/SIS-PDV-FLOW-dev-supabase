const FISCAL_AMOUNT_ERROR = 'Informe um valor fiscal válido, maior que zero e com até duas casas decimais.';
const MAX_FISCAL_AMOUNT = 99_999_999_999.99;
const MAX_FISCAL_CENTS = 9_999_999_999_999;
const ARITHMETIC_TOLERANCE = 1e-8;

function toCents(value: number): number {
  return Math.round(value * 100);
}

function isTwoDecimalNumber(value: number): boolean {
  const cents = toCents(value);
  return Number.isSafeInteger(cents)
    && Math.abs(value - cents / 100) <= ARITHMETIC_TOLERANCE;
}

/**
 * Converte o texto digitado no modal para reais.
 *
 * Aceita tanto a notação decimal usual (`12.34`/`12,34`) quanto milhares
 * brasileiros (`1.234,56`). O retorno é canônico em centavos; textos que não
 * representam um valor fiscal positivo e finito retornam null.
 */
export function parseFiscalAmountInput(value: string): number | null {
  if (typeof value !== 'string') return null;
  const input = value.trim();
  if (!input) return null;

  let normalized: string;
  const brazilianThousands = /^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/;
  const decimal = /^\d+(?:[,.]\d{1,2})?$/;

  if (brazilianThousands.test(input)) {
    normalized = input.replace(/\./g, '').replace(',', '.');
  } else if (decimal.test(input)) {
    normalized = input.replace(',', '.');
  } else {
    return null;
  }

  const amount = Number(normalized);
  if (!(amount > 0) || !Number.isFinite(amount) || !isTwoDecimalNumber(amount)) return null;

  try {
    return validateFiscalAmountOverride(amount) ?? null;
  } catch {
    return null;
  }
}

/**
 * Valida o campo opcional recebido pelo servidor.
 * `undefined` é a única forma de indicar que o usuário não informou override;
 * null, strings e qualquer número fora do contrato são rejeitados.
 */
export function validateFiscalAmountOverride(value: unknown): number | undefined {
  if (value === undefined) return undefined;

  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new Error(FISCAL_AMOUNT_ERROR);
  }

  const cents = toCents(value);
  if (
    !Number.isSafeInteger(cents)
    || cents <= 0
    || cents > MAX_FISCAL_CENTS
    || value > MAX_FISCAL_AMOUNT + ARITHMETIC_TOLERANCE
    || !isTwoDecimalNumber(value)
  ) {
    throw new Error(FISCAL_AMOUNT_ERROR);
  }

  return cents / 100;
}

/**
 * Distribui um total fiscal em centavos sem mutar os itens de origem.
 * A maior parte fracionária recebe os resíduos primeiro; empates seguem a
 * ordem original, tornando o resultado estável para o mesmo pedido.
 */
export function adjustFiscalItemAmounts<
  T extends { valorTotal: number; valorUnitario: number; quantidade: number },
>(items: T[], targetTotal: number): T[] {
  if (!Array.isArray(items) || items.length === 0) return [];
  if (!Number.isFinite(targetTotal)) throw new Error(FISCAL_AMOUNT_ERROR);

  const targetCents = toCents(targetTotal);
  const sourceCents = items.map((item) => {
    if (!Number.isFinite(item.valorTotal)) throw new Error(FISCAL_AMOUNT_ERROR);
    return toCents(item.valorTotal);
  });
  const sourceTotalCents = sourceCents.reduce((sum, cents) => sum + cents, 0);

  let allocations: number[];
  if (sourceTotalCents > 0) {
    const denominator = BigInt(sourceTotalCents);
    const numerators = sourceCents.map((cents) => BigInt(targetCents) * BigInt(cents));
    allocations = numerators.map((numerator) => Number(numerator / denominator));
    let residue = targetCents - allocations.reduce((sum, cents) => sum + cents, 0);

    const order = numerators
      .map((numerator, index) => ({ index, fraction: numerator % denominator }))
      .sort((a, b) => a.fraction === b.fraction ? a.index - b.index : a.fraction > b.fraction ? -1 : 1);

    // Para os valores fiscais válidos o resíduo é não-negativo e menor que o
    // número de itens. O laço também lida deterministicamente com alvos zero.
    for (let position = 0; residue > 0; position += 1) {
      allocations[order[position % order.length].index] += 1;
      residue -= 1;
    }
  } else {
    // Não há proporção definida quando todos os itens têm valor zero. O
    // fallback igualitário mantém o total exato e a ordem determinística.
    const base = Math.floor(targetCents / items.length);
    let residue = targetCents - base * items.length;
    allocations = items.map(() => base);
    for (let index = 0; residue > 0; index += 1, residue -= 1) allocations[index] += 1;
  }

  return items.map((item, index) => {
    const valorTotal = allocations[index] / 100;
    return {
      ...item,
      valorTotal,
      valorUnitario: valorTotal / item.quantidade,
    };
  });
}
