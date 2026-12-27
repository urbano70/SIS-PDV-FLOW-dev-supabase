const assert = require('node:assert/strict');

(async () => {
  const core = await import('../src/server/stone-core.ts');
  const {
    STONE_PROVIDER,
    ingressFromParse,
    parseStoneWebhook,
    processStoneWebhook,
    runStoneWorkerOnce,
  } = core;

  class MockStore {
    constructor() {
      this.attempts = [];
      this.inbox = new Map();
      this.effects = new Map();
      this.enabled = new Set();
      this.nextLease = 1;
    }
    async registerAttempt(input) {
      const found = this.attempts.find(a => a.tenantId === input.tenantId && a.idempotencyKey === input.idempotencyKey);
      if (found) return found;
      const attempt = {
        id: input.id || `attempt-${this.attempts.length + 1}`,
        tenantId: input.tenantId,
        orderId: input.orderId,
        provider: STONE_PROVIDER,
        status: 'PENDING',
        amountCents: input.amountCents,
        idempotencyKey: input.idempotencyKey,
        accountId: input.accountId || null,
        externalChargeId: input.externalChargeId || null,
        externalOrderId: input.externalOrderId || null,
        externalReference: input.externalReference || null,
        paymentMethod: input.paymentMethod || null,
        responseData: null,
      };
      this.attempts.push(attempt);
      return attempt;
    }
    async ingestWebhook(input) {
      const old = this.inbox.get(input.externalEventId);
      if (old) {
        if (old.rawSha256 === input.rawSha256) {
          old.receiptCount++;
          return { id: old.id, externalEventId: old.externalEventId, status: old.status, duplicate: true, conflict: false, receiptCount: old.receiptCount };
        }
        old.conflict = true;
        old.conflictCount++;
        return { id: old.id, externalEventId: old.externalEventId, status: old.status, duplicate: false, conflict: true, receiptCount: old.receiptCount };
      }
      const row = {
        id: `inbox-${this.inbox.size + 1}`,
        externalEventId: input.externalEventId,
        rawPayload: input.rawPayload,
        rawSha256: input.rawSha256,
        verificationStatus: input.verificationStatus,
        status: input.ingressStatus,
        event: input.event,
        receiptCount: 1,
        conflictCount: 0,
      };
      this.inbox.set(input.externalEventId, row);
      return { id: row.id, externalEventId: row.externalEventId, status: row.status, duplicate: false, conflict: false, receiptCount: 1 };
    }
    async claimWebhook(workerId) {
      for (const row of this.inbox.values()) {
        if (row.status === 'received' || (row.status === 'processing' && row.leaseOwner !== workerId)) {
          row.status = 'processing';
          row.leaseOwner = workerId;
          return { ...row, leaseOwner: workerId };
        }
      }
      return null;
    }
    async findAttempt(input) {
      const chargeMatches = this.attempts.filter(a => a.provider === STONE_PROVIDER && a.accountId === input.accountId && a.externalChargeId === input.chargeId);
      if (chargeMatches.length > 1) throw new Error('STONE_ATTEMPT_CORRELATION_AMBIGUOUS');
      if (chargeMatches.length === 1) {
        const candidate = chargeMatches[0];
        return !candidate.externalOrderId || candidate.externalOrderId === input.orderId ? candidate : null;
      }
      const matches = this.attempts.filter(a => a.provider === STONE_PROVIDER && a.accountId === input.accountId && !a.externalChargeId && (
        a.externalOrderId === input.orderId ||
        (input.externalReference && a.externalReference === input.externalReference && (!a.externalOrderId || a.externalOrderId === input.orderId))
      ));
      if (matches.length > 1) throw new Error('STONE_ATTEMPT_CORRELATION_AMBIGUOUS');
      return matches[0] || null;
    }
    async claimEffect(input) {
      const key = `${input.tenantId}/${input.attemptId}/${input.effect}`;
      const current = this.effects.get(key);
      if (!current) {
        const created = { status: 'started', requestId: input.requestId, result: null };
        this.effects.set(key, created);
        return { status: 'claimed', requestId: input.requestId, result: null };
      }
      if (current.status === 'started') {
        return input.effect === 'payment'
          ? { status: 'claimed', requestId: current.requestId, result: current.result }
          : { status: 'reconciliation', requestId: current.requestId, result: current.result };
      }
      return { status: current.status, requestId: current.requestId, result: current.result };
    }
    async finishEffect(input) {
      const key = `${input.tenantId}/${input.attemptId}/${input.effect}`;
      const current = this.effects.get(key) || { requestId: input.requestId };
      current.status = input.status;
      current.result = input.result || null;
      this.effects.set(key, current);
      if (input.effect === 'payment' || input.effect === 'refund') {
        const attempt = this.attempts.find(a => a.id === input.attemptId && a.tenantId === input.tenantId);
        if (attempt) {
          if (input.status === 'reconciliation') attempt.status = 'PENDING_RECONCILIATION';
          else if (input.status === 'failed') attempt.status = 'ERROR';
          else if (input.event.kind === 'refunded') attempt.status = 'REFUNDED';
          else if (attempt.status !== 'REFUNDED') attempt.status = 'PAID';
        }
      }
    }
    async finishWebhook(input) {
      const row = [...this.inbox.values()].find(item => item.id === input.id);
      assert.ok(row, `inbox ${input.id} exists`);
      row.status = input.status;
      row.lastError = input.error || null;
    }
    async isEnabled(tenantId) { return this.enabled.has(tenantId); }
  }

  const verified = async () => ({ status: 'verified' });
  const unconfigured = async () => ({ status: 'unconfigured', reason: 'STONE_WEBHOOK_VERIFY_UNCONFIGURED' });
  const invalid = async () => ({ status: 'invalid', reason: 'STONE_WEBHOOK_VERIFY_INVALID' });
  const envelope = (overrides = {}) => {
    const paid = overrides.type === 'charge.refunded' || overrides.status === 'canceled' ? false : true;
    const data = {
      id: overrides.chargeId || 'ch_1',
      code: '123456',
      amount: 12500,
      paid_amount: 12500,
      canceled_amount: paid ? undefined : 12500,
      currency: 'BRL',
      status: paid ? 'paid' : 'canceled',
      payment_method: 'credit_card',
      paid_at: paid ? '2026-12-11T12:00:01Z' : undefined,
      canceled_at: paid ? undefined : '2026-12-11T12:01:01Z',
      order: { id: overrides.orderId || 'or_1', code: overrides.orderCode || 'order-1' },
      last_transaction: { id: overrides.transactionId || 'tran_1', status: paid ? 'paid' : 'canceled' },
      metadata: { scheme_name: 'Visa', authorization_code: 'A1', terminal_serial_number: 'POS-1', initiator_transaction_key: 'ref-1' },
    };
    return JSON.stringify({
      id: Object.prototype.hasOwnProperty.call(overrides, 'eventId') ? overrides.eventId : 'hook_1',
      account: { id: overrides.accountId || 'acc_1' },
      type: overrides.type || (paid ? 'charge.paid' : 'charge.refunded'),
      created_at: overrides.createdAt || '2026-12-11T12:00:00Z',
      data: { ...data, ...(overrides.data || {}) },
    });
  };
  const parse = (raw, verify = verified) => parseStoneWebhook(raw, { 'content-type': 'application/json' }, verify);
  const makeDeps = (store, options = {}) => ({
    applyCalls: [], fiscalCalls: [], closeCalls: [],
    applyPayment: async (tenant, attempt, event) => {
      options.applyCalls?.push({ tenant, attempt, event });
      return { fullyPaid: options.fullyPaid !== false };
    },
    issueFiscal: async (...args) => {
      options.fiscalCalls?.push(args);
      if (options.fiscalError) throw options.fiscalError;
    },
    closeStoneOrder: async (...args) => { options.closeCalls?.push(args); },
    isEnabled: tenant => store.isEnabled(tenant),
  });

  // 1. Contrato oficial: IDs, NSU, timestamps, amount e metadata snake_case.
  const paidParsed = await parse(envelope());
  assert.equal(paidParsed.ok, true);
  assert.equal(paidParsed.event.nsu, '123456');
  assert.equal(paidParsed.event.amountCents, 12500);
  assert.equal(paidParsed.event.paidAt, '2026-12-11T12:00:01Z');
  assert.equal(paidParsed.event.metadata.schemeName, 'Visa');
  assert.equal(paidParsed.event.metadata.authorizationCode, 'A1');

  // 2. Casing publicado como Charge.Paid é aceito e normalizado.
  const casing = await parse(envelope({ eventId: 'hook_2', type: 'Charge.Paid' }));
  assert.equal(casing.event.type, 'charge.paid');
  assert.equal(casing.event.kind, 'paid');

  // 3. Sem event id, mesmo com JSON válido, não vira evento financeiro.
  const noId = await parse(envelope({ eventId: '' }));
  assert.equal(noId.ok, false);
  assert.equal(noId.event, undefined);
  assert.match(noId.externalEventId, /^sha256:/);

  // 4. Assinatura não publicada: unconfigured/invalid continuam em quarentena.
  const unconfiguredParsed = await parse(envelope({ eventId: 'hook_unconfigured' }), unconfigured);
  assert.equal(unconfiguredParsed.event.kind, 'paid');
  assert.equal(unconfiguredParsed.ingressStatus, 'quarantined');
  assert.equal((await parse(envelope({ eventId: 'hook_invalid' }), invalid)).ok, false);

  // A forged/early unconfigured POST cannot poison the legitimate event ID.
  const isolatedInbox = new MockStore();
  const forged = ingressFromParse(await parse(envelope(), invalid));
  const trusted = ingressFromParse(paidParsed);
  assert.match(forged.externalEventId, /^unverified:[a-f0-9]{64}$/);
  assert.equal(forged.event.externalEventId, paidParsed.externalEventId, 'original ID is retained for audit');
  assert.equal(forged.rawPayload, trusted.rawPayload);
  await isolatedInbox.ingestWebhook(forged);
  assert.equal((await isolatedInbox.ingestWebhook(forged)).duplicate, true);
  assert.equal((await isolatedInbox.ingestWebhook(trusted)).duplicate, false);
  assert.equal(isolatedInbox.inbox.get(forged.externalEventId).verificationStatus, 'invalid');
  assert.equal(isolatedInbox.inbox.get(trusted.externalEventId).verificationStatus, 'verified');

  // Capturas parciais podem usar a mesma charge, mas transações/eventos
  // diferentes devem gerar chaves de efeito diferentes.
  assert.notEqual(core.stonePaymentRequestId({ chargeId: 'ch_1', transactionId: 'tran_a', externalEventId: 'hook_a', kind: 'paid' }),
    core.stonePaymentRequestId({ chargeId: 'ch_1', transactionId: 'tran_b', externalEventId: 'hook_b', kind: 'paid' }));

  const store = new MockStore();
  const attempt = await store.registerAttempt({ tenantId: 'tenant-A', orderId: 'local-order-A', amountCents: 12500, idempotencyKey: 'request-1', accountId: 'acc_1', externalChargeId: 'ch_1', externalOrderId: 'or_1', externalReference: 'order-1' });
  store.enabled.add('tenant-A');

  // 5. Ingestão idempotente e conflito de mesmo event id preserva o original.
  const ingress = ingressFromParse(paidParsed);
  const first = await store.ingestWebhook(ingress);
  const duplicate = await store.ingestWebhook(ingress);
  assert.equal(first.duplicate, false);
  assert.equal(duplicate.duplicate, true);
  const conflict = await store.ingestWebhook({ ...ingress, rawPayload: `${ingress.rawPayload}\n`, rawSha256: 'different' });
  assert.equal(conflict.conflict, true);
  assert.equal(store.inbox.get(ingress.externalEventId).rawPayload, ingress.rawPayload);

  // 6. Worker usa apenas a tentativa armazenada; tenant do payload nem sequer é consultado.
  const applyCalls = [];
  const closeCalls = [];
  const effectOrder = [];
  const result = await runStoneWorkerOnce(store, {
    applyPayment: async (tenant, a, event) => { applyCalls.push({ tenant, id: a.id, event }); return { fullyPaid: true }; },
    issueFiscal: async () => { throw new Error('Stone não deve emitir fiscal automaticamente'); },
    closeStoneOrder: async (...args) => { effectOrder.push('close_order'); closeCalls.push(args); },
    isEnabled: tenant => store.isEnabled(tenant),
  }, 'worker-1');
  assert.equal(result.status, 'applied');
  assert.equal(applyCalls[0].tenant, 'tenant-A');
  assert.equal(store.attempts[0].status, 'PAID');
  assert.equal(closeCalls.length, 1);
  assert.deepEqual(effectOrder, ['close_order']);
  assert.equal(store.attempts[0].status, 'PAID');

  // 6b. Com a opção fiscal ativa, a NFC-e é solicitada após a confirmação
  // integral e o efeito fiscal é idempotente.
  const fiscalStore = new MockStore();
  const fiscalAttempt = await fiscalStore.registerAttempt({ tenantId: 'tenant-fiscal', orderId: 'local-order-A', amountCents: 12500, idempotencyKey: 'request-fiscal', accountId: 'acc_1', externalChargeId: 'ch_1', externalOrderId: 'or_1', externalReference: 'order-1' });
  fiscalStore.enabled.add('tenant-fiscal');
  await fiscalStore.ingestWebhook(ingressFromParse(paidParsed));
  let automaticFiscalCalls = 0;
  const fiscalDeps = {
    applyPayment: async () => ({ fullyPaid: true }),
    shouldIssueFiscal: async () => true,
    issueFiscal: async () => { automaticFiscalCalls++; },
    closeStoneOrder: async () => {},
    isEnabled: tenant => fiscalStore.isEnabled(tenant),
  };
  const fiscalResult = await runStoneWorkerOnce(fiscalStore, fiscalDeps, 'worker-fiscal');
  assert.equal(fiscalResult.status, 'applied');
  assert.equal(automaticFiscalCalls, 1);
  assert.equal(fiscalAttempt.status, 'PAID');

  // 7. Evento refund registra REFUNDED; paid fora de ordem não reverte o estado.
  const refundParsed = await parse(envelope({ eventId: 'hook_refund', type: 'charge.refunded' }));
  const refundIngress = await store.ingestWebhook(ingressFromParse(refundParsed));
  const refundResult = await runStoneWorkerOnce(store, {
    applyPayment: async () => ({ fullyPaid: true }), issueFiscal: async () => { throw new Error('must not issue fiscal'); }, closeStoneOrder: async () => { throw new Error('must not close'); }, isEnabled: tenant => store.isEnabled(tenant),
  }, 'worker-refund');
  assert.equal(refundResult.status, 'applied');
  assert.equal(store.attempts[0].status, 'REFUNDED');
  const latePaid = await parse(envelope({ eventId: 'hook_paid_late', type: 'charge.paid' }));
  await store.ingestWebhook(ingressFromParse(latePaid));
  await runStoneWorkerOnce(store, { applyPayment: async () => ({ fullyPaid: true }), issueFiscal: async () => {}, closeStoneOrder: async () => {}, isEnabled: tenant => store.isEnabled(tenant) }, 'worker-late');
  assert.equal(store.attempts[0].status, 'REFUNDED');

  // 8. Mesmo charge em outro account não casa com a tentativa do tenant-A.
  const cross = new MockStore();
  await cross.registerAttempt({ tenantId: 'tenant-B', orderId: 'local-B', amountCents: 12500, idempotencyKey: 'b', accountId: 'acc_B', externalChargeId: 'ch_1', externalOrderId: 'or_1', externalReference: 'order-B' });
  assert.equal(await cross.findAttempt({ accountId: 'acc_1', chargeId: 'ch_1', orderId: 'or_1', externalReference: 'not-order-B' }), null);

  // 9. Restart: effect payment started pode ser retomado com requestId; fiscal/close started exigem reconciliação.
  const restart = new MockStore();
  await restart.registerAttempt({ tenantId: 'tenant-R', orderId: 'local-R', amountCents: 12500, idempotencyKey: 'r', accountId: 'acc_R', externalChargeId: 'ch_R', externalOrderId: 'or_R', externalReference: 'order-R' });
  restart.enabled.add('tenant-R');
  const restartParsed = await parse(envelope({ eventId: 'hook_R', accountId: 'acc_R', chargeId: 'ch_R', orderId: 'or_R', orderCode: 'order-R' }));
  await restart.ingestWebhook(ingressFromParse(restartParsed));
  restart.effects.set('tenant-R/attempt-1/payment', { status: 'started', requestId: 'stone:ch_R:paid', result: null });
  restart.effects.set('tenant-R/attempt-1/fiscal', { status: 'started', requestId: 'stone:local-R:fiscal', result: null });
  const resumed = await runStoneWorkerOnce(restart, { applyPayment: async () => ({ fullyPaid: false }), issueFiscal: async () => {}, closeStoneOrder: async () => {}, isEnabled: tenant => restart.isEnabled(tenant) }, 'worker-restart');
  assert.equal(resumed.status, 'applied');
  const fiscalClaim = await restart.claimEffect({ tenantId: 'tenant-R', attemptId: 'attempt-1', orderId: 'local-R', effect: 'fiscal', requestId: 'stone:local-R:fiscal' });
  assert.equal(fiscalClaim.status, 'reconciliation');

  // 10. Pagamento Stone fecha a Order e não dispara emissão fiscal automática.
  const fiscalErrorStore = new MockStore();
  await fiscalErrorStore.registerAttempt({ tenantId: 'tenant-F', orderId: 'local-F', amountCents: 12500, idempotencyKey: 'f', accountId: 'acc_F', externalChargeId: 'ch_F', externalOrderId: 'or_F', externalReference: 'order-F' });
  fiscalErrorStore.enabled.add('tenant-F');
  const fiscalEvent = await parse(envelope({ eventId: 'hook_F', accountId: 'acc_F', chargeId: 'ch_F', orderId: 'or_F', orderCode: 'order-F' }));
  await fiscalErrorStore.ingestWebhook(ingressFromParse(fiscalEvent));
  const fiscalAutoCalls = [];
  const stoneFinalized = await runStoneWorkerOnce(fiscalErrorStore, {
    applyPayment: async () => ({ fullyPaid: true }),
    issueFiscal: async () => fiscalAutoCalls.push('fiscal'),
    closeStoneOrder: async () => fiscalAutoCalls.push('close_order'),
    isEnabled: tenant => fiscalErrorStore.isEnabled(tenant),
  }, 'worker-fiscal-error');
  assert.equal(stoneFinalized.status, 'applied');
  assert.deepEqual(fiscalAutoCalls, ['close_order']);
  assert.equal(fiscalErrorStore.effects.has('tenant-F/attempt-1/fiscal'), false);

  console.log('test-stone-core: ok (parsing, verification quarantine, dedupe/conflict, tenant isolation, paid/refund, restart, fiscal error)');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
