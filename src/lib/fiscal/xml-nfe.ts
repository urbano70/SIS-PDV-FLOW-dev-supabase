// Geração de XML NF-e modelo 55 — layout 4.00
// Referência: MOC 7.0, Portaria 160/2021-SEFAZ-MT, NT 2025.001, NT 2025.002-RTC
// Roda somente no servidor Node.js.
// Assinatura e transmissão: reutiliza assinarXml() de xml-nfce.ts e soapCall() de sefaz-soap.ts.

import type { IntencaoFiscal, ItemNota, PagamentoNota } from './types.js';
import { C_UF_MT, TP_AMB, VERSAO_NFE } from './endpoints.js';
import { assinarXml } from './xml-nfce.js';

// ── Helpers ──────────────────────────────────────────────────────────────────

function dec(v: number, digits: number): string {
  return v.toFixed(digits);
}

function pad(v: string | number, len: number, char = '0'): string {
  return String(v).padStart(len, char);
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function digitoChave(chave43: string): string {
  const pesos = [2, 3, 4, 5, 6, 7, 8, 9];
  let soma = 0;
  for (let i = chave43.length - 1, p = 0; i >= 0; i--, p = (p + 1) % 8) {
    soma += parseInt(chave43[i]) * pesos[p];
  }
  const r = soma % 11;
  return r < 2 ? '0' : String(11 - r);
}

export function gerarChaveAcessoNFe(
  cUF: string, dhEmi: Date, cnpj: string,
  serie: string, nNF: number,
  tpEmis: string, cNF: string,
): string {
  // 2 dígitos do ano (AA) conforme NT NF-e: base43 = 43 chars → chave = 44 chars
  const aamm = `${String(dhEmi.getFullYear()).slice(-2)}${pad(dhEmi.getMonth() + 1, 2)}`;
  const cnpjL = cnpj.replace(/\D/g, '');
  const base43 =
    pad(cUF, 2) + aamm + pad(cnpjL, 14) + '55' +
    pad(serie, 3) + pad(nNF, 9) + pad(tpEmis, 1) + pad(cNF, 8);
  return base43 + digitoChave(base43);
}

// ── Item ─────────────────────────────────────────────────────────────────────

function xmlItemNFe(item: ItemNota, idx: number, crt: string, ufEmitente?: string, ufDestinatario?: string): string {
  const nItem = String(idx + 1); // XSD: [1-9]{1}[0-9]{0,2} — sem zeros à esquerda
  const isSimples = crt === '1' || crt === '2';
  const isInterestadual = !!(ufEmitente && ufDestinatario && ufEmitente !== ufDestinatario);
  const cfopBase = item.cfop || '5102';
  const cfop = isInterestadual
    ? (item.cfopForaEstado || (cfopBase.startsWith('5') ? '6' + cfopBase.slice(1) : cfopBase))
    : cfopBase;

  const impostoICMS = isSimples
    ? `<ICMS><ICMSSN${item.csosn?.startsWith('9') ? '900' : '102'}><orig>${item.origem}</orig><CSOSN>${item.csosn ?? '102'}</CSOSN></ICMSSN${item.csosn?.startsWith('9') ? '900' : '102'}></ICMS>`
    : `<ICMS><ICMS00><orig>${item.origem}</orig><CST>${item.cst ?? '00'}</CST><modBC>3</modBC><vBC>${dec(item.valorTotal, 2)}</vBC><pICMS>12.00</pICMS><vICMS>${dec(item.valorTotal * 0.12, 2)}</vICMS></ICMS00></ICMS>`;

  // CSTs 04-09 → PISNT/COFINSNT (não tributado/isento/zero/suspenso); 01-02 → Aliq; 99 → Outr
  const cstNT = ['04', '05', '06', '07', '08', '09'].includes(item.piscofins.cst ?? '');
  const pis = cstNT
    ? `<PIS><PISNT><CST>${item.piscofins.cst}</CST></PISNT></PIS><COFINS><COFINSNT><CST>${item.piscofins.cst}</CST></COFINSNT></COFINS>`
    : `<PIS><PISAliq><CST>${item.piscofins.cst}</CST><vBC>${dec(item.valorTotal, 2)}</vBC><pPIS>${dec(item.piscofins.pPIS ?? 0, 4)}</pPIS><vPIS>${dec(item.piscofins.vPIS ?? 0, 2)}</vPIS></PISAliq></PIS><COFINS><COFINSAliq><CST>${item.piscofins.cst}</CST><vBC>${dec(item.valorTotal, 2)}</vBC><pCOFINS>${dec(item.piscofins.pCOFINS ?? 0, 4)}</pCOFINS><vCOFINS>${dec(item.piscofins.vCOFINS ?? 0, 2)}</vCOFINS></COFINSAliq></COFINS>`;

  // Lei 12.741/2012 — tributos totais por item: ICMS (regime normal) + PIS + COFINS
  const vICMSItem = isSimples ? 0 : item.valorTotal * 0.12;
  const vPISItem = cstNT ? 0 : (item.piscofins.vPIS ?? 0);
  const vCOFINSItem = cstNT ? 0 : (item.piscofins.vCOFINS ?? 0);
  const vTotTribItem = vICMSItem + vPISItem + vCOFINSItem;

  return `<det nItem="${nItem}">` +
    `<prod>` +
    `<cProd>${esc(item.codigo)}</cProd>` +
    `<cEAN>${item.gtin ?? 'SEM GTIN'}</cEAN>` +
    `<xProd>${esc(item.descricao.substring(0, 120))}</xProd>` +
    `<NCM>${item.ncm}</NCM>` +
    (item.cest ? `<CEST>${item.cest}</CEST>` : '') +
    `<CFOP>${cfop}</CFOP>` +
    `<uCom>${esc(item.unidade)}</uCom>` +
    `<qCom>${dec(item.quantidade, 4)}</qCom>` +
    `<vUnCom>${dec(item.valorUnitario, 10)}</vUnCom>` +
    `<vProd>${dec(item.valorTotal, 2)}</vProd>` +
    `<cEANTrib>${item.gtin ?? 'SEM GTIN'}</cEANTrib>` +
    `<uTrib>${esc(item.unidade)}</uTrib>` +
    `<qTrib>${dec(item.quantidade, 4)}</qTrib>` +
    `<vUnTrib>${dec(item.valorUnitario, 10)}</vUnTrib>` +
    `<indTot>1</indTot>` +
    `</prod>` +
    `<imposto><vTotTrib>${dec(vTotTribItem, 2)}</vTotTrib>${impostoICMS}${pis}</imposto>` +
    `</det>`;
}

// ── Pagamento ─────────────────────────────────────────────────────────────────

function xmlPagamentosNFe(pags: PagamentoNota[]): string {
  const detPag = pags.map(p => {
    const cAut = p.cAut ?? (p.tPag === '17' ? p.endToEndId : undefined);
    return `<detPag>` +
    `<tPag>${p.tPag}</tPag>` +
    (p.xPag ? `<xPag>${p.xPag.substring(0, 60)}</xPag>` : '') +
    `<vPag>${dec(p.vPag, 2)}</vPag>` +
    (p.dPag ? `<dPag>${p.dPag}</dPag>` : '') +
    (['03', '04', '17'].includes(p.tPag)
      ? `<card>` +
        `<tpIntegra>${p.tpIntegra ?? '2'}</tpIntegra>` +
        (p.CNPJ ? `<CNPJ>${p.CNPJ}</CNPJ>` : '') +
        `<tBand>${p.tBand ?? '99'}</tBand>` +
        (cAut ? `<cAut>${cAut}</cAut>` : '') +
        (p.CNPJReceb ? `<CNPJReceb>${p.CNPJReceb}</CNPJReceb>` : '') +
        (p.idTermPag ? `<idTermPag>${p.idTermPag}</idTermPag>` : '') +
        `</card>`
      : '') +
    (p.CNPJPag ? `<CNPJPag>${p.CNPJPag}</CNPJPag>` : '') +
    (p.UFPag ? `<UFPag>${p.UFPag}</UFPag>` : '') +
    `</detPag>`
  }).join('');
  return `<pag>${detPag}</pag>`;
}

// ── Destinatário ──────────────────────────────────────────────────────────────

function xmlDestinatario(intencao: IntencaoFiscal): string {
  const { cpfConsumidor, cnpjConsumidor, xNomeConsumidor, ieDestinatario, endDestinatario } = intencao;
  if (!cpfConsumidor && !cnpjConsumidor) return '';

  const id = cnpjConsumidor
    ? `<CNPJ>${cnpjConsumidor.replace(/\D/g, '')}</CNPJ>`
    : `<CPF>${cpfConsumidor!.replace(/\D/g, '')}</CPF>`;

  const nome = xNomeConsumidor
    ? `<xNome>${esc(xNomeConsumidor.substring(0, 60))}</xNome>`
    : '';

  // indIEDest: 1=PJ c/ IE número, 2=PJ isento/sem IE (SEFAZ exige 2 para CNPJ sem IE), 9=PF
  const ieTrim = (ieDestinatario || '').trim();
  const indIEDest = cnpjConsumidor
    ? (ieTrim && ieTrim.toUpperCase() !== 'ISENTO' ? '1' : '2')
    : '9';

  // TIE aceita apenas [0-9]{2,14} — para indIEDest 2 e 9 não inclui a tag <IE>
  const ie = indIEDest === '1'
    ? `<IE>${ieTrim.replace(/\D/g, '')}</IE>`
    : '';

  const email = endDestinatario?.email
    ? `<email>${esc(endDestinatario.email.substring(0, 60))}</email>`
    : '';

  let ender = '';
  // enderDest só é incluído quando há código IBGE válido (evita cMun=0000000)
  if (endDestinatario?.logradouro && endDestinatario.codigoMunicipio && endDestinatario.codigoMunicipio !== '0000000') {
    const cMun = endDestinatario.codigoMunicipio;
    const xMun = endDestinatario.municipio || 'NAO INFORMADO';
    const uf   = endDestinatario.uf || 'MT';
    const cep  = (endDestinatario.cep || '').replace(/\D/g, '').padEnd(8, '0');
    ender =
      `<enderDest>` +
      `<xLgr>${esc((endDestinatario.logradouro || '').substring(0, 60))}</xLgr>` +
      `<nro>${esc((endDestinatario.numero || 'SN').substring(0, 60))}</nro>` +
      `<xBairro>${esc((endDestinatario.bairro || 'NAO INFORMADO').substring(0, 60))}</xBairro>` +
      `<cMun>${cMun}</cMun>` +
      `<xMun>${esc(xMun.substring(0, 60))}</xMun>` +
      `<UF>${uf}</UF>` +
      `<CEP>${cep}</CEP>` +
      `<cPais>1058</cPais><xPais>Brasil</xPais>` +
      (endDestinatario.telefone ? `<fone>${endDestinatario.telefone.replace(/\D/g, '')}</fone>` : '') +
      `</enderDest>`;
  }

  return `<dest>${id}${nome}${ender}<indIEDest>${indIEDest}</indIEDest>${ie}${email}</dest>`;
}

// ── Geração do XML NF-e ───────────────────────────────────────────────────────

export interface OpcoesNFe {
  /** natureza da operação — ex: "VENDA DE MERCADORIA" */
  natOp?: string;
  /** indicador de destino: 1=interno, 2=interestadual, 3=exterior */
  idDest?: '1' | '2' | '3';
  /** indicador de presença: 1=presencial, 2=não presencial internet, 3=não presencial teleatendimento, 4=NFC-e entrega, 5=presencial fora estabelecimento, 9=outros */
  indPres?: '1' | '2' | '3' | '4' | '5' | '9';
  /** finalidade: 1=normal, 2=complementar, 3=ajuste, 4=devolução */
  finNFe?: '1' | '2' | '3' | '4';
  /** dhCont e xJust — obrigatórios quando tpEmis != '1' */
  dhCont?: string;
  xJust?: string;
}

export function gerarXmlNFe(intencao: IntencaoFiscal, opts: OpcoesNFe = {}): string {
  const { emitente: emit, items, pagamentos } = intencao;
  if (!intencao.numero) throw new Error('Número da nota não reservado.');
  if (!intencao.chaveAcesso) throw new Error('Chave de acesso não gerada.');

  const tpAmb = TP_AMB[intencao.ambiente];
  const dhEmi = new Date(new Date().getTime() - 4 * 60 * 60 * 1000).toISOString().split('.')[0] + '-04:00';
  const total = items.reduce((s, i) => s + i.valorTotal, 0);
  const isSimples = emit.crt === '1' || emit.crt === '2';
  const vTotTrib = items.reduce((s, it) => {
    const vICMS = isSimples ? 0 : it.valorTotal * 0.12;
    const ntPisCof = ['04', '05', '06', '07', '08', '09'].includes(it.piscofins.cst ?? '');
    return s + vICMS + (ntPisCof ? 0 : (it.piscofins.vPIS ?? 0)) + (ntPisCof ? 0 : (it.piscofins.vCOFINS ?? 0));
  }, 0);

  const natOp  = opts.natOp  ?? 'VENDA DE MERCADORIA';
  const ufDestinatario = intencao.ufDestinatario || intencao.endDestinatario?.uf;
  const autoIdDest = ufDestinatario && ufDestinatario !== emit.uf ? '2' : '1';
  const idDest = opts.idDest ?? autoIdDest;
  const indPres = opts.indPres ?? '1';
  const finNFe  = opts.finNFe  ?? '1';

  const contingenciaFields = (intencao.tpEmis !== '1' && opts.dhCont && opts.xJust)
    ? `<dhCont>${opts.dhCont}</dhCont><xJust>${esc(opts.xJust.substring(0, 256))}</xJust>`
    : '';

  const infNFe =
    `<infNFe Id="NFe${intencao.chaveAcesso}" versao="${VERSAO_NFE}">` +
    `<ide>` +
    `<cUF>${C_UF_MT}</cUF>` +
    `<cNF>${intencao.chaveAcesso.substring(35, 43)}</cNF>` +
    `<natOp>${esc(natOp)}</natOp>` +
    `<mod>55</mod>` +
    `<serie>${String(parseInt(intencao.serie, 10) || 1)}</serie>` +
    `<nNF>${intencao.numero}</nNF>` +
    `<dhEmi>${dhEmi}</dhEmi>` +
    `<dhSaiEnt>${dhEmi}</dhSaiEnt>` +
    `<tpNF>1</tpNF>` +
    `<idDest>${idDest}</idDest>` +
    `<cMunFG>${emit.codigoMunicipio}</cMunFG>` +
    `<tpImp>1</tpImp>` +
    `<tpEmis>${intencao.tpEmis}</tpEmis>` +
    `<cDV>${intencao.chaveAcesso.slice(-1)}</cDV>` +
    `<tpAmb>${tpAmb}</tpAmb>` +
    `<finNFe>${finNFe}</finNFe>` +
    `<indFinal>1</indFinal>` +
    `<indPres>${indPres}</indPres>` +
    `<procEmi>0</procEmi>` +
    `<verProc>1.0.0</verProc>` +
    contingenciaFields +
    `</ide>` +
    `<emit>` +
    `<CNPJ>${emit.cnpj.replace(/\D/g, '')}</CNPJ>` +
    `<xNome>${esc(emit.razaoSocial.substring(0, 60))}</xNome>` +
    (emit.nomeFantasia ? `<xFant>${esc(emit.nomeFantasia.substring(0, 60))}</xFant>` : '') +
    `<enderEmit>` +
    `<xLgr>${esc(emit.logradouro.substring(0, 60))}</xLgr>` +
    `<nro>${esc(emit.numero)}</nro>` +
    `<xBairro>${esc(emit.bairro.substring(0, 60))}</xBairro>` +
    `<cMun>${emit.codigoMunicipio}</cMun>` +
    `<xMun>${esc(emit.municipio.substring(0, 60))}</xMun>` +
    `<UF>${emit.uf}</UF>` +
    `<CEP>${emit.cep.replace(/\D/g, '')}</CEP>` +
    `<cPais>1058</cPais><xPais>Brasil</xPais>` +
    (emit.telefone ? `<fone>${emit.telefone.replace(/\D/g, '')}</fone>` : '') +
    `</enderEmit>` +
    `<IE>${emit.ie.replace(/\D/g, '')}</IE>` +
    `<CRT>${emit.crt}</CRT>` +
    `</emit>` +
    xmlDestinatario(intencao) +
    items.map((item, idx) => xmlItemNFe(item, idx, emit.crt, emit.uf, ufDestinatario)).join('') +
    `<total><ICMSTot>` +
    `<vBC>0.00</vBC><vICMS>0.00</vICMS><vICMSDeson>0.00</vICMSDeson>` +
    `<vFCPUFDest>0.00</vFCPUFDest><vICMSUFDest>0.00</vICMSUFDest><vICMSUFRemet>0.00</vICMSUFRemet>` +
    `<vFCP>0.00</vFCP><vBCST>0.00</vBCST><vST>0.00</vST><vFCPST>0.00</vFCPST><vFCPSTRet>0.00</vFCPSTRet>` +
    `<vProd>${dec(total, 2)}</vProd><vFrete>0.00</vFrete><vSeg>0.00</vSeg><vDesc>0.00</vDesc>` +
    `<vII>0.00</vII><vIPI>0.00</vIPI><vIPIDevol>0.00</vIPIDevol><vPIS>0.00</vPIS><vCOFINS>0.00</vCOFINS>` +
    `<vOutro>0.00</vOutro><vNF>${dec(total, 2)}</vNF><vTotTrib>${dec(vTotTrib, 2)}</vTotTrib>` +
    `</ICMSTot></total>` +
    `<transp><modFrete>9</modFrete></transp>` +
    xmlPagamentosNFe(pagamentos) +
    (intencao.observacoes ? `<infAdic><infCpl>${esc(intencao.observacoes.substring(0, 2000))}</infCpl></infAdic>` : '') +
    `</infNFe>`;

  return `<?xml version="1.0" encoding="UTF-8"?><nfeProc versao="${VERSAO_NFE}" xmlns="http://www.portalfiscal.inf.br/nfe"><NFe xmlns="http://www.portalfiscal.inf.br/nfe">${infNFe}</NFe></nfeProc>`;
}

export { assinarXml };
