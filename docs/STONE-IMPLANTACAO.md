# Pagamento Stone — implantação no FechaConta PDV

O FechaConta recebeu a opção **Pagamento Stone** em Configurações → Operação e o webhook público `POST https://fechaconta.app/api/webhooks/stone`. O provedor é `STONE_CONNECT`. A opção começa desativada e não altera os pagamentos manuais, InfinitePay/InfiniteTap, cadastros ou históricos.

**Pendência para operação real:** a documentação pública Stone Connect consultada não define autenticação/assinatura dos webhooks. O verificador foi preparado, mas retorna `unconfigured`. Eventos são auditados em quarentena, sem pagamento, baixa, NFC-e ou fechamento externo. Configurar a Secret Key sozinha não libera esses efeitos. É necessário obter o mecanismo oficial com a Stone e implementar esse contrato no verificador antes da homologação.

## Contratos oficiais e segurança

O JSON oficial usa `charge.paid` e `charge.refunded`; o receptor também aceita `Charge.Paid`/`Charge.Refunded`. O fechamento usa `PATCH https://api.pagar.me/core/v5/orders/{order_id}/closed`, corpo `{"status":"paid"}`, Basic Auth com a Secret Key da Account e senha vazia. Nenhum segredo entra no navegador, Git ou logs.

As fontes e exemplos oficiais estão em [STONE-CONTRATO-OFICIAL.md](./STONE-CONTRATO-OFICIAL.md). A documentação não confirmou assinatura, política de reenvio, idempotência do PATCH ou unidade formal dos valores inteiros. O código normalizado utiliza centavos, de acordo com `payment_attempts.amount_cents`; confirmar essa unidade com a Stone antes de operar.

O corpo bruto é preservado em tabela restrita ao `service_role`, com hash SHA-256. Não há endpoint público ou administrativo que devolva esse corpo. Headers de autenticação e Secret Keys não são gravados no inbox. Os logs da aplicação não imprimem corpo, PAN, CVV ou mensagens brutas do provedor. Controle o acesso service-role, backup e retenção dessa auditoria; nenhum expurgo automático foi introduzido.

## Fluxo e idempotência

1. O criador autenticado do pedido Stone registra suas referências em `POST /api/payments/stone/attempts`. A rota usa o usuário confirmado pelo Supabase Auth como tenant, exige vínculo Account/tenant configurado no servidor e calcula o saldo da venda. Ela não cria ou captura uma cobrança.
2. O webhook é registrado antes de `express.json`, aceita corpo de até 256 KiB e grava o inbox antes de responder. Payload inválido é auditado e recebe HTTP 400; banco indisponível recebe 503, sem falso ACK. Corpo excessivo recebe 413; compressão não suportada recebe 415.
3. O ID externo deduplica o evento. Conteúdo divergente para o mesmo ID é conflito, sem substituir o original. Duplicação de recebimento e duplicação de efeito são tratadas separadamente.
4. Somente eventos verificados podem ser reivindicados pelo worker. A correlação usa Account e cobrança/pedido/referência previamente vinculados ao `STONE_CONNECT`. Tenant enviado no webhook não é autorização.
5. Paid registra pagamento e metadados. Quando quita o saldo exato, finaliza a venda e libera apenas suas mesas/comandas. O commit crítico precede a atualização em memória e os broadcasts. Itens, descontos e históricos são preservados.
6. Fiscal e fechamento externo são efeitos duráveis únicos. A NFC-e reutiliza o serviço fiscal atual, sem token administrativo inventado. A rota fiscal manual continua autenticada. A reserva ativa por tenant/pedido/modelo 65 impede duas emissões concorrentes. Falha fiscal não deve impedir o fechamento do pedido Stone após pagamento confirmado.
7. Refunded registra estado, data, referência e valor do estorno. Não apaga pagamentos, reabre mesas, devolve estoque ou cancela NFC-e automaticamente. Essas ações continuam separadas.
8. O worker verifica trabalho a cada cinco segundos, usa lease de até 900 segundos e drena no encerramento. Reinício recupera o inbox; resultado fiscal/fechamento ambíguo fica para reconciliação, sem repetição cega.

A integração Stone desta entrega exige o backend Supabase. No modo `DATABASE_URL`, a rota falha fechada com 503; vendas PostgreSQL existentes permanecem inalteradas. Mantenha a topologia single-writer já usada pelo PDV; esta entrega não transforma seu estado operacional em um cluster multi-instância.

## Migração e tabelas

Aplicar `supabase/migrations/20261211_stone_connect_webhook.sql` antes de publicar o código. O SQL é aditivo e transacional. Cria as tabelas de pagamento se ainda estiverem ausentes, acrescenta referências externas e datas, cria inbox/efeitos/RPCs, ativa RLS e restringe RPCs ao `service_role`. Não usa reset, seed, DELETE ou limpeza de lançamentos.

Estruturas: `payment_attempts`, `payment_integrations`, `stone_webhook_inbox`, `stone_payment_effects`, `stone_fiscal_effects` e o índice de reserva ativa de `fiscal_notes`. O inbox contém identificador/tipo externo, corpo bruto/hash, recebimento, processamento, status, erro, contagem de recebimentos/conflitos e lease. Os efeitos fiscais usam chave tenant/pedido; pagamentos e estornos usam tentativas e identidades duráveis.

Se houver referências Stone ambíguas ou NFC-e ativa duplicada no legado, o SQL aborta em vez de apagar ou inventar procedência. A validação descartável aplicou a migração duas vezes e confirmou preservação de registros InfiniteTap/fiscais e acesso restrito das RPCs.

