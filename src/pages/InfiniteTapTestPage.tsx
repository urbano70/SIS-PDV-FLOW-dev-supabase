import { useState, useEffect } from 'react';
import {
  buildInfiniteTapUrl,
  parseInfiniteTapCallback,
  openInfiniteTap,
  toBRL,
  fromBRL,
} from '../lib/infinitetap';
import type { InfiniteTapCallbackData } from '../lib/infinitetap';

const DEFAULT_CALLBACK_SCHEME = 'fechaconta';
const DEFAULT_CALLBACK_PATH = 'pagamento/resultado';

function buildCallbackUrl(scheme: string, path: string): string {
  return `${scheme}://${path}`;
}

export default function InfiniteTapTestPage() {
  const [amountBRL, setAmountBRL] = useState('10.00');
  const [orderId, setOrderId] = useState(() => `TEST-${Date.now()}`);
  const [callbackScheme, setCallbackScheme] = useState(DEFAULT_CALLBACK_SCHEME);
  const [callbackPath, setCallbackPath] = useState(DEFAULT_CALLBACK_PATH);
  const [paymentMethod, setPaymentMethod] = useState<'credit' | 'debit' | 'pix' | ''>('');
  const [installments, setInstallments] = useState(1);

  const [generatedUrl, setGeneratedUrl] = useState('');
  const [urlError, setUrlError] = useState('');

  const [callbackInput, setCallbackInput] = useState('');
  const [parsedCallback, setParsedCallback] = useState<InfiniteTapCallbackData | null>(null);
  const [parseError, setParseError] = useState('');

  const [lastUrlOpen, setLastUrlOpen] = useState('');

  // Detecta callback DeepLink via query string da página atual
  useEffect(() => {
    const search = window.location.search;
    if (!search) return;
    const result = parseInfiniteTapCallback(search);
    if (result) {
      setParsedCallback(result);
      setCallbackInput(search);
    }
  }, []);

  function handleGenerate() {
    setUrlError('');
    setGeneratedUrl('');
    try {
      const amount = toBRL(parseFloat(amountBRL));
      const resultUrl = buildCallbackUrl(callbackScheme, callbackPath);
      const url = buildInfiniteTapUrl({
        amount,
        orderId,
        resultUrl,
        paymentMethod: paymentMethod || undefined,
        installments: installments > 1 ? installments : undefined,
      });
      setGeneratedUrl(url);
    } catch (e: any) {
      setUrlError(e.message || 'Erro ao gerar URL');
    }
  }

  function handleOpen() {
    if (!generatedUrl) return;
    setLastUrlOpen(generatedUrl);
    openInfiniteTap(generatedUrl);
  }

  function handleParseCallback() {
    setParseError('');
    setParsedCallback(null);
    if (!callbackInput.trim()) {
      setParseError('Informe a URL ou query string do callback');
      return;
    }
    const result = parseInfiniteTapCallback(callbackInput);
    if (!result) {
      setParseError('Não foi possível extrair order_id e status da URL fornecida');
    } else {
      setParsedCallback(result);
    }
  }

  const statusColor = (s?: string) => {
    if (s === 'approved') return 'text-green-600';
    if (s === 'declined') return 'text-red-600';
    if (s === 'cancelled') return 'text-yellow-600';
    return 'text-gray-600';
  };

  return (
    <div className="min-h-screen bg-gray-50 p-6">
      <div className="max-w-2xl mx-auto space-y-6">
        {/* Header */}
        <div className="bg-white rounded-xl border border-gray-200 p-6">
          <h1 className="text-xl font-bold text-gray-900 mb-1">InfiniteTap — Página de Testes</h1>
          <p className="text-sm text-gray-500">
            Ferramenta de desenvolvimento para testar a integração InfiniteTap via DeepLink.
            Use em dispositivo com o app InfinitePay instalado.
          </p>
        </div>

        {/* Callback detectado na URL */}
        {parsedCallback && (
          <div className={`bg-white rounded-xl border-2 p-5 ${parsedCallback.status === 'approved' ? 'border-green-400' : 'border-yellow-400'}`}>
            <p className="text-sm font-semibold text-gray-700 mb-3">Callback detectado na URL desta página</p>
            <CallbackResult data={parsedCallback} statusColor={statusColor} />
          </div>
        )}

        {/* Gerador de URL */}
        <div className="bg-white rounded-xl border border-gray-200 p-6 space-y-4">
          <h2 className="text-base font-semibold text-gray-800">1. Gerar URL DeepLink</h2>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Valor (R$)</label>
              <input
                type="number"
                min="0.01"
                step="0.01"
                value={amountBRL}
                onChange={e => setAmountBRL(e.target.value)}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Order ID</label>
              <input
                type="text"
                value={orderId}
                onChange={e => setOrderId(e.target.value)}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Scheme de Retorno</label>
              <input
                type="text"
                value={callbackScheme}
                onChange={e => setCallbackScheme(e.target.value)}
                placeholder="fechaconta"
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Path de Retorno</label>
              <input
                type="text"
                value={callbackPath}
                onChange={e => setCallbackPath(e.target.value)}
                placeholder="pagamento/resultado"
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Método (opcional)</label>
              <select
                value={paymentMethod}
                onChange={e => setPaymentMethod(e.target.value as any)}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400"
              >
                <option value="">Não especificar</option>
                <option value="credit">Crédito</option>
                <option value="debit">Débito</option>
                <option value="pix">PIX</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Parcelas</label>
              <input
                type="number"
                min="1"
                max="12"
                value={installments}
                onChange={e => setInstallments(parseInt(e.target.value) || 1)}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400"
              />
            </div>
          </div>

          <button
            onClick={handleGenerate}
            className="w-full bg-blue-600 hover:bg-blue-700 text-white font-medium text-sm py-2.5 rounded-lg transition-colors"
          >
            Gerar URL
          </button>

          {urlError && (
            <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{urlError}</p>
          )}

          {generatedUrl && (
            <div className="space-y-2">
              <label className="block text-xs font-medium text-gray-600">URL gerada</label>
              <div className="bg-gray-50 border border-gray-200 rounded-lg p-3 break-all text-xs text-gray-800 font-mono">
                {generatedUrl}
              </div>
              <div className="flex gap-2">
                <button
                  onClick={() => navigator.clipboard?.writeText(generatedUrl)}
                  className="flex-1 bg-gray-100 hover:bg-gray-200 text-gray-700 font-medium text-sm py-2 rounded-lg transition-colors"
                >
                  Copiar
                </button>
                <button
                  onClick={handleOpen}
                  className="flex-1 bg-green-600 hover:bg-green-700 text-white font-medium text-sm py-2 rounded-lg transition-colors"
                >
                  Abrir InfiniteTap
                </button>
              </div>
              {lastUrlOpen && (
                <p className="text-xs text-gray-500">
                  Aguardando retorno... Se o app não abrir, verifique se o InfinitePay está instalado.
                </p>
              )}
            </div>
          )}
        </div>

        {/* Parser de callback */}
        <div className="bg-white rounded-xl border border-gray-200 p-6 space-y-4">
          <h2 className="text-base font-semibold text-gray-800">2. Testar Parser de Callback</h2>
          <p className="text-xs text-gray-500">
            Cole a URL ou query string retornada pelo InfiniteTap para verificar o parse.
          </p>

          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">URL ou query string do callback</label>
            <textarea
              value={callbackInput}
              onChange={e => setCallbackInput(e.target.value)}
              rows={3}
              placeholder="fechaconta://pagamento/resultado?order_id=TEST-123&status=approved&nsu=12345&aut=ABC"
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 font-mono"
            />
          </div>

          <button
            onClick={handleParseCallback}
            className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-medium text-sm py-2.5 rounded-lg transition-colors"
          >
            Fazer Parse
          </button>

          {parseError && (
            <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{parseError}</p>
          )}

          {parsedCallback && !window.location.search && (
            <CallbackResult data={parsedCallback} statusColor={statusColor} />
          )}
        </div>

        {/* Referência */}
        <div className="bg-white rounded-xl border border-gray-200 p-6">
          <h2 className="text-base font-semibold text-gray-800 mb-3">Referência</h2>
          <div className="text-xs text-gray-600 space-y-1">
            <p><span className="font-mono font-semibold">Scheme:</span> infinitepaydash://infinitetap-app</p>
            <p><span className="font-mono font-semibold">amount:</span> inteiro em centavos (R$ 10,00 = 1000)</p>
            <p><span className="font-mono font-semibold">order_id:</span> identificador único do pedido</p>
            <p><span className="font-mono font-semibold">result_url:</span> deeplink de retorno (URL-encoded)</p>
            <p><span className="font-mono font-semibold">payment_method:</span> credit | debit | pix (opcional)</p>
            <p><span className="font-mono font-semibold">installments:</span> número de parcelas (opcional, default 1)</p>
          </div>
          <div className="mt-3 text-xs text-gray-500">
            Callback retorna: order_id, status, nsu, aut, card_brand, amount, payment_method
          </div>
        </div>
      </div>
    </div>
  );
}

