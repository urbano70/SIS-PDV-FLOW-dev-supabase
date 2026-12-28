// Geração e assinatura de XML NFC-e modelo 65 — layout 4.00
// Referência: MOC 7.0, XSD nfe_v4.00.xsd, NT 2025.001 (QR Code)
// Roda somente no servidor Node.js.

import forge from 'node-forge';
import crypto from 'node:crypto';
import type { IntencaoFiscal, ItemNota, PagamentoNota } from './types.js';
import { C_UF_MT, TP_AMB, VERSAO_NFE } from './endpoints.js';

// ── Helpers de formatação ────────────────────────────────────────────────────

function dec(v: number, digits: number): string {
  return v.toFixed(digits);
}

function pad(v: string | number, len: number, char = '0'): string {
  return String(v).padStart(len, char);
}

/** Soma de verificação (módulo 11) da chave de acesso */
function digitoChave(chave43: string): string {
  const pesos = [2, 3, 4, 5, 6, 7, 8, 9];
  let soma = 0;
  for (let i = chave43.length - 1, p = 0; i >= 0; i--, p = (p + 1) % 8) {
    soma += parseInt(chave43[i]) * pesos[p];
  }
  const r = soma % 11;
  return r < 2 ? '0' : String(11 - r);
}

export function gerarChaveAcesso(
  cUF: string, dhEmi: Date, cnpj: string,
  mod: '65', serie: string, nNF: number,
  tpEmis: string, cNF: string, tpAmb: string,
): string {
  // Usar apenas 2 dígitos do ano (AA) conforme NT NF-e: base43 = 43 chars → chave = 44 chars
  const aamm = `${String(dhEmi.getFullYear()).slice(-2)}${pad(dhEmi.getMonth() + 1, 2)}`;
  const cnpjL = cnpj.replace(/\D/g, '');
  const base43 =
    pad(cUF, 2) + aamm + pad(cnpjL, 14) + mod +
    pad(serie, 3) + pad(nNF, 9) + pad(tpEmis, 1) + pad(cNF, 8);
  const cDV = digitoChave(base43);
  return base43 + cDV;
}

// ── Geração do XML NFC-e ─────────────────────────────────────────────────────

function xmlItem(item: ItemNota, idx: number, crt: string): string {
  const nItem = String(idx + 1); // XSD: [1-9]{1}[0-9]{0,2} — sem zeros à esquerda
  const isSimples = crt === '1' || crt === '2';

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
    `<cProd>${item.codigo}</cProd>` +
    `<cEAN>${item.gtin ?? 'SEM GTIN'}</cEAN>` +
    `<xProd>${item.descricao.substring(0, 120)}</xProd>` +
    `<NCM>${item.ncm}</NCM>` +
    (item.cest ? `<CEST>${item.cest}</CEST>` : '') +
    `<CFOP>${item.cfop}</CFOP>` +
    `<uCom>${item.unidade}</uCom>` +
    `<qCom>${dec(item.quantidade, 4)}</qCom>` +
    `<vUnCom>${dec(item.valorUnitario, 10)}</vUnCom>` +
    `<vProd>${dec(item.valorTotal, 2)}</vProd>` +
    `<cEANTrib>${item.gtin ?? 'SEM GTIN'}</cEANTrib>` +
    `<uTrib>${item.unidade}</uTrib>` +
    `<qTrib>${dec(item.quantidade, 4)}</qTrib>` +
    `<vUnTrib>${dec(item.valorUnitario, 10)}</vUnTrib>` +
    `<indTot>1</indTot>` +
    `</prod>` +
    `<imposto><vTotTrib>${dec(vTotTribItem, 2)}</vTotTrib>${impostoICMS}${pis}</imposto>` +
    `</det>`;
}

