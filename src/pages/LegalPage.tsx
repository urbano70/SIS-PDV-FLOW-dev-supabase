import { Link } from 'react-router-dom';
import { ArrowLeft, Mail, MapPin, Phone, ShieldCheck } from 'lucide-react';
import FechaContaBrand from '../components/FechaContaBrand';
import { CANCELLATION_SECTIONS, COMPANY_INFO, PRIVACY_SECTIONS, TERMS_CLAUSES, TERMS_VERSION } from '../lib/companyInfo';

interface LegalPageProps {
  doc: 'terms' | 'privacy' | 'cancellation';
}

export default function LegalPage({ doc }: LegalPageProps) {
  const sections =
    doc === 'terms' ? TERMS_CLAUSES :
    doc === 'privacy' ? PRIVACY_SECTIONS :
    CANCELLATION_SECTIONS;
  const title =
    doc === 'terms' ? 'Termos de Uso e Compromisso de Adesão' :
    doc === 'privacy' ? 'Política de Privacidade (LGPD)' :
    'Política de Cancelamento e Reembolso';
  const subtitle =
    doc === 'terms' ? `Versão ${TERMS_VERSION} · Contratação online sem taxa de implantação e sem fidelidade.` :
    doc === 'privacy' ? 'Transparência no tratamento de dados cadastrais, operacionais e de pagamento.' :
    'Direito de arrependimento (CDC, art. 49), processo de cancelamento e prazos de reembolso.';

  return (
    <div
      key={doc}
      role="region"
      aria-label={title}
      tabIndex={0}
      className="h-screen overflow-y-auto overscroll-y-contain [overflow-wrap:anywhere]"
      style={{
        background: 'radial-gradient(ellipse at 50% 0, #f6f8ef, #e7ebe1 70%)',
        color: '#121614',
      }}
    >
      <header
        style={{
          background: '#121614',
          borderBottom: '1px solid #202821',
        }}
      >
        <div className="max-w-4xl mx-auto px-5 py-4 flex items-center justify-between gap-4 flex-wrap">
          <Link to="/" aria-label="Voltar para o FechaConta">
            <FechaContaBrand />
          </Link>
          <div className="flex items-center gap-4 text-sm flex-wrap">
            {doc !== 'terms' && (
              <Link to="/termos" className="text-[#c7ccc8] hover:text-[#8ff607] transition-colors">
                Termos de Uso
              </Link>
            )}
            {doc !== 'privacy' && (
              <Link to="/privacidade" className="text-[#c7ccc8] hover:text-[#8ff607] transition-colors">
                Privacidade
              </Link>
            )}
            {doc !== 'cancellation' && (
              <Link to="/cancelamento" className="text-[#c7ccc8] hover:text-[#8ff607] transition-colors">
                Cancelamento
              </Link>
            )}
            <Link
              to="/"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#202821] text-[#fdfdf8] hover:text-[#8ff607] transition-colors"
            >
              <ArrowLeft size={14} /> Voltar ao início
            </Link>
          </div>
        </div>
      </header>

      <main className="max-w-4xl w-full mx-auto px-3 py-5 sm:px-5 sm:py-10">
        <article
          className="rounded-2xl p-4 sm:p-10 shadow-sm"
          style={{
            background: '#fdfdf8',
            border: '1px solid #c4ccbd',
          }}
        >
          <div className="mb-8 pb-6" style={{ borderBottom: '1px solid #c4ccbd' }}>
            <span
              className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider px-3 py-1 rounded-full mb-3"
              style={{ background: '#121614', color: '#8ff607' }}
            >
              <ShieldCheck size={13} /> Documento oficial FechaConta
            </span>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-[#121614] tracking-tight">
              {title}
            </h1>
            <p className="text-sm text-[#495542] mt-2">{subtitle}</p>

            <div
              className="mt-5 rounded-xl p-4 text-sm grid grid-cols-1 gap-1.5"
              style={{ background: '#f3f3ea', border: '1px solid #c4ccbd', color: '#2b3329' }}
            >
              <strong className="text-[#121614]">
                {COMPANY_INFO.legalName} · CNPJ {COMPANY_INFO.cnpj}
              </strong>
              <span className="inline-flex items-center gap-1.5">
                <MapPin size={14} className="shrink-0 text-[#365323]" />
                {COMPANY_INFO.address}
              </span>
              <span className="inline-flex items-center gap-3 flex-wrap">
                <span className="inline-flex items-center gap-1.5">
                  <Mail size={14} className="shrink-0 text-[#365323]" />
                  <a href={`mailto:${COMPANY_INFO.supportEmail}`} className="underline">
                    {COMPANY_INFO.supportEmail}
                  </a>
                </span>
                <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-1">
                  <Phone size={14} className="shrink-0 text-[#365323]" />
                  <a href={COMPANY_INFO.whatsappHref} target="_blank" rel="noreferrer" className="underline">
                    WhatsApp {COMPANY_INFO.whatsappDisplay}
                  </a>
                  <span>({COMPANY_INFO.supportHours})</span>
                </span>
              </span>
            </div>
          </div>

          <div className="space-y-6">
            {sections.map(section => (
              <section key={section.id} className="space-y-2">
                <h2 className="text-lg font-bold text-[#121614]">{section.title}</h2>
                {section.paragraphs.map((p, i) => (
                  <p key={i} className="text-sm sm:text-[15px] leading-relaxed text-[#2b3329]">
                    {p}
                  </p>
                ))}
              </section>
            ))}
          </div>
        </article>
      </main>

      <footer
        className="py-6 px-5 text-center text-xs"
        style={{ background: '#121614', color: '#9ca59a' }}
      >
        <p>
          © {new Date().getFullYear()} {COMPANY_INFO.brandName} · {COMPANY_INFO.legalName} · CNPJ {COMPANY_INFO.cnpj}
        </p>
      </footer>
    </div>
  );
}