function CallbackResult({
  data,
  statusColor,
}: {
  data: InfiniteTapCallbackData;
  statusColor: (s?: string) => string;
}) {
  return (
    <div className="bg-gray-50 rounded-lg border border-gray-200 p-4 text-sm space-y-1">
      <div className="flex gap-2">
        <span className="text-gray-500">Status:</span>
        <span className={`font-semibold ${statusColor(data.status)}`}>{data.status}</span>
      </div>
      <div className="flex gap-2">
        <span className="text-gray-500">Order ID:</span>
        <span className="font-mono">{data.orderId}</span>
      </div>
      {data.amount !== undefined && (
        <div className="flex gap-2">
          <span className="text-gray-500">Valor:</span>
          <span>R$ {fromBRL(data.amount).toFixed(2)}</span>
        </div>
      )}
      {data.nsu && (
        <div className="flex gap-2">
          <span className="text-gray-500">NSU:</span>
          <span className="font-mono">{data.nsu}</span>
        </div>
      )}
      {data.aut && (
        <div className="flex gap-2">
          <span className="text-gray-500">Autorização:</span>
          <span className="font-mono">{data.aut}</span>
        </div>
      )}
      {data.cardBrand && (
        <div className="flex gap-2">
          <span className="text-gray-500">Bandeira:</span>
          <span>{data.cardBrand}</span>
        </div>
      )}
      {data.paymentMethod && (
        <div className="flex gap-2">
          <span className="text-gray-500">Método:</span>
          <span>{data.paymentMethod}</span>
        </div>
      )}
    </div>
  );
}
