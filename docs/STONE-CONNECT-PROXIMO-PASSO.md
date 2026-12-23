# Próximo passo — ativação operacional do Stone Connect

Este roteiro conclui a preparação técnica sem expor Secret Key, senha de webhook ou qualquer credencial no chat, no Git, no frontend ou nos logs.

## 1. Aplicar as migrations no Supabase

No Supabase, abra **SQL Editor → New query** e execute primeiro o conteúdo completo de:

```text
supabase/migrations/20261211_stone_connect_webhook.sql
```

Depois execute o conteúdo completo de:

```text
supabase/migrations/20261212_stone_pos_orders.sql
```

A ordem é obrigatória porque a segunda migration usa tabelas, funções e colunas criadas ou adaptadas pela primeira.

Ao final, valide no SQL Editor:

```sql
select to_regclass('public.payment_integrations') as payment_integrations,
       to_regclass('public.payment_attempts') as payment_attempts,
       to_regclass('public.stone_webhook_inbox') as stone_webhook_inbox,
       to_regclass('public.stone_payment_effects') as stone_payment_effects,
       to_regclass('public.stone_fiscal_effects') as stone_fiscal_effects,
       to_regclass('public.stone_pos_requests') as stone_pos_requests;
```

O resultado esperado é uma linha com os seis nomes, sem valores `null`.

Também valide que as funções existem:

```sql
select routine_name
from information_schema.routines
where routine_schema = 'public'
  and routine_name in (
    'stone_register_attempt',
    'stone_ingest_webhook',
    'stone_claim_webhook',
    'stone_find_attempt',
    'stone_claim_effect',
    'stone_finish_effect',
    'stone_finish_webhook',
    'stone_pos_reserve',
    'stone_pos_get_latest',
    'stone_pos_get_by_request_id',
    'stone_pos_finish'
  )
order by routine_name;
```

Não execute testes de reserva ou pagamento com dados reais nesta etapa.

## 2. Configurar o backend no EasyPanel

No serviço backend que atende `https://fechaconta.app`, abra **Environment** e mantenha as variáveis Supabase já existentes. Confirme ou adicione somente as variáveis abaixo:

```env
SUPABASE_URL=https://<seu-projeto>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<service-role-do-servidor>
STONE_ACCOUNT_ID=<account-stone-da-loja>
STONE_TENANT_ID=<tenant-id-da-loja>
STONE_SECRET_KEY=<secret-key-de-producao>
STONE_SERVICE_REFERER_NAME=<identificador-fornecido-pelo-partner-hub>
STONE_WEBHOOK_USERNAME=<usuario-exclusivo-do-webhook>
STONE_WEBHOOK_PASSWORD=<senha-exclusiva-do-webhook>
STONE_SDK_TERMINAL_ENABLED=false
```

Para várias lojas, usar o formato de mapa no servidor:

```env
STONE_ACCOUNT_KEYS_JSON={"account_1":"sk_...","account_2":"sk_..."}
STONE_ACCOUNT_TENANTS_JSON={"account_1":"tenant_1","account_2":"tenant_2"}
```

Não use `STONE_ACCOUNT_KEYS_JSON` ao mesmo tempo que uma configuração equivalente ambígua em produção. Nunca colocar essas variáveis em `VITE_*`, no frontend, no APK ou em commits.

`STONE_SDK_TERMINAL_ENABLED=false` mantém o pagamento SDK/Deeplink suspenso. Não alterar para `true` durante esta migração.

## 3. Configurar o webhook na Stone

Cadastrar exatamente:

```text
https://fechaconta.app/api/webhooks/stone
```

Eventos mínimos:

```text
charge.paid
charge.refunded
```

Se o painel Stone oferecer autenticação HTTP Basic para webhook, cadastrar o mesmo usuário e senha usados em `STONE_WEBHOOK_USERNAME` e `STONE_WEBHOOK_PASSWORD`. Não reutilizar a Secret Key.

