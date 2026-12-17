export const COMPANY_INFO = {
  brandName: 'FechaConta',
  legalName: 'DELLI PIZZAS LRV LTDA',
  cnpj: '70.042.847/0001-14',
  address: 'Avenida Rio Grande do Sul 292 S, Lucas do Rio Verde - MT',
  cityState: 'Lucas do Rio Verde - MT',
  supportEmail: 'suporte@fechaconta.app',
  whatsappDisplay: '(65) 98401-0152',
  whatsappHref: 'https://wa.me/5565984010152',
  supportHours: 'das 08:00 às 23:00',
  domain: 'https://fechaconta.app',
} as const;

export const TERMS_VERSION = '2026-12-v3';

export interface LegalSection {
  id: string;
  title: string;
  paragraphs: string[];
}

export const TERMS_CLAUSES: LegalSection[] = [
  {
    id: 'objeto',
    title: '1. Objeto e licença de uso',
    paragraphs: [
      'A CONTRATADA (DELLI PIZZAS LRV LTDA, CNPJ 70.042.847/0001-14) concede ao CONTRATANTE licença de uso temporária, não exclusiva e intransferível do sistema web FechaConta PDV em nuvem, conforme os recursos e limites do plano selecionado no momento da contratação (como mesas, comandas, pedidos, cozinha/KDS, cardápio digital, estoque, caixa, relatórios, impressão e demais módulos incluídos no plano).',
      'Acessos públicos de clientes finais pelo QR Code da mesa não constituem contas administrativas adicionais. Recursos em desenvolvimento ou integrações externas ainda não liberadas não integram o escopo contratado.',
    ],
  },
  {
    id: 'autoatendimento',
    title: '2. Autoatendimento e ausência de taxa de implantação',
    paragraphs: [
      'A contratação é realizada diretamente pela plataforma em modelo de autoatendimento, no qual o próprio CONTRATANTE cria sua conta e realiza as configurações iniciais do estabelecimento. Por esse motivo, não há cobrança de taxa de implantação.',
      'Caso o CONTRATANTE solicite futuramente serviços presenciais, personalizações exclusivas ou treinamentos sob medida fora do escopo do plano, tais serviços dependerão de orçamento e aceite em separado.',
    ],
  },
  {
    id: 'planos-vencimento',
    title: '3. Planos, vencimento fixo no dia 10 e cobrança proporcional',
    paragraphs: [
      'O valor da assinatura corresponde ao preço mensal do plano escolhido no cadastro. Todas as faturas mensais de planos pagos têm vencimento fixo no dia 10 de cada mês.',
      'Na contratação inicial de um plano pago, o sistema calcula automaticamente o valor proporcional aos dias compreendidos entre a data da contratação e o próximo dia 10, considerando ciclo mensal de 30 dias:',
      '• Quando o valor proporcional for igual ou superior a R$ 15,00: a primeira cobrança (proporcional) é gerada imediatamente na etapa de pagamento. A partir do dia 10 seguinte, passam a vigorar as mensalidades integrais do plano todo dia 10.',
      '• Quando o valor proporcional for inferior a R$ 15,00 ou quando a contratação ocorrer no próprio dia 10: os dias residuais até o dia 10 imediato (quando houver) são concedidos em cortesia, sem cobrança proporcional. No ato da contratação é cobrado apenas o valor simbólico de R$ 1,00 (um real) — via Pix ou Cartão de Crédito — para validação do meio de pagamento e ativação da assinatura. A primeira mensalidade integral do plano vencerá somente no próximo ciclo mensal (dia 10 do mês seguinte), já com o desconto integral do R$ 1,00 pago na validação.',
      'No plano Gratuito, o uso é liberado por 30 (trinta) dias com limite de até 10 mesas, sem cobrança financeira.',
    ],
  },
  {
    id: 'pagamentos-recorrencia',
    title: '4. Formas de pagamento e cobrança recorrente',
    paragraphs: [
      'Os pagamentos são processados por meio da plataforma parceira AbacatePay, exclusivamente nas modalidades Pix e Cartão de Crédito (não há emissão de boleto bancário).',
      'Cartão de Crédito: ao escolher cartão de crédito, o CONTRATANTE autoriza expressamente o armazenamento seguro do token do cartão (cardToken) junto ao processador de pagamentos, sem exposição dos dados sensíveis do cartão ao FechaConta, para que a mensalidade do plano seja cobrada automaticamente todo dia 10 enquanto a assinatura permanecer ativa.',
      'Pix: o pagamento inicial (valor proporcional ou taxa de validação de R$ 1,00, conforme o caso) é realizado por QR Code ou Pix Copia e Cola no ato da contratação; nos meses seguintes, a fatura Pix é disponibilizada antes de cada dia 10.',
      'A ativação definitiva da conta mediante envio do código de ativação por e-mail ocorre somente após a confirmação oficial do pagamento inicial pela AbacatePay (nos planos pagos) ou imediatamente após o aceite dos termos (no plano Gratuito).',
    ],
  },
  {
    id: 'suporte',
    title: '5. Suporte, manutenção e serviços de terceiros',
    paragraphs: [
      `O suporte técnico ocorre pelos canais oficiais (${COMPANY_INFO.supportEmail} e WhatsApp ${COMPANY_INFO.whatsappDisplay}), ${COMPANY_INFO.supportHours}. A CONTRATADA responde pelo funcionamento das funcionalidades entregues, correções de falhas próprias e preservação dos dados em atualizações.`,
      'O sistema depende de serviços de terceiros (internet do estabelecimento, nuvem, processador de pagamentos, envio de e-mails e serviços fiscais/SEFAZ), que podem sofrer instabilidades pontuais fora do controle da CONTRATADA; nesses casos, a CONTRATADA acompanhará o incidente sem isentar-se de suas responsabilidades legais por falhas próprias.',
    ],
  },
  {
    id: 'obrigacoes',
    title: '6. Obrigações do contratante',
    paragraphs: [
      'O CONTRATANTE compromete-se a fornecer dados cadastrais verdadeiros e atualizados (nome/razão social, CPF ou CNPJ, e-mail e WhatsApp), manter a confidencialidade de suas senhas e credenciais, dispor de internet e equipamentos compatíveis e cumprir integralmente suas obrigações fiscais e legais.',
      'É vedado copiar, sublicenciar, realizar engenharia reversa ou explorar indevidamente o software, cuja propriedade intelectual pertence exclusivamente à CONTRATADA.',
    ],
  },
  {
    id: 'inadimplencia',
    title: '7. Atraso, inadimplência e suspensão',
    paragraphs: [
      'Em caso de atraso no pagamento da fatura mensal, após 10 (dez) dias corridos do vencimento poderá incidir multa moratória de 2% sobre o valor vencido. Persistindo a inadimplência, o acesso operacional poderá ser suspenso mediante aviso prévio mínimo de 5 (cinco) dias, sem exclusão imediata dos dados nem impedimento à solicitação de backup. A regularização restabelece o acesso.',
    ],
  },
  {
    id: 'vigencia-cancelamento',
    title: '8. Vigência mensal sem fidelidade, cancelamento e reembolso',
    paragraphs: [
      'A assinatura tem vigência mensal contínua e não possui fidelidade nem multa por cancelamento. O CONTRATANTE pode solicitar o cancelamento a qualquer momento pelos canais oficiais (suporte@fechaconta.app ou WhatsApp (65) 98401-0152) ou pelo painel da conta, sem necessidade de justificativa.',
      'Em contratações realizadas à distância, fica assegurado o direito de arrependimento no prazo de 7 (sete) dias corridos a partir da data da contratação, com restituição integral de todos os valores pagos, sem nenhuma multa, nos termos do art. 49 do Código de Defesa do Consumidor (Lei nº 8.078/1990). O reembolso é realizado em até 7 (sete) dias úteis após a confirmação do cancelamento, pelo mesmo meio de pagamento utilizado na contratação (estorno no cartão de crédito ou devolução via Pix).',
      'Cancelamentos solicitados após o prazo de arrependimento não geram reembolso da mensalidade do ciclo corrente, que permanece ativa até o final do período vigente. Cobranças de ciclos futuros são canceladas imediatamente. Para detalhes completos do processo de cancelamento e reembolso, consulte nossa Política de Cancelamento e Reembolso em fechaconta.app/cancelamento.',
    ],
  },
  {
    id: 'lgpd-backup',
    title: '9. Privacidade, LGPD e backup de dados',
    paragraphs: [
      'Os dados operacionais do estabelecimento pertencem ao CONTRATANTE. Para dados pessoais de clientes finais e colaboradores inseridos no PDV, o CONTRATANTE atua como controlador e a CONTRATADA como operadora; para dados cadastrais e de cobrança da assinatura, a CONTRATADA atua como controladora, observando integralmente a Lei Geral de Proteção de Dados (Lei nº 13.709/2018).',
      'A CONTRATADA mantém rotinas de backup diário. Após o cancelamento, o CONTRATANTE poderá solicitar cópia gratuita dos seus dados em até 30 (trinta) dias, com entrega em formato digital utilizável em até 7 (sete) dias úteis; encerrado esse prazo, os dados poderão ser excluídos, ressalvadas obrigações legais.',
    ],
  },
  {
    id: 'aceite-foro',
    title: '10. Evidência de aceite eletrônico e foro',
    paragraphs: [
      'O aceite eletrônico registrado no banco de dados (contendo identificação da conta, versão deste documento, hash do texto, data, hora e endereço IP) possui validade jurídica equivalente à assinatura. Aplicam-se as leis da República Federativa do Brasil, elegendo-se o foro do domicílio do CONTRATANTE, ressalvadas as competências legais.',
    ],
  },
];

