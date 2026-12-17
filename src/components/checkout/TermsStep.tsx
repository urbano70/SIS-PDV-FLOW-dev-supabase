import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, CalendarClock, CheckCircle2, ExternalLink, FileText, ShieldCheck } from 'lucide-react';
import { COMPANY_INFO, TERMS_CLAUSES, TERMS_VERSION } from '../../lib/companyInfo';
import {
  formatBRL,
  formatCellphone,
  formatDatePtBr,
  formatTaxId,
  type SignupBillingCalculation,
} from '../../lib/billingMath';
import type { PlanDefinition } from '../../lib/planCatalog';

export interface SignupFormSnapshot {
  establishmentName: string;
  customerName: string;
  taxId: string;
  email: string;
  cellphone: string;
  password: string;
  planId: string;
}

interface TermsStepProps {
  formData: SignupFormSnapshot;
  plan: PlanDefinition;
  billing: SignupBillingCalculation;
  loading: boolean;
  error: string;
  onBack: () => void;
  onConfirm: () => void;
}

export default function TermsStep({
  formData,
  plan,
  billing,
  loading,
  error,
  onBack,
  onConfirm,
}: TermsStepProps) {
  const [accepted, setAccepted] = useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!accepted || loading) return;
    onConfirm();
  };

  return (
    <form onSubmit={handleSubmit} className="checkout-step">
      {/* Indicador de etapas */}
      <ol className="checkout-stepper" aria-label="Etapas da contratação">
        <li className="is-done"><span>1</span> Cadastro</li>
        <li className="is-active" aria-current="step"><span>2</span> Termos</li>
        {!plan.isFree && <li><span>3</span> Pagamento</li>}
        <li><span>{plan.isFree ? '3' : '4'}</span> Ativação</li>
      </ol>

      <div className="checkout-heading">
        <div>
          <span className="checkout-kicker">
            <FileText size={14} aria-hidden="true" />
            Termos e Compromissos · Versão {TERMS_VERSION}
          </span>
          <h2>Revise e concorde com os Termos de Adesão</h2>
          <p>
            Confira o resumo da sua contratação e as condições de uso do FechaConta PDV antes de prosseguir.
          </p>
        </div>
      </div>

      {/* Resumo da contratação e regra do dia 10 */}
      <div className="checkout-summary-grid">
        <div className="checkout-summary-card">
          <span className="checkout-summary-label">Dados do estabelecimento</span>
          <strong>{formData.establishmentName}</strong>
          <p>{formData.customerName}</p>
          <p className="checkout-summary-meta">
            {formatTaxId(formData.taxId)} · {formData.email} · {formatCellphone(formData.cellphone)}
          </p>
        </div>

        <div className="checkout-summary-card checkout-summary-card--dark">
          <span className="checkout-summary-label">
            <CalendarClock size={14} aria-hidden="true" />
            Plano {plan.name} {plan.isFree ? '· 30 dias grátis' : '· Vencimento todo dia 10'}
          </span>
          <strong className="checkout-summary-amount">
            {plan.isFree ? 'R$ 0,00' : formatBRL(billing.amountTodayCents)}
            <small>{plan.isFree ? 'por 30 dias' : 'hoje'}</small>
          </strong>
          <p>{billing.explanation}</p>
          {!plan.isFree && billing.firstFullDueDateIso && (
            <p className="checkout-summary-meta">
              1ª mensalidade cheia: {formatBRL(billing.firstFullAmountCents)} em{' '}
              {formatDatePtBr(billing.firstFullDueDateIso)} · Sem taxa de implantação · Sem fidelidade
            </p>
          )}
        </div>
      </div>

      {/* Caixa rolável com todas as cláusulas */}
      <div className="terms-document" role="region" aria-label="Texto completo dos Termos de Uso e Compromisso de Adesão" tabIndex={0}>
        <div className="terms-document-header">
          <strong>{COMPANY_INFO.legalName}</strong>
          <span>CNPJ {COMPANY_INFO.cnpj} · {COMPANY_INFO.address}</span>
          <span>Suporte: {COMPANY_INFO.supportEmail} · WhatsApp {COMPANY_INFO.whatsappDisplay} ({COMPANY_INFO.supportHours})</span>
        </div>

        {TERMS_CLAUSES.map(clause => (
          <section key={clause.id} className="terms-clause">
            <h3>{clause.title}</h3>
            {clause.paragraphs.map((paragraph, index) => (
              <p key={index}>{paragraph}</p>
            ))}
          </section>
        ))}
      </div>

      <div className="terms-links">
        <Link to="/termos" target="_blank" rel="noreferrer">
          Abrir Termos de Uso em nova aba <ExternalLink size={13} aria-hidden="true" />
        </Link>
        <Link to="/privacidade" target="_blank" rel="noreferrer">
          Política de Privacidade (LGPD) <ExternalLink size={13} aria-hidden="true" />
        </Link>
        <Link to="/cancelamento" target="_blank" rel="noreferrer">
          Política de Cancelamento e Reembolso <ExternalLink size={13} aria-hidden="true" />
        </Link>
      </div>

      {/* Checkbox obrigatório */}
      <label className={`terms-consent ${accepted ? 'is-checked' : ''}`}>
        <input
          type="checkbox"
          checked={accepted}
          onChange={e => setAccepted(e.target.checked)}
          required
        />
        <span>
          <strong>Li e concordo integralmente</strong> com os Termos de Uso e Compromisso de Adesão, com a Política de Privacidade
          {!plan.isFree && (
            <>
              {' '}e com a regra de vencimento fixo todo dia 10 (incluindo autorização de cobrança recorrente no cartão salvo, caso escolha Cartão de Crédito).
            </>
          )}
          {plan.isFree && '.'}
        </span>
      </label>

      {error && (
        <div className="checkout-alert checkout-alert--error" role="alert">
          {error}
        </div>
      )}

      <div className="checkout-actions">
        <button
          type="button"
          onClick={onBack}
          disabled={loading}
          className="checkout-btn checkout-btn--secondary"
        >
          <ArrowLeft size={16} aria-hidden="true" /> Revisar dados
        </button>

        <button
          type="submit"
          disabled={!accepted || loading}
          className="checkout-btn checkout-btn--primary"
        >
          {loading ? (
            'Registrando aceite...'
          ) : plan.isFree ? (
            <>
              <CheckCircle2 size={16} aria-hidden="true" /> Concordar e ativar conta grátis
            </>
          ) : (
            <>
              <ShieldCheck size={16} aria-hidden="true" /> Concordar e ir para pagamento
            </>
          )}
        </button>
      </div>
    </form>
  );
}