## Variáveis de ambiente

| Nome | Uso |
|---|---|
| `SUPABASE_URL` | Já existente; projeto usado pelo backend. |
| `SUPABASE_SERVICE_ROLE_KEY` | Já existente; banco/RPCs server-side. Nunca chave pública/frontend. |
| `STONE_ACCOUNT_ID` | Account para configuração de uma única loja. |
| `STONE_TENANT_ID` | Tenant autorizado para essa Account. |
| `STONE_SECRET_KEY` | Secret Key dessa Account, somente no servidor. Usada para fechamento/consulta; não autentica webhook. |
| `STONE_ACCOUNT_KEYS_JSON` | Alternativa multi-account: mapa Account → Secret Key, somente no ambiente do servidor. |
| `STONE_ACCOUNT_TENANTS_JSON` | Alternativa multi-account: mapa Account → tenant. |
| `PDV_TEST_RESET_ON_DEPLOY=false` | Deve continuar desabilitado. |

Não foi inventado nome de segredo, header ou algoritmo de webhook. Adicionar as variáveis específicas de assinatura somente depois que a Stone fornecer o contrato oficial. Configuração fiscal e certificado A1 permanecem nas configurações fiscais existentes. O envio de e-mail fiscal continua adiado.

## Comandos e ordem de implantação

```bash
# Aplicação pelo Supabase conectado ou, em uma máquina autorizada com CLI:
supabase db push --linked

npm ci
npm run build
node server-tests/test-stone-core.cjs
node server-tests/test-stone-order.cjs
node server-tests/test-stone-api.cjs
node server-tests/test-stone-http.cjs
node server-tests/test-order-command.cjs
npx tsc --noEmit --pretty false
```

O comando genérico `supabase db push` aplica migrações pendentes do repositório, não apenas Stone. Nesta entrega usar aplicação focal do arquivo pelo Supabase conectado; revisar o histórico antes de usar o comando CLI em outro ambiente. O serviço atual é publicado pelo merge na main e pelo deploy automático do Easypanel. Não é necessário limpar dados nem reiniciar manualmente para testar a rota.

Rollback de aplicação: reverter o commit de código e publicar a versão anterior. Preservar tabelas/eventos/notas/índices; não remover auditoria nem emitir outra nota para recuperar uma falha.

## Payloads e testes locais

Exemplos fictícios em [stone-charge-paid.json](./examples/stone-charge-paid.json) e [stone-charge-refunded.json](./examples/stone-charge-refunded.json). Não enviar esses exemplos ao ambiente real para simular recebimento de clientes. A assinatura preparada permanece em quarentena; os testes de processamento usam exclusivamente verificador injetado e dados descartáveis.

```bash
# Somente servidor local de teste:
curl -i -X POST http://127.0.0.1:3001/api/webhooks/stone \
  -H 'Content-Type: application/json' \
  --data-binary @docs/examples/stone-charge-paid.json

# Verificação externa sem evento financeiro:
curl -i -X POST https://fechaconta.app/api/webhooks/stone \
  -H 'Content-Type: application/json' \
  --data-binary '{"id":"connectivity-probe","type":"integration.probe","data":{}}'
```

O segundo comando deve receber HTTP 400 com `STONE_PAYLOAD_INVALID`, após auditoria. Isso comprova o endpoint publicado, mas não é homologação de pagamento. Um evento com schema válido e autenticação pendente recebe HTTP 200 com `quarantined:true`. O header `X-FechaConta-Stone-Webhook: 1` identifica esta implementação.

## Resultados da entrega

- HTTP local: oito verificações aprovadas, incluindo corpo bruto, duplicado, inválido, falha durável, limite e autorização fiscal preservada.
- Pedido/cliente Stone: testes locais aprovados, sem chamada real ao provedor.
- Persistência crítica existente: `test-order-command` aprovado.
- Migração descartável: aplicação repetida, preservação, RLS, RPCs e reserva fiscal única aprovadas.
- TypeScript: baseline com 32 diagnósticos; comparação inicial com zero diagnósticos novos. O lint completo continua com falhas legadas.
- Núcleo: parsing, autenticação pendente, deduplicação/conflito, tenant, pagamento/estorno, reinício e erro fiscal aprovados.
- Integração SQL descartável: Paid, duplicado semântico, Refunded, estorno antes do pagamento, Paid tardio, falha fiscal com fechamento independente e metadados aprovados. O teste encontrou e corrigiu a primeira reserva de fechamento antes da aplicação real.
- Regressão fiscal: testes de data de autorização, fronteiras XML e exportação XML aprovados.
- Build final: `npm run build` aprovado, código de saída 0. TypeScript final: 32 diagnósticos legados, zero novos; código de saída 2.
- Migração focal aplicada com sucesso no Supabase `plataforma_fechaconta`; RLS das cinco tabelas e coluna `processed_at` confirmados por metadados. Não houve teste financeiro ou fiscal real.
- PR/merge e POST externo: registrar na entrega após a publicação automática do Easypanel.

## Arquivos alterados

`server.ts`; `src/types.ts`; `src/components/Dashboard.tsx`; `src/components/FirebaseProvider.tsx`; `src/server/stone-{routes,core,store,order,api,config}.ts`; `supabase/migrations/20261211_stone_connect_webhook.sql`; `server-tests/test-stone-{core,http,order,api}.cjs`; documentação focal `docs/PRD-TECNICO-FECHACONTA.md`, `docs/MAPA-MODULOS.json`, este guia, contrato oficial e os dois payloads de exemplo.
