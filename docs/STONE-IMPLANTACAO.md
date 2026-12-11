# Pagamento Stone — implantação no FechaConta PDV

O FechaConta recebeu a opção **Pagamento Stone** em Configurações → Operação e o webhook público `POST https://fechaconta.app/api/webhooks/stone`. O provedor é `STONE_CONNECT`. A opção começa desativada e não altera os pagamentos manuais, InfinitePay/InfiniteTap, cadastros ou históricos.

**Autenticação preparada para homologação:** o Dashboard Pagar.me permite configurar usuário e senha exclusivos do webhook. `verifyStoneWebhook` valida HTTP Basic Auth usando `STONE_WEBHOOK_USERNAME` e `STONE_WEBHOOK_PASSWORD`, com comparação em tempo constante. As fontes públicas confirmam a opção de autenticação, mas não especificam o transporte dessas credenciais; confirmar o formato em homologação ou pelo suporte Stone antes de operar. Sem as duas variáveis, a validação retorna `unconfigured`; credenciais ausentes, erradas ou malformadas retornam `invalid`. Ambos permanecem em quarentena, sem pagamento, baixa, NFC-e ou fechamento externo. A Secret Key sozinha não libera esses efeitos.

## Contratos oficiais e segurança

O JSON oficial usa `charge.paid` e `charge.refunded`; o receptor também aceita `Charge.Paid`/`Charge.Refunded`. O fechamento usa `PATCH https://api.pagar.me/core/v5/orders/{order_id}/closed`, corpo `{"status":"paid"}`, Basic Auth com a Secret Key da Account e senha vazia. Nenhum segredo entra no navegador, Git ou logs.

As fontes e exemplos oficiais estão em [STONE-CONTRATO-OFICIAL.md](./STONE-CONTRATO-OFICIAL.md). A documentação não confirmou assinatura, política de reenvio, idempotência do PATCH ou unidade formal dos valores inteiros. O código normalizado utiliza centavos, de acordo com `payment_attempts.amount_cents`; confirmar essa unidade com a Stone antes de operar.

O corpo bruto é preservado em tabela restrita ao `service_role`, com hash SHA-256. Não há endpoint público ou administrativo que devolva esse corpo. Headers de autenticação e Secret Keys não são gravados no inbox. Os logs da aplicação não imprimem corpo, PAN, CVV ou mensagens brutas do provedor. Controle o acesso service-role, backup e retenção dessa auditoria; nenhum expurgo automático foi introduzido.

Basic Auth autentica a requisição por credenciais sobre HTTPS; não é assinatura do corpo nem HMAC. O receptor aceita somente um header `Authorization`, rejeita arrays/duplicidades, limita seu tamanho e valida Base64 canônico. As credenciais não são aparadas nem usadas como Secret Key da API. Para um POST não autenticado, a identidade de auditoria é `unverified:<sha256>`; o identificador original continua no corpo e no evento normalizado restrito. Isso evita que uma requisição forjada reserve o ID de um evento legítimo. Não promove auditorias antigas nem reprocessa quarentena automaticamente.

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
| `STONE_WEBHOOK_USERNAME` | Mesmo usuário configurado em “Usuário do Webhook” no Dashboard Pagar.me; somente no servidor. |
| `STONE_WEBHOOK_PASSWORD` | Mesma senha exclusiva configurada em “Senha do Webhook”; nunca senha de login, SK ou variável `VITE_*`. |
| `STONE_ACCOUNT_KEYS_JSON` | Alternativa multi-account: mapa Account → Secret Key, somente no ambiente do servidor. |
| `STONE_ACCOUNT_TENANTS_JSON` | Alternativa multi-account: mapa Account → tenant. |
| `PDV_TEST_RESET_ON_DEPLOY=false` | Deve continuar desabilitado. |