function xmlPagamentos(pags: PagamentoNota[], total: number, troco = 0): string {
  const detPag = pags.map(p => {
    const cAut = p.cAut ?? (p.tPag === '17' ? p.endToEndId : undefined);
    return `<detPag>` +
    `<tPag>${p.tPag}</tPag>` +
    (p.tPag === '99' ? `<xPag>${(p.xPag ?? 'OUTROS').substring(0, 60)}</xPag>` : '') +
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
  return `<pag>${detPag}<vTroco>${dec(troco, 2)}</vTroco></pag>`;
}

export interface OpcoesNFCe {
  /** Data/hora de entrada em contingência — obrigatório quando tpEmis='9' */
  dhCont?: string;
  /** Justificativa da contingência (15–256 chars) — obrigatório quando tpEmis='9' */
  xJust?: string;
}

export function gerarXmlNFCe(intencao: IntencaoFiscal, opts: OpcoesNFCe = {}): string {
  const { emitente: emit, items, pagamentos } = intencao;
  if (!intencao.numero) throw new Error('Número da nota não reservado.');
  if (!intencao.chaveAcesso) throw new Error('Chave de acesso não gerada.');

  if (intencao.tpEmis === '9') {
    if (!opts.dhCont) throw new Error('dhCont obrigatório para NFC-e em contingência (tpEmis=9).');
    if (!opts.xJust || opts.xJust.trim().length < 15) throw new Error('xJust deve ter ao menos 15 caracteres para NFC-e em contingência.');
  }

  const tpAmb = TP_AMB[intencao.ambiente];
  // Converter UTC para horário de MT (UTC-4) deslocando os ms antes de formatar
  const utcNow = new Date();
  const dhEmi = new Date(utcNow.getTime() - 4 * 60 * 60 * 1000).toISOString().split('.')[0] + '-04:00';
  const total = items.reduce((s, i) => s + i.valorTotal, 0);
  const troco = intencao.troco ?? 0;
  const isSimples = emit.crt === '1' || emit.crt === '2';
  const vTotTrib = items.reduce((s, it) => {
    const vICMS = isSimples ? 0 : it.valorTotal * 0.12;
    const ntPisCof = ['04', '05', '06', '07', '08', '09'].includes(it.piscofins.cst ?? '');
    return s + vICMS + (ntPisCof ? 0 : (it.piscofins.vPIS ?? 0)) + (ntPisCof ? 0 : (it.piscofins.vCOFINS ?? 0));
  }, 0);

  const contingenciaFields = intencao.tpEmis !== '1'
    ? `<dhCont>${opts.dhCont}</dhCont><xJust>${(opts.xJust ?? '').substring(0, 256)}</xJust>`
    : '';

  const infNFe =
    `<infNFe Id="NFe${intencao.chaveAcesso}" versao="${VERSAO_NFE}">` +
    `<ide>` +
    `<cUF>${C_UF_MT}</cUF>` +
    `<cNF>${intencao.chaveAcesso.substring(35, 43)}</cNF>` +
    `<natOp>VENDA DE MERCADORIA</natOp>` +
    `<mod>65</mod>` +
    `<serie>${String(parseInt(intencao.serie, 10) || 1)}</serie>` +
    `<nNF>${intencao.numero}</nNF>` +
    `<dhEmi>${dhEmi}</dhEmi>` +
    `<tpNF>1</tpNF>` +
    `<idDest>1</idDest>` +
    `<cMunFG>${emit.codigoMunicipio}</cMunFG>` +
    `<tpImp>4</tpImp>` +
    `<tpEmis>${intencao.tpEmis}</tpEmis>` +
    `<cDV>${intencao.chaveAcesso.slice(-1)}</cDV>` +
    `<tpAmb>${tpAmb}</tpAmb>` +
    `<finNFe>1</finNFe>` +
    `<indFinal>1</indFinal>` +
    `<indPres>1</indPres>` +
    `<procEmi>0</procEmi>` +
    `<verProc>1.0.0</verProc>` +
    contingenciaFields +
    `</ide>` +
    `<emit>` +
    `<CNPJ>${emit.cnpj.replace(/\D/g, '')}</CNPJ>` +
    `<xNome>${emit.razaoSocial.substring(0, 60)}</xNome>` +
    (emit.nomeFantasia ? `<xFant>${emit.nomeFantasia.substring(0, 60)}</xFant>` : '') +
    `<enderEmit>` +
    `<xLgr>${emit.logradouro.substring(0, 60)}</xLgr>` +
    `<nro>${emit.numero}</nro>` +
    `<xBairro>${emit.bairro.substring(0, 60)}</xBairro>` +
    `<cMun>${emit.codigoMunicipio}</cMun>` +
    `<xMun>${emit.municipio.substring(0, 60)}</xMun>` +
    `<UF>${emit.uf}</UF>` +
    `<CEP>${emit.cep.replace(/\D/g, '')}</CEP>` +
    `<cPais>1058</cPais><xPais>Brasil</xPais>` +
    (emit.telefone ? `<fone>${emit.telefone.replace(/\D/g, '')}</fone>` : '') +
    `</enderEmit>` +
    `<IE>${emit.ie.replace(/\D/g, '')}</IE>` +
    `<CRT>${emit.crt}</CRT>` +
    `</emit>` +
    // Destinatário opcional (NFC-e) — xNome e indIEDest obrigatórios quando <dest> presente
    (intencao.cpfConsumidor
      ? `<dest><CPF>${intencao.cpfConsumidor.replace(/\D/g, '')}</CPF><xNome>${(intencao.xNomeConsumidor || 'CONSUMIDOR').substring(0, 60)}</xNome><indIEDest>9</indIEDest></dest>`
      : intencao.cnpjConsumidor
        ? `<dest><CNPJ>${intencao.cnpjConsumidor.replace(/\D/g, '')}</CNPJ><xNome>${(intencao.xNomeConsumidor || 'CONSUMIDOR').substring(0, 60)}</xNome><indIEDest>9</indIEDest></dest>`
        : '') +
    items.map((item, idx) => xmlItem(item, idx, emit.crt)).join('') +
    `<total><ICMSTot>` +
    `<vBC>0.00</vBC><vICMS>0.00</vICMS><vICMSDeson>0.00</vICMSDeson>` +
    `<vFCPUFDest>0.00</vFCPUFDest><vICMSUFDest>0.00</vICMSUFDest><vICMSUFRemet>0.00</vICMSUFRemet>` +
    `<vFCP>0.00</vFCP><vBCST>0.00</vBCST><vST>0.00</vST><vFCPST>0.00</vFCPST><vFCPSTRet>0.00</vFCPSTRet>` +
    `<vProd>${dec(total, 2)}</vProd><vFrete>0.00</vFrete><vSeg>0.00</vSeg><vDesc>0.00</vDesc>` +
    `<vII>0.00</vII><vIPI>0.00</vIPI><vIPIDevol>0.00</vIPIDevol><vPIS>0.00</vPIS><vCOFINS>0.00</vCOFINS>` +
    `<vOutro>0.00</vOutro><vNF>${dec(total, 2)}</vNF><vTotTrib>${dec(vTotTrib, 2)}</vTotTrib>` +
    `</ICMSTot></total>` +
    `<transp><modFrete>9</modFrete></transp>` +
    xmlPagamentos(pagamentos, total, troco) +
    (intencao.observacoes ? `<infAdic><infCpl>${intencao.observacoes.substring(0, 2000)}</infCpl></infAdic>` : '') +
    `</infNFe>`;

  return `<?xml version="1.0" encoding="UTF-8"?><nfeProc versao="${VERSAO_NFE}" xmlns="http://www.portalfiscal.inf.br/nfe"><NFe xmlns="http://www.portalfiscal.inf.br/nfe">${infNFe}</NFe></nfeProc>`;
}

// ── Assinatura XMLDSig ───────────────────────────────────────────────────────

/**
 * Assina qualquer elemento XML usando XMLDSig enveloped (RSA-SHA1, C14N).
 * SEFAZ-MT exige SHA-1 — o XSD deles define Algorithm como fixed=sha1.
 * Reutilizado por NF-e, NFC-e, eventos de cancelamento e inutilização.
 * A assinatura é inserida imediatamente após o `</elementoTag>` no documento.
 */
export function assinarXmlElemento(
  xml: string,
  elementoTag: string,
  privateKeyPem: string,
  certificatePem: string,
): string {
  const refIdMatch = xml.match(/Id="([^"]+)"/);
  if (!refIdMatch) throw new Error(`Id não encontrado no XML para <${elementoTag}>.`);
  const refId = refIdMatch[1];

  const elementoXml = xml.match(new RegExp(`<${elementoTag}[\\s\\S]*?<\\/${elementoTag}>`))?.[0] ?? '';
  if (!elementoXml) throw new Error(`Elemento <${elementoTag}> não encontrado.`);

  // C14N 1.0 — adicionar xmlns herdado do ancestral (NFe/evento/inutNFe → elementos filhos)
  // O SEFAZ aplica C14N antes de calcular DigestValue e verifica SignatureValue,
  // portanto o elemento canonicalizado deve incluir o xmlns do escopo ancestral.
  const docNs = xml.match(/xmlns="([^"]+)"/)?.[1] ?? '';
  let canonicalElemento = elementoXml;
  if (docNs && !elementoXml.includes('xmlns=')) {
    // xmlns deve aparecer antes dos atributos regulares na forma canônica (C14N 1.0)
    canonicalElemento = canonicalElemento.replace(
      new RegExp(`^<${elementoTag}\\s`),
      `<${elementoTag} xmlns="${docNs}" `,
    );
  }

  const digestValue = crypto
    .createHash('sha1')
    .update(Buffer.from(canonicalElemento, 'utf8'))
    .digest('base64');

  // C14N 1.0 converte tags autofeching (<Foo/>) em pares abertura/fechamento (<Foo></Foo>).
  // Assinar a forma canônica garante que o SEFAZ verifique os mesmos bytes.
  const signedInfo =
    `<SignedInfo xmlns="http://www.w3.org/2000/09/xmldsig#">` +
    `<CanonicalizationMethod Algorithm="http://www.w3.org/TR/2001/REC-xml-c14n-20010315"></CanonicalizationMethod>` +
    `<SignatureMethod Algorithm="http://www.w3.org/2000/09/xmldsig#rsa-sha1"></SignatureMethod>` +
    `<Reference URI="#${refId}">` +
    `<Transforms>` +
    `<Transform Algorithm="http://www.w3.org/2000/09/xmldsig#enveloped-signature"></Transform>` +
    `<Transform Algorithm="http://www.w3.org/TR/2001/REC-xml-c14n-20010315"></Transform>` +
    `</Transforms>` +
    `<DigestMethod Algorithm="http://www.w3.org/2000/09/xmldsig#sha1"></DigestMethod>` +
    `<DigestValue>${digestValue}</DigestValue>` +
    `</Reference>` +
    `</SignedInfo>`;

  const signatureValue = crypto
    .createSign('RSA-SHA1')
    .update(Buffer.from(signedInfo, 'utf8'))
    .sign(privateKeyPem, 'base64');

  const certBody = certificatePem
    .replace(/-----BEGIN CERTIFICATE-----/, '')
    .replace(/-----END CERTIFICATE-----/, '')
    .replace(/\s/g, '');

  const signatureXml =
    `<Signature xmlns="http://www.w3.org/2000/09/xmldsig#">` +
    signedInfo +
    `<SignatureValue>${signatureValue}</SignatureValue>` +
    `<KeyInfo><X509Data><X509Certificate>${certBody}</X509Certificate></X509Data></KeyInfo>` +
    `</Signature>`;

  return xml.replace(`</${elementoTag}>`, `</${elementoTag}>${signatureXml}`);
}