export const PRIVACY_SECTIONS: LegalSection[] = [
  {
    id: 'controladora',
    title: '1. Quem somos e encarregado de dados',
    paragraphs: [
      `Esta Política de Privacidade descreve como a ${COMPANY_INFO.legalName} (CNPJ ${COMPANY_INFO.cnpj}, sediada em ${COMPANY_INFO.address}), responsável pela plataforma ${COMPANY_INFO.brandName} PDV, coleta, utiliza, armazena e protege dados pessoais em conformidade com a Lei Geral de Proteção de Dados Pessoais (LGPD — Lei nº 13.709/2018).`,
      `Para solicitações relacionadas à privacidade e direitos do titular, entre em contato pelo e-mail ${COMPANY_INFO.supportEmail} ou WhatsApp ${COMPANY_INFO.whatsappDisplay} (${COMPANY_INFO.supportHours}).`,
    ],
  },
  {
    id: 'dados-coletados',
    title: '2. Dados coletados',
    paragraphs: [
      'Dados cadastrais e de faturamento: nome do estabelecimento, nome completo ou razão social do responsável, CPF ou CNPJ, e-mail, número de telefone/WhatsApp, plano escolhido e registros de aceite eletrônico dos Termos (data, hora, versão e IP).',
      'Dados de pagamento: processados diretamente pela plataforma parceira AbacatePay em ambiente criptografado. O FechaConta não armazena número completo de cartão de crédito nem código de segurança (CVV), mantendo apenas o identificador de cobrança, bandeira, últimos 4 dígitos e o token seguro de recorrência (cardToken) fornecido pela AbacatePay.',
      'Dados operacionais do PDV: mesas, comandas, pedidos, cardápio, estoque e registros inseridos pelo estabelecimento sob controle do próprio CONTRATANTE.',
    ],
  },
  {
    id: 'finalidades',
    title: '3. Finalidades e bases legais',
    paragraphs: [
      'Execução de contrato: criação e autenticação de conta, disponibilização do PDV em nuvem, cálculo de cobranças proporcionais e recorrentes no dia 10, envio de código de ativação e comunicações essenciais de serviço.',
      'Cumprimento de obrigação legal e regulatória: guarda de registros fiscais, financeiros e de aceite eletrônico.',
      'Segurança e prevenção a fraudes: verificação de integridade de webhooks, proteção contra cadastros indevidos e auditoria de acessos.',
    ],
  },
  {
    id: 'compartilhamento',
    title: '4. Compartilhamento com operadores essenciais',
    paragraphs: [
      'Os dados são compartilhados apenas com operadores estritamente necessários à prestação do serviço, incluindo: AbacatePay (processamento de pagamentos Pix e Cartão), Supabase/infraestrutura de nuvem (banco de dados e autenticação) e Resend (envio de e-mails transacionais como código de ativação e avisos de fatura). Nunca comercializamos dados pessoais.',
    ],
  },
  {
    id: 'direitos-retencao',
    title: '5. Retenção, segurança e direitos do titular',
    paragraphs: [
      'Adotamos criptografia em trânsito (HTTPS/TLS), isolamento por estabelecimento (tenant), políticas de acesso restrito no banco de dados e backups diários.',
      `Você pode solicitar confirmação de tratamento, acesso, correção, portabilidade, exportação de backup (em até 30 dias após o cancelamento) ou eliminação de dados quando aplicável, entrando em contato por ${COMPANY_INFO.supportEmail}.`,
    ],
  },
];