## 4. Reiniciar e verificar o backend

Depois de salvar as variáveis, fazer o deploy/rebuild normal no EasyPanel. O backend precisa inicializar com Supabase; a integração Connect falha fechada quando executada apenas no modo `DATABASE_URL`.

Verificar externamente:

```bash
curl -i -X POST https://fechaconta.app/api/webhooks/stone \
  -H 'Content-Type: application/json' \
  --data '{"teste":true}'
```

Um payload de teste inválido deve ser auditado/quarentenado e não pode gerar pagamento, baixa ou NFC-e. Não usar uma cobrança real para este teste.

## 5. Configurar o estabelecimento no Dashboard

No FechaConta:

1. Abrir **Configurações → Operação → Pagamento Stone**.
2. Ativar **Stone Connect**.
3. Informar o serial textual do terminal, sem CCID.
4. Selecionar o modo `Listado` inicialmente.
5. Salvar.

O modo `Listado` é o padrão recomendado para a primeira homologação, pois a seleção da cobrança ocorre na tela da maquininha.

## 6. Homologação controlada

Antes de usar com cliente real, confirmar com a Stone:

- Account e terminal vinculados;
- ambiente de homologação aprovado;
- formato de autenticação do webhook;
- `ServiceRefererName` correto;
- procedimento para estornar cobranças de teste.

Não usar `sk_test_` para enviar pedido a POS físico. O backend bloqueia essa chave para evitar falso sucesso.

## 7. Critérios de aprovação

A integração só deve ser considerada pronta quando todos estes pontos forem confirmados:

- pedido Connect criado uma única vez;
- terminal recebe o pedido;
- `charge.paid` localiza a tentativa correta;
- pagamento, baixa e NFC-e não duplicam em webhook repetido;
- `charge.refunded` registra o estorno;
- fechamento do pedido Stone ocorre após o pagamento;
- falha fiscal não duplica emissão nem impede a reconciliação;
- resultado ambíguo não dispara novo POST automático;
- Secret Key e senha do webhook não aparecem no frontend, Git ou logs.

## 8. Cancelar uma cobrança direta pendente

Antes de usar o botão no ambiente publicado, execute também a migration:

```text
supabase/migrations/20261222_stone_pos_cancel.sql
```

Ela adiciona o estado `CANCELED` e a RPC protegida `stone_pos_cancel`. A execução
deve ocorrer no Supabase pelo **SQL Editor**, depois das migrations de webhook e
de pedidos POS.

No painel de pagamento, o botão **Cancelar cobrança** aparece apenas quando há
uma tentativa pendente com Order Stone criada. Ao confirmar, o backend chama
`PATCH /orders/{order_id}/closed` com `{ "status": "canceled" }` e somente grava
`CANCELED` depois da confirmação da Stone.

O cancelamento não baixa a comanda, não emite NFC-e e não estorna uma cobrança já
capturada. Para uma cobrança `PAID`, o estorno deve ser feito pelo POS ou pelo
Portal Stone. Em caso de timeout ou resultado ambíguo, não iniciar uma nova
cobrança: consultar o status da tentativa no painel.

### 8.1. Limpeza de Orders antigas

Nas configurações **Operação → Pagamento Stone**, o botão **Listar operações**
consulta as Orders POS do estabelecimento e mostra separadamente as pendentes,
pagas/estornadas e canceladas. A consulta é limitada ao tenant autenticado e
não retorna Secret Key, fingerprint ou outros dados internos.

Para remover uma cobrança pendente da fila de pagamento, use **Cancelar
cobrança** na operação correspondente. O backend chama o cancelamento oficial da
Stone e só grava `CANCELED` após a confirmação. Operações `PAID` ou `REFUNDED`
não podem ser canceladas por esse botão; continuam disponíveis apenas como
histórico e eventual estorno deve seguir o POS/Portal Stone.

Aplicar também a migration:

```text
supabase/migrations/20261223_stone_pos_operations_list.sql
```

