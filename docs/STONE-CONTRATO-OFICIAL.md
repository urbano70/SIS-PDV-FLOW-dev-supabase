# Stone Connect / Connect Stone — contratos oficiais para webhooks e fechamento de pedido

**Data da pesquisa:** 11/12/2026
**Escopo:** documentação pública oficial em `connect-stone.stone.com.br`, para integração server-to-server do PDV existente no endpoint `https://fechaconta.app/api/webhooks/stone`.
**Fora do escopo:** acesso a contas, pagamentos reais, geração de cobranças e solicitação/uso de segredos.

## 1. Conclusão executiva

A documentação oficial Stone Connect confirma dois eventos principais de webhook, com os valores efetivamente exibidos no JSON como **`charge.paid`** e **`charge.refunded`** (a documentação também os nomeia como Charge.Paid e Charge.Refunded):

- `charge.paid`: disparado quando a transação é aprovada/paga no POS.
- `charge.refunded`: disparado quando a transação é estornada/cancelada no POS.

O envelope real publicado contém `id` do evento (`hook_...`), `account.id`, `type`, `created_at` e `data`. Dentro de `data`, a charge tem `id` (`ch_...`), `code` (descrito como NSU), valor/status/método, order aninhada (`or_...`), última transação (`tran_...`) e metadados de POS com bandeira, autorização, parcelamento, terminal e chave da transação.

Depois de receber `charge.paid`, a instrução explícita da documentação é fechar o **pedido/order**, não a charge: `PATCH https://api.pagar.me/core/v5/orders/{order_id}/closed`, com status final `paid`. A documentação diz que o pedido deve sempre ser fechado após a confirmação via webhook e que, fechado, deixa de aparecer no POS.

A documentação pública oficial consultada **não publica**: assinatura/HMAC de webhook, header secreto ou outro mecanismo criptográfico de autenticação do webhook; status HTTP de ACK; política de retry/reenvio; semântica de idempotência da rota de fechamento; ou uma rota Connect Stone publicada para `GET` de uma charge por `charge_id`. Não inventar esses mecanismos. O receptor deve operar em modo fail-closed/quarentena até que a Stone confirme esses pontos por documentação ou canal de integração.

## 2. Stone Connect versus Pagar.me

A fonte primária usada é a documentação Stone Connect (`connect-stone.stone.com.br`). Ela própria publica que o ecossistema usa Account/Pagar.me e, nas referências de API, mostra a base `https://api.pagar.me` e as rotas `/core/v5/...`. Isso é evidência de que **a documentação Stone Connect mapeia a integração para essa API**, não autorização para tratar qualquer documentação Pagar.me como equivalente Stone.

Limites adotados nesta síntese:

1. Só foram considerados contratos e comportamentos publicados nas páginas Stone Connect, salvo quando uma página Stone Connect mostra explicitamente a base/rota.
2. Não foi usada uma página genérica Pagar.me para preencher assinatura, retry, ACK ou consulta de charge.
3. Os exemplos e a nomenclatura abaixo são os da documentação Stone; páginas antigas e variantes Connect Split são marcadas como tais.

A página de conceitos da própria Stone define `Account` como a loja no ecossistema Pagar.me, `AMK` como chave no nível Merchant e `Secret_Key (SK)` como chave no nível Account.

## 3. Contrato de webhook publicado

### 3.1 Configuração e eventos

A página oficial diz que o uso de webhooks é obrigatório e que a URL é configurada na ativação do produto. Se for habilitada uma porta específica, a página lista `https:8080`. A mesma página afirma que existem dois webhooks principais:

- `Charge.Paid`: quando uma transação é paga.
- `Charge.Refunded`: quando uma transação é estornada/cancelada.

A configuração/edição é indicada pela própria documentação no Dashboard Pagar.me, em Account → Configurações → Webhooks. Isso não muda o fato de que o fluxo é o do produto Connect Stone.

