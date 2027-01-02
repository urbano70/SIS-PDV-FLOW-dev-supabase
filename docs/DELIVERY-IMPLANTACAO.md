# Delivery por estabelecimento — contrato e implantação

## Comportamento

No ADM em modo dev, abra **Estabelecimentos**, selecione a empresa e use **Permissões da conta → Módulo Delivery**. A mudança só é exibida como salva após confirmação do servidor. Ausência de configuração significa módulo desabilitado; não existe ativação automática por plano ou pelo proprietário.

No portal da empresa autorizada, o botão **Acessar Modo Delivery** aparece abaixo de **Abrir seu PDV**. Abre outra aba no gestor da própria empresa. A permissão é reconsultada ao voltar à tela e a cada 30 segundos; no clique, o servidor valida novamente. Bloqueio de pop-up ou falha de API gera orientação, sem redirecionamento de conta diferente.

Na primeira entrada, o Delivery dá boas-vindas e orienta revisar cardápio, configurações de entrega/taxas e entregadores. **Começar configurações** confirma a orientação no banco por estabelecimento. Não significa que cadastros/configurações foram concluídos. Apenas abrir a página não marca a mensagem como vista.

## Fronteiras de autenticação

| Backend | Rota | Autorização / resposta |
|---|---|---|
| PDV | `GET /api/dev/tenants/:id/modules` | Token dev, tenant existente; `{ok:true,permissions:{delivery:boolean}}` |
| PDV | `PUT /api/dev/tenants/:id/modules` | Token dev; aceita somente `{delivery:boolean}` |
| PDV | `GET /api/delivery/module` | Supabase Auth `getUser`, tenant derivado do owner |
| PDV | `POST /api/delivery/launch` | Owner + permissão atual; `{ok:true,url}` |
| Delivery | `POST /api/delivery/access`, `action:exchange` | Ticket no corpo, uso único; sessão própria e tenant |
| Delivery | `GET /api/delivery/access` | Sessão válida + módulo/versão; contexto e `welcomePending` |
| Delivery | `POST /api/delivery/access`, `action:welcome` | Sessão válida; confirmação persistente/idempotente |
| Delivery | `POST /api/delivery/access`, `action:logout` | Revoga somente a sessão atual |

O ticket opaco chega em `/gestor#access=...`, dura **90 segundos** e é removido do fragmento antes da troca. Nunca enviar JWT Supabase, segredo ou credenciais na URL. A troca atualiza atomicamente o próprio registro do ticket para uma sessão com token diferente e validade de **8 horas**. Repetição, concorrência, expiração e versão revogada não autorizam. Tokens são armazenados no backend apenas por SHA-256. A sessão do gestor fica em `sessionStorage`, por aba, e só é enviada a APIs administrativas da mesma origem.

Todas as operações administrativas do Delivery verificam sessão, permissão e versão, e derivam o tenant do contexto autenticado. Identificadores/slug conflitantes são rejeitados. Falha de banco/autenticação não abre demonstração nem seleciona a primeira empresa. O cardápio público, checkout, consultas com prova QR e autenticação dos entregadores continuam separados.

## Persistência e compatibilidade

Usa a tabela privada existente `public.config`, chave composta `(tenant_id,id)`, RLS/service role. Os dois repositórios devem apontar ao mesmo projeto Supabase. Somente metadados do schema foram consultados; nenhum registro de cliente foi usado em teste.

- `fc:module-permissions`: `{version:1,delivery,access_version,updated_at,updated_by:'dev'}`. Somente o backend dev grava. Alterar a flag gera nova versão e invalida acessos anteriores; não altera boas-vindas.
- `fc:delivery-onboarding`: `{welcome_seen_at}` por tenant.
- `fc:delivery-access:<sha256>`: ticket ou sessão, com `kind,user_id,access_version,created_at,expires_at`.

Os namespaces não são carregados no estado operacional do PDV e não alteram `:app`, `:pizzaria`, pedidos, pagamentos, cardápio ou relatórios. Não há migração, reset, seed nem nova chave obrigatória. Registros de acesso expirados ficam privados e não são autorizáveis; uma política futura de retenção é separada desta entrega.

## Ambientes e publicação

PDV continua no Easypanel; Delivery continua na Vercel. Use o fluxo autorizado de PR e merge, Delivery protegido primeiro e PDV depois. Não reiniciar/deployar manualmente, nem ativar permissões reais para teste. `PDV_TEST_RESET_ON_DEPLOY` permanece desabilitado; e-mail fiscal permanece adiado.

No PDV, `DELIVERY_APP_URL` é opcional e server-side. O padrão é `https://fechaconta-delivery.vercel.app`; só aceita HTTPS sem usuário/senha, query ou fragmento e caminho `/` ou `/gestor`. Se alterar o domínio, atualizar também a allowlist explícita do cliente; não confiar em uma URL arbitrária devolvida pela API.

Na Vercel, manter `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` somente no servidor. Não criar segredo de SSO adicional. `DEFAULT_TENANT_ID` não concede autorização administrativa. O acesso anterior sem sessão é intencionalmente bloqueado: o gestor deve ser aberto pelo portal da empresa autorizada. Consulte o PRD do Delivery sobre a compatibilidade explícita do token legado.

## Validação e limites

Testes devem usar fixtures locais de duas empresas: permissão ausente/desativada, owner sem poder de conceder, tenant forjado, ticket inválido/expirado/repetido/concorrente, revogação, falha de banco, boas-vindas persistentes e nova aba. Executar testes, check TypeScript e build nos dois projetos. No PDV, comparar com baseline: ausência de regressão nova não significa lint limpo.

A confirmação do merge não confirma publicação automática nem sessão real. Após o deploy automático, o responsável pode habilitar a empresa no ADM dev e verificar a nova aba e as boas-vindas. Nenhuma permissão real foi ativada durante a implementação.