Esses nomes de variáveis são configuração do FechaConta, não nomes prescritos pela Stone. A implementação aceita `Authorization: Basic base64(usuario:senha)` e não inventa assinatura/HMAC. Recomendação: senha exclusiva aleatória com pelo menos 24 caracteres ASCII, guardada em gerenciador de senhas. Não incluir credenciais na URL. Configuração fiscal e certificado A1 permanecem nas configurações fiscais existentes. O envio de e-mail fiscal continua adiado.

### Configuração pelo usuário após o PR/merge

1. Manter o webhook cadastrado como **Inativo** no Dashboard Pagar.me e o Stone Connect **desligado** no PDV.
2. No serviço backend do FechaConta, em Easypanel → Ambiente, acrescentar `STONE_WEBHOOK_USERNAME` e `STONE_WEBHOOK_PASSWORD` com os mesmos valores cadastrados na Stone. Salvar e aplicar pelo fluxo normal do Easypanel, preservando todas as outras variáveis. Não compartilhar os valores no chat ou em prints.
3. Confirmar os vínculos `STONE_ACCOUNT_ID`/`STONE_TENANT_ID` e a `STONE_SECRET_KEY` correspondente ao ambiente correto, ou os mapas equivalentes. Não misturar Account/chave de teste com produção. Essas variáveis têm finalidades distintas da senha do webhook.
4. Em homologação acordada com a Stone, habilitar o webhook da **Loja de teste** para observar uma entrega autenticada, mantendo o botão Stone Connect desligado no PDV. Confirmar que o servidor registra verificação `verified`; não expor headers ou credenciais para essa inspeção. Se não houver entrega Basic válida, manter a quarentena e obter o contrato com o suporte.
5. Só depois de confirmar o transporte, habilitar o PDV em homologação e testar uma cobrança previamente vinculada por `/api/payments/stone/attempts`. Conferir Paid, Refunded, duplicação, valor, tenant, fiscal e fechamento. A rota de registro não cria uma cobrança nem envia pedido para a maquininha; geração de pedido/POS é responsabilidade do fluxo Stone integrador existente e precisa ser validada separadamente.
6. Ativar produção apenas depois da homologação, com as credenciais da Account de produção. Nenhum desses passos foi executado automaticamente nesta revisão.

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

Exemplos fictícios em [stone-charge-paid.json](./examples/stone-charge-paid.json) e [stone-charge-refunded.json](./examples/stone-charge-refunded.json). Não enviar esses exemplos ao ambiente real para simular recebimento de clientes. Os testes HTTP desta revisão usam o verificador Basic real e credenciais fictícias; os testes de efeitos e persistência usam exclusivamente mocks/dados descartáveis.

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

### Revisão de autenticação — 11/12/2026

[PR #662](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/pull/662), commit funcional `17ce852`, base `afcfd4a` (PR #661 mesclado), branch `fix/stone-webhook-auth-20261211`. Não exige nova migração nem alteração de vendas/fiscal. Os testes cobrem Basic Auth válido, errado, ausente, malformado, duplicado, limites, UTF-8, senha com dois-pontos e leitura de ambiente. HTTP cobre Paid/Refunded com o verificador real, deduplicação e quarentena sem efeitos mock; o teste de inbox cobre POST inválido seguido do evento válido com o mesmo ID. Build aprovado; TypeScript: 32 diagnósticos legados, zero novos, saída 2 (lint não limpo). Resultado do PR registrado na entrega final. Não houve transação, emissão fiscal ou configuração real de credenciais.

## Arquivos alterados

`server.ts`; `src/types.ts`; `src/components/Dashboard.tsx`; `src/components/FirebaseProvider.tsx`; `src/server/stone-{routes,core,store,order,api,config}.ts`; `supabase/migrations/20261211_stone_connect_webhook.sql`; `server-tests/test-stone-{core,http,order,api}.cjs`; documentação focal `docs/PRD-TECNICO-FECHACONTA.md`, `docs/MAPA-MODULOS.json`, este guia, contrato oficial e os dois payloads de exemplo.

Esta revisão altera apenas `src/server/stone-{api,core,routes}.ts`, `server-tests/test-stone-{api,http,core}.cjs` e os documentos técnicos; mantém os demais arquivos da entrega inicial.