Fonte: [Webhook — Stone Connect](https://connect-stone.stone.com.br/reference/webhook) e variante [Webhook — Connect Split](https://connect-stone.stone.com.br/reference/webhook-1).

### 3.2 Envelope e IDs

O envelope publicado é, em termos de campos, o seguinte:

| Campo | Forma publicada | Significado/evidência |
|---|---|---|
| `id` | `hook_...` | ID do evento/webhook; exemplo `hook_j0R8BYh0dS123RQ34`. |
| `account.id` | `acc_...` | ID da Account; `account.name` também aparece. |
| `type` | `charge.paid` ou `charge.refunded` | O JSON usa minúsculas e ponto. Não comparar apenas com `Charge.Paid`/`Charge.Refunded` em casing diferente. |
| `created_at` | ISO-8601 | Instante de criação do evento. |
| `data.id` | `ch_...` | ID da cobrança/charge. |
| `data.code` | string numérica no exemplo | A tabela oficial identifica como **NSU — código identificador da transação na adquirente**. |
| `data.order.id` | `or_...` | ID do pedido/order a ser usado para fechamento. |
| `data.order.code` | string curta | Código do pedido; não é o `data.id` da charge. |
| `data.last_transaction.id` | `tran_...` | ID da última transação. |
| `data.metadata.initiator_transaction_key` | string | Código identificador da transação do POS. |
| `data.customer.id` | `cus_...` | ID de customer, quando o objeto customer está presente. |

A documentação mostra `data.order` dentro da charge; portanto, para o fechamento do pedido, a referência comprovada é `data.order.id`, não `data.id` da charge.

### 3.3 Campos de valor, estado, método e timestamps

No exemplo de `charge.paid`, a documentação publica:

- `data.amount`: inteiro, exemplo `12500`.
- `data.paid_amount`: inteiro, exemplo `12500`.
- `data.status`: `paid`.
- `data.currency`: `BRL`.
- `data.payment_method`: exemplo `cash`.
- `data.paid_at`, `data.created_at`, `data.updated_at`.
- `data.pending_cancellation`: booleano.

No exemplo de `charge.refunded`, publica adicionalmente:

- `data.canceled_amount`: inteiro, exemplo `18254`.
- `data.status`: `canceled`.
- `data.canceled_at`.
- `data.paid_amount`, `data.paid_at` e os timestamps da charge.

A documentação não declara, na página Stone consultada, a unidade monetária formal de `amount`/`paid_amount`/`canceled_amount`; os valores são publicados como inteiros. Não adicionar uma conversão por inferência sem confirmar o contrato da conta/produto.

`data.last_transaction` nos exemplos contém `transaction_type`, `id`, `amount`, `status`, `success`, `created_at`, `updated_at`, `gateway_response` e `antifraud_response`.

### 3.4 Campos de POS: bandeira, autorização, parcelas e terminal

Nos exemplos, os campos aparecem dentro de `data.metadata` (snake_case):

| Campo publicado no JSON | Evidência/documentação |
|---|---|
| `scheme_name` | Bandeira; exemplos `MasterCard` e `Visa`. A tabela de campos lista conjunto de bandeiras aceitas. |
| `account_holder_name` | Nome do portador; pode ser `null`. |
| `account_funding_source` | Tipo da transação/fonte: a tabela lista `Credit`, `Debit`, `Prepaid`; exemplos publicados variam entre `Credit` e `debit`. |
| `authorization_code` | Código de autorização da bandeira. |
| `installment_quantity` | Quantidade de parcelas; pode não ser enviado para transação sem crédito parcelado. Exemplos usam string (`"1"`) ou `null`. |
| `installment_type` | Tipo de parcelamento; tabela lista `MerchantFinanced`/`IssuerFinanced`; exemplos usam `merchant`/`None`. |
| `transaction_timestamp` | Data/hora da transação UTV. |
| `terminal_serial_number` | Número serial do POS. |
| `initiator_transaction_key` | Código identificador da transação do POS. |

**Atenção à inconsistência publicada:** a tabela de campos da página de recebimento usa rótulos mistos como `metadata.schemeName`, `metadata.authorizationCode` e `metadata.terminalSerialNumber`, enquanto os JSONs efetivos publicados usam `scheme_name`, `authorization_code` e `terminal_serial_number`. Há também diferenças de casing nos exemplos de valores (`Credit`/`debit`, por exemplo). O receptor deve guardar o JSON bruto e tratar o casing/ausência como questão a confirmar com a Stone, sem normalizar silenciosamente a ponto de perder o original.

Fontes: [Recebendo um Pagamento — Stone Connect](https://connect-stone.stone.com.br/reference/recebendo-um-pagamento) e [Retorno Webhook — Stone Connect](https://connect-stone.stone.com.br/reference/retorno-webhook).

### 3.5 Diferenças observadas entre `paid` e `refunded`

O exemplo de `charge.paid` mostra charge `paid`, `last_transaction.status = paid` e order inicialmente `closed: false`, `status: pending` no retorno de webhook. O exemplo de `charge.refunded` mostra `canceled_amount`, `canceled_at`, charge/última transação com estado cancelado e order que pode aparecer `closed: true`, `status: paid` no exemplo de recebimento.

Portanto:

- `charge.refunded` é evidência de estorno da cobrança, não instrução documentada para reabrir a order.
- Não deduzir que o status da order será sempre o mesmo status da charge.
- Registrar a transição da charge e a order separadamente.

## 4. Autenticação e assinatura

### 4.1 Chamadas da API Stone Connect publicadas

A página oficial de autenticação declara:

- Base publicada nos exemplos: `https://api.pagar.me`.
- Autorização: HTTP Basic Auth no header `Authorization`.
- Usuário do Basic Auth: a `Secret Key` da Account.
- Senha: vazia.
- `Content-Type: application/json`.
- A Secret Key é transacional e deve ficar somente no servidor; não deve ser exposta em frontend, repositório público ou compartilhada.

Os endpoints de criação/fechamento/obtenção abaixo estão documentados dentro do produto Stone Connect, embora usem essa base de API. Para o PDV, a SK deve permanecer em ambiente server-side; nunca deve ser colocada no webhook público ou no navegador.

A referência de criação de pedido também publica o header `ServiceRefererName`, obrigatório nessa criação, como identificador da integração/parceiro. Isso não é apresentado como assinatura de webhook nem como requisito da rota de fechamento.

Fonte: [Autenticação — Stone Connect](https://connect-stone.stone.com.br/reference/autentica%C3%A7%C3%A3o-copy-1), [Criar pedido para maquininha](https://connect-stone.stone.com.br/reference/criar-pedido) e [Conceitos](https://connect-stone.stone.com.br/docs/conceitos).

### 4.2 Webhook recebido pelo PDV

Nas páginas oficiais consultadas, não há contrato publicado para:

- header `Authorization` enviado pela Stone no webhook;
- `X-...-Signature`, HMAC, certificado, segredo compartilhado ou assinatura assimétrica;
- algoritmo, string-base, timestamp/nonce ou janela anti-replay;
- lista de IPs/allowlist;
- validação por `hook id` em endpoint de confirmação.

Logo, **não implementar HMAC, não inventar nome de header e não considerar `data.id`, `data.code` ou `account.id` como prova criptográfica de autenticidade**. O ID do webhook serve para deduplicação/rastreabilidade, não foi documentado como assinatura.

### 4.3 Atualização: credenciais do Dashboard Pagar.me

O formulário do Dashboard acessado pelo usuário em 11/12/2026 apresenta “Habilitar autenticação”, “Usuário do Webhook” e “Senha do Webhook”. O [artigo oficial de configuração](https://pagarme.helpjuice.com/pt_BR/p2-funcionalidades/configura%C3%A7%C3%B5es-como-configurar-webhooks) confirma que “a configuração de autenticação é opcional”. A [documentação de webhooks Pagar.me](https://docs.pagar.me/docs/webhooks) confirma POST e os eventos `charge.paid`/`charge.refunded`.

Essas fontes não especificam o header/esquema de envio das credenciais. O Basic Auth do SDK oficial é autenticação de chamadas **à API**, não evidência do transporte do webhook. Não transferir assinatura RSA/JWE/JWT de Stone BaaS para este produto.

O FechaConta agora possui um verificador **HTTP Basic preparado para homologação**: `Authorization: Basic base64(usuario:senha)`, com usuário/senha exclusivos definidos em `STONE_WEBHOOK_USERNAME` e `STONE_WEBHOOK_PASSWORD` no servidor. Essa é uma capacidade implementada no receptor, não um contrato de entrega Stone confirmado. A correspondência com o emissor deve ser confirmada em uma entrega de homologação ou pelo suporte. Nenhum HMAC ou nome de header de assinatura foi inventado.

Sem credenciais completas, ou com header ausente/incorreto/malformado, o receptor guarda o evento em quarentena sem efeito financeiro/fiscal. O Basic usa comparação em tempo constante e nunca reutiliza a Secret Key. A auditoria não guarda headers. Eventos não autenticados usam identidade de auditoria `unverified:<sha256>`; o ID originalmente declarado fica no corpo/evento normalizado, sem bloquear o ID confiável de uma futura entrega válida. Homologação, conta/tenant e demais pendências operacionais continuam necessárias.

## 5. ACK, retry e entrega

A página [Retorno Webhook](https://connect-stone.stone.com.br/reference/retorno-webhook) contém exemplos de postback, mas não documenta resposta HTTP, status de sucesso, corpo de ACK, timeout, quantidade de tentativas, backoff, reenvio manual, janela de retenção ou garantia de ordenação.

Assim, os seguintes comportamentos são **lacunas**, não contratos Stone confirmados:

- “responder 200 para ACK”;
- qualquer outro 2xx como sucesso;
- retry após 4xx/5xx/timeout;
- entrega exatamente uma vez ou pelo menos uma vez.

### Preparação fail-closed/quarentena para `/api/webhooks/stone`

Sem assumir uma política Stone não publicada:

1. aceitar apenas HTTPS e preservar o corpo bruto, headers recebidos e horário de chegada;
2. fazer parsing estrito; rejeitar/quarentenar JSON inválido, tipos inesperados e eventos diferentes de `charge.paid`/`charge.refunded`;
3. exigir, no mínimo, `id`, `type`, `created_at`, `data.id`, `data.status` e `data.order.id` para o fluxo de order; manter eventos incompletos em quarentena, sem marcar pagamento como confirmado;
4. persistir o evento de forma durável antes de qualquer ACK que o sistema venha a escolher; como a política de ACK não foi publicada, não afirmar que esse comportamento é requisito Stone;
5. deduplicar por `id` do evento e manter índices auxiliares por `(type, data.id, data.order.id)`; não usar a deduplicação como autenticação;
6. não fechar pedido somente porque chegou um JSON com aparência válida se o vínculo local entre `order.id`/`order.code` e a venda do PDV não existir; enviar para revisão/quarentena;
7. registrar alterações de estado sem sobrescrever o payload bruto, inclusive quando o evento chega repetido ou fora de ordem;
8. separar falha de autenticidade não verificável, schema incompleto, vínculo comercial desconhecido e falha da API de fechamento — todos devem ser observáveis e reprocessáveis.

## 6. Consultar order, consultar charge e fechar pedido

### 6.1 Consultar pedido/order para resiliência

A referência oficial publicada é:

- **Método:** `GET`
- **Base:** `https://api.pagar.me`
- **Endpoint:** `/core/v5/orders/{order_id}`
- **Autorização:** Basic Auth com SK da Account, conforme a página de autenticação.
- **Path param:** `order_id`, o ID do pedido criado (`or_...`).
- **Resposta documentada:** inclui `id`, `code`, `amount`, `currency`, `closed`, `status`, timestamps, itens, customer, `poi_payment_settings` e `checkouts`.

A própria página adverte que a aplicação deve usar webhooks para o fluxo normal e que `GET order` deve ser usado **apenas em cenários de resiliência**; também alerta que limites de consulta podem variar. Portanto, não fazer polling normal do webhook.

Fonte: [Obter pedido — Stone Connect](https://connect-stone.stone.com.br/reference/obter-pedido).

### 6.2 Consultar charge por `charge_id`

Na documentação pública Stone Connect indexada e consultada não foi encontrada uma referência oficial Connect Stone para:

- `GET /core/v5/charges/{charge_id}`; ou
- qualquer outro endpoint de consulta de charge por `data.id` (`ch_...`).

As páginas oficiais consultadas mostram a charge no webhook e mostram `DELETE` de charge em uma página separada de **Connect Split**, mas isso não comprova a existência/contrato de um GET de charge para este fluxo. As URLs genéricas Pagar.me verificadas não foram usadas para preencher essa lacuna.

**Conclusão operacional:** para resiliência, o contrato Stone publicado é consultar a **order** pelo `data.order.id`; não assumir uma consulta direta de charge sem confirmação do time Stone/Partner Hub.

### 6.3 Fechar order após `charge.paid`

A referência oficial de fechamento publica:

- **Método:** `PATCH`
- **Base:** `https://api.pagar.me`
- **Endpoint documentado no cabeçalho:** `/core/v5/orders/{order_id}/closed`
- **Path param:** `order_id` (`or_...`), obrigatório.
- **Body:** objeto com `status`.
- **Status documentados:** `paid`, `canceled` ou `failed`.
- **Após `charge.paid`:** usar explicitamente `status: "paid"`.
- **Respostas publicadas:** `200` e `400`.
- **Efeito:** `closed = true`; pedido fechado é retirado da lista/fila do POS.

A página diz que o parceiro **deve sempre fechar o pedido após confirmação de pagamento via webhook**. O default publicado é `paid`, mas como o campo aparece como obrigatório nos parâmetros, enviar explicitamente `status = paid` é a interpretação conservadora do contrato.

Há uma pequena inconsistência de apresentação: a página de fechamento mostra a URL sem barra final, enquanto a definição OpenAPI da página de cancelamento mostra `/core/v5/orders/{order_id}/closed/` com barra final. Não transformar isso em duas operações; confirmar a forma aceita no ambiente da conta e seguir exatamente o exemplo que o SDK/portal de integração fornecer.

Fonte: [Fechamento de Pedido — Stone Connect](https://connect-stone.stone.com.br/reference/fechamento-de-pedido).

### 6.4 Idempotência do fechamento

A referência de fechamento não documenta `Idempotency-Key`, chave de idempotência, comportamento de repetição, resposta específica para pedido já fechado ou garantia de que uma segunda chamada é segura.

Logo, não afirmar idempotência da API. Preparação recomendada para o PDV:

- deduplicar localmente por webhook/order antes de iniciar o fechamento;
- serializar concorrência por `order.id`;
- em erro/timeout ambíguo, consultar `GET order` como resiliência antes de repetir;
- considerar concluído somente quando a resposta/consulta confirmar `closed = true` e estado compatível;
- colocar casos ambíguos em retry controlado/quarentena, sem loop cego.

Esses controles são defesa da aplicação, não uma promessa de comportamento da Stone.

### 6.5 Cancelar order não é estornar charge

A página oficial de cancelamento de pedido é explícita:

- fechar/cancelar um objeto Order impede novos pagamentos;
- isso **não** cancela nem estorna Charges já capturadas/aprovadas;
- o estorno do valor, no Connect 2.0 documentado, é feito pelo POS ou Portal Stone; a página diz que não há rota de API para esse passo.

Fonte: [Cancelamento de pedido — Stone Connect](https://connect-stone.stone.com.br/reference/cancelamento-de-pedido).

A página separada [Cancelamento de Cobrança — Connect Split](https://connect-stone.stone.com.br/reference/cancelamento-de-pedido-1) publica, para esse produto Split, `DELETE https://api.pagar.me/core/v5/charges/{charge_id}` e descreve `charge_id`/valor opcional. Isso é uma referência Stone oficial de **Connect Split**, não deve ser automaticamente aplicado ao fluxo Connect 2.0 nem usado para inferir um GET de charge ou uma política de refund do PDV.

## 7. Fluxo seguro recomendado para o PDV existente

1. Receber o webhook em `https://fechaconta.app/api/webhooks/stone` e guardar o payload bruto.
2. Validar `type` exatamente como publicado (`charge.paid`/`charge.refunded`) e validar os IDs/campos necessários.
3. Localizar a venda local pelo vínculo do `data.order.id`/`data.order.code` previamente armazenado; se não houver vínculo inequívoco, quarentenar.
4. Para `charge.paid`, conferir localmente o valor e a ordem de pagamentos conforme o modelo do PDV. A documentação permite que uma order contenha várias charges e, no fluxo listado, que o pagamento seja diferente do valor originalmente listado; não fechar por mera igualdade simplista sem considerar o modelo do pedido.
5. Registrar a confirmação da charge. Somente então solicitar o fechamento da order usando `data.order.id` e status `paid`, com operação local deduplicada.
6. Se a chamada de fechamento for incerta, consultar a order pela rota de resiliência antes de repetir.
7. Para `charge.refunded`, registrar o estorno por charge/transaction e fazer a baixa/reconciliação local; não inferir que deve reabrir a order, pois a documentação não prescreve esse passo.
8. Não colocar SK, Basic Auth ou qualquer credencial no endpoint público, browser, Socket.IO client ou payload persistido sem redaction.
9. Manter uma fila de quarentena para eventos sem autenticação verificável, schema divergente, duplicatas com conteúdo conflitante e falhas de fechamento.

## 8. Lacunas que precisam de confirmação da Stone

Antes de considerar o webhook autenticado em produção, obter confirmação oficial da integração sobre:

- mecanismo de autenticação/assinatura, nomes exatos dos headers e rotação de segredo;
- status/body de ACK e o que dispara retry;
- timeout, backoff, número máximo de reenvios e replay manual;
- ordenação e possível duplicidade dos eventos;
- rota oficial de consulta de charge por `ch_...`, se existir para Connect 2.0;
- unidade monetária formal dos inteiros de valor;
- casing e enumerações canônicas de `metadata`/`payment_method`;
- idempotência e resposta para PATCH repetido de fechamento;
- forma canônica com/sem barra final na rota `/closed`;
- versão vigente do schema e compatibilidade das páginas antigas com o setup atual.

Até essas confirmações, o comportamento correto para um receptor não autenticado criptograficamente é **não transformar automaticamente qualquer POST em pagamento confirmado**; guardar, observar e quarentenar o que não puder ser validado por vínculo e regras de negócio locais.

## 9. Fontes oficiais consultadas

- [Webhook](https://connect-stone.stone.com.br/reference/webhook) — obrigatoriedade, eventos e configuração.
- [Recebendo um Pagamento](https://connect-stone.stone.com.br/reference/recebendo-um-pagamento) — exemplos completos de `charge.paid`/`charge.refunded` e tabela de campos POS.
- [Retorno Webhook](https://connect-stone.stone.com.br/reference/retorno-webhook) — exemplo de postback.
- [Operações](https://connect-stone.stone.com.br/docs/opera%C3%A7%C3%B5es) — fluxo POS → charge → webhook → fechamento.
- [Autenticação](https://connect-stone.stone.com.br/reference/autentica%C3%A7%C3%A3o-copy-1) — Basic Auth com SK e segurança server-side.
- [Ambiente](https://connect-stone.stone.com.br/reference/autentica%C3%A7%C3%A3o-copy) — sem sandbox/simulador documentado.
- [Obter pedido](https://connect-stone.stone.com.br/reference/obter-pedido) — GET order somente para resiliência.
- [Fechamento de Pedido](https://connect-stone.stone.com.br/reference/fechamento-de-pedido) — PATCH order `closed`, statuses e respostas.
- [Cancelamento de pedido](https://connect-stone.stone.com.br/reference/cancelamento-de-pedido) — cancelar order não estorna charge.
- [Criar pedido para maquininha](https://connect-stone.stone.com.br/reference/criar-pedido) — base/headers OpenAPI e `ServiceRefererName`.
- [Conceitos](https://connect-stone.stone.com.br/docs/conceitos) — Merchant, Account, StoneCode, AMK e Secret Key.
- [Índice llms.txt](https://connect-stone.stone.com.br/llms.txt) — inventário oficial das páginas Connect 2.0 e Connect Split consultadas.


## 10. Atualização 12/12/2026 — criar pedido POS e homologação física

Fontes oficiais reconsultadas: [Criar pedido para maquininha](https://connect-stone.stone.com.br/reference/criar-pedido), [Pedido Direto](https://connect-stone.stone.com.br/reference/pedido-direto), [Autenticação e Sandbox](https://connect-stone.stone.com.br/reference/autentica%C3%A7%C3%A3o-1) e [Connect 2.0 — ativação/fluxos](https://ajuda.stone.com.br/connect-20/connect-20).

O OpenAPI publica `POST https://api.pagar.me/core/v5/orders/`. Os campos de topo obrigatórios são `customer`, `items`, `closed` e `poi_payment_settings`. Para POS, enviar `closed` booleano false. `items` contém amount inteiro, description e quantity. O exemplo envia `poi_payment_settings.visible`, `display_name`, `print_order_receipt` e `devices_serial_number` como array de strings. No modo direto, enviar o objeto aninhado `payment_setup`, com type credit/debit/voucher e demais métodos conforme capacidade homologada, installments e installment_type. A primeira implementação FechaConta limita a crédito/débito em uma parcela no direto; no listado, a seleção é no POS.

O header `ServiceRefererName` é obrigatório e identifica o parceiro, fornecido na homologação/Partner Hub. Não substitui o serial nem o Stonecode. A autenticação da chamada é Basic com SK da Account como usuário e senha vazia, separada das credenciais do webhook.

A criação retorna o pedido `or_...`; a charge `ch_...` aparece na transação realizada no POS e no webhook. O contrato de criação consultado não documenta `code`/`metadata` no topo de entrada como referência arbitrária do integrador, nem um header `Idempotency-Key`. Por isso a aplicação salva o order ID retornado e mantém reserva durável/resultado desconhecido antes de considerar outra criação. O worker correlaciona por Account/order; a aplicação não faz associação por valor, nome do cliente ou descrição isoladamente.

A documentação Connect declara que o Sandbox Pagar.me não se reflete no POS e que o roteiro ponta a ponta é em produção. O modo listado permite múltiplos pagamentos e alteração do valor pelo operador, inclusive acima do pedido; o modo direto fixa o valor total. A primeira versão de envio FechaConta exige um pagamento integral do saldo por pedido externo; divergências permanecem em auditoria, sem baixa incorreta. Não anunciar suporte a divisão multi-charge nesta revisão.

Os valores continuam representados internamente em centavos, mantendo o contrato já usado por payment_attempts e pelo normalizador de webhook. A confirmação operacional da unidade/valor exibido na máquina faz parte do roteiro de homologação; não foi executada uma transação real nesta implementação.

O recebimento autenticado manual foi validado separadamente em 12/12/2026 com IDs exclusivamente fictícios, deduplicação e quarentena por tentativa ausente. O equipamento apresentado pelo usuário já mostra listagem de comandas. Isso permite preparar o fluxo, mas não substitui a confirmação de Account/terminal, entrega Stone, pagamento, estorno e fiscal na homologação.