## 9. Configuração de novos estabelecimentos

A integração técnica Connect Stone é compartilhada pela aplicação. Não é
necessário repetir o desenvolvimento, criar outro endpoint, instalar outro APK
ou fazer um novo deploy para cada estabelecimento.

Para cada novo estabelecimento, entretanto, deve ser feita uma configuração
isolada:

- criar ou identificar o `tenant` do estabelecimento;
- vincular a Account Stone correspondente;
- cadastrar a Secret Key somente no backend/EasyPanel;
- cadastrar os terminais e seus seriais;
- associar cada usuário ou perfil ao terminal correto, como salão, delivery ou caixa;
- escolher o modo `Listado` ou `Direto`;
- conferir as permissões dos operadores;
- configurar a Account no painel Stone quando esse cadastro for exigido.

O webhook continua usando o endpoint central:

```text
https://fechaconta.app/api/webhooks/stone
```

O backend identifica a loja pela Account Stone, pelo tenant, pelo pedido e pelas
referências externas. Assim, uma cobrança de um estabelecimento não pode ser
misturada com outra. Para múltiplas lojas, usar o mapeamento seguro de Accounts
e tenants no servidor, nunca no frontend, APK, Git ou logs.

Depois da configuração, o fluxo de cada venda permanece o mesmo: o backend
envia o pedido para o terminal associado ao operador, a maquininha exibe a
listagem, o cliente paga e o webhook confirma o resultado para a baixa e a
emissão fiscal idempotentes.

## 10. Opções de cancelamento e estorno

O painel separa as situações para evitar uma operação financeira incorreta:

- **Cancelar cobrança:** disponível enquanto a Order Stone está pendente e ainda
  não houve pagamento. Cancela a cobrança na Stone e grava `CANCELED`.
- **Como estornar:** disponível depois de `PAID`. Exibe as orientações para
  realizar o estorno no terminal Stone ou no Portal Stone. Não chama uma API de
  estorno automaticamente.
- **Atualizar status:** disponível para pagamentos `PAID` ou `REFUNDED`, permitindo
  conferir a atualização enquanto o webhook `charge.refunded` é processado.

## 11. Pedido pago e revisão fiscal manual

Quando o webhook `charge.paid` confirma que a tentativa ficou totalmente paga,
o worker executa primeiro o efeito idempotente `close_order`. Esse efeito chama a
API Stone:

```http
PATCH /core/v5/orders/{order_id}/closed
Content-Type: application/json

{"status":"paid"}
```

Após a confirmação integral, a Order local é marcada como `finalizada` e recebe
`payment_status = PAID`, `payment_provider = STONE_CONNECT`,
`payment_finalized = true` e `fiscal_decision = PENDING_REVIEW`. O dashboard
identifica o contexto como Mesa, Comanda ou Delivery e exibe **Pago e
finalizado**.

O worker não emite NFC-e/NF-e automaticamente. Ao abrir o pedido pago no
dashboard, o operador pode escolher **Emitir nota fiscal** ou **Não emitir**.
Essa escolha é persistida como `ISSUED` ou `NOT_ISSUED` e pode ser revisada sem
reprocessar o pagamento.

Antes do deploy, aplicar no Supabase:

```text
supabase/migrations/20261223_stone_paid_order_review.sql
```

O fechamento impede um novo pagamento na Order, mas o POS Stone pode continuar
exibindo a venda já paga como histórico na tela de seleção. A API de fechamento
não garante que o item desapareça visualmente de imediato do terminal; o critério
de segurança é a Order deixar de aceitar nova cobrança e o backend registrar
`PAID`.

Um pagamento aprovado nunca deve usar o botão **Cancelar cobrança**. Quando o
estorno for realizado no POS ou Portal, o webhook `charge.refunded` atualizará a
tentativa para `REFUNDED` de forma idempotente. O tratamento fiscal permanece
fora deste fluxo e será definido em etapa posterior.