export const CANCELLATION_SECTIONS: LegalSection[] = [
  {
    id: 'intro',
    title: '1. Visão geral',
    paragraphs: [
      'Esta Política de Cancelamento e Reembolso descreve as condições aplicáveis ao encerramento da assinatura do FechaConta PDV e à devolução de valores eventualmente pagos, em conformidade com o Código de Defesa do Consumidor (Lei nº 8.078/1990) e demais normas aplicáveis.',
      'Dúvidas ou solicitações podem ser encaminhadas pelo e-mail suporte@fechaconta.app ou pelo WhatsApp (65) 98401-0152, das 08:00 às 23:00.',
    ],
  },
  {
    id: 'arrependimento',
    title: '2. Direito de arrependimento — 7 dias (CDC, art. 49)',
    paragraphs: [
      'Por tratar-se de contratação realizada integralmente à distância (internet), o CONTRATANTE tem direito de desistir da assinatura em até 7 (sete) dias corridos contados da data da contratação inicial, sem necessidade de justificativa e sem qualquer penalidade.',
      'O exercício desse direito garante a restituição integral de todos os valores pagos no ato da contratação (valor proporcional ou taxa de validação de R$ 1,00, conforme o plano), incluindo eventuais encargos. Nenhuma retenção ou desconto é aplicado.',
      'Para exercer o direito de arrependimento, basta entrar em contato pelos canais oficiais (e-mail ou WhatsApp) informando nome do estabelecimento e e-mail cadastrado. O cancelamento e o reembolso serão processados independentemente do motivo.',
    ],
  },
  {
    id: 'reembolso',
    title: '3. Prazo e forma de reembolso',
    paragraphs: [
      'Após a confirmação do cancelamento com direito a reembolso, o valor será devolvido em até 7 (sete) dias úteis pelo mesmo meio de pagamento utilizado na contratação:',
      '• Pix: devolução para a chave Pix informada no cadastro ou chave fornecida no momento da solicitação.',
      '• Cartão de Crédito: estorno na fatura do cartão utilizado. O prazo de visibilidade do estorno na fatura pode variar conforme a operadora de cartão, em até 2 ciclos de faturamento.',
      'O CONTRATANTE receberá confirmação por e-mail assim que o reembolso for processado no sistema.',
    ],
  },
  {
    id: 'cancelamento-apos-prazo',
    title: '4. Cancelamento após o prazo de arrependimento',
    paragraphs: [
      'Cancelamentos solicitados após os 7 dias corridos do início da assinatura não geram reembolso do valor do ciclo mensal em andamento. O acesso ao FechaConta PDV permanece ativo até o último dia do período já pago.',
      'A partir do cancelamento, nenhuma cobrança futura é realizada. A assinatura não é renovada automaticamente para o próximo ciclo. Não há multa de fidelidade nem taxa de saída em nenhuma hipótese.',
      'Exceção: caso o CONTRATANTE identifique cobranças indevidas (duplicidade ou valor divergente do contratado), o reembolso é garantido integralmente independentemente do prazo, mediante análise e confirmação do ocorrido.',
    ],
  },
  {
    id: 'plano-gratuito',
    title: '5. Plano Gratuito',
    paragraphs: [
      'O Plano Gratuito não envolve nenhuma cobrança financeira. O cancelamento pode ser solicitado a qualquer momento sem qualquer formalidade. Por não haver pagamento, não há reembolso aplicável.',
    ],
  },
  {
    id: 'como-cancelar',
    title: '6. Como solicitar o cancelamento',
    paragraphs: [
      'O cancelamento pode ser solicitado por qualquer um dos canais abaixo, 24 horas por dia:',
      '① E-mail: suporte@fechaconta.app — informe o nome do estabelecimento, o e-mail cadastrado e o motivo do cancelamento (opcional).',
      '② WhatsApp: (65) 98401-0152 — atendimento das 08:00 às 23:00.',
      '③ Painel da conta: acesse Configurações → Conta → Cancelar assinatura (quando disponível).',
      'A confirmação do cancelamento é enviada por e-mail em até 1 (um) dia útil após o recebimento da solicitação. Guarde essa confirmação como comprovante.',
    ],
  },
  {
    id: 'dados-apos-cancelamento',
    title: '7. Dados após o cancelamento',
    paragraphs: [
      'Após o cancelamento, os dados operacionais do estabelecimento (mesas, pedidos, cardápio, estoque, histórico) ficam disponíveis para exportação gratuita por até 30 (trinta) dias. Transcorrido esse prazo, os dados poderão ser excluídos dos servidores, ressalvadas obrigações legais de guarda.',
      'Para solicitar a exportação, entre em contato pelo e-mail suporte@fechaconta.app. A entrega é feita em formato digital utilizável em até 7 (sete) dias úteis.',
    ],
  },
  {
    id: 'contato',
    title: '8. Contato e resolução de conflitos',
    paragraphs: [
      `Em caso de dúvidas, discordâncias ou reclamações relacionadas ao cancelamento ou reembolso, o CONTRATANTE pode entrar em contato pelo e-mail ${COMPANY_INFO.supportEmail} ou WhatsApp ${COMPANY_INFO.whatsappDisplay} (${COMPANY_INFO.supportHours}).`,
      'Caso não seja possível resolver o conflito diretamente, o CONTRATANTE pode registrar reclamação no portal do consumidor (consumidor.gov.br) ou recorrer ao Procon de seu município. A CONTRATADA compromete-se a responder a qualquer reclamação em até 5 (cinco) dias úteis.',
      'Aplica-se a legislação brasileira, em especial o Código de Defesa do Consumidor (Lei nº 8.078/1990), elegendo-se o foro do domicílio do CONTRATANTE para dirimir eventuais litígios.',
    ],
  },
];

export function getCanonicalTermsText(): string {
  return [
    `VERSION:${TERMS_VERSION}`,
    `COMPANY:${COMPANY_INFO.legalName}|${COMPANY_INFO.cnpj}`,
    ...TERMS_CLAUSES.map(c => `${c.title}\n${c.paragraphs.join('\n')}`),
  ].join('\n\n');
}