/** Assina o elemento <infNFe> de uma NF-e / NFC-e (wrapper de assinarXmlElemento). */
export function assinarXml(xmlSemAssinatura: string, privateKeyPem: string, certificatePem: string): string {
  return assinarXmlElemento(xmlSemAssinatura, 'infNFe', privateKeyPem, certificatePem);
}

// ── QR Code NFC-e ────────────────────────────────────────────────────────────

/**
 * NT 2025.001 — QR Code v3 online (obrigatório desde setembro/2025).
 * Formato online (tpEmis=1): {urlBase}?p={chNFe}|3|{tpAmb}
 * O formato antigo v1/v2 (nVersao=100, digVal, cIdToken, cHashQRCode) foi
 * removido do XSD do SEFAZ-MT e causa cStat 215.
 */
export function gerarQRCode(
  chaveAcesso: string,
  tpAmb: '1' | '2',
  urlBase: string,
): string {
  return `${urlBase}?p=${chaveAcesso}|3|${tpAmb}`;
}

/** Monta a seção <infNFeSupl> obrigatória para NFC-e (fora da área assinada) */
export function montarInfoNFeSupl(qrCode: string, urlConsulta: string): string {
  // NÃO usar CDATA: o validador XSD da SEFAZ-MT lê o conteúdo literalmente com os marcadores CDATA
  // e rejeita com cvc-type.3.1.3. Usar &amp; para os & da URL do QR Code.
  const qrEscaped = qrCode.replace(/&/g, '&amp;');
  return `<infNFeSupl><qrCode>${qrEscaped}</qrCode><urlChave>${urlConsulta}</urlChave></infNFeSupl>`;
}
