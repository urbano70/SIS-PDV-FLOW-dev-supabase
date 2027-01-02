# PRD técnico AS-IS + contrato de evolução — FechaConta PDV

## 0. Identificação, evidência e limites

- **Produto:** FechaConta PDV.
- **Repositório de referência:** `urbano70/SIS-PDV-FLOW-dev-supabase`.
- **Snapshot:** `/home/ubuntu/fechaconta-prd-20261202/repo`.
- **Commit de código verificado:** `9d394026eb9e7b4d4638cf9b1df2fb4d50440ebe`.
- **Coleta:** 02/12/2026.
- **Escopo:** documentação técnica somente leitura, consolidada dos relatórios de domínio e do inventário mecanizado. O código do snapshot prevalece sobre READMEs, `PRD.md`, `TODO.md`, `plan.md`, runbooks antigos e memória.
- **Rastreabilidade Git:** a tarefa principal executou `git fetch origin main`, resolveu o SHA de `origin/main` e extraiu este snapshot com `git archive`. A cópia de análise não contém `.git` porque é um archive; sua origem no commit acima foi verificada.
- **Não realizado:** build, lint, testes, execução de servidor, browser, migração, acesso ao Supabase/PostgreSQL real, Storage/Auth live, deploy/restart Easypanel, pagamento, emissão/consulta/cancelamento fiscal, envio de e-mail, impressão física, hardware ou chamadas de integrações externas.
- **Proteção de informação:** este documento registra somente nomes de variáveis, rotas, símbolos, tabelas e contratos. Não reproduz valores de segredos, tokens, URLs privadas de conexão, fixtures pessoais ou payloads pessoais.

### 0.1 Legenda obrigatória de estado

- **Implementado no código:** há caminho identificável no snapshot por componente, símbolo, handler, rota, serviço ou migração.
- **Dependente de configuração:** o código existe, mas depende de Auth, Storage, banco, migração/RPC/RLS, variável, certificado, agente, browser, hardware, tenant ou serviço externo não verificado.
- **Legado/inativo:** permanece por compatibilidade, documentação histórica, helper paralelo ou caminho sem consumidor atual demonstrado; não é contrato novo.
- **Inferência:** relação arquitetural deduzida de imports, chamadas e formato; não foi observada em execução.
- **Não verificado em execução:** a presença de código/teste não equivale a teste aprovado nem disponibilidade live.
- **Recomendação:** contrato de evolução sugerido, não comportamento atual.
- **Pendência:** decisão, validação ou configuração necessária antes de uma alteração/publicação.

### 0.2 Restrições de operação que prevalecem

1. Preservar todos os cadastros, pedidos, itens, pagamentos, entregas, notas, auditorias e históricos. Deploy, restart, F5, login, reconexão e atualização não podem ser usados como limpeza.
2. `PDV_TEST_RESET_ON_DEPLOY` deve permanecer desabilitado. O snapshot declara `false` em Docker/arquivos de ambiente versionados, mas o valor live do Easypanel não foi verificado.
3. Seeds, resets, `fix-tables`, `force_release_all_tables` e importações destrutivas são ações administrativas manuais distintas de deploy; não devem ser acopladas ao startup, build ou atualização.
4. Não habilitar envio de e-mail fiscal adiado. A existência de rota Express/Edge Function não prova configuração nem autorização operacional.
5. Não afirmar integração Stone: não foi localizada implementação de Stone no snapshot; ocorrências de `stone-*` são CSS ou não constituem adapter.
6. Deploy habitual é Easypanel após merge, sem presumir configuração live. A documentação não aprova porta, réplica, RLS, Storage, certificados, agente, cron, variáveis ou serviços externos.

## Sumário

- [1. Visão, objetivos e não-objetivos](#1-visão-objetivos-e-não-objetivos)
- [2. Atores e matriz de permissões](#2-atores-e-matriz-de-permissões)
- [3. Arquitetura, runtime e fontes de verdade](#3-arquitetura-runtime-e-fontes-de-verdade)
- [4. Navegação, rotas e pontos de entrada](#4-navegação-rotas-e-pontos-de-entrada)
- [5. Catálogo completo de domínios e subseções](#5-catálogo-completo-de-domínios-e-subseções)
- [6. API, Socket.IO e serviços](#6-api-socketio-e-serviços)
- [7. Entidades, persistência, tenant e migrações](#7-entidades-persistência-tenant-e-migrações)
- [8. Fluxos críticos ponta a ponta](#8-fluxos-críticos-ponta-a-ponta)
- [9. Regras funcionais e não funcionais](#9-regras-funcionais-e-não-funcionais)
- [10. Estados, ACK, commit e recuperação](#10-estados-ack-commit-e-recuperação)
- [11. Configurações e integrações — somente nomes e condicionantes](#11-configurações-e-integrações--somente-nomes-e-condicionantes)
- [12. Riscos e dívida técnica observados](#12-riscos-e-dívida-técnica-observados)
- [13. Protocolo de mudança segura](#13-protocolo-de-mudança-segura)
- [14. Cenários de aceite e regressão](#14-cenários-de-aceite-e-regressão)
- [15. Status de verificação e histórico documental](#15-status-de-verificação-e-histórico-documental)
- [16. Manutenção contínua do PRD](#16-manutenção-contínua-do-prd)
- [17. Fichas técnicas por módulo e função](#17-fichas-técnicas-por-módulo-e-função)

## 1. Visão, objetivos e não-objetivos

### 1.1 Visão AS-IS

O FechaConta é uma SPA React/Vite com superfícies de proprietário/admin, garçom, KDS, cliente de mesa, Parquinho, financeiro e administração dev. O estado operacional é mantido em `TenantState` no servidor Node/Socket.IO, hidratado por Auth + banco, entregue em `init_data` e atualizado por broadcasts `update_*`. O `FirebaseProvider` é um nome histórico: o caminho observado combina Supabase Auth, Socket.IO, cache local tenant-scoped e adaptadores Supabase/PostgreSQL.

O owner é autenticado pelo Supabase Auth; o `user.id` é o `tenantId` canônico no caminho administrativo. Pedidos, mesas, comandas e parte do catálogo têm persistência tenant-scoped; pedido/mesa/comanda críticos usam `order_state_commit` ou transação PostgreSQL. Catálogo, estoque, pizza, caixa, KDS, impressão, fiscal, pagamentos, Parquinho e finanças compartilham contratos de estado e precisam ser alterados coordenadamente.

### 1.2 Objetivos de negócio observáveis

- Abrir o painel do estabelecimento correto e operar mesas/comandas sem mistura de tenant.
- Cadastrar/aprovar garçons e permitir lançamento, entrega e pagamento segundo os papéis reconhecidos pelo servidor.
- Manter cardápio, adicionais, pizza, estoque, caixa, relatórios e auditoria.
- Produzir itens em KDS, confirmar entrega e registrar `deliveryLog`.
- Registrar pagamentos tradicionais e capacidades codificadas para InfinitePay PIX/InfiniteTap sem afirmar integração live.
- Emitir documentos fiscais e consultar/exportar XML quando configuração, certificado, banco e SEFAZ permitirem.
- Operar Parquinho em terminal dedicado, com lançamento idempotente por criança e integração ao pedido normal.
- Permitir impressão via browser, ESC/POS, agente local, TCP, spooler Windows e Bluetooth BLE conforme configuração/hardware.
- Disponibilizar PWA/Android, deep links e atualização manual, sem transformar atualização em limpeza de pedidos.

### 1.3 Não-objetivos desta documentação

Não é proposta de redesign, backlog comercial, aprovação de segurança, homologação fiscal, garantia de confiabilidade live, garantia de integração Stone/Resend/InfinitePay, prescrição de migração automática ou autorização para usar rotinas destrutivas. Recomendações ficam explicitamente separadas do comportamento real.

## 2. Atores e matriz de permissões

A matriz abaixo descreve o que o snapshot mostra. “UI” não significa enforcement: o servidor/DB é a autoridade quando há guard observável.

- **Anônimo/visitante:** acessa Landing/Login e superfícies públicas (`/mesa`, `/chamar`, `/presenca`, downloads públicos do agente). Não recebe `init_data` privado. Parâmetros de URL são entrada, não autorização.
- **Owner/admin do tenant:** Supabase Auth confirmado; `tenantId = user.id`; `authContext.role=admin`, `ready=true`. Usa Dashboard, caixa, catálogo, equipe, KDS, fiscal, backups, dados, impressão e relatórios. Socket passa por `admin_connect`, `isAdminForTenant`, `requireAdmin`; APIs privadas por `requireAdminHttp`/`authorizeAdminRequest`.
- **Garçom aprovado:** `authContext.role=waiter`, `tenantId`, `waiterId`, `credentialsValidated=true`, status `approved`. Recebe projeção de seu próprio waiter e snapshot operacional necessário; pode lançar/entregar e o servidor aceita `pay_items`, mas o fluxo do terminal não aguarda ACK da mesma forma que o Dashboard. Não deve alterar catálogo, preparo KDS, desconto ou configuração.
- **Garçom pending/inactive/rejected:** pode cadastrar/login e receber status; não recebe snapshot operacional mutável nem opera pedidos.
- **Operador Parquinho aprovado:** socket dedicado `app=parquinho`, sessão em memória com token e status persistido `approved`; recebe somente `PlaygroundData` projetado. Não recebe pedido completo, cardápio comum, pagamentos ou poderes administrativos.
- **Cliente de mesa:** socket público `client_connect` e APIs públicas de menu/sessão/comanda; recebe projeção definida pelo caminho público. A prova de sessão não é uniforme no endpoint `order-by-table` observado; não ampliar esse acesso sem contrato explícito.
- **Admin dev:** painel `/admin` separado do owner, login por `ADMIN_DEV_USER`/`ADMIN_DEV_PASS`, token `x-dev-token` em memória e expiração declarada no código. Consulta diretório/telemetria e pode enviar e-mail administrativo; não é prova de entitlement do tenant nem habilita e-mail fiscal.
- **Agente de impressão:** processo local/Windows com `printer_agent_register`, `AGENT_SECRET` quando configurado e pareamento administrativo. Não é tenant por query; precisa pareamento/segredo segundo o código.
- **Processo de build/deploy/suporte:** executa build, migrações, backup ou publicação fora do produto. Não tem autorização neste documento para banco real, seed/reset, emissão, pagamento, e-mail ou deploy.

Guardrails de todos os atores: nunca confiar em `tenantId`, `waiterName`, `removedBy`, `payerName`, preço, operador ou `fromAdmin` enviados pelo browser como prova de autorização; capturar tenant/geração antes de `await`; usar sala `tenant:<id>` apenas após troca de sala autorizada.

## 3. Arquitetura, runtime e fontes de verdade

### 3.1 Frontend e montagem

`src/main.tsx` monta React/StrictMode em `#root` e chama `applyDisplayScale`. `src/App.tsx` define BrowserRouter, sessão owner, lock do PDV, rotas, `AppContent`, `FirebaseProvider`, branding, listeners de pizza/impressora e transição owner/garçom. A entrada operacional é `/app/* → DashboardLockScreen → FirebaseProvider → AppContent → Dashboard/KDS/POS` ([`src/App.tsx:L631-L690`](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/blob/9d394026eb9e7b4d4638cf9b1df2fb4d50440ebe/src/App.tsx#L631-L690)).

### 3.2 Provider, cache e realtime

`FirebaseProvider` mantém `ready`, `syncError`, `canMutate`, coleções operacionais e configurações. O cache admin usa chaves por tenant (`pdv_init_cache_<tenant>`); waiter não deve hidratar-se de cache admin. `init_data` só é aceito quando tenant, época, socket, papel e readiness estão corretos. Updates anteriores ao snapshot ou de outra geração são ignorados. Reconexão preserva visualização mas revoga mutação até novo snapshot.

Eventos principais recebidos pelo provider: `init_data`, `update_orders`, `update_tables`, `update_comandas`, `update_menu`, `update_stock`, `update_stock_log`, `update_waiters`, `update_pizzaria_config`, `update_cash_register`, `update_shift_started_at`, `update_open_cash_register_names`, `update_my_cash_register_name`, `update_printer_config`, `update_establishment_profile`, `update_pizza_flavors`, `update_pizza_crusts`, `update_pizza_sizes`, `relay_print_job`, `waiter_approved`, `waiter_status_changed`, `error_message`, `auth_error` ([`FirebaseProvider.tsx:L718-L775`](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/blob/9d394026eb9e7b4d4638cf9b1df2fb4d50440ebe/src/components/FirebaseProvider.tsx#L718-L775)).

### 3.3 Servidor e topologia

`server.ts` é monólito Express + Socket.IO + estado de tenant + rotas de Auth/perfil/menu/KDS/fiscal/backup/seed/agent/presença/reserva/InfinitePay/dev. `TenantState` contém pedidos, mesas, comandas, garçons, menu, stock, stockLog, pizza, caixa/turno, fiscal/impressão/branding, sockets e flags.

Dois modos de persistência são selecionados por configuração: `DATABASE_URL` escolhe PostgreSQL local/default; sem ele, o servidor usa cliente Supabase service-role com `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY`, enquanto o browser usa `VITE_SUPABASE_URL`/`VITE_SUPABASE_ANON_KEY`. O PostgreSQL local não é equivalente ao modo Supabase multi-tenant: o caminho observado restringe a instância `default`.

O código de container documenta divergências que bloqueiam assumir deploy: o servidor escuta 3001, enquanto Caddy/Compose apontam para 3000; Docker `HEALTHCHECK` verifica `/health`, mas o código expõe `/api/health`. A configuração efetiva do Easypanel, réplica, zero-downtime, proxy, volumes, certificados, cron e secrets não foi verificada.

### 3.4 Fontes de verdade

- **Identidade/tenant owner:** Supabase Auth `user.id`, confirmado por `db.auth.getUser`; metadata Auth guarda plano/perfil/branding, não uma cobrança verificada.
- **Autorização Socket.IO:** `authContext`, `tenantId`, `tenantGeneration`, papel e salas; `query.tenant` é hint.
- **Projeção realtime:** `TenantState` no processo e broadcasts na sala tenant.
- **Persistência durável operacional:** tabelas/coleções `orders`, `tables`, `comandas`, `waiters`, `menu`, `stock`, `pizza_flavors`, `pizza_crusts`, `config`, com `tenant_id` no caminho multi-tenant.
- **Pedido financeiro:** `orders.payment_log`; `payment_integrations`/`payment_attempts` estão em migration sem consumidor identificado.
- **Entrega/cozinha:** campos JSON `orders.items[].kitchenStatus`, `deliveredAt`, `deliveredBy` e `orders.delivery_log`; não há tabela KDS observada.
- **Fiscal:** `fiscal_notes`, `fiscal_series`, `fiscal_note_events`, `fiscal_contingencia_queue`/`config` fiscal, intenção fiscal persistida; estado live das migrações não verificado.
- **Caixa:** `config`/estado `isCashRegisterOpen`, `shiftStartedAt`, nomes de caixas, `cash_register_reports` dependente de DDL manual.
- **Financeiro empresarial:** `fin_employees`, `fin_payments`, `fin_expenses` e várias chaves `localStorage` por tenant; pagamento de folha não é pagamento de pedido.
- **Parquinho:** `parquinho_operators`, `parquinho_entries`, RPC `playground_add_entry`, produto reservado e projeção dedicada.
- **Preferências locais:** impressora/Bluetooth/PWA/reserva em `localStorage`/`sessionStorage`; nunca devem substituir a autoridade do tenant.

## 4. Navegação, rotas e pontos de entrada

Rotas React observadas em `src/App.tsx`:

- `/` → `LandingPage`.
- `/login` → `LoginPage`.
- `/portal` → `UserPanel`/trial.
- `/app/*` → `FirebaseProvider` + `AppContent`; subrotas efetivas `/app/dashboard`, `/app/kitchen`, `/app/pos`.
- `/financeiro` → `FinanceiroDashboard`.
- `/waiter` → `WaiterRoute`, `SelfOnboarding`, `WaiterTerminal`.
- `/parquinho` → `PlaygroundRoute`, terminal dedicado.
- `/presenca/:token` → `AttendancePage`.
- `/chamar/:tenantId/:tableId` → `ChamarGarcomPage`.
- `/mesa/:tenantId/:mesaId` → `ClientePage`.
- `/danfe/nfce/:chaveAcesso` e `/danfe/nfe/:chaveAcesso` → páginas DANFE.
- `/admin` → `AdminPage`.
- `/kds-scan` → `KdsScanPage`.
- `/dev/infinitetap/teste` → `InfiniteTapTestPage`, ferramenta de desenvolvimento sem prova de produção.

Menu Dashboard: **Visão Geral**, **Garçons**, **Estoque**, **Produtos**, **Relatórios**, **Configurações** e **Abrir KDS** condicional. Configurações: **Salão**, **Operação**, **Impressão**, **Dados**, **Fiscal**. Gestão Empresarial: **Geral**, **Colaboradores** com **Remuneração/Presença**, **Despesas**. Cliente: views **home**, **cardápio**, **comanda**, **avaliação**. Administração dev: **Visão geral**, **Estabelecimentos**, **Ativações**, **Servidor**, **E-mail**. Na aba Estabelecimentos, cada empresa tem sub-abas: **Pedidos**, **Notas Fiscais**, **Caixas**, **Garçons**, **Backups**, **Ficha**. A sub-aba Ficha contém data de implantação, pagamento da implantação, data do treinamento e lista de melhorias por cliente (marcáveis como feitas); dados persistidos no banco Supabase na tabela `admin_fichas_clientes` (RLS service-only, upsert por `tenant_id`), via endpoints `GET/PUT /api/dev/tenants/:id/ficha` protegidos por `requireDevToken`. Auto-save com debounce de 800 ms e indicador Salvando…/Salvo ✓ no componente.

## 5. Catálogo completo de domínios e subseções

Os IDs globais abaixo são estáveis nesta documentação. O `MAPA-MODULOS.json` contém as mesmas chaves e localizações para busca mecanizada. IDs locais `DOM-*` dos relatórios foram convertidos em prefixos por domínio para não colidir.

### 5.1 `AUTH` — Autenticação, tenant, autorização e licenciamento

Base: [`src/lib/auth.ts`](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/blob/9d394026eb9e7b4d4638cf9b1df2fb4d50440ebe/src/lib/auth.ts), [`src/server/admin-auth.ts:L62-L151`](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/blob/9d394026eb9e7b4d4638cf9b1df2fb4d50440ebe/src/server/admin-auth.ts#L62-L151), [`src/server/waiter-auth.ts`](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/blob/9d394026eb9e7b4d4638cf9b1df2fb4d50440ebe/src/server/waiter-auth.ts).

- `AUTH-01` Landing, login do proprietário e criação da conta. Ver ficha técnica `AUTH-01` na seção 17.
- `AUTH-02` Sessão owner, refresh proxy, logout e recuperação de metadata. Ver ficha técnica `AUTH-02` na seção 17.
- `AUTH-03` Portal do proprietário, plano e seleção de licenciamento. Ver ficha técnica `AUTH-03` na seção 17.
- `AUTH-04` Acesso à aplicação, trial e bloqueios. Ver ficha técnica `AUTH-04` na seção 17.
- `AUTH-05` Handshake administrativo Socket.IO e isolamento de sala. Ver ficha técnica `AUTH-05` na seção 17.
- `AUTH-06` Cadastro, login e aprovação do garçom. Ver ficha técnica `AUTH-06` na seção 17.
- `AUTH-07` Projeção de ator, transição de papel e readiness do garçom. Ver ficha técnica `AUTH-07` na seção 17.
- `AUTH-08` Autorização HTTP owner e allowlist de cliente. Ver ficha técnica `AUTH-08` na seção 17.
- `AUTH-09` Perfil do estabelecimento, logo e branding por tenant. Ver ficha técnica `AUTH-09` na seção 17.
- `AUTH-10` Administração dev, diretório, ativações e e-mail administrativo. Ver ficha técnica `AUTH-10` na seção 17.
- `AUTH-11` Persistência tenant-scoped e invariantes de preservação. Ver ficha técnica `AUTH-11` na seção 17.
- `AUTH-12` Preservação em deploy e rotas destrutivas manuais. Ver ficha técnica `AUTH-12` na seção 17.
- `AUTH-13` Permissões da conta e acesso Delivery por estabelecimento. Ver ficha técnica `AUTH-13` na seção 17.

### 5.2 `DASH` — Dashboard operacional e configurações

Base: [`src/components/Dashboard.tsx:L4088-L4155`](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/blob/9d394026eb9e7b4d4638cf9b1df2fb4d50440ebe/src/components/Dashboard.tsx#L4088-L4155), [`L7073-L7105`](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/blob/9d394026eb9e7b4d4638cf9b1df2fb4d50440ebe/src/components/Dashboard.tsx#L7073-L7105), [`src/components/FirebaseProvider.tsx`](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/blob/9d394026eb9e7b4d4638cf9b1df2fb4d50440ebe/src/components/FirebaseProvider.tsx).

- `DASH-01` Contêiner autenticado, sincronização tenant e navegação. Ver ficha técnica `DASH-01` na seção 17.
- `DASH-02` Visão geral operacional, mesas/comandas e pedidos recentes. Ver ficha técnica `DASH-02` na seção 17.
- `DASH-03` Gestão de equipe e onboarding de garçons. Ver ficha técnica `DASH-03` na seção 17.
- `DASH-04` Estoque, ajustes e alertas de mínimo. Ver ficha técnica `DASH-04` na seção 17.
- `DASH-05` Produtos, categorias e catálogo administrativo. Ver ficha técnica `DASH-05` na seção 17.
- `DASH-06` Configuração de pizza, sabores, bordas e tamanhos. Ver ficha técnica `DASH-06` na seção 17.
- `DASH-07` Relatórios operacionais e relatório de caixa. Ver ficha técnica `DASH-07` na seção 17.
- `DASH-08` Configurações de salão, comandas, caixa e taxa de serviço. Ver ficha técnica `DASH-08` na seção 17.
- `DASH-09` Operação: modo pizzaria, alertas, KDS, permissões de garçom e InfiniteTap. Ver ficha técnica `DASH-09` na seção 17.
- `DASH-10` Impressão, comprovante, agente e destino remoto. Ver ficha técnica `DASH-10` na seção 17.
- `DASH-11` Dados: backup, importação, seed, correção de mesas e auditoria. Ver ficha técnica `DASH-11` na seção 17.
- `DASH-12` Fiscal: configuração do estabelecimento e coordenação de emissão. Ver ficha técnica `DASH-12` na seção 17.
- `DASH-13` Perfil do estabelecimento, branding e identificação. Ver ficha técnica `DASH-13` na seção 17.
- `DASH-14` Coordenação administrativa, atalhos e PWA. Ver ficha técnica `DASH-14` na seção 17.

### 5.3 `ORD` — Mesas, comandas, pedidos e baixa

Base: [`src/lib/order-command.ts:L1-L215`](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/blob/9d394026eb9e7b4d4638cf9b1df2fb4d50440ebe/src/lib/order-command.ts#L1-L215), [`server.ts:L2438-L3951`](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/blob/9d394026eb9e7b4d4638cf9b1df2fb4d50440ebe/server.ts#L2438-L3951), [`20261123_order_state_commit.sql`](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/blob/9d394026eb9e7b4d4638cf9b1df2fb4d50440ebe/supabase/migrations/20261123_order_state_commit.sql).

- `ORD-01` Snapshot, escopo tenant e sincronização. Ver ficha técnica `ORD-01` na seção 17.
- `ORD-02` Grid de Mesas. Ver ficha técnica `ORD-02` na seção 17.
- `ORD-03` Grid de Comandas. Ver ficha técnica `ORD-03` na seção 17.
- `ORD-04` Pedido ativo/conta e resolução do vínculo. Ver ficha técnica `ORD-04` na seção 17.
- `ORD-05` Lançar item, convidados, remoção e descontos. Ver ficha técnica `ORD-05` na seção 17.
- `ORD-06` Histórico de hoje e pedidos finalizados. Ver ficha técnica `ORD-06` na seção 17.
- `ORD-07` Pagamento de itens/valor parcial. Ver ficha técnica `ORD-07` na seção 17.
- `ORD-08` Baixa pós-pagamento. Ver ficha técnica `ORD-08` na seção 17.
- `ORD-09` Liberação, estorno e reparo administrativo. Ver ficha técnica `ORD-09` na seção 17.
- `ORD-10` Agrupar/mesclar (`link_tables`). Ver ficha técnica `ORD-10` na seção 17.
- `ORD-11` Transferência total e transferência de itens. Ver ficha técnica `ORD-11` na seção 17.
- `ORD-12` Solicitar conta e sessão pública. Ver ficha técnica `ORD-12` na seção 17.
- `ORD-13` Commit durável, chaves tenant e barreiras. Ver ficha técnica `ORD-13` na seção 17.
- `ORD-14` Limpeza manual, seed e proteção contra reset de deploy. Ver ficha técnica `ORD-14` na seção 17.

### 5.4 `CAT` — Catálogo, estoque e pizza

Base: [`src/lib/menuIsolation.ts`](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/blob/9d394026eb9e7b4d4638cf9b1df2fb4d50440ebe/src/lib/menuIsolation.ts), [`src/server/menu-persistence.ts`](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/blob/9d394026eb9e7b4d4638cf9b1df2fb4d50440ebe/src/server/menu-persistence.ts), [`server.ts:L2587-L3082`](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/blob/9d394026eb9e7b4d4638cf9b1df2fb4d50440ebe/server.ts#L2587-L3082).

- `CAT-01` Snapshot, isolamento e entrega do catálogo ao cliente. Ver ficha técnica `CAT-01` na seção 17.
- `CAT-02` Categorias, subcategorias e produtos do cardápio. Ver ficha técnica `CAT-02` na seção 17.
- `CAT-03` Visibilidade, ordenação de exibição e subcategorias de adicionais. Ver ficha técnica `CAT-03` na seção 17.
- `CAT-04` Rastreamento e manutenção de estoque por produto. Ver ficha técnica `CAT-04` na seção 17.
- `CAT-05` Redução/estorno por venda, alertas e histórico de estoque. Ver ficha técnica `CAT-05` na seção 17.
- `CAT-06` Sabores, bordas e tamanhos de pizza no Dashboard. Ver ficha técnica `CAT-06` na seção 17.
- `CAT-07` Consumo do catálogo e configurador de pizza no WaiterTerminal. Ver ficha técnica `CAT-07` na seção 17.
- `CAT-08` Importar, exportar, restaurar e seed. Ver ficha técnica `CAT-08` na seção 17.
- `CAT-09` Drag-and-drop de produto entre categoria/subcategoria. Ver ficha técnica `CAT-09` na seção 17.
- `CAT-10` Persistência, IDs tenant-scoped e escolha Supabase/PostgreSQL. Ver ficha técnica `CAT-10` na seção 17.
- `CAT-11` Seed, defaults e catálogo gerenciado: limites de alteração segura. Ver ficha técnica `CAT-11` na seção 17.
- `CAT-12` Matriz de dependências e impacto de alterações. Ver ficha técnica `CAT-12` na seção 17.

### 5.5 `CUST` — Garçom, cliente, chamadas, reservas e presença

Base: [`src/components/WaiterTerminal.tsx`](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/blob/9d394026eb9e7b4d4638cf9b1df2fb4d50440ebe/src/components/WaiterTerminal.tsx), [`src/pages/ClientePage.tsx`](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/blob/9d394026eb9e7b4d4638cf9b1df2fb4d50440ebe/src/pages/ClientePage.tsx), [`server.ts:L4271-L7353`](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/blob/9d394026eb9e7b4d4638cf9b1df2fb4d50440ebe/server.ts#L4271-L7353).

- `CUST-01` Terminal do garçom, onboarding e identidade de tenant. Ver ficha técnica `CUST-01` na seção 17.
- `CUST-02` Mesas, comandas, seleção e ciclo de ocupação. Ver ficha técnica `CUST-02` na seção 17.
- `CUST-03` Cardápio do terminal e carrinho/composição de itens. Ver ficha técnica `CUST-03` na seção 17.
- `CUST-04` Cardápio público. Ver ficha técnica `CUST-04` na seção 17.
- `CUST-05` “Minha comanda” pública e sessão do cliente. Ver ficha técnica `CUST-05` na seção 17.
- `CUST-06` Confirmação de entrega e dependência KDS. Ver ficha técnica `CUST-06` na seção 17.
- `CUST-07` Pagamento no terminal e baixa. Ver ficha técnica `CUST-07` na seção 17.
- `CUST-08` Chama Garçom, pedido de conta e alertas. Ver ficha técnica `CUST-08` na seção 17.
- `CUST-09` Avaliação do atendimento. Ver ficha técnica `CUST-09` na seção 17.
- `CUST-10` Reservas e geração de PDF. Ver ficha técnica `CUST-10` na seção 17.
- `CUST-11` QR de presença e registros diários. Ver ficha técnica `CUST-11` na seção 17.
- `CUST-12` Contratos transversais de tenant, Socket.IO e persistência. Ver ficha técnica `CUST-12` na seção 17.

### 5.6 `KDS` — KDS e cozinha

Base: [`src/server/kitchen-core.ts`](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/blob/9d394026eb9e7b4d4638cf9b1df2fb4d50440ebe/src/server/kitchen-core.ts), [`src/components/KitchenDisplay.tsx`](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/blob/9d394026eb9e7b4d4638cf9b1df2fb4d50440ebe/src/components/KitchenDisplay.tsx).

- `KDS-01` Abrir KDS, ativação, configuração e sessão. Ver ficha técnica `KDS-01` na seção 17.
- `KDS-02` Display de cozinha, filas e cartões. Ver ficha técnica `KDS-02` na seção 17.
- `KDS-03` Vocabulário de estados, transições e badge compartilhado. Ver ficha técnica `KDS-03` na seção 17.
- `KDS-04` Preparo via Socket.IO, autorização, persistência e broadcast. Ver ficha técnica `KDS-04` na seção 17.
- `KDS-05` Entrega confirmada pelo garçom/admin. Ver ficha técnica `KDS-05` na seção 17.
- `KDS-06` Scan KDS via câmera e endpoint HTTP. Ver ficha técnica `KDS-06` na seção 17.
- `KDS-07` Barcode e impressão de produção. Ver ficha técnica `KDS-07` na seção 17.
- `KDS-08` Histórico e relatório de entrega. Ver ficha técnica `KDS-08` na seção 17.

### 5.7 `PRINT` — Impressão e agente local

Base: [`print-agent/agent.js`](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/blob/9d394026eb9e7b4d4638cf9b1df2fb4d50440ebe/print-agent/agent.js), [`server.ts:L1449-L1549`](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/blob/9d394026eb9e7b4d4638cf9b1df2fb4d50440ebe/server.ts#L1449-L1549).

- `PRINT-01` Configurações/Impressão, estado e persistência. Ver ficha técnica `PRINT-01` na seção 17.
- `PRINT-02` Instalação e ciclo de vida do agente local. Ver ficha técnica `PRINT-02` na seção 17.
- `PRINT-03` Impressoras descobertas/cadastradas. Ver ficha técnica `PRINT-03` na seção 17.
- `PRINT-04` Pareamento, status e proteção tenant do agente. Ver ficha técnica `PRINT-04` na seção 17.
- `PRINT-05` Destino de impressão, ESC/POS e caixas ativos. Ver ficha técnica `PRINT-05` na seção 17.
- `PRINT-06` Cozinha, pizzas, bebidas e produção. Ver ficha técnica `PRINT-06` na seção 17.
- `PRINT-07` Bluetooth BLE no terminal do garçom. Ver ficha técnica `PRINT-07` na seção 17.
- `PRINT-08` Cozinha/recibos, baixa e reimpressão. Ver ficha técnica `PRINT-08` na seção 17.
- `PRINT-09` Fiscal, NFC-e/NF-e e DANFE. Ver ficha técnica `PRINT-09` na seção 17.
- `PRINT-10` Relatório de caixa e impressão. Ver ficha técnica `PRINT-10` na seção 17.
- `PRINT-11` QR das mesas e impressão do cartão. Ver ficha técnica `PRINT-11` na seção 17.
- `PRINT-12` Observabilidade, recuperação e segurança operacional da impressão. Ver ficha técnica `PRINT-12` na seção 17.

### 5.8 `FISC` — Fiscal, NFC-e/NF-e, XML e DANFE

Base: [`server.ts:L4812-L6572`](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/blob/9d394026eb9e7b4d4638cf9b1df2fb4d50440ebe/server.ts#L4812-L6572), [`src/lib/fiscal`](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/tree/9d394026eb9e7b4d4638cf9b1df2fb4d50440ebe/src/lib/fiscal).

- `FISC-01` Configurações/Fiscal, certificado A1 e disponibilidade SEFAZ. Ver ficha técnica `FISC-01` na seção 17.
- `FISC-02` Intenção fiscal, XML, assinatura, QR Code e numeração direta SEFAZ-MT. Ver ficha técnica `FISC-02` na seção 17.
- `FISC-03` Emissão NFC-e pós-pagamento e emissão normal. Ver ficha técnica `FISC-03` na seção 17.
- `FISC-04` Emissão NF-e, destinatário e cadastros auxiliares. Ver ficha técnica `FISC-04` na seção 17.
- `FISC-05` Contingência NFC-e offline, EPEC e SVC-RS. Ver ficha técnica `FISC-05` na seção 17.
- `FISC-06` Histórico, consulta, cancelamento, inutilização e reconciliação. Ver ficha técnica `FISC-06` na seção 17.
- `FISC-07` DANFE NFC-e/NF-e e impressão. Ver ficha técnica `FISC-07` na seção 17.
- `FISC-08` Exportação XML individual e ZIP mensal. Ver ficha técnica `FISC-08` na seção 17.
- `FISC-09` E-mail fiscal adiado. Ver ficha técnica `FISC-09` na seção 17.
- `FISC-10` Legado, compatibilidade e lacunas observáveis. Ver ficha técnica `FISC-10` na seção 17.

### 5.9 `FIN` — Caixa, relatórios e gestão financeira

Base: [`src/server/cash-register-state.ts`](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/blob/9d394026eb9e7b4d4638cf9b1df2fb4d50440ebe/src/server/cash-register-state.ts), [`src/lib/cashRegisterReport.ts`](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/blob/9d394026eb9e7b4d4638cf9b1df2fb4d50440ebe/src/lib/cashRegisterReport.ts), [`src/pages/FinanceiroDashboard.tsx`](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/blob/9d394026eb9e7b4d4638cf9b1df2fb4d50440ebe/src/pages/FinanceiroDashboard.tsx).

- `FIN-01` Entradas, sessão, permissões e configuração do domínio. Ver ficha técnica `FIN-01` na seção 17.
- `FIN-02` Abertura, fechamento, múltiplos caixas e conflitos. Ver ficha técnica `FIN-02` na seção 17.
- `FIN-03` Cálculo, normalização e impressão do relatório de caixa. Ver ficha técnica `FIN-03` na seção 17.
- `FIN-04` Snapshot e consulta de relatórios de caixa. Ver ficha técnica `FIN-04` na seção 17.
- `FIN-05` Auditoria financeira/operacional. Ver ficha técnica `FIN-05` na seção 17.
- `FIN-06` Gestão Empresarial: configurações de departamentos, setores e cargos. Ver ficha técnica `FIN-06` na seção 17.
- `FIN-07` Gestão Empresarial: Geral e indicadores financeiros. Ver ficha técnica `FIN-07` na seção 17.
- `FIN-08` Colaboradores e remuneração. Ver ficha técnica `FIN-08` na seção 17.
- `FIN-09` Descontos, vales, folgas e ciclo. Ver ficha técnica `FIN-09` na seção 17.
- `FIN-10` Histórico e registro de pagamentos. Ver ficha técnica `FIN-10` na seção 17.
- `FIN-11` Despesas. Ver ficha técnica `FIN-11` na seção 17.
- `FIN-12` QR e confirmação pública de presença. Ver ficha técnica `FIN-12` na seção 17.
- `FIN-13` Matriz e painel de presença. Ver ficha técnica `FIN-13` na seção 17.
- `FIN-14` Backup e importação financeira. Ver ficha técnica `FIN-14` na seção 17.
- `FIN-15` Isolamento, persistência, configuração externa e pontos de revisão. Ver ficha técnica `FIN-15` na seção 17.

### 5.10 `PAY` — Pagamentos e integrações

Base: [`src/components/PaymentModal.tsx`](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/blob/9d394026eb9e7b4d4638cf9b1df2fb4d50440ebe/src/components/PaymentModal.tsx), [`server.ts:L3302-L3459`](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/blob/9d394026eb9e7b4d4638cf9b1df2fb4d50440ebe/server.ts#L3302-L3459).

- `PAY-01` Modal e registro de pagamento. Ver ficha técnica `PAY-01` na seção 17.
- `PAY-02` Formas, divisão, dinheiro e descontos. Ver ficha técnica `PAY-02` na seção 17.
- `PAY-03` PIX via Checkout InfinitePay. Ver ficha técnica `PAY-03` na seção 17.
- `PAY-04` InfiniteTap / pagamento via deep link. Ver ficha técnica `PAY-04` na seção 17.
- `PAY-05` Página de teste/deep link. Ver ficha técnica `PAY-05` na seção 17.
- `PAY-06` Webhook e status PIX. Ver ficha técnica `PAY-06` na seção 17.
- `PAY-07` Migrações de integrações e tentativas. Ver ficha técnica `PAY-07` na seção 17.
- `PAY-08` Assinatura de planos e Checkout Transparente AbacatePay v2. Ver ficha técnica `PAY-08` na seção 17.
- `PAY-09` Pagamento Stone Connect, envio POS, inbox e efeitos idempotentes. Ver revisões de 11 e 12/12/2026 no fim deste documento.
- `PAY-10` Terminal Stone POS (APK garçom/entregador). Ver ficha técnica `PAY-10` na seção 17.

### 5.11 `SYNC` — Sincronização, persistência, API e isolamento

Base: [`src/components/FirebaseProvider.tsx`](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/blob/9d394026eb9e7b4d4638cf9b1df2fb4d50440ebe/src/components/FirebaseProvider.tsx), [`src/server/order-command.ts`](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/blob/9d394026eb9e7b4d4638cf9b1df2fb4d50440ebe/src/server/order-command.ts), [`src/db-pg.ts`](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/blob/9d394026eb9e7b4d4638cf9b1df2fb4d50440ebe/src/db-pg.ts).

- `SYNC-01` Provider, cache local e prontidão. Ver ficha técnica `SYNC-01` na seção 17.
- `SYNC-02` Handshake, autenticação, reconexão e snapshot autoritativo. Ver ficha técnica `SYNC-02` na seção 17.
- `SYNC-03` Estado server-side, carga tenant e snapshot inicial. Ver ficha técnica `SYNC-03` na seção 17.
- `SYNC-04` Salas, atores, guards, ACK e isolamento de sessão. Ver ficha técnica `SYNC-04` na seção 17.
- `SYNC-05` Persistência single-writer, debounce, barreiras e shutdown. Ver ficha técnica `SYNC-05` na seção 17.
- `SYNC-06` Commit atômico de pedido, mesa e comanda. Ver ficha técnica `SYNC-06` na seção 17.
- `SYNC-07` Catálogo/menu, IDs tenant-scoped e snapshot atômico. Ver ficha técnica `SYNC-07` na seção 17.
- `SYNC-08` Adaptadores Supabase/PostgreSQL e modelo de persistência. Ver ficha técnica `SYNC-08` na seção 17.
- `SYNC-09` Topologia realtime e contratos HTTP. Ver ficha técnica `SYNC-09` na seção 17.
- `SYNC-10` Backup, cache local e importação/restauração. Ver ficha técnica `SYNC-10` na seção 17.
- `SYNC-11` Schema, tenant keys, RLS e migrações. Ver ficha técnica `SYNC-11` na seção 17.
- `SYNC-12` Firestore e auxiliares legados. Ver ficha técnica `SYNC-12` na seção 17.

### 5.12 `PWA` — PWA, mobile nativo e atualização

Base: [`vite.config.ts`](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/blob/9d394026eb9e7b4d4638cf9b1df2fb4d50440ebe/vite.config.ts), [`src/components/UpdateBanner.tsx`](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/blob/9d394026eb9e7b4d4638cf9b1df2fb4d50440ebe/src/components/UpdateBanner.tsx).

- `PWA-01` Build Vite, Workbox e entrega de assets. Ver ficha técnica `PWA-01` na seção 17.
- `PWA-02` Hook PWA e seleção dinâmica de manifest. Ver ficha técnica `PWA-02` na seção 17.
- `PWA-03` PWA Dashboard. Ver ficha técnica `PWA-03` na seção 17.
- `PWA-04` PWA KDS. Ver ficha técnica `PWA-04` na seção 17.
- `PWA-05` PWA Garçom, start URL e tenant persistido. Ver ficha técnica `PWA-05` na seção 17.
- `PWA-06` Atualização manual, “Mais tarde” e aviso global. Ver ficha técnica `PWA-06` na seção 17.
- `PWA-07` Helper de instalação/ativação do service worker. Ver ficha técnica `PWA-07` na seção 17.
- `PWA-08` Protocolo de versão Socket.IO/build ID. Ver ficha técnica `PWA-08` na seção 17.
- `PWA-09` Android/Capacitor e intent-filter. Ver ficha técnica `PWA-09` na seção 17.
- `PWA-10` Deep link InfiniteTap e retorno ao pagamento. Ver ficha técnica `PWA-10` na seção 17.
- `PWA-11` Scanner nativo de QR para escolher tenant. Ver ficha técnica `PWA-11` na seção 17.
- `PWA-12` Scanner web do KDS. Ver ficha técnica `PWA-12` na seção 17.
- `PWA-13` Testes, fixtures, lacunas e operação de mudança. Ver ficha técnica `PWA-13` na seção 17.

### 5.13 `PLAY` — Modo Parquinho

Base: [`src/server/playground.ts`](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/blob/9d394026eb9e7b4d4638cf9b1df2fb4d50440ebe/src/server/playground.ts), [`20261116_playground_mode.sql`](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/blob/9d394026eb9e7b4d4638cf9b1df2fb4d50440ebe/supabase/migrations/20261116_playground_mode.sql).

- `PLAY-01` Terminal Parquinho e sessão do operador. Ver ficha técnica `PLAY-01` na seção 17.
- `PLAY-02` QR, cadastro, login, aprovação e operador dedicado. Ver ficha técnica `PLAY-02` na seção 17.
- `PLAY-03` Lançamento por mesa/criança e idempotência. Ver ficha técnica `PLAY-03` na seção 17.
- `PLAY-04` Projeção autorizada, mesa e pedido normal. Ver ficha técnica `PLAY-04` na seção 17.
- `PLAY-05` Relatório por turno. Ver ficha técnica `PLAY-05` na seção 17.
- `PLAY-06` Produto reservado e configuração comercial. Ver ficha técnica `PLAY-06` na seção 17.
- `PLAY-07` Ledger, auditoria de baixa/remoção/cancelamento. Ver ficha técnica `PLAY-07` na seção 17.
- `PLAY-08` Isolamento de tenant, capability gate e bloqueios. Ver ficha técnica `PLAY-08` na seção 17.
- `PLAY-09` Testes, operação e plano de mudança segura. Ver ficha técnica `PLAY-09` na seção 17.

### 5.14 `OPS` — Deploy, testes, segurança e suporte

Base: [`Dockerfile`](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/blob/9d394026eb9e7b4d4638cf9b1df2fb4d50440ebe/Dockerfile), [`server-tests/test-table-reset.cjs`](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/blob/9d394026eb9e7b4d4638cf9b1df2fb4d50440ebe/server-tests/test-table-reset.cjs).

- `OPS-01` Build, artefatos, health, versão e PWA cache. Ver ficha técnica `OPS-01` na seção 17.
- `OPS-02` Topologias Docker, Easypanel e VPS. Ver ficha técnica `OPS-02` na seção 17.
- `OPS-03` Startup, carga, persistência single-writer e shutdown. Ver ficha técnica `OPS-03` na seção 17.
- `OPS-04` Backup, restore, exportação e migração. Ver ficha técnica `OPS-04` na seção 17.
- `OPS-05` Seed, correções e resets manuais. Ver ficha técnica `OPS-05` na seção 17.
- `OPS-06` Testes isolados, AST, WASM e fixtures. Ver ficha técnica `OPS-06` na seção 17.
- `OPS-07` Segurança HTTP/Socket, tenant, CORS, RLS e segredos. Ver ficha técnica `OPS-07` na seção 17.
- `OPS-08` Telemetria e Dev Admin de suporte. Ver ficha técnica `OPS-08` na seção 17.
- `OPS-09` Atualização manual do aplicativo e preservação durante update. Ver ficha técnica `OPS-09` na seção 17.
- `OPS-10` Migrações de schema e gates de implantação. Ver ficha técnica `OPS-10` na seção 17.

### 5.15 `X` — Compartilhado e transversal

Base: [`src/main.tsx`](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/blob/9d394026eb9e7b4d4638cf9b1df2fb4d50440ebe/src/main.tsx), [`src/types.ts`](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/blob/9d394026eb9e7b4d4638cf9b1df2fb4d50440ebe/src/types.ts), [`src/index.css`](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/blob/9d394026eb9e7b4d4638cf9b1df2fb4d50440ebe/src/index.css).

- `X-01` Bootstrap, rotas e shell de aplicação. Ver ficha técnica `X-01` na seção 17.
- `X-02` Landing, marca e ativos visuais públicos. Ver ficha técnica `X-02` na seção 17.
- `X-03` Contratos TypeScript de dados compartilhados. Ver ficha técnica `X-03` na seção 17.
- `X-04` Defaults de catálogo, pizza e sementes. Ver ficha técnica `X-04` na seção 17.
- `X-05` CSS global, viewport e escala de display. Ver ficha técnica `X-05` na seção 17.
- `X-06` Ponte de estado, readiness e cache por tenant. Ver ficha técnica `X-06` na seção 17.
- `X-07` Perfil do estabelecimento, branding confirmado e logo. Ver ficha técnica `X-07` na seção 17.
- `X-08` Versão, build e atualização manual. Ver ficha técnica `X-08` na seção 17.
- `X-09` PWA, manifests e mobile nativo. Ver ficha técnica `X-09` na seção 17.
- `X-10` Utilitários e ponte Firestore legada. Ver ficha técnica `X-10` na seção 17.
- `X-11` Documentação histórica e precedência. Ver ficha técnica `X-11` na seção 17.

## 6. API, Socket.IO e serviços

### 6.1 Rotas HTTP observadas, agrupadas por contrato

As rotas abaixo são declarações encontradas no snapshot; autorização e persistência devem ser verificadas no handler, não inferidas do nome.

- **Saúde/versão:** `GET /api/health`, `GET /api/version`.
- **Auth/ativação:** `POST /api/auth/signin`, `/signup`, `/refresh`, `/request-activation`, `/activate`.
- **Tenant/perfil/menu público:** `GET/POST /api/establishment/profile`, `GET /api/tenant-info/:tenantId`, `GET /api/menu/:tenantId`, `GET /api/order-by-table/:tenantId/:tableId`, `GET /api/cliente-session/:tenantId/:mesaId`, `GET /api/cliente-session/:tenantId/:mesaId/validate`.
- **KDS:** `POST /api/kds/scan`.
- **Fiscal/configuração:** `GET/POST /api/fiscal/config/:tenantId`, `GET /api/fiscal/status/:tenantId`, `POST /api/fiscal/nfce/:orderId`, `/nfe/:orderId`, `/nfe-epec/:orderId`, `/nfe-svcrs/:orderId`, `/nfce-offline/:orderId`, `POST /api/fiscal/cancel/:chaveAcesso`, `POST /api/fiscal/inutilizar`, `GET /api/fiscal/consultar/:chaveAcesso`, `POST /api/fiscal/reconciliar`, `GET /api/fiscal/notes/:tenantId`, `GET /api/fiscal/danfe/:chaveAcesso`, `GET /api/fiscal/xml/:chaveAcesso`, `GET /api/fiscal/xml-lote`, `POST /api/fiscal/xml-email`, `GET /api/fiscal/cnpj/:cnpj`, `GET /api/fiscal/cep/:cep`, `GET/POST /api/fiscal/cliente/:cpfcnpj` e `POST /api/fiscal/cliente`.
- **Backup:** `GET /api/backup/list`, `GET /api/backup/download/:nome`, `POST /api/backup/now`.
- **Seed/correção manual:** `POST /api/seed`, `/api/seed-tables`, `/api/seed-menu`, `/api/fix-tables`, `/api/force-release-table`.
- **Agente/download:** `GET /download/fechaconta-agente.exe`, `GET /download/install.ps1`, `GET /api/agent-config?tenant=...`.
- **Admin/garçom:** `POST /api/admin/create-waiter` e chamadas `/api/dev/*` descritas abaixo.
- **Presença:** `POST /api/attendance/token`, `GET /api/attendance/:token`, `POST /api/attendance/:token/confirm`, `GET /api/attendance/records/:tenantId`.
- **Reservas:** `POST /api/reservas/upload-template`, `POST /api/reservas/gerar-pdf`.
- **InfinitePay PIX:** `POST /api/infinitepay/pix/create`, `/pix/check`, `/pix/webhook`.
- **Admin dev:** `POST /api/dev/login`, `GET /api/dev/tenants`, `GET /api/dev/tenants/:id/orders`, `/notes`, `/cashiers`, `/waiters`, `GET /api/dev/pending-activations`, `GET /api/dev/server`, `POST /api/dev/confirm-user`, `POST /api/dev/send-admin-email`.

Rotas privadas devem continuar em `PRIVATE_ADMIN_API`/`adminFetch` quando aplicável; Bearer não deve aparecer em URL. As rotas públicas devem devolver projeção mínima e filtrar tenant explicitamente no fallback de banco.

### 6.2 Eventos Socket.IO por família

- **Auth/snapshot:** `admin_connect`, `request_init_data`, `init_data`, `auth_error`, `waiter_identify_tenant`, `waiter_register`, `waiter_login`, `waiter_login_ack`, `waiter_approved`, `waiter_status_changed`, `update_waiters`.
- **Pedido/mesa/comanda:** `new_order`, `add_item_to_order`, `set_order_guests`, `set_item_guest`, `remove_item`, `pay_items`, `confirm_baixa`, `close_table`, `force_release_table`, `force_release_all_tables`, `request_bill`, `bill_requested`, `apply_discount`, `reopen_order`, `update_order_status`, `link_tables`, `transfer_table`, `transfer_items`, `update_orders`, `update_tables`, `update_comandas`.
- **Caixa/auditoria:** `toggle_cash_register`, `force_close_cash_register`, `cash_register_conflict`, `get_cash_register_reports`, `cash_register_reports_response`, `get_audit_log`, `audit_log_response`, `update_cash_register`, `update_shift_started_at`, `update_open_cash_register_names`, `update_my_cash_register_name`.
- **Catálogo/estoque/pizza:** `update_product`, `add_product`, `delete_product`, `add_category`, `update_category`, `delete_category`, `add_subcategory`, `update_subcategory`, `delete_subcategory`, `toggle_item_visibility`, `toggle_category_visibility`, `move_menu_item`, `toggle_stock_tracking`, `update_stock_item`, `update_menu`, `update_stock`, `update_stock_log`, `stock_low_alert`, eventos `update_pizza_flavor`, `add_pizza_flavor`, `delete_pizza_flavor`, `update_pizza_crust`, `add_pizza_crust`, `delete_pizza_crust`, `add_pizza_size`, `update_pizza_size`, `delete_pizza_size`, `reorder_pizza_sizes`, `update_pizza_flavors`, `update_pizza_crusts`, `update_pizza_sizes`, `bulk_import`, `import_complete`.
- **Cozinha/entrega:** `kitchen_new_order`, `kitchen_print_order`, `kitchen_start_item`, `kitchen_oven_item`, `kitchen_finish_item`, `deliver_item` e ACKs correspondentes.
- **Impressão/agente:** `printer_agent_register`, `printer_agent_accepted`, `printer_agent_pairing_needed`, `printer_agent_pairing_available`, `claim_printer_agent`, `printer_agent_config_update`, `printer_agent_rejected`, `printer_agent_status`, `register_print_socket`, `request_agent_status`, `scan_printers_request`, `scan_printers_result`, `printer_agent_result`, `print_escpos`, `do_print`, `relay_print_job`, `print_result`, `get_active_caixas`, `active_caixas`, `save_printer_config`, `update_printer_config`.
- **Fiscal/config/branding:** `update_pizzaria_config`, `update_fiscal_config`, `update_establishment_profile`, `fiscal_note_emitted`, `fiscal_note_reconciliada`.
- **Cliente/alertas:** `client_connect`, `call_waiter`, `call_waiter_result`, `waiter_called`, `alert:item_exceeded`, `alert:table_idle`, `alert:ack`, `cliente_avaliacao` (emissor UI localizado; handler não localizado), `pix:paid`.
- **Parquinho dedicado/ADM:** `parquinho_register`, `parquinho_login`, `parquinho_resume`, `parquinho_logout`, `parquinho_request_data`, `parquinho_add_entry`, `parquinho_data`, `parquinho_operator_status`, `parquinho_get_operators`, `parquinho_set_operator_status`, `parquinho_get_report`.
- **Build:** `server_version`, `app_version`, `request_app_version`.

### 6.3 Serviços e símbolos de coordenação

`onTenantCommand`, `withTenantCommand`, `_tid`, `isAdminForTenant`, `requireAdmin`, `requireAdminHttp`, `switchSocketTenant`, `tenantGeneration`, `saveToSupabase`, `enqueueWrite`, `waitForTenantWrites`, `commitCriticalOrderState`, `commitOrderState`, `persistSupabaseMenuSnapshot`, `persistPostgresMenuSnapshot`, `applyStockReduction`, `applyStockReturn`, `loadTenantData`, `loadTenantIfNeeded`, `FirebaseProvider.canMutate`, `sendOrderCommand`, `runOrderCommand`, `authorizeAdminRequest`, `createEstablishmentProfileService`, `registerKitchenSocketHandlers`, `applyKitchenStage`, `applyDelivery`, `playground_add_entry`, `buildCashRegisterReportDocument` e `updateAppManually` são pontos de extensão. Não substituir por `socket.emit`/`fetch` paralelo sem mapear ACK, tenant, persistência e consumidores.

## 7. Entidades, persistência, tenant e migrações

### 7.1 Entidades operacionais

- `waiters`: cadastro, status, identidade e credencial; projeção sanitizada não inclui senha.
- `tables`/`comandas`: `id`, `tenant_id`, status, `current_order`, `linked_to`.
- `orders`: ID, mesa, garçom, status, comanda, timestamp, `items`, `payment_log`, `delivery_log`, descontos/convidados.
- `menu`: categorias com JSON de itens/subcategorias; campos de visibilidade, estoque, mídia e fiscal.
- `stock`: `menu_item_id`, quantidade, mínimo, unidade, history; runtime também usa `config.stockLog` limitado.
- `pizza_flavors`/`pizza_crusts`: catálogos auxiliares; tamanhos em `config`/`pizzariaConfig`.
- `config`: registros lógicos `app`, `pizzaria`, `stockLog`, `printerConfig`, `fiscal`, contador e caixas.
- Fiscal: `fiscal_notes`, `fiscal_series`, `fiscal_note_events`, `fiscal_contingencia_queue`, `clientes`.
- Financeiro: `fin_employees`, `fin_payments`, `fin_expenses`, `fin_attendance_tokens`, `fin_attendance_records`, `cash_register_reports`, `audit_log` conforme schema/DDL dependente.
- Parquinho: `parquinho_operators`, `parquinho_entries` e produto/item reservado.
- Integrações planejadas: `payment_integrations`, `payment_attempts`, migrations presentes, consumidor não localizado.

### 7.2 Migrações relevantes

`20261029_add_tenant_id.sql`; `20261111_fiscal_contingencia_queue.sql`; `20261111_fiscal_notes_intencao.sql`; `20261116_playground_mode.sql`; `20261116_tenant_scoped_primary_keys.sql`; `20261117_waiters_add_missing_columns.sql`; `20261117_waiters_add_name_column.sql`; `20261117_waiters_add_phone_birthdate.sql`; `20261117_waiters_upsert_fn.sql`; `20261123_fiscal_xml_export.sql`; `20261123_menu_catalog_tenant_keys.sql`; `20261123_order_state_commit.sql`; `20261130_payment_integrations.sql`; `20261201_enable_rls_all_tables.sql`; `20261201_payment_tables_enable_rls.sql`.

`supabase/schema.sql` e `schema_multitenant.sql` contêm partes históricas/base e não comprovam estado aplicado. A migração posterior habilita RLS/policies service-only em várias tabelas; a aplicação live nunca foi consultada. DDL manual de `cash_register_reports`, tabelas financeiras e fiscal não deve ser presumido aplicado.

### 7.3 Regras de tenant e preservação

Toda leitura/escrita de coleção multi-tenant deve usar tenant derivado de Auth/ator, filtros explícitos e IDs/PKs compatíveis. `default` só é compatibilidade do modo local/seed histórico; nunca usar como fallback para autorizar rota privada. Catálogo vazio bem-sucedido é autoritativo. Pedidos finalizados devem permanecer para histórico; reparo de vínculo usa `expected_current_order` e não remove linha.

## 8. Fluxos críticos ponta a ponta

### 8.1 Login/hidratação/troca de tenant

1. `App` obtém sessão e escuta `onAuthStateChange`; resultados tardios são descartados por revisão.
2. `/app/*` exige owner, trial válido e `DashboardLockScreen`; reautenticação grava `pdv_session_unlocked`.
3. Provider recupera token via proxy/SDK/cache/localStorage, rejeita sessão grande/logo inline e emite `admin_connect`.
4. Servidor chama `db.auth.getUser`, fixa `tenantId=user.id`, limpa salas, carrega `TenantState`, marca actor pronto e emite `init_data`.
5. Provider aceita somente tenant/epoch/socket atuais, remove senha de waiter, hidrata arrays/config/cache e libera `canMutate`.
6. Reconexão/Auth error revoga readiness e não reexecuta pedido/pagamento; novo snapshot é obrigatório.

Aceite: tenant A atrasado nunca sobrescreve B; cache vazio não restaura exemplos; desconexão mantém leitura mas bloqueia mutação; login/logout não ressuscita refresh antigo.

### 8.2 Abrir caixa

1. Admin escolhe/cria caixa em `pizzariaConfig.cashRegisters` e emite `toggle_cash_register`.
2. Servidor valida papel/tenant/senha, conflito por nome e eventual `forceAssume`; `cash_register_state` preserva `shiftStartedAt` quando abre caixa adicional.
3. Atualiza estado, persiste config e emite updates de caixa/turno/nomes; snapshot de abertura é gravado de modo não bloqueante se DDL existir.
4. Fechamento exige todas as mesas/comandas livres, remove somente o nome solicitado, preserva turno até último caixa e pode imprimir relatório.

Guardrail: o provider tem caminho otimista `toggleCashRegister`; não afirmar ACK durável sem alterar contrato. Pagamentos devem gravar nome/caixa no `paymentLog` quando aplicável.

### 8.3 Lançar mesa/pizza/bebida/Parquinho

**Mesa/pizza/bebida:**
1. Garçom/admin escolhe mesa/comanda; `WaiterTerminal` filtra catálogo visível, adicionais e item reservado.
2. Carrinho serializa `menuItemId`, nome, tipo, preço, quantidade, pizza/sabores/borda/observação/convidado.
3. `new_order` ou `add_item_to_order` valida caixa, actor, mesa/comanda, pedido e item; servidor resolve tipo/nome a partir do estado.
4. Pedido ocupa entidade, emite snapshots/KDS/impressão e chama commit crítico. O caminho de pedido novo atualmente inicia commit em background sem aguardar o retorno antes de efeitos; isso é lacuna real a tratar sem retry cego.
5. Redução de estoque é downstream e não transação única com pedido no helper observado.

**Parquinho:**
1. Terminal dedicado registra/login/resume com sessão aprovada, módulo ativo, caixa aberto e preço canônico.
2. `parquinho_add_entry` recebe apenas `requestId`, mesa e criança; operador, preço, produto, pedido e turno vêm do servidor/SQL.
3. RPC `playground_add_entry` bloqueia mesa/pedido/operador, garante `(tenant_id, request_id)` e `(tenant_id, order_item_id)`, cria item `parquinho` no pedido normal e ledger.
4. Após ACK durável, PDV recebe `update_orders/update_tables` e operador recebe projeção `parquinho_data`.
5. Lote é sequencial: falha após ACKs anteriores não faz rollback.

### 8.4 Cozinha/KDS/entrega

1. Admin ativa `kdsEnabled` e, se necessário, gera `kdsScanToken` via `update_pizzaria_config`.
2. `/app/kitchen` projeta `orders`/`menu`, filtra pizzas/lanches, ignora removidos/entregues/Parquinho e ordena por timestamp.
3. Admin envia `kitchen_start_item`, `kitchen_oven_item`, `kitchen_finish_item`; `kitchen-core` valida actor, tenant, tipo, etapa e KDS, persiste a ordem e só depois transmite `update_orders`.
4. Garçom envia `deliver_item`; servidor confirma waiter aprovado, exige `ready` quando KDS/rastreado, grava `deliveredAt`, `deliveredBy` e único `deliveryLog`, persiste e transmite.
5. Scan `/kds-scan` usa token e `POST /api/kds/scan`; endpoint possui máquina paralela e não reutiliza todas as guardas de classificação do Socket.IO.

Não misturar estado de preparo com pagamento, baixa ou liberação. `kitchenStatus` deve alterar apenas estado KDS/entrega.

### 8.5 Pagamento/baixa

1. `PaymentModal` seleciona itens/quantidades/valor, calcula desconto e cria intenção/request ID; Dashboard exige `canMutate` e caixa.
2. Dashboard usa `runOrderCommand`/`pay_items`; servidor deriva actor/tenant, valida pedido, itens, valor, `requestId`, status e registra `paymentLog`.
3. Integral admin finaliza/libera; integral waiter fica `aguardando_baixa`; parcial conserva conta ativa. Commit é aguardado antes de substituir/broadcast.
4. `confirm_baixa` aceita `aguardando_baixa`, libera toda a cadeia linked, trata estoque devolvido, persiste e invalida sessão pública.
5. Só após ACK durável podem iniciar efeitos fiscais e impressão pós-baixa. O terminal waiter atualmente emite diretamente sem callback ACK explícito; qualquer correção deve mudar UX/retry/ordem de impressão em conjunto.

### 8.6 Impressão

1. Pedido gera `kitchen_print_order`/`kitchen_new_order`; Dashboard agrupa por impressora/setor e monta ESC/POS ou fallback HTML.
2. `print_escpos` roteia local, caixa remoto, agente, TCP ou spooler; `data` é `number[]`.
3. Agente pareia por `AGENT_SECRET`/admin, descobre impressoras e retorna status/resultado.
4. Baixa confirmada imprime recibo HTML por popup; reimpressão usa outro builder ESC/POS. Não assumir equivalência.
5. NFC-e autorizada pode imprimir DANFE ESC/POS; NF-e/ausência de fiscal abre rota HTML.

Sucesso de socket/write é transporte, não prova de papel/legibilidade. Falha de impressão não desfaz pedido/pagamento.

### 8.7 Fiscal

1. Admin configura emitente, séries, CSC, certificado e política em `config` fiscal; GET remove campos sensíveis.
2. Pagamento durável pode abrir emissão conforme `emissaoNfce`; handlers criam intenção snapshot, numeram por tenant/modelo/série/ambiente, geram/assinam XML e chamam SEFAZ-MT.
3. `fiscal_notes` registra estado, XML, chave, protocolo, QR e `intencao_json`; `fiscal_note_emitted` atualiza UI.
4. Rejeição não desfaz pagamento. Resultado desconhecido exige consulta/reconciliação; contingência preserva `tpEmis`, justificativa e intenção.
5. DANFE e XML usam intenção persistida; exportação é paginada/limitada. E-mail fiscal permanece adiado e não deve ser habilitado.

### 8.8 Sincronizar/reconectar

1. Socket reconecta com backoff; provider revoga readiness.
2. Auth é renovado/deduplicado, `switchSocketTenant` remove salas antigas e incrementa geração.
3. Server aguarda writes/tails, carrega tenant, emite snapshot authoritative.
4. Provider aceita apenas snapshot corrente e grava cache do tenant; não replaya mutação financeira/pedido.
5. Timeout/erro mantém estado visível com mutação bloqueada e mensagem; recuperação segura é reautenticar/recarregar, não seed/reset.

### 8.9 Atualizar versão

1. Build produz `__BUILD_ID__`, `__BUILD_VERSION__`, `__BUILD_TS__` para servidor/frontend; Socket.IO publica `app_version`, cliente compara igualdade.
2. Service Worker é prompt; `UpdateBanner` mostra “Mais tarde” no Dashboard e realiza ativação manual.
3. **Comportamento atual incompatível:** “Atualizar agora” emite `force_release_all_tables`, finaliza/libera pedidos ativos e continua após timeout de 5s; fora do Dashboard há caminho de reload silencioso.
4. Contrato vigente deste documento: separar update de limpeza, remover/substituir a chamada destrutiva ou obter decisão explícita antes de qualquer alteração. Não tratar como seguro apenas porque linhas não são deletadas.

### 8.10 Logo/branding

1. UserPanel carrega metadata e GET autenticado; UI rasteriza/limita logo.
2. Serviço valida PNG/JPEG/WebP, tamanho/dimensão, salva Storage com caminho tenant+hash e atualiza metadata/Auth.
3. Servidor relê e confirma persistência, publica apenas projeção pública allowlisted e atualiza espelhos `pizzariaConfig/printerConfig`.
4. Refresh migra logo legada/grant grande e retorna sessão limpa. Falha não deve substituir nome/contatos já confirmados nem vazar logo de tenant anterior.

## 9. Regras funcionais e não funcionais

### 9.1 Funcionais existentes

- Tenant do owner é UID Auth; tenant de URL/query não concede acesso.
- Snapshot vazio válido é estado, não gatilho de seed.
- `free` trial é bloqueado em portal/app conforme código, mas não existe política uniforme em todas as rotas.
- Catálogo visível, adicionais e Parquinho reservado têm filtros distintos.
- Pedido finalizado e `paymentLog` permanecem no histórico; baixa/liberação não é delete.
- Pagamento waiter integral e admin integral têm estados diferentes.
- KDS e entrega são estados físicos separados de pagamento.
- Parquinho lança uma unidade por criança e integra ao pedido normal.
- Impressão é efeito downstream; não é transação do pedido.
- Fiscal usa intenção persistida e não deve reconstruir documento por pedido atual.

### 9.2 Não funcionais/contratos técnicos

- **Isolamento:** tenant em Auth/actor, sala, query, cache, select, upsert, RPC e chave.
- **Durabilidade:** pedido/mesa/comanda críticos em RPC/transação; ACK de sucesso somente após commit exigido. Writes não críticos atuais podem ser assíncronos; não prometer mais que o código.
- **Idempotência:** `requestId` em pedido/pagamento; IDs de item; Parquinho por request; entrega por `deliveredAt`/ledger. Não adicionar retry automático a comando financeiro sem reconciliação.
- **Observabilidade:** erro explícito/`error_message`, auditoria e status; não registrar segredos/PII desnecessária.
- **Compatibilidade:** preservar eventos/fields legados enquanto consumidores existem; atualizar tipos, mapper, UI, backend, migrations e testes juntos.
- **PWA/build:** server/frontend devem compartilhar build ID; `index.html/sw.js` sem cache; API/socket fora de fallback SPA.
- **Disponibilidade:** reconexão não deve liberar mutação; shutdown drena filas até limite observado de 8s; configuração live não confirmada.
- **Fiscal:** não expor certificado/senha; paginação e limites de exportação; resultado ambíguo não vira autorizado por inferência.
- **Dados:** alterações são aditivas/migratórias e preservam histórico; nunca reset por deploy.

## 10. Estados, ACK, commit e recuperação

### 10.1 Comandos críticos com ACK estruturado

O conjunto observado em `ackCommandEvents` é `new_order`, `add_item_to_order`, `pay_items`, `confirm_baixa`, `force_release_table`. O cliente `sendOrderCommand/runOrderCommand` inclui tenant/request ID/scope, timeout sem retry cego e reconciliação por snapshot. Novos comandos críticos devem entrar explicitamente nesse contrato.

### 10.2 Outros eventos

`remove_item`, `apply_discount`, `link_tables`, `transfer_table`, `transfer_items`, `reopen_order`, `close_table`, `set_order_guests` e alguns CRUD têm ACK ausente/semântico incompleto ou toast otimista. Isso é status AS-IS, não garantia de falha; alteração deve decidir se precisa ACK/durabilidade antes de mudar UX.

### 10.3 Commit e barreiras

- `commitCriticalOrderState`/`order_state_commit` grava pedido + entidades com tenant, locks e `expected_current_order`.
- PostgreSQL usa `BEGIN`, `FOR UPDATE`, `COMMIT/ROLLBACK`.
- Supabase RPC exige migração/grants e PKs compostas.
- `saveToSupabase`/`enqueueWrite` serializam por tenant/coleção/registro e usam debounce; isso não é journal nem confirmação de durabilidade.
- `kitchen-core` aguarda save de ordem antes de broadcast e restaura em erro.
- `new_order`/`add_item_to_order` possuem trecho que agenda commit sem await antes de efeitos; é prioridade de confiabilidade a tratar com cenário focal.

### 10.4 Recuperação segura

Reautenticar, renovar snapshot, drenar writes, retornar erro e preservar dados. Não resolver timeout com retry automático financeiro; não converter snapshot vazio em seed; não usar `fix-tables`/reset para “recuperar” deploy; não anunciar sucesso antes de confirmar persistence quando o contrato o exigir.

## 11. Configurações e integrações — somente nomes e condicionantes

Nomes observados, sem valores: `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `ALLOWED_ORIGINS`, `NODE_ENV`, `AGENT_SECRET`, `ADMIN_DEV_USER`, `ADMIN_DEV_PASS`, `RESEND_API_KEY`, `RESEND_FROM`, `GEMINI_API_KEY`, `GOOGLE_APPLICATION_CREDENTIALS`, `FIREBASE_CONFIG`, `CERT_ENCRYPTION_KEY`, `PDV_TEST_RESET_ON_DEPLOY`, `PDV_IMAGE`, `DB_PASSWORD_1`…`DB_PASSWORD_5`, `DOMAIN_1`…`DOMAIN_5`, `DISABLE_HMR`.

Condicionantes relevantes:

- Supabase Auth/Storage/DB e service-role são necessários para owner, APIs privadas, carga e backups; valores live não foram verificados.
- `DATABASE_URL` seleciona caminho PostgreSQL local/default, sem paridade multi-tenant demonstrada.
- `CERT_ENCRYPTION_KEY` condiciona cifragem do A1; sem ela o código indica fallback que requer decisão operacional.
- `AGENT_SECRET`/pareamento e hardware condicionam agente/impressão.
- `RESEND_API_KEY`/`RESEND_FROM` condicionam ativação/admin e rota fiscal, mas e-mail fiscal permanece adiado.
- Flags `pizzariaConfig`: `enabled`, `comandasEnabled`, `numTables`, `numComandas`, `kdsEnabled`, `kdsScanToken`, `waiterCanPay`, `waiterCanPayAndClose`, `waiterCanCancelItem`, `pixEnabled`, `pixApiKey`, `infiniteTapEnabled`, `infiniteTapHandle`, `infiniteTapDocument`, `parquinhoEnabled`, `parquinhoPrice`, `clientSessionTimeoutMin`, `cashRegisters`, tempos de alerta e fiscal.
- `PDV_TEST_RESET_ON_DEPLOY` deve continuar desabilitado; não inferir o valor live.
- Não documentar integração Stone; InfinitePay PIX/InfiniteTap são capacidades codificadas dependentes de configuração/dispositivo, não prova de liquidação.
- SEFAZ, certificado, bucket, RLS, RPC, migrações, Resend, agent, Bluetooth, BarcodeDetector, Capacitor e APK são não verificados em execução.

## 12. Riscos e dívida técnica observados

Sem pontuação arbitrária; itens abaixo são evidências/decisões pendentes, não classificação automática de vulnerabilidade:

1. UpdateBanner ainda chama `force_release_all_tables` antes de update e pode finalizar/liberar pedidos ativos.
2. Docker/Compose/Caddy têm divergência 3000/3001; healthcheck usa `/health` e código `/api/health`.
3. `new_order`/`add_item_to_order` iniciam commit crítico em background em trecho observado; efeitos/ACK podem preceder durabilidade.
4. Eventos de remoção, desconto, agrupamento e transferências não compartilham ACK/commit semântico central; alguns broadcasts são anteriores a saves.
5. CRUD catálogo/estoque/pizza usa persistência assíncrona/broadcast-first e feedback otimista; `bulk_import` não evidencia write durável de todas as coleções de estoque/log no trecho analisado.
6. Desativar rastreamento filtra stockLog em memória sem persistência explícita do log vazio; reload pode reintroduzir histórico anterior.
7. Estoque por pedido/estorno não é transação conjunta com pedido; matching por nome é fallback.
8. Pagamento de waiter não aguarda ACK/requestId explícito no callback; PIX webhook/check e InfiniteTap callback não têm camada completa de tentativa/verificação server-side.
9. `payment_integrations/payment_attempts` existem em schema, mas não têm consumidor localizado.
10. KDS scan tem máquina/classificação divergente do Socket.IO e token depende de tenant carregado em memória; manifest `/kitchen` diverge da rota `/app/kitchen`.
11. `cliente_avaliacao` tem emissor UI sem handler/tabela localizado.
12. Card público “Pedir a conta” emite `call_waiter`, enquanto `request_bill` existe no servidor; contrato precisa decisão explícita.
13. Reservas/PDF usam template global/processo, sem tenant/autorização visível no handler observado.
14. Presença pública tem handlers que não mostram `requireAdminHttp` e confirmação sem filtro tenant explícito no empregado; validar antes de exposição.
15. Financeiro filtra leituras por tenant mas várias mutações usam somente `id`; DDL/RLS do browser diverge do SetupScreen.
16. Fila fiscal de contingência existe, mas não foi localizada chamada/worker de drenagem.
17. Consulta fiscal inicial por chave precisa confirmar filtro `tenant_id` antes de uso multi-tenant confiável.
18. `ALLOWED_ORIGINS` é lido, mas callback Socket.IO aceita qualquer origem no ramo final observado.
19. Backups/timers/topologias/runbooks têm divergências de caminho, nomes, pipefail, paginação e restore; não presumir integridade.
20. Firestore, DotCompany, `src/lib/seed.ts`, validações fiscais e schema inicial são legados/paralelos; não reativar sem decisão.
21. Senha de waiter é comparada diretamente no caminho rastreado; mudança para hash exige migração compatível e preservação de aprovação/cadastro.
22. Configuração de plano é metadata/UI, com IDs `free/pro/essencial/premium` divergentes; não tratar como entitlement/cobrança.
23. Testes textuais podem estar defasados (`test-auth-role.cjs` espera listener legado); nenhuma suíte foi executada.

## 13. Protocolo de mudança segura

Antes de editar código:

1. **Delimitar ID:** escolher domínio e subseção do catálogo (`ORD-07`, `PAY-03`, `PWA-06`, etc.). Registrar situação atual/desejada e se é correção compatível ou mudança de contrato.
2. **Rastrear UI → auth/tenant → estado → API/evento → persistência → consumidores:** localizar entrada, componente, provider, socket/HTTP, handler, helper, mapper, tabela/RPC/migration, broadcasts e todas as telas consumidoras.
3. **Classificar evidência:** implementado, configuração, legado, inferência, não verificado; não transformar recomendação em AS-IS.
4. **Identificar invariantes:** tenant, papel, caixa, estado do pedido, `requestId`, `expected_current_order`, histórico, `paymentLog`, `deliveryLog`, fiscal, sessão pública e Parquinho.
5. **Preparar impacto:** listar IDs afetados, eventos/rotas, schema/migrações, build/PWA, hardware/integradores, rollback/reconciliação e dados que não podem ser alterados.
6. **Escolher barreira:** para pedido/mesa/comanda/pagamento/baixa, commit crítico + ACK; para KDS, persistir antes de broadcast; para menu, snapshot/rollback; para config, preservar patch/branding; para externo, tentativa idempotente e reconciliação.
7. **Não executar operação real:** este PRD não autoriza banco/SEFAZ/pagamento/e-mail/impressão/deploy. Testes focais locais/isolados fazem parte de uma implementação autorizada; não usar produção para testes de escrita.
8. **Atualizar documentação no mesmo PR da melhoria/correção:** atualizar PRD/JSON/guia focalmente com data, PR, commit, IDs, resumo, validação, migrations/config pendentes. Se não houver impacto, justificar literalmente `sem impacto documental`.
9. **Só PR/merge quando solicitado:** a tarefa atual não autoriza modificar repositório, PR ou merge.
10. **Dependências de publicação:** quando a mudança afetar deploy/infraestrutura, confirmar as dependências pertinentes (build, porta/health, réplica, migrações e preservação). Se solicitado apenas PR e merge, encerrar após confirmar o merge; o Easypanel faz o deploy automático. Inspecionar/reiniciar/monitorar a publicação somente se solicitado, sem impor nova auditoria de infraestrutura em toda correção.

## 14. Cenários de aceite e regressão

São cenários de planejamento, não resultados; nenhum foi executado neste levantamento.

- **Auth/tenant:** login válido/inválido; troca de conta durante refresh; init atrasado de A após B; waiter pending/inactive sem snapshot; admin não vira waiter; API com tenant divergente falha fechado; logo de A não aparece em B.
- **Pedido/mesa/comanda:** novo item ocupa e persiste; IDs iguais em tenants separados; ponteiro stale não toca pedido novo; `requestId` repetido não duplica pagamento; baixa libera toda cadeia linked; force release preserva `paymentLog`; agrupamento/transferência recarregam corretamente; deploy/restart não altera histórico.
- **Catálogo/estoque/pizza:** menu vazio não gera seed; visibilidade não apaga histórico; item reservado protegido; drag/import atômico; ajuste com motivo; redução/estorno por `menuItemId`; desligar rastreamento tem política de histórico explícita; pizza nova usa configuração atual sem reprecificar pedido antigo.
- **Garçom/cliente:** auto-login só após aprovação; carrinho enviado não fecha como sucesso antes de ACK definido; menu público não vaza estoque/pedidos; sessão expira/invalida; `order-by-table` tem prova de acesso definida; chamada/cuenta respeita cooldown/contrato; avaliação tem ACK/persistência antes de ser anunciada.
- **KDS:** etapas válidas sem retrocesso; item pago continua até entrega; Parquinho/bebida fora da fila; scan usa mesma classificação; persistência falha sem broadcast; dois garçons entregam uma vez; manifest/rota funcionam no PWA.
- **Caixa/financeiro:** caixa A/B compartilha turno; fechamento bloqueia mesa ocupada; falha de relatório não desfaz caixa; filtros por tenant em leitura e mutação; lote de folha não deixa histórico sem reconciliação; presença de outro tenant é rejeitada.
- **Pagamento:** admin integral libera; waiter integral aguarda baixa; parcial conserva conta; item pago/quantidade inválida rejeita; PIX/manual não cria pagamento fantasma; webhook repetido/tenant errado ignora; InfiniteTap callback de outro pedido/valor não confirma; sem Stone.
- **Impressão:** pedido misto gera uma via por setor; agente offline/USB/TCP/relay; resultado não promete papel; reprint não altera pedido; baixa sem popup preserva pagamento; DANFE usa intenção correta; retry não duplica automaticamente.
- **Fiscal:** GET não devolve certificado; configuração sem novo certificado preserva o existente; numeração separa tenant/modelo/série; pagamento não depende de SEFAZ; rejeição/pending não imprime; reconciliação preserva XML/eventos; ZIP respeita UTC−4/10.000/manifesto; e-mail permanece desabilitado.
- **Sync/deploy/PWA:** build ID igual não mostra update; build diferente sinaliza; update não emite `force_release_all_tables`; `index.html/sw.js` sem cache; healthcheck chega à rota real; shutdown drena; backup parcial é reportado; seeds manuais exigem confirmação e tenant.
- **Parquinho/branding:** request repetido é idempotente; lote falha sem rollback implícito; preço antigo do lançamento permanece; operador não recebe pedido completo; logo salva/retira sem perder metadata e sem atravessar tenant.

## 15. Status de verificação e histórico documental

### 15.1 Status da análise

Todos os relatórios consolidados são revisão estática. Não há número de testes aprovados, lint limpo, build verde, integração live, migração aplicada, deploy validado, impressão física, pagamento ou nota emitida neste trabalho. Os nomes de testes no código são referências de contrato/cenário e permanecem **não verificados em execução**.

### 15.2 Histórico inicial

- **02/12/2026 — snapshot verificado / commit `9d394026...`:** consolidação técnica somente leitura; 15 domínios, rotas, símbolos, entidades, eventos, riscos e guardrails documentados; sem alteração de repo, PR, merge, banco ou ambiente.
- **07/12/2026 — branch `feat/abacatepay-checkout-planos` (base `48aa345`):** implementação completa do fluxo de contratação de planos dinâmicos, aceite obrigatório de Termos sem fidelidade, páginas públicas `/termos` e `/privacidade` com rodapé legal da DELLI PIZZAS LRV LTDA, Checkout Transparente AbacatePay API v2 (Pix e Cartão de Crédito sem boleto), regra de vencimento fixo todo dia 10 + proporcional (>= R$ 15,00) + validação de R$ 1,00 (Opção B para `< R$ 15,00` e contratações no dia 10 com 1ª cheia no próximo ciclo descontando R$ 1,00), webhook idempotente com verificação timing-safe/HMAC, envio automático do código de ativação via Resend com expiração real de 24h e unificação do plano Gratuito para 10 mesas / 30 dias. IDs afetados: `AUTH-01`, `AUTH-04`, `PAY-08` (novo). Validações executadas: `npm run build` (passou), `npx tsx scripts/test-billing-abacatepay.mjs` (11/11 testes aprovados) e zero erros TS nos arquivos adicionados/alterados. Pendências pós-merge: aplicar `supabase/migrations/20261207_billing_abacatepay.sql`, configurar variáveis `ABACATEPAY_API_KEY`, `ABACATEPAY_PUBLIC_KEY`, `ABACATEPAY_WEBHOOK_SECRET` (e opcional `ABACATEPAY_WEBHOOK_PUBLIC_KEY`) no Easypanel e cadastrar o webhook `https://fechaconta.app/api/webhooks/abacatepay?webhookSecret=...` na AbacatePay.
- **Revisões futuras:** registrar data, PR/commit, IDs afetados, resumo, validações realizadas, migrations/config pendentes e decisão de compatibilidade. Código alterado exige atualização focal deste PRD, `MAPA-MODULOS.json` e `GUIA-AGENTE-DESENVOLVEDOR.md`; não prometer atualização automática por agente externo.


## 16. Manutenção contínua do PRD

Esta documentação é um contrato vivo de evolução. Sua manutenção integra cada melhoria/correção solicitada; não exige uma nova análise de toda a aplicação. O agente compara a referência documentada com o código atual e atualiza apenas os módulos e consumidores afetados.

### 16.1 Onde manter a referência

Os três arquivos são disponibilizados como arquivos compartilhados do projeto Manus: `PRD-TECNICO-FECHACONTA.md`, `MAPA-MODULOS.json` e `GUIA-AGENTE-DESENVOLVEDOR.md`. Ainda não estão versionados no GitHub por esta tarefa, que é somente análise/documentação. No próximo PR de implementação autorizado, incorporá-los em `docs/` com os mesmos nomes. Não substituir o `PRD.md` legado sem decisão explícita. Após versionamento, a cópia Git deve acompanhar o código; depois de cada merge, o agente sincroniza os arquivos compartilhados do projeto.

### 16.2 Regra de atualização no mesmo PR

Toda mudança de comportamento, regra, UI, fluxo, permissão, API/evento, estado, persistência, impressão, integração, configuração ou contrato de teste atualiza a ficha e o índice correspondentes no mesmo PR do código. Atualizar o guia somente se o processo de desenvolvimento mudar. Novas funções recebem novos IDs; conservar IDs existentes e registrar descontinuação em vez de reutilizar IDs removidos. Atualizar nomes de arquivos/símbolos e referências quando refatorações os moverem.

Alteração sem impacto no contrato técnico/funcional pode registrar `sem impacto documental`, com justificativa específica na descrição do PR. Isso não dispensa revisar quais seções foram afetadas.

### 16.3 Histórico rastreável e conclusão

Cada revisão registra data, referência de código analisado, PR quando existir, IDs afetados, comportamento anterior/novo, testes executados com resultados reais, migrações, configurações pendentes e limitações. Registrar no JSON `metadata.revision_history` e resumir no histórico do PRD. O SHA é o commit funcional analisado/base do PR; não exigir SHA autorreferente do próprio commit documental. Não marcar deploy/homologação como concluído só porque houve merge ou build.

Antes de encerrar, conferir JSON válido, IDs únicos, índice e fichas correspondentes, referências a arquivos existentes e documentação sem segredos. Se arquivos compartilhados não puderem ser sincronizados, informar a pendência; não afirmar atualização persistente sem confirmação.

### 16.4 Limite da manutenção

A regra é seguida pelos agentes que usam as instruções e os arquivos deste projeto. Não é um monitor de commits nem uma integração automática instalada: alterações externas feitas sem seguir o processo não atualizam o documento sozinhas. Ao retomar, comparar a referência com a main atual e reconciliar as diferenças pertinentes. Um gate de CI/PR pode ser solicitado no futuro, mas não foi instalado nesta análise.


## 17. Fichas técnicas por módulo e função

Cada ficha abaixo conserva os campos técnicos do relatório de domínio. Para a especificação integral de uma função, filtre seu ID no JSON e leia `technical_spec_markdown`. O índice da seção 5 e os IDs destas fichas apontam para a mesma função; campos compartilhados são herdados do domínio no JSON. Caminhos e linhas referem-se ao commit de código identificado na seção 0. As fichas são análise estática, não homologação.

### 17.1 AUTH — Autenticação, tenant, autorização e licenciamento

<a id="ficha-auth-01"></a>

#### AUTH-01 — Landing, login do proprietário e criação da conta

**Finalidade de negócio.** Permitir entrada do proprietário, início de cadastro com plano exibido, recuperação de senha e ativação manual por código.

**Atores/permissões.** Anônimo pode abrir a tela; apenas o grant Supabase confirmado cria a sessão de owner. O código de ativação confirma o e-mail via cliente service-role do servidor.

**Entrada UI/rota.** `LandingPage` carrega o catálogo dinâmico via `GET /api/plans` (com fallback em `src/lib/planCatalog.ts`), exibe o plano Gratuito unificado (**até 10 mesas, 30 dias**) e os planos pagos ativos (ex.: Pro `R$ 240,79/mês`), além de rodapé legal completo com razão social, CNPJ, endereço, suporte e links para `/termos` e `/privacidade` (`src/pages/LegalPage.tsx`, `src/lib/companyInfo.ts`). CTAs apontam para `/login?plan=<slug>`. `LoginPage` inicializa `mode` por `mode=reset` ou `plan` e suporta cadastro em 4 etapas: (1) Escolha do plano + formulário validado (nome/razão social, CPF/CNPJ com dígitos verificadores, WhatsApp com DDD, e-mail e senha), (2) Termos e Compromissos (`src/components/checkout/TermsStep.tsx`) com checkbox obrigatório de aceite, (3) Pagamento Transparente AbacatePay (`src/components/checkout/PaymentStep.tsx`, apenas planos pagos) e (4) Ativação por código de 4 dígitos.

**Arquivos/símbolos.** `LoginPage`, `TermsStep`, `PaymentStep`, `LegalPage`, `fetchPublicPlans`, `calculateSignupBilling`, `validateTaxId`, `validateCellphone`, `registerBillingRoutes`, `signInOwner`, `sendPasswordReset`, `updateUserPassword` (`src/pages/LoginPage.tsx`, `src/components/checkout/TermsStep.tsx`, `src/components/checkout/PaymentStep.tsx`, `src/lib/planCatalog.ts`, `src/lib/billingMath.ts`, `src/server/billing-routes.ts`, `src/lib/auth.ts`).

**Fluxo login.** Clique em “Entrar” → `signInOwner` faz `POST /api/auth/signin` com e-mail/senha → `issueAuthGrant('password')` chama Auth upstream e `migrateGrantBeforeResponse` corrige logo legada/sessão grande antes de responder → browser grava sessão no localStorage do SDK e chama `supabase.auth.setSession` → `App` reage ao `onAuthStateChange`, define `ownerUser` e navega ao portal.

**Fluxo cadastro/ativação — atualizado (checkout + ativação automática).**

*Fluxo autoatendimento (usuário):* Formulário validado → tela de Termos e Compromissos sem fidelidade (`TermsStep`) → `POST /api/checkout/start` valida dados, grava `checkout_sessions` (com senha temporária criptografada via AES-256-GCM e trilha de aceite em `terms_acceptances` com IP/User-Agent/versão) **sem criar usuário definitivo no Supabase Auth antes da confirmação de pagamento** (eliminando bloqueio de e-mail em abandonos). No plano Gratuito (`price_cents = 0`), a conta é provisionada imediatamente e o código de ativação é enviado via Resend. Em planos pagos, abre `PaymentStep` (ver `PAY-08`), e somente após confirmação da API/webhook AbacatePay o backend provisiona o usuário no Supabase Auth, grava `subscriptions`/`subscription_invoices` e dispara o código de ativação de 4 dígitos por e-mail via Resend. Na etapa `activate`, o usuário informa e-mail + código em `POST /api/auth/activate` (com reenvio disponível em `POST /api/auth/resend-activation`).

*Fluxo admin:* No painel `/admin` → aba Ativações → `CreateUserPanel` → `POST /api/dev/create-user` e `POST /api/dev/generate-code` (protegidos por `x-dev-token`) preservados integralmente para provisionamento manual.

`POST /api/auth/activate` aceita `{ userId, code }` ou `{ email, code }`, rejeita contas já confirmadas (`email_confirmed_at`), aplica **expiração real de 24 horas** usando `user_metadata.activation_code_expires_at` (retornando HTTP 410 `code_expired` quando vencido), marca `checkout_sessions.status = 'activated'` e limpa `activation_code` após uso.

**Recuperação/falha.** “Esqueci a senha” usa `supabase.auth.resetPasswordForEmail` diretamente, com retorno para `/login?mode=reset`; a redefinição usa `updateUser` do SDK [src/lib/auth.ts:L218-L237]. Erros de grant são redigidos pelo servidor; a UI mostra mensagem e libera o formulário [src/pages/LoginPage.tsx:L99-L103]. `POST /api/auth/signup` e ativação retornam erros HTTP; envio de e-mail é assíncrono e depende de Resend, sem bloquear o cadastro confirmado [server.ts:L7493-L7498; L7522-L7529].

**Efeitos/dependências.** Supabase Auth, `SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, cliente Auth configurado e, para ativação, `SUPABASE_SERVICE_ROLE_KEY`, `RESEND_API_KEY`/`RESEND_FROM`. Os nomes das variáveis são registrados sem valores.

**Extensão e aceitação recomendada.** Testar grant válido, credencial inválida, usuário não confirmado, refresh rotacionado, ativação com código errado/repetido, ausência do Resend e troca de conta durante a renovação. Não usar e-mails ou contas reais; não considerar o caminho aprovado sem execução.

<a id="ficha-auth-02"></a>

#### AUTH-02 — Sessão owner, refresh proxy, logout e recuperação de metadata

**Finalidade.** Manter a sessão do proprietário sincronizada mesmo quando a chamada direta ao Supabase falha, sem restaurar conta antiga em troca/logout concorrente e sem enviar sessão com logo Base64 grande.

**Arquivos/símbolos.** `auth.ts` (`queueProxyRefresh`, `performProxyRefresh`, `refreshViaProxy`, `removeEstablishmentLogoViaProxy`, `forceLocalSignOut`); `App` (`getSession`, `onAuthStateChange`, `applyProfile`); `FirebaseProvider` (`identifyConnection`, `isUnsafeSocketAuthSession`) [src/lib/auth.ts:L77-L210; L212-L237; src/App.tsx:L570-L618; src/components/FirebaseProvider.tsx:L99-L126; L431-L563].

**Fluxo.** Provider precisa de token para o handshake → tenta `refreshViaProxy` → `/api/auth/refresh` recebe refresh token no body → servidor faz grant, migra logo legada em Storage/Auth, emite grant limpo e redige erros → helper verifica que usuário/refresh token ainda são os mesmos no localStorage → atualiza sessão e dispara `establishment-profile-updated` → Provider usa token somente se tamanho/metadados forem aceitáveis [src/components/FirebaseProvider.tsx:L465-L541; server.ts:L4611-L4657].

**Invariantes.** A operação é deduplicada por chave/token/usuário; uma mudança de sessão, logout ou rotação em outra aba invalida o resultado antigo [src/lib/auth.ts:L97-L119; L158-L195]. O servidor nunca devolve o primeiro grant com metadata legado quando precisa migrar; exige segundo grant limpo [server.ts:L4570-L4605]. A remoção de logo usa `removeLogo=true` e os `fields` da conta já derivada pelo refresh grant; não aceita `tenantId` do browser como identidade [server.ts:L4621-L4638].

**Falhas/recuperação.** Sem Auth/Storage, a rota falha fechada; proxy usa timeout de 15 s e fornece mensagem redigida [src/lib/auth.ts:L148-L205]. Se o servidor tiver rotacionado refresh antes de falhar, o cliente conserva somente o novo refresh em modo `recovery_pending`, não um JWT antigo [src/lib/auth.ts:L167-L177; server.ts:L4647-L4656].

**Testes/cenários.** `scripts/test-auth-proxy-scope.cjs` cobre refresh normal, troca de conta, logout e rotação concorrente sem chamada live [scripts/test-auth-proxy-scope.cjs:L1-L47]. Não executado.

<a id="ficha-auth-03"></a>

#### AUTH-03 — Portal do proprietário, plano e seleção de licenciamento

**Finalidade.** Mostrar identidade da empresa, plano, link do terminal de garçons, abertura do PDV, gestão empresarial, troca de senha e edição cadastral.

**Entrada/símbolos.** `/portal` monta `UserPanel` quando há `ownerUser` e trial não expirado [src/App.tsx:L641-L648]. `UserPanel` inicia `currentPlan` de `ownerUser.user_metadata.plan` com fallback `premium`, calcula trial e usa `handleSelectPlan` [src/pages/UserPanel.tsx:L184-L238].

**Efeitos.** O `plan` lido pelo Dashboard vizinho influencia limites de mesas/garçons/módulos; alteração no metadata precisa manter `ownerUser`, UserPanel, `AppContent`, `Dashboard` e componentes de configuração coerentes [src/App.tsx:L270-L300]. Não há evidência de que mudar plano altere dados existentes; preservar cadastros, pedidos, pagamentos e histórico é invariante de alteração.

**Testes.** `scripts/test-premium-only.ts` verifica a seleção exclusiva de Premium, bloqueio nativo/ARIA e mensagens da UI [scripts/test-premium-only.ts:L10-L29]. O teste é textual/puro e não foi executado.

**Evolução 02/01/2027 — Delivery.** `UserPanel` consulta a permissão privada da conta atual, revalida ao ganhar foco/visibilidade e a cada30s, e mostra **Acessar Modo Delivery** logo abaixo de **Abrir seu PDV**, com o mesmo estilo, somente quando liberado. O clique abre uma aba vazia sincronamente e pede um ticket ao backend; valida origem HTTPS permitida antes de navegar. Troca de conta, desmontagem ou falha impede usar uma resposta antiga. Planos, perfil/logo e abertura do PDV não mudam. Contrato e arquivos em `AUTH-13` e `docs/DELIVERY-IMPLANTACAO.md`.

<a id="ficha-auth-04"></a>

#### AUTH-04 — Acesso à aplicação, trial e bloqueios

**Trial.** `isTrialExpired` retorna `true` quando `user_metadata.plan === 'free'`, `created_at` existe e passaram 30 dias (`src/App.tsx`). `/portal` e `/app/*` mostram `TrialExpiredScreen` e não montam o conteúdo operacional. `TrialExpiredScreen` reconhece `pro` e `premium` como planos pagos (além de `free` com CTA para `/login?plan=pro`).

**Bloqueio local do PDV.** Mesmo com owner autenticado e trial válido, `/app/*` inicia `dashboardLocked` por `sessionStorage` (`pdv_session_unlocked`); `DashboardLockScreen` chama novamente `signInOwner`, grava as chaves de lembrar e libera o provider [src/App.tsx:L561-L568; L651-L667; src/components/DashboardLockScreen.tsx:L13-L34]. Isso é um bloqueio de UI por aba/sessão, não uma nova autorização server-side.

**Dependências/lacunas observáveis.** `/financeiro` exige `ownerUser`, mas não tem o mesmo guard de trial [src/App.tsx:L674-L676]; `/waiter` também é rota independente e o login de garçom não consulta `isTrialExpired` [src/App.tsx:L678-L684]. Não inferir, portanto, uma política uniforme de bloqueio de todos os módulos. Se o objetivo de produto for bloquear Gestão Empresarial e terminal após trial, isso é uma alteração transversal com aceitação específica; se não for, documentar a exceção.

**Recuperação.** Trial expirado só sai pelo logout/novo fluxo de plano; erro de reautenticação fica na tela local. Não há cobrança automática implementada neste caminho.

<a id="ficha-auth-05"></a>

#### AUTH-05 — Handshake administrativo Socket.IO e isolamento de sala

**Finalidade.** Transformar a sessão Supabase do proprietário em ator admin do tenant correto e fornecer snapshot inicial operacional.

**Testes/nota de manutenção.** `scripts/test-auth-role.cjs` verifica várias invariantes de papel/cleanup, mas também procura em `App.tsx` um listener `sendAdminConnect` que não aparece no snapshot; o emissor atual está no Provider. Isso caracteriza teste textual possivelmente legado/desalinhado e exige revisão antes de usá-lo como gate [scripts/test-auth-role.cjs:L11-L33; src/components/FirebaseProvider.tsx:L543-L552]. Não foi executado.

<a id="ficha-auth-06"></a>

#### AUTH-06 — Cadastro, login e aprovação do garçom

**Finalidade.** Permitir que um garçom solicite acesso a um estabelecimento e, após aprovação do owner, opere somente com o próprio ator.

**Dados/invariante.** O RPC `upsert_waiter` grava `id,name,cpf,phone,birth_date,password,status,uid,tenant_id` [supabase/migrations/20261117_waiters_upsert_fn.sql:L1-L29]. O snapshot sanitiza senha, mas o código de login compara a senha armazenada diretamente; não há hashing nessa implementação rastreada. Registrar como fato de implementação e ponto de extensão, sem classificar automaticamente como vulnerabilidade. A migração de `tenant_id` dá default `default` às linhas existentes para preservar dados [supabase/migrations/20261029_add_tenant_id.sql:L1-L23].

**Falhas/recuperação.** Se persistência falha, novo cadastro pending é removido da memória e o ACK retorna erro [server.ts:L2087-L2097]. Se o owner inativa o garçom, o provider desarma readiness e a UI sai do terminal [src/components/FirebaseProvider.tsx:L565-L595; L607-L612].

**Testes.** `server-tests/test-waiter-auth.cjs` cobre ACK após persistência, duplicata sem sobrescrever credencial/status, projeção somente própria, pending sem snapshot, owner que não pode ser rebaixado e projeção sem senha [server-tests/test-waiter-auth.cjs:L142-L258]. Não executado.

<a id="ficha-auth-07"></a>

#### AUTH-07 — Projeção de ator, transição de papel e readiness do garçom

**Finalidade.** Evitar que um Socket.IO compartilhado entre owner e terminal de garçom mantenha privilégios/sala/snapshot da sessão anterior.

**Invariantes.** Mudança de status limpa `readyRef`, `readySocketRef`, `pendingInit` e impede mutações; snapshot pending não vira pronto [src/components/FirebaseProvider.tsx:L329-L347; L565-L595]. `waiter_identify_tenant` não pode retargetear sessão admin pronta [server.ts:L1952-L1967]. `request_init_data` entra na sala somente depois de confirmar admin ou waiter aprovado [server.ts:L1768-L1819].

**Efeitos em vizinhos.** Alterar actor/context, geração ou rooms impacta pedidos, caixa, KDS, impressão, Parquinho e alertas, pois todos passam por `_tid`, `onTenantCommand` ou `io.to(tenant:<id>)`. Alterações devem preservar o bloqueio de comandos durante troca e o ACK de falha `SESSION_CHANGED` [server.ts:L1600-L1615].

<a id="ficha-auth-08"></a>

#### AUTH-08 — Autorização HTTP owner e allowlist de cliente

**Finalidade.** Proteger APIs privadas sem confiar em JWT decodificado, UUID fornecido pelo cliente, token de operador ou sessão Socket.IO.

**Fluxo perfil.** `UserPanel` chama `getEstablishmentProfile`/`saveEstablishmentProfile`, que usam `adminFetch`; a resposta só é aceita se `ok`, `user` e `profile.logo_url` existirem [src/lib/establishment-profile.ts:L60-L134]. APIs fiscais, backup, seed, agente e criação de garçom também usam `requireAdminHttp` com tenant declarado, conforme a allowlist e chamadas no bloco de API [src/lib/admin-http.ts:L4-L24; server.ts:L4832-L4870].

**Testes.** `server-tests/test-admin-http-auth.cjs` cobre token confirmado, JWT forjado, ausência, token opaco, tenant estrangeiro, Auth indisponível, transporte legado e presença do guard em rotas privadas [server-tests/test-admin-http-auth.cjs:L30-L82]. `scripts/test-admin-http-client.cjs` verifica allowlist/header/download sem URL com Bearer; não executado [scripts/test-admin-http-client.cjs:L14-L54].

**Evolução 02/01/2027.** A allowlist same-origin acrescenta somente `/api/delivery/module` e `/api/delivery/launch`. `registerDeliveryOwnerRoutes` usa `requireAdminHttp`/Supabase `getUser`, deriva o tenant do owner e rejeita tenant estrangeiro declarado. Nunca transmite o JWT owner ao domínio Delivery. Proprietário não altera permissões dev; respostas não expõem `access_version`.

<a id="ficha-auth-09"></a>

#### AUTH-09 — Perfil do estabelecimento, logo e branding por tenant

**Finalidade.** Manter dados cadastrais e identidade visual do estabelecimento no metadata/Auth e refletir somente dados públicos apropriados no PDV, impressão e terminal do garçom.

**Falhas/recuperação.** Bucket indisponível, upload inválido, metadata não confirmada e referência pública inválida retornam códigos específicos (`STORAGE_*`, `AUTH_METADATA_*`, `LEGACY_LOGO_UNMIGRATED`); cliente mantém valor visível e mostra toast. Upload pode deixar objeto imutável disponível para retry, sem apagar histórico. A remoção explícita pode retirar legado sem depender de Storage [src/server/establishment-profile.ts:L226-L255; L430-L443; server.ts:L4624-L4638].

**Testes.** `server-tests/test-establishment-profile.cjs` cobre validação raster, bucket, hash/caminho por tenant, idempotência, preservação de metadata não relacionada, falhas de upload/Auth, remoção sem apagar assets, migração legada e referência cross-tenant [server-tests/test-establishment-profile.cjs:L118-L278]. `server-tests/test-establishment-integration.cjs` cobre grant limpo, usuário trocado/grant grande, ACK só após persistência, remoção concorrente, rollback e projeção pública [server-tests/test-establishment-integration.cjs:L72-L116]. `scripts/test-establishment-profile-client.cjs` verifica GET/save, guardas de tenant, rasterização e ausência de gravação legada no browser [scripts/test-establishment-profile-client.cjs:L16-L30]. Não executados.

<a id="ficha-auth-10"></a>

#### AUTH-10 — Administração dev, diretório, ativações e e-mail administrativo

**Finalidade.** Oferecer painel interno para consultar tenants, status online, pedidos, notas, caixas, garçons, ativações pendentes, métricas do servidor e enviar e-mail administrativo.

**Entrada/autorização.** `/admin` monta login `LoginScreen`; `POST /api/dev/login` valida as variáveis `ADMIN_DEV_USER`/`ADMIN_DEV_PASS`, cria token UUID em `Set` de memória e expira em 24 h. O browser guarda apenas o token na `sessionStorage` e envia `x-dev-token` [src/pages/AdminPage.tsx:L204-L234; L89-L99; server.ts:L7651-L7673]. Logout/401 remove o token e volta à tela [src/pages/AdminPage.tsx:L1231-L1252].

**Fluxo de diretório.** `Dashboard` consulta `/api/dev/tenants`; servidor pagina `db.auth.admin.listUsers`, mapeia metadata, `email_confirmed_at`, último login e presença por sockets admin prontos [src/pages/AdminPage.tsx:L1057-L1089; server.ts:L7675-L7705]. Detalhe consulta endpoints por tenant: últimos 50 `orders`, `fiscal_notes`, 30 `cash_register_reports` e garçons da memória ou tabela, todos filtrados por `tenant_id` no backend [src/pages/AdminPage.tsx:L621-L641; server.ts:L7707-L7774].

**Criação e ativação de usuários (atualizado).** `ActivationsPanel` agora inclui `CreateUserPanel` no topo: formulário de nome/e-mail/senha/plano → `POST /api/dev/create-user` → servidor cria usuário Supabase com `email_confirm: false`, armazena código de quatro dígitos em `user_metadata.activation_code` e retorna `{ ok, userId, code, email }` → código exibido em destaque para cópia e repasse manual. Para usuários pendentes listados sem código (campo ausente), botão "Gerar código" chama `POST /api/dev/generate-code` → `{ ok, code }` → código exibido inline. Planos disponíveis definidos na constante `PLANS` em `AdminPage.tsx`; adicionar novo plano exige apenas acrescentar uma entrada ao array [src/pages/AdminPage.tsx].

**Dados/efeitos.** O painel dev tem poder de consulta transversal por tenant; sua autorização é separada da autorização owner e não usa `authorizeAdminRequest`. Alterações nesse mecanismo precisam revisar exposição de diretório, e-mail e dados operacionais conjuntamente.

**Evolução 02/01/2027.** O detalhe em Estabelecimentos inclui **Permissões da conta → Módulo Delivery**, inicialmente desabilitado, por empresa. `GET/PUT /api/dev/tenants/:id/modules` usa o guard dev atual (token HMAC com expiração), verifica o usuário no Supabase Auth e aceita no PUT somente `{delivery:boolean}`. Salvar confirma persistência antes do sucesso; resposta atrasada de outra empresa não muda a seleção atual. Não reutiliza a ficha comercial nem metadata editável pelo owner como autorização.

<a id="ficha-auth-11"></a>

#### AUTH-11 — Persistência tenant-scoped e invariantes de preservação

**Finalidade.** Garantir que o estado carregado/salvo para uma conta não atravesse outra e que gravações concorrentes não sejam reordenadas.

<a id="ficha-auth-12"></a>

#### AUTH-12 — Preservação em deploy e rotas destrutivas manuais

**Política vigente.** A carga documenta explicitamente que deploy/restart não consulta flag, build ou marcador e não limpa pedidos, mesas, comandas, stockLog ou sessões [server.ts:L786-L789]. A imagem final e `.env.example` declaram `PDV_TEST_RESET_ON_DEPLOY=false`; o caminho automático foi removido [docker/Dockerfile:L8-L20; .env.example:L22-L24].

**Evidência de teste não executado.** `server-tests/test-table-reset.cjs` exige ausência dos entrypoints antigos, defaults false, preservação de pedidos/itens/pagamentos/entregas, sessões e marcadores, inclusive quando uma variável antiga seria `true` [server-tests/test-table-reset.cjs:L180-L192; L200-L212; L229-L249].

**Cuidado de alteração.** Ainda existem comandos manuais protegidos por admin, como `reset_system` e `cleanup_test_data`; `cleanup_test_data` remove garçons/pedidos de teste por prefixo e não é o caminho de deploy [server.ts:L2372-L2407; L4092-L4142]. Não reativar, ampliar ou ligar esses handlers a startup/deploy. Qualquer correção no carregamento deve preservar cadastros, pedidos, pagamentos, histórico e sessões, e não pode presumir que variável live do Easypanel esteja configurada como o exemplo.

<a id="ficha-auth-13"></a>

#### AUTH-13 — Permissões da conta e acesso Delivery por estabelecimento

**Finalidade/entrada.** Dev libera o módulo individualmente no ADM; owner autorizado abre o gestor correto em outra aba pelo portal. Delivery continua no repositório `urbano70/fechaconta-delivery`, na Vercel, e PDV no Easypanel. Não integra novos pagamentos/caixa/estoque nesta entrega.

**Código/contrato.** `src/server/delivery-access.ts` registra endpoints owner/dev e usa `config` privada com chave `(tenant_id,id)`. `fc:module-permissions` guarda flag e versão revogável; ausência éfalse e somente dev grava. `fc:delivery-access:<sha256>` guarda ticket90s e sessão8h, nunca token bruto. O Delivery troca o ticket em UPDATE atômico e valida sessão/módulo/versão em toda API administrativa; o tenant vem do contexto, não do primeiro registro, default ou slug arbitrário. O cliente só envia credenciais à allowlist privada same-origin. Ver contrato integral em `docs/DELIVERY-IMPLANTACAO.md` e PRD do Delivery.

**Primeiro acesso.** Boas-vindas motivadoras orientam cardápio, entrega/taxas e entregadores. CTA **Começar configurações** grava `fc:delivery-onboarding` por empresa; GET não marca, confirmação éidempotente e falha mantém mensagem. Não representa configurações concluídas.

**Falhas/segurança.** Permissão desativada ou versão alterada invalida acessos anteriores; replay/expiração não autorizam. Banco/Auth indisponível falha fechado, sem dados demo no gestor. Cardápio, checkout público e entregadores permanecem separados. Nenhuma permissão real éativada por build/deploy. Sem migração ou novo segredo obrigatório; `DELIVERY_APP_URL` server-only éopcional e validada, com allowlist correspondente no cliente.

**Testes/limites.** Fixtures locais de duas empresas e HTTP owner/dev cobrem autorização, persistência, dados preservados, token hash e URL. Demais resultados da integração/build/check estão no registro da revisão e PRs. Sem escrita de teste em produção, pagamento, nota ou hardware. Publicação automática e sessão real não presumidas; reset desabilitado e e-mail fiscal adiado.

### 17.2 DASH — Dashboard operacional e configurações do estabelecimento

<a id="ficha-dash-01"></a>

#### DASH-01 — Contêiner autenticado, sincronização tenant e navegação

**Finalidade de negócio.** Entregar um painel administrativo isolado por estabelecimento, com dados atuais de mesas, comandas, pedidos, garçons, cardápio, estoque, caixa e configurações, sem mostrar estado de conta anterior durante troca de tenant/reconexão.

**Atores e permissões.** Proprietário/admin (`isWaiterMode=false`) via `/app/*`; o provider também suporta terminal de garçom, mas esse é domínio vizinho. `FirebaseProvider` calcula `isAdmin = !isWaiterMode` [src/components/FirebaseProvider.tsx:L128-L136]. Comandos mutáveis dependem de socket conectado, snapshot pronto, online, socket atual e tenant atual (`canMutate`) [src/components/FirebaseProvider.tsx:L183-L185].

**Entrada UI/rota.** `/app/*` → `DashboardLockScreen` → `FirebaseProvider` → `AppContent` → `Dashboard`; `dashboardTab` seleciona a seção. Teclas globais no dashboard: `F2` abre adicionar item, `F4` informa que a impressão ocorre na baixa confirmada, `F8` abre pagamento; `Esc` fecha modais e setas navegam mesas/comandas [src/components/Dashboard.tsx:L1633-L1779].

**Arquivos/símbolos.** `App`, `AppContent`, `FirebaseProvider`, `Dashboard`, `canMutate`, `refreshSnapshot`, `runOrderCommand`, `commandScopeRef`.

**Fluxo.** Ao montar/trocar tenant, o provider limpa fronteira de estado, carrega somente cache daquele tenant, invalida ciclo anterior e aguarda handshake autenticado [src/components/FirebaseProvider.tsx:L205-L260]. Solicita `request_init_data` com `tenantId` e `initEpoch`; aceita somente snapshot que passa `isInitDataAccepted`, socket/época atuais [src/components/FirebaseProvider.tsx:L329-L429]. O servidor entrega `init_data`; estado é aplicado e persistido no cache tenant-scoped. Eventos subsequentes atualizam memória e cache: `update_orders`, `update_tables`, `update_comandas`, `update_cash_register`, `update_my_cash_register_name`, `update_open_cash_register_names`, `update_pizzaria_config`, `update_shift_started_at`, `update_menu`, `update_stock`, `update_stock_log`, `update_waiters`, `relay_print_job`, `error_message`, `auth_error`, `waiter_approved` e `waiter_status_changed` [src/components/FirebaseProvider.tsx:L718-L737].

**Dados/estado.** Cache local contém `tenantId`, mesas, comandas, pedidos, garçons, estoque, log de estoque, menu, caixa, `pizzariaConfig`, turno e buildId; `activeCashRegisterName` usa chave tenant-scoped [src/components/FirebaseProvider.tsx:L82-L97][src/components/FirebaseProvider.tsx:L139-L160]. Logo/branding e `printerConfig` também têm espelho em `localStorage`, mas o perfil confirmado deve prevalecer sobre branding antigo [src/App.tsx:L102-L120][src/App.tsx:L147-L171].

**Regras/invariantes.** Snapshot antigo, sem tenant, de outra conta ou anterior ao handshake não pode limpar estado atual. `canMutate()` falso deve bloquear gravações. O provider não deve usar cache de outro tenant durante troca de conta [src/components/FirebaseProvider.tsx:L216-L255].

**Falhas/recuperação.** Timeout de handshake de 18s produz `syncError` e mantém estado não mutável [src/components/FirebaseProvider.tsx:L441-L456]. `error_message` vira toast; reconexão solicita novo snapshot. Não inventar recuperação por reset: a recuperação segura é renovar/reautenticar e recarregar snapshot.

**Dependências/impactos.** Qualquer mudança em `init_data`, `request_init_data`, estrutura de `pizzariaConfig`, nomes dos broadcasts ou cache afeta WaiterTerminal, KDS, ClientePage, relatórios, impressão e todas as abas do painel. O caminho de identidade/tenant depende de Auth; não foi verificado em execução.

**Extensão/testes.** Adicionar uma nova coleção exige handler do provider, persistência tenant-scoped e limpeza na troca de tenant. Cobertura recomendada: snapshot atrasado de tenant A após login em B; reconexão no mesmo socket; logout/login; cache vazio intencional; `canMutate=false` durante perda de conexão. `scripts/test-menu-isolation.ts` já testa leitura vazia sem seed, IDs iguais em tenants distintos e fail-closed de leitura [scripts/test-menu-isolation.ts:L22-L79] (não executado).

<a id="ficha-dash-02"></a>

#### DASH-02 — Visão geral operacional, mesas/comandas e pedidos recentes

**Finalidade de negócio.** Exibir a operação diária e levar o administrador à conta correta, com grade de mesas/comandas, estados de pedido, alertas de inatividade/chamada e histórico recente.

**Atores/permissões.** Admin autenticado e com snapshot pronto. Ações de pedido, pagamento, transferência, baixa e estorno são comandos Socket.IO do domínio vizinho de pedidos; aqui são pontos de coordenação e não são reimplementados.

**Entrada UI.** Aba `overview`; alternância `Mesas`/`Comandas`, botão de pedidos recentes e `ReservationButton` [src/components/Dashboard.tsx:L4757-L4797]. Cada tile de mesa/comanda seleciona o alvo, abre popup de chamada/inatividade e pode iniciar drag-and-drop de transferência [src/components/Dashboard.tsx:L4810-L4865][src/components/Dashboard.tsx:L4890-L4949].

**Fluxo e estado.** A grade usa `tables`, `comandas`, `orders`, `pizzariaConfig.numTables`, `numComandas`, `comandasEnabled` e limites do plano. A seleção deriva `detailActiveOrder`, ignorando pedidos finalizados; `OrderDetails` recebe os dados, callbacks de pagamento/baixa/remoção/desconto e `fiscalConfig` [src/components/Dashboard.tsx:L1333-L1365][src/components/Dashboard.tsx:L5136-L5163]. O painel de recentes calcula itens ativos, total, pagamentos, pendência e nota fiscal; pode emitir `reopen_order` e navegar para a mesa/comanda [src/components/Dashboard.tsx:L4970-L5114].

**Regras/invariantes.** Mesas/comandas exibidas respeitam plano e configuração; comanda some quando `comandasEnabled=false`. Pedido ativo é associado pelo `currentOrder` quando possível e por fallback `tableId/isComanda`; não usar um pedido de outro tipo. O cálculo de pendência exclui itens removidos/pagos e descontos, e desconta apenas pagamentos parciais [src/components/Dashboard.tsx:L1340-L1365].

**Falhas/recuperação.** Transferência usa ack com timeout no movimento de catálogo; para pedidos, os handlers vizinhos devem emitir estado authoritative. Ao perder socket, não confirmar pagamento/baixa localmente. Chamada de garçom é somente visual/sonora até ação administrativa de atendimento; não deve ser tratada como pedido.

**Testes/aceitação.** Selecionar mesa ocupada, mesa livre com pedido órfão, comanda desativada, limite de plano, pedido após reconexão, chamada e alerta de estoque; garantir que seleção de tenant A nunca exibe pedido de B. Não há execução neste snapshot.

<a id="ficha-dash-03"></a>

#### DASH-03 — Gestão de equipe e onboarding de garçons

**Finalidade de negócio.** Cadastrar/autorizar garçons, limitar equipe pelo plano/configuração e exibir link/QR de onboarding.

**Atores/permissões.** Admin autenticado. Garçom aprovado é ator vizinho e recebe projeção filtrada; aprovação administrativa é `admin_approve_waiter`, recusa/alteração é `toggle_waiter_status`.

**Entrada UI.** Aba `waiters`: `Gestão de Equipe`, `PlaygroundOperatorAccessCard`, card QR/link de cadastro e listas pending/active/inactive [src/components/Dashboard.tsx:L5172-L5221][src/components/Dashboard.tsx:L3680-L3688].

**Fluxo.** `approveWaiter(id)` verifica `effectiveMaxWaiters`, emite `admin_approve_waiter` e, como compatibilidade legada/inferida, tenta `firebaseService.updateDocument('waiters', id, {status:'approved'})`; `denyWaiter` emite `toggle_waiter_status` e tenta o mesmo caminho legado [src/components/Dashboard.tsx:L3690-L3713]. O servidor/admin HTTP também expõe `POST /api/admin/create-waiter`, derivando o tenant do usuário autenticado e rejeitando nome duplicado [server.ts:L7020-L7035].

**Dados/regras.** `waiters[].status` é filtrado como `pending`, `approved`, `inactive` ou `rejected`; limite é `pizzariaConfig.maxWaiters ?? planCfg.maxWaiters` [src/components/Dashboard.tsx:L1835-L1839][src/components/Dashboard.tsx:L3680-L3688]. QR usa `waiterUrl` com tenant no link [src/components/Dashboard.tsx:L3687-L3689]. Senhas não devem ser mostradas em snapshots administrativos; o provider remove `password` da projeção de waiter [src/components/FirebaseProvider.tsx:L329-L347].

**Falhas/recuperação.** O toast de aprovação é otimista antes de confirmação; se Socket.IO/legado falhar, o próximo `update_waiters` deve prevalecer. Não elevar o caminho `firebaseService` a fonte de verdade sem validar backend; o servidor Socket.IO e o snapshot são a referência desta implementação.

**Dependências/impactos.** O limite altera onboarding, acesso ao terminal, performance de garçons, relatórios, auditoria e atribuição de itens. Mudanças de identidade exigem preservar o tenant do proprietário e não aceitar tenant arbitrário do cliente.

**Testes/aceitação.** Aprovação no limite; nome duplicado; aprovação após reconexão; waiter pending não acessa terminal; snapshot não contém senha; tentativa com tenant diferente recebe `TENANT_FORBIDDEN` nas APIs privadas. `server-tests/test-admin-http-auth.cjs` é a referência de auth administrativa (não executado).

<a id="ficha-dash-04"></a>

#### DASH-04 — Estoque, ajustes e alertas de mínimo

**Finalidade de negócio.** Acompanhar insumos associados a produtos, ajustar quantidade com justificativa e notificar estoque baixo.

**Entrada UI.** Aba `stock`, além de controles embutidos em Produtos; estados `stock`, `stockLog`, `stockEdits`, `stockAdjustPending`, motivo e período de histórico [src/components/Dashboard.tsx:L1562-L1567]. A UI emite `update_stock_item` [src/components/Dashboard.tsx:L5484-L5484] e `toggle_stock_tracking` [src/components/Dashboard.tsx:L5625-L5625].

**Fluxo.** Ativar rastreamento em um produto emite `toggle_stock_tracking`; servidor altera `trackStock`, cria item inicial `{quantity:0,minQuantity:0,unit:'un'}` se necessário ou remove estoque/log ao desativar, persiste e transmite `update_menu`, `update_stock`, `update_stock_log` [server.ts:L2805-L2852]. Ajustar quantidade emite `update_stock_item`; servidor atualiza `stock`, cria entrada de log limitada a 100, transmite `update_stock_log`/`update_stock`, persiste `config` com `stockLog` e o item de estoque, e escreve auditoria [server.ts:L2854-L2883].

**Dados/tabelas.** Estado persistido usa coleção/tabela `stock` e registro `config` identificado como estoque/log; o menu embute `trackStock`. O log guarda `id`, `itemName`, `change`, `reason`, `timestamp` [server.ts:L2863-L2877]. Não confundir `stockLog` com histórico fiscal ou pedido.

**Regras/invariantes.** Ajuste de quantidade deve manter motivo default (`Entrada manual`/`Ajuste manual`) quando omitido; somente `quantity` diferente gera log. Desativar rastreamento atualmente remove o item e filtra log em memória, portanto é uma operação de dados, não apenas um toggle visual [server.ts:L2839-L2844].

**Falhas/recuperação.** Persistências são `catch` com log em alguns handlers; broadcast pode ocorrer antes de confirmação de banco. Em alteração futura, manter ordem durable → broadcast ou ack explícito, evitando “sucesso” visual sem persistência. Não reconstruir estoque automaticamente após deploy; usar backup e revisão administrativa.

**Dependências/impactos.** `applyStockReduction` do pedido, catálogo, importação, relatórios e alertas de operação dependem de `stock`/`stockLog`. Remover rastreamento pode afetar inventário histórico e deve ser considerado quebra de histórico, mesmo sem apagar pedidos.

**Testes/aceitação.** Ativar/desativar rastreamento; ajuste positivo/negativo com e sem motivo; quantidade igual não cria log; abaixo do mínimo inicial e evento em tempo real; tenant A não vê estoque de B. Não executar neste trabalho.

<a id="ficha-dash-05"></a>

#### DASH-05 — Produtos, categorias e catálogo administrativo

**Finalidade de negócio.** Manter categorias, subcategorias, produtos, visibilidade, tempo de preparo, atributos fiscais e ordem no cardápio.

**Atores/permissões.** Admin Socket.IO (`requireAdmin`). Itens reservados do Modo Parquinho são protegidos por `isPlaygroundReservedItem`/`hasReservedMenuItem`; não são alterados por edição genérica [server.ts:L2587-L2623][server.ts:L2680-L2693].

**Entrada UI.** Aba Produtos, modais de editar/adicionar produto/categoria/subcategoria e drag-and-drop. Os handlers de clique incluem `update_product`, `add_product`, `delete_product`, `add_category`, `update_category`, `delete_category`, `add_subcategory`, `update_subcategory`, `delete_subcategory`, `toggle_item_visibility`, `toggle_category_visibility`, `move_menu_item` [src/components/Dashboard.tsx:L11020-L11020][src/components/Dashboard.tsx:L11289-L11289][src/components/Dashboard.tsx:L11352-L11352][src/components/Dashboard.tsx:L11555-L11565].

**Fluxo.** Edição/adicionar/deletar altera `st.menu`, emite `update_menu`, persiste por `saveMenuToSupabase` e, em alterações de produto, escreve auditoria. Renomear produto sincroniza o nome da entrada de estoque e emite `update_stock` [server.ts:L2587-L2644]. Categorias e subcategorias são alteradas preservando demais campos; categoria de pizza pode gerar subcategorias “Com Borda”/“Sem Borda” a partir de `pizzaSizes` [server.ts:L2646-L2678]. Drag-and-drop exige `canMutate`, envia `move_menu_item` com ack de 10s e não usa estado otimista [src/components/Dashboard.tsx:L1150-L1177].

**Dados/regras.** Categorias podem conter `items` e `subcategories[].items`; itens têm IDs, nome, preço e campos de catálogo/fiscais. Visibilidade usa `visible`; `trackTime` e opções específicas ficam na categoria/subcategoria. Menu exibido exclui `Outros` e categorias de pizza quando modo pizzaria está desativado [src/components/Dashboard.tsx:L1848-L1863].

**Falhas/recuperação.** O servidor emite `error_message` para item reservado; drag sem ack mostra erro e não atualiza local. Algumas ações exibem toast de sucesso imediatamente após `emit`, antes de ack; agente que alterar esse fluxo deve preferir confirmação authoritative.

**Dependências/impactos.** Catálogo alimenta pedidos, KDS, estoque, QR do cliente, item consolidado fiscal, import/export e Modo Parquinho. Alterar IDs/nome da categoria ou forma de `subcategories` impacta `itemConsolidado`, seleção de pizza e sincronização de estoque.

**Testes/aceitação.** CRUD de raiz/subcategoria, visibilidade, mover item, renomear item com estoque, edição de preço/campos fiscais, item reservado do Parquinho, empty catalog após restart sem seed. `scripts/test-menu-isolation.ts` cobre isolamento/seed explícito sem escrita implícita [scripts/test-menu-isolation.ts:L22-L79].

<a id="ficha-dash-06"></a>

#### DASH-06 — Configuração de pizza, sabores, bordas e tamanhos

**Finalidade de negócio.** Configurar catálogo de pizza e permitir que o painel monte itens com tamanho, sabores, bordas e preço.

**Entrada UI.** Modais de edição/adicionar sabor, tamanho e borda; controles de pizza aparecem em Produtos e Operação. Estados reais incluem `pizzaFlavors`, `pizzaCrusts`, `pizzaSizes`, `editingFlavor`, `sizeForm`, `newCrustName` [src/components/Dashboard.tsx:L1541-L1559][src/components/Dashboard.tsx:L1290-L1309].

**Fluxo.** Eventos de servidor: `update_pizza_flavor`, `add_pizza_flavor`, `delete_pizza_flavor`, `update_pizza_crust`, `add_pizza_crust`, `delete_pizza_crust`, `add_pizza_size`, `update_pizza_size`, `delete_pizza_size`, `reorder_pizza_sizes`. Cada handler atualiza memória, transmite `update_pizza_flavors`, `update_pizza_crusts` ou `update_pizza_sizes` e persiste em `pizza_flavors`, `pizza_crusts` ou `config` (`pizzaria`) [server.ts:L2885-L2987].

**Dados/regras.** IDs persistidos incluem prefixo tenant para sabores/bordas. Tamanho é array ordenado em `pizzariaConfig.pizzaSizes`; ordem é significativa. Ao confirmar pizza, o Dashboard escolhe primeiro item de subcategoria compatível com tamanho/borda e preço positivo; soma preço dos slots de sabor e quantidade [src/components/Dashboard.tsx:L3609-L3675].

**Falhas/recuperação.** Persistências individuais usam `catch(console.error)` e podem deixar estado visual antecipado; reconexão/snapshot deve reidratar a fonte durable. Não apagar tamanhos ou sabores como efeito de reset de deploy.

**Dependências/impactos.** Produtos pizza gerados, KDS, alertas de tempo, estoque, emissão fiscal e `itemConsolidado` dependem desses arrays. Mudanças de nome quebram busca por nome/ID e precisam de migração compatível.

**Testes/aceitação.** Renomear sabor/borda, excluir, reordenar tamanho, preço alterado em subcategoria, mistura de sabores e modo sem borda/com borda, isolamento de IDs por tenant.

<a id="ficha-dash-07"></a>

#### DASH-07 — Relatórios operacionais e relatório de caixa

**Finalidade de negócio.** Permitir análise diária e por período, itens, vendas, meios de pagamento, garçons, mesa/comanda, tempo de pedido e caixa.

**Atores/permissões.** Admin autenticado. Dados de pedidos são o snapshot em memória tenant-scoped; relatório de caixa é carregado do servidor por Socket.IO.

**Entrada UI.** Aba Relatórios: data do dia, cards de faturamento/ticket médio/itens, e oito visões `items_specific`, `items_all`, `sales_by_day`, `sales_by_payment`, `waiter_performance`, `table_sales`, `delivery_time`, `cash_register` [src/components/Dashboard.tsx:L5993-L6161]. Filtros incluem início/fim, pagamento, garçom, mesa/comanda, categoria e busca de item [src/components/Dashboard.tsx:L6191-L6317].

**Fluxo de cálculo.** `orders` é filtrado por data ISO; itens removidos são excluídos. Totais de vendas usam soma de `paymentLog`; itens usam `quantity`/`price`; por mesa separa `mesa` e `comanda`; garçons usam `waiterName`. `handlePrintReport` reconstrói esses agregados e abre janela de impressão; não grava no banco [src/components/Dashboard.tsx:L1971-L2040].

**Regras/invariantes.** Não confundir faturamento do dia com relatório de caixa do turno: o primeiro deriva de timestamp/pagamentos no snapshot; o segundo depende de snapshots open/close. `items_all` soma `i.price` como total no código atual; qualquer correção deve ser validada contra `quantity` e histórico antes de alterar semântica [src/components/Dashboard.tsx:L6448-L6488].

**Falhas/recuperação.** Janela popup bloqueada gera toast; resposta de caixa deve apresentar loading/erro e não inventar zeros quando campo não coletado (contrato já coberto pelo teste). Relatório sem dados não deve ser exportado como sucesso.

**Dependências/impactos.** Pedidos/pagamentos, caixa, garçons, estoque e impressão. Alterar `paymentLog`, `status`, `timestamp`, descontos ou categorias muda números históricos apresentados; qualquer alteração precisa ser acompanhada pelo domínio `cash-finance-reports`.

**Testes/aceitação.** Datas inclusive/exclusive, timezone, turno atravessando meia-noite, pagamento parcial/múltiplo, cancelado/finalizado, item removido, mesa/comanda, popup bloqueado e snapshot de caixa ausente. Testes existentes não foram executados.

**Atualização 30/12/2026 — seção STONE.** O fechamento local e a reimpressão histórica delegam ao mesmo helper `cashRegisterReport.ts`; a seção CARTÕES foi substituída por STONE, com crédito e débito por bandeira e PIX separado. O histórico consome o snapshot salvo: sem identificação Stone disponível, apresenta N/D, sem atribuir cartões manuais à adquirente. O resumo visual do cartão histórico e os demais relatórios não mudam. Contrato e testes focais em FIN-03/PRINT-10.

<a id="ficha-dash-08"></a>

#### DASH-08 — Configurações de salão, comandas, caixa e taxa de serviço

**Finalidade de negócio.** Definir estrutura física/operacional sem permitir alteração de mesas durante caixa aberto, respeitando limites do plano.

**Entrada UI.** Configurações → Salão → “Estrutura do Salão”, número de mesas, máximo de garçons, comandas, número de comandas, branding somente leitura, notificações, caixas e taxa [src/components/Dashboard.tsx:L7109-L7217][src/components/Dashboard.tsx:L7261-L7421].

**Fluxo.** Campos são locais (`localNumTables`, `localNumComandas`, `localMaxWaiters`); `saveSalonConfig` limita mesas/comandas/garçons e chama `firebaseContext.updatePizzeriaConfig` [src/components/Dashboard.tsx:L1403-L1471][src/components/Dashboard.tsx:L1473-L1491]. No provider, o callback usa `sendOrderCommand` com evento `update_pizzaria_config`; só o broadcast persistido do servidor é reaplicado [src/components/FirebaseProvider.tsx:L780-L799]. O provider escuta `update_pizzaria_config` e atualiza/cacheia [src/components/FirebaseProvider.tsx:L297-L301].

**Regras/invariantes.** Salão fica bloqueado quando `isCashRegisterOpen`; limites UI são mesas 1–500, comandas 1–50 e garçons 1–40 [src/components/Dashboard.tsx:L7121-L7167][src/components/Dashboard.tsx:L7186-L7197]. O efeito de plano pode enviar correção de `numTables`, `numComandas`, `comandasEnabled` e pizza, mas deliberadamente não reescreve `kdsEnabled` [src/components/Dashboard.tsx:L1865-L1889].

**Falhas/recuperação.** `savingSalonRef` evita cliques concorrentes; falha do comando gera toast pelo provider. Como a UI usa estado local enquanto edita, reload antes de salvar perde alterações não confirmadas, o que é esperado. Não desbloquear campo só por esconder o aviso: servidor deve continuar validando caixa/tenant.

**Testes/aceitação.** Caixa aberto bloqueia mesas/comandas; limite de plano; salvar idempotente; alteração concorrente de configuração preserva branding; dois dispositivos não abrem caixa com mesmo nome; fechamento remoto notifica dispositivo; taxa refletida somente na baixa autorizada.

<a id="ficha-dash-09"></a>

#### DASH-09 — Operação: modo pizzaria, alertas, KDS, permissões de garçom e InfiniteTap

**Finalidade de negócio.** Ajustar funcionamento do estabelecimento e integrações opcionais que o painel apresenta como flags de tenant.

**Entrada UI.** Configurações → Operação → “Funcionamento”: modo pizzaria, tempos amarelo/laranja/vermelho, inatividade, modo alerta, KDS, “Garçom pode pagar”, “Garçom pode cancelar item”, `TesteDeForgo` e card “Pagamento via InfiniteTap” [src/components/Dashboard.tsx:L7426-L7556][src/components/Dashboard.tsx:L7558-L7603].

**Fluxo.** Toggles chamam `updatePizzeriaConfig` via provider/socket `update_pizzaria_config`. Tempos ficam locais até “Salvar Alertas”, que envia `yellowMinutes`, `orangeMinutes`, `redMinutes`, `inactivityMinutes`; `getPizzeriaTableColor` deriva cor por item pendente, timestamp e turno [src/components/Dashboard.tsx:L1493-L1539]. KDS pode gerar `kdsScanToken` com `crypto.randomUUID()` ao ativar e expõe link `/app/kitchen` e QR de `/kds-scan?token=...` [src/components/Dashboard.tsx:L7490-L7522].

**Dados/regras.** Flags observadas: `enabled`, `alertModeEnabled`, `kdsEnabled`, `kdsScanToken`, `waiterCanPay`, `waiterCanCancelItem`, `infiniteTapEnabled`, `infiniteTapHandle`, `infiniteTapDocument`, `cashRegisters` e limites. O default do provider mantém `kdsEnabled`, `parquinhoEnabled`, InfiniteTap e outros desligados [src/components/FirebaseProvider.tsx:L58-L72].

**Exibir formas de pagamento (30/12/2026).** Em Configuração da forma de pagamento, o switch acessível substitui o seletor anterior e reutiliza `paymentDisplayMode`: ligado/ausente = `all`, desligado = `cash_stone`. O estado salvo é preservado; não há segunda flag conflitante. `updatePizzeriaConfig` usa ACK e broadcast persistido do estabelecimento, recebido tanto pelo Dashboard quanto pelo app do garçom via provider. Falha de salvamento não deve aparentar alteração concluída. A preferência não ativa Stone, não muda permissões do garçom e não altera registros financeiros. Comportamento do modal detalhado em PAY-02.

**Falhas/recuperação.** KDS depende de configuração, token e rota; status visual não comprova que KDS esteja online. Se `update_pizzaria_config` falhar, o provider mostra erro e o broadcast authoritative deve prevalecer. Não gerar novo token em cada render; o código só gera ao habilitar sem token.

**Dependências/impactos.** KDS, alertas, WaiterTerminal, pedidos, caixa, Parquinho e pagamentos. Alterar `waiterCanPay`/`waiterCanCancelItem` muda autorização operacional em domínio vizinho; alterar `enabled` muda o cardápio exibido e a montagem de pizzas.

**Testes/aceitação.** Flag default desligada, ativação persistente, tempos respeitando turno/clock offset, KDS token estável, modo de garçom respeitando flags, InfiniteTap sem alegação de pagamento e falha de Socket.IO sem estado falso.

<a id="ficha-dash-10"></a>

#### DASH-10 — Impressão, comprovante, agente e destino remoto

**Finalidade de negócio.** Configurar impressoras por canal, layout de comprovante, QR de mesa, busca de impressoras e roteamento para outro caixa/agente.

**Entrada UI.** Configurações → Impressão: cartões de impressoras/ESC-POS, agente, scanner, destino de caixa, comprovante, preview, QR das mesas e timeout de sessão cliente [src/components/Dashboard.tsx:L7922-L8152]. Preferências de dispositivo ficam no `localStorage` `printerConfig`, escopadas por `printerConfigTenantId` [src/App.tsx:L63-L100].

**Fluxo de persistência.** `handleSavePrinters` salva configurações do dispositivo; a UI só habilita o botão se `canMutate()` [src/components/Dashboard.tsx:L7952-L7955]. `emitPrint` emite `print_escpos` e inclui `targetCaixaId` quando destino não é local [src/components/Dashboard.tsx:L2617-L2620]. O servidor aceita `register_print_socket`, `request_agent_status`, `scan_printers_request`, `claim_printer_agent`, `get_active_caixas`, `print_escpos`; respostas/listeners incluem `printer_agent_status`, `scan_printers_result`, `agent_code_result`, `printer_agent_pairing_available`, `active_caixas`, `print_result`, `kitchen_print_order`, `cash_register_conflict`, `force_close_cash_register_ok`, `relay_print_job` [src/components/Dashboard.tsx:L2456-L2547][src/components/FirebaseProvider.tsx:L292-L295].

**Teste e impressão de relatório.** `handleTestPrinter` monta bytes ESC/POS com IP/porta ou spooler Windows e emite impressão; não há confirmação de papel impresso além de evento/retorno [src/components/Dashboard.tsx:L1891-L1937]. `F4` não cria recibo: apenas informa que a baixa confirmada é dona do transporte [src/components/Dashboard.tsx:L2622-L2627]. DANFE NFC-e pode usar `adminFetch('/api/fiscal/danfe/:chave')` e ESC/POS; caso contrário abre `/danfe/nfce/:chave` ou `/danfe/nfe/:chave` [src/components/Dashboard.tsx:L2639-L2667].

**Dados/regras.** Preferências de layout incluem largura 50/80mm, fonte, negrito, vias, garçom, data/hora, pagamentos, observação e removidos [src/components/Dashboard.tsx:L7966-L8097]. Nome/endereço/logo vêm do perfil/branding, enquanto preferências de dispositivo permanecem locais. `get_active_caixas` lista somente sockets conectados do tenant [src/components/Dashboard.tsx:L7922-L7949].

**Falhas/recuperação.** Agente offline retorna `scan_printers_result` com erro; ausência de popup ou impressora gera toast. Não tratar `emit` como garantia de impressão. Ao mudar target remoto, confirmar que o caixa destino pertence ao mesmo tenant e continua conectado.

**Dependências/impactos.** Agente local, KDS/cozinha, caixa, pedidos, fiscal/DANFE e branding. Alterar `printerConfig` pode impactar ClientePage e todos os terminais por espelho local; preservar a separação por tenant.

**Testes/aceitação.** Printer TCP e spooler; agente offline/reconexão; QR de mesa; destino local/remoto; layout 50/80mm; F4 sem impressão indevida; DANFE sem segredo na URL; branding de tenant A não vaza para B. Não executar.

<a id="ficha-dash-11"></a>

#### DASH-11 — Dados: backup, importação, seed, correção de mesas e auditoria

**Finalidade de negócio.** Oferecer backup manual, restauração administrativa e ferramentas de reparo inicial; registrar auditoria consultável.

**Entrada UI.** Configurações → Dados: confirmação de importação, `Exportar`, `Importar`, `Atualizar Cardápio`, `Corrigir Mesas`, `Seed DB`, `Auditoria` [src/components/Dashboard.tsx:L8158-L8235].

**Importação — dois formatos.** O handler detecta automaticamente o formato pelo campo `tabelas`: (1) Formato manual/legado (chaves no nível raiz): `menu`, `stock`, `pizzaFlavors`, `pizzaCrusts`, `stockLog`, `pizzariaConfig`, `printerConfig`, `finEmployees`, `finPayments`, `finExpenses`. (2) Formato servidor — versão 2 (gerado pelo backup automático em `src/lib/backup.ts`): dados em `tabelas.*`; normaliza `menu_item_id`→`menuItemId` e `min_quantity`→`minQuantity`; extrai `pizzariaConfig`, `printerConfig` e `stockLog` de linhas `config` pelo sufixo do `id`; mapeia `pizza_crusts` de `{id,name}` para array de strings. Backups baixados do painel administrativo (formato servidor) são compatíveis com o botão Importar das Configurações [src/components/Dashboard.tsx:L8250].

<a id="ficha-dash-12"></a>

#### DASH-12 — Fiscal: configuração do estabelecimento e coordenação de emissão

**Finalidade de negócio.** Configurar emitente, endereço, séries, CSC, certificado A1, ambiente, comportamento de emissão e exportação/documentos fiscais apresentados no dashboard.

**Atores/permissões.** Admin proprietário do tenant via `requireAdminHttp`; endpoints fiscais devem validar token Supabase e tenant. `authorizeAdminRequest` não decodifica JWT nem aceita fallback de token como autorização; verifica usuário pelo Auth e rejeita tenant divergente [src/lib/admin-auth.ts:L62-L77][src/lib/admin-auth.ts:L93-L145].

**Entrada UI.** Configurações → Fiscal carrega `GET /api/fiscal/config/:tenantId` quando abre a aba [src/components/Dashboard.tsx:L8241-L8253]. Campos reais: ambiente, CNPJ, IE, razão social, nome fantasia, CRT, CNAE, telefone, endereço/IBGE, séries NFC-e/NF-e homologação/produção, CSC de homologação/produção e certificado A1 [src/components/Dashboard.tsx:L8266-L8355].

**Dados/tabelas/migrações.** `fiscal_notes` tem `tenant_id`, ordem, modelo, série, número, ambiente, status, chave, protocolo, XML e campos legados; há índice único de numeração por tenant/modelo/série/ambiente [docs/fiscal/migration-fiscal-notes.sql:L5-L40]. `fiscal_series` reserva próximo número por chave tenant/modelo/série/ambiente com função atômica [docs/fiscal/migration-fiscal-series.sql:L5-L42]. `fiscal_note_events` e `autorizado_em` dão suporte a eventos/cancelamentos e exportação [supabase/migrations/20261123_fiscal_xml_export.sql:L5-L39].

**Falhas/recuperação.** Erro de config/certificado retorna HTTP e toast; emissão pode retornar `409` já emitida/pendente, status autorizado/rejeitado, ou `PENDENTE_TRANSMISSAO` para assíncrono [src/components/Dashboard.tsx:L2669-L2704]. Cancelamento/inutilização/reconciliação devem manter nota/evento e histórico; não apagar `fiscal_notes` para “corrigir”.

**Dependências/impactos.** Pagamento, pedidos, cliente/CPF, DANFE, impressão, caixa, XML Edge Function e credenciais de certificado. Alterar séries, ambiente, certificado ou política de emissão é mudança de alto impacto e não deve ser feita só no dashboard sem migração/contador.

**Testes/aceitação.** GET não devolve certificado/segredos; POST preserva certificado quando omitido; tenant divergente rejeitado; homologação vs produção; idempotência de emissão; 409 pendente/autorizada; contingências; cancelamento sem apagar nota; exportação inclui eventos e manifesto sem XML; e-mail só com configuração explícita. Testes `server-tests/test-fiscal-xml-export.ts` e `server-tests/test-establishment-profile.cjs` não foram executados.

<a id="ficha-dash-13"></a>

#### DASH-13 — Perfil do estabelecimento, branding e identificação

**Finalidade de negócio.** Manter nome, endereço, telefone, e-mail, CNPJ e logo usados no portal, painel, cliente e recibo, sem misturar preferências locais de impressora.

**Entrada/caminho.** O Dashboard mostra logo/identificação como somente leitura e encaminha “Editar logo e dados do estabelecimento” a `/portal` [src/components/Dashboard.tsx:L7199-L7207][src/components/Dashboard.tsx:L7966-L7971]. O backend expõe `GET /api/establishment/profile` e `POST /api/establishment/profile` [server.ts:L4497-L4525].

**Fluxo.** O endpoint privado autentica o proprietário, lê/atualiza perfil, publica `update_establishment_profile` com projeção pública; se branding mudar, publica também `update_pizzaria_config` [server.ts:L4465-L4481]. `App` escuta evento Socket.IO e evento DOM `establishment-profile-updated`, atualiza `ownerUser` e refaz GET após autenticação [src/App.tsx:L586-L618]. `FirebaseProvider`/Dashboard mesclam `brandingFromMetadata` em `printerConfig`; preferências de dispositivo continuam no localStorage [src/App.tsx:L102-L120][src/App.tsx:L147-L171].

**Dados/regras.** Perfil público é limitado a `establishment_name`, `address`, `phone_whatsapp`, `establishment_email`, `cnpj`, `logo_url` [server.ts:L4465-L4472]. O parser aceita somente `fields`, `logoDataUrl`, `removeLogo` [server.ts:L4483-L4494]. Logo canônica deve ser curta/tenant-scoped; não transportar metadata privada inteira em broadcast.

**Falhas/recuperação.** Erros retornam códigos de `EstablishmentProfileError`; leitura não faz broadcast para não formar loop [server.ts:L4497-L4506]. Teste existente cobre validação de logo, preservação de metadata não editada, retry, remoção, concorrência e isolamento por tenant [server-tests/test-establishment-profile.cjs:L116-L267].

**Dependências/impactos.** Portal/UserPanel, ClientePage, recibo, DANFE, QR, `pizzariaConfig`, localStorage e Auth. Alterar o contrato de branding pode causar regressão visual em todos os canais; não incluir tokens/metadata privada em novos eventos.

**Testes/aceitação.** Perfil A não aparece em B; atualização com logo e sem logo; remoção explícita não ressuscita logo legada; falha de Storage/Auth não altera metadata; refresh de sessão recupera referência curta. Não executar.

<a id="ficha-dash-14"></a>

#### DASH-14 — Coordenação administrativa, atalhos e PWA

**Finalidade de negócio.** Concentrar ações rápidas e reduzir erro operacional sem criar uma segunda fonte de verdade.

**Testes/aceitação.** Pressionar teclas dentro de input não dispara atalho; Escape não fecha operação errada; F4 não envia bytes; troca de tenant remove listeners/intervalos; preferência de notificação não cruza tenants; PWA não altera estado durable.

### 17.3 ORD — Mesas, comandas, pedidos e baixa

<a id="ficha-ord-01"></a>

#### ORD-01 — Snapshot, escopo tenant e sincronização

**Finalidade de negócio.** Mostrar a ocupação e a conta do estabelecimento correto, sem deixar um snapshot de outra sessão/tenant sobrescrever mesas, comandas ou pedidos visíveis. O módulo é a base para qualquer mutação segura.

**Atores/permissões.** Administrador autenticado usa `admin_connect`; garçom aprovado usa o handshake/identificação de garçom. O servidor aceita comandos somente quando `authContext` prova ator e tenant; o garçom precisa estar aprovado. O wrapper valida `payload.tenantId` contra o tenant da sessão, sessão corrente e geração do socket [server.ts:L1552-L1644].

**Entrada e fluxo.** `FirebaseProvider` é montado com `ownerUser.id` no Dashboard ou `tenant` no terminal de garçom [src/App.tsx:L657-L667, L365-L367]. Ele pede `init_data` depois da autenticação; o servidor carrega o tenant, monta tabelas/comandas/orders e emite snapshot. Cada broadcast recebido passa pelos guards `current()`/`readyRef`; mudança de tenant é uma fronteira dura e o cache é keyed por tenant [src/components/FirebaseProvider.tsx:L216-L239, L329-L414]. Ações UI usam `canMutate()`, que exige socket conectado, snapshot pronto, navegador online, socket correto e tenant correto [src/components/FirebaseProvider.tsx:L183-L194].

**Dados/estado.** Estado local: `tables`, `comandas`, `orders`, `isCashRegisterOpen`, `pizzariaConfig`, `shiftStartedAt`, `currentWaiter`. Persistência/cache: snapshot tenant-scoped no provider; backend: tabelas `orders`, `tables`, `comandas`.

**Invariantes.** Um snapshot sem tenant/época/socket aceitos não deve alterar a tela. O payload do navegador não escolhe o tenant de persistência: a RPC recebe tenant capturado no servidor e não o tenant embutido em `p_order` [server-tests/test-order-command.cjs:L29-L49]. Comando pendente não pode ser continuado depois de troca de tenant/sessão [server.ts:L1576-L1615].

**Falhas/recuperação.** Em `auth_error`, o provider bloqueia mutações, invalida `ready`, tenta nova identificação para admin e força novo login para waiter [src/components/FirebaseProvider.tsx:L649-L685]. Timeout do comando rejeita sem retry automático e chama `refreshSnapshot` [scripts/test-order-command-client.cjs:L129-L142]. A tela pode preservar a última projeção durante reconexão, mas não deve ser considerada mutável até novo snapshot autorizado [src/components/FirebaseProvider.tsx:L614-L647].

**Dependências/efeitos colaterais.** Autenticação, RLS/service role, cache local, Socket.IO rooms `tenant:<id>`, e o `withTenantCommand` que também publica projeção do Parquinho após o comando. Alterar o wrapper impacta todos os cinco comandos ACK, KDS, impressão e o terminal do garçom.

**Extensões e testes.** Novos comandos devem ser incluídos explicitamente em `ackCommandEvents` e usar `onTenantCommand`; não copiar `socket.emit` direto. Cobertura de contrato do cliente está em [scripts/test-order-command-client.cjs:L34-L53, L103-L202]; cobertura de snapshot tenant-scoped/race está em [server-tests/test-server-race-flows.cjs:L195-L239]. Não executado nesta análise.

<a id="ficha-ord-02"></a>

#### ORD-02 — Grid de Mesas

**Finalidade de negócio.** Permitir ao operador localizar uma mesa, ver ocupação e entrar na conta ativa. A grade é uma projeção, não a autoridade durável.

**Atores/permissões.** Administrador no Dashboard vê e opera a grade; garçom aprovado recebe a projeção permitida pelo terminal. A quantidade pode ser travada pelo plano; configuração pode reduzir/expandir conforme `numTables` quando não travada.

**Entrada UI/fluxo.** A aba `Mesas` é exibida no painel de overview; a seleção coloca `selectedTableId`, `isComandaSelected=false` e recalcula `detailCurrentItem`/`detailActiveOrder`. A visibilidade ordena `tables` e filtra pelo limite do plano/configuração [src/components/Dashboard.tsx:L1683-L1693, L4765-L4782]. O clique no detalhe resolve primeiro `currentOrder` e depois procura o pedido ativo por `tableId`; pedido finalizado/aguardando baixa não é usado como pedido adicionável [src/components/Dashboard.tsx:L1338-L1365].

**Estados e regras.** `free` sem `currentOrder` não mostra conta ativa; `occupied` mostra conta; `bill_requested` é ocupada com chamada de conta; `aguardando_baixa` bloqueia lançamento; `linked` mostra vínculo com a mesa final [src/components/Dashboard.tsx:L721-L724; src/types.ts:L97-L102]. O contador operacional considera estados diferentes de `free` [src/components/Dashboard.tsx:L4323-L4327]. Fechamento de caixa recusa se existir mesa ou comanda não livre [src/components/Dashboard.tsx:L4304-L4309].

**Fluxo durável.** Um novo item pode criar/ocupar a mesa via `new_order`; o servidor atualiza em memória, emite `update_orders`/`update_tables`/`update_comandas`, emite KDS/impressão e chama `commitCriticalOrderState` [server.ts:L2551-L2584]. A confirmação de baixa ou force release troca status para `free`, limpa `currentOrder`/`linkedTo` e publica os três snapshots [server.ts:L3844-L3875, L3920-L3950].

**Falhas/recuperação.** Se `currentOrder` estiver stale/nulo, a resolução do pedido por `tableId` é fallback tanto no Dashboard [src/components/Dashboard.tsx:L3361-L3375] quanto no servidor de `add_item_to_order` [server.ts:L3100-L3127]. Em conflito de vínculo, o commit crítico deve rejeitar e não liberar a mesa mais nova; esse cenário está coberto por teste de `expected_current_order` [server-tests/test-order-command.cjs:L89-L101].

**Dependências/efeitos.** Plano/configuração de salão, caixa aberto, pedidos, KDS/print, chamadas do garçom, sessão pública do cliente, histórico e relatórios. Alterar o significado de `free`/`occupied` impacta todas as telas, fechamento de caixa e `/api/order-by-table`.

**Testes/cenários recomendados.** Preservar pedido quando `currentOrder` aponta para pedido finalizado; não liberar mesa por ID de pedido antigo se a mesa aponta para pedido novo; testar tabela sem pedido, mesa vinculada e tabela/comanda com mesmo `id` em tenants distintos. O teste de `close_table` já cobre não tocar outro pedido e vínculos [scripts/test-close-table-sync.cjs:L104-L180].

<a id="ficha-ord-03"></a>

#### ORD-03 — Grid de Comandas

**Finalidade de negócio.** Oferecer a mesma operação de conta para comanda numerada, mantendo separação de projeção, vínculo e persistência em `comandas`.

**Atores/configuração.** A aba só aparece quando `pizzariaConfig.comandasEnabled !== false`; quantidade usa `numComandas` e limite do plano [src/components/Dashboard.tsx:L4776-L4782, L1688-L1693]. O contrato de dados é o mesmo `Table`, mas a flag `isComanda=true` seleciona a coleção e os pedidos com `isComanda=true`.

**Fluxo.** Seleção de comanda usa `selectedComandaId` e `isComandaSelected`; o detalhe resolve `currentOrder` dentro de `comandas` e filtra pedido pelo mesmo `isComanda`. `new_order`, `add_item_to_order`, `pay_items`, `confirm_baixa`, `link_tables`, `transfer_table` e `transfer_items` recebem `isComanda` e o servidor escolhe `_st().comandas` quando verdadeiro [server.ts:L2460-L2473, L3102-L3118, L3462-L3465].

**Regras/invariantes.** Um ID de comanda não deve ser resolvido contra `tables`. Ao liberar, o servidor percorre `st.comandas` separadamente; ao confirmar baixa, a sessão pública da comanda é invalidada com `isComanda=true` [server.ts:L3848-L3875]. Agrupamento/transferência só percorrem a lista do mesmo setor; não há evidência de agrupamento mesa↔comanda cruzado.

**Falhas/recuperação.** O teste de fechamento cobre cadeias de comandas `linked` e garante que somente a cadeia do pedido seja liberada [scripts/test-close-table-sync.cjs:L128-L160]. A criação de pedido resolve cadeia `linked` até o alvo último, evitando gravar no alias [server.ts:L2462-L2473].

**Dependências/efeitos.** Configuração de salão, plano, QR/sessão pública, impressão e relatórios. Não alterar `isComanda` ou a coleção sem revisar todas as consultas por `o.isComanda` e os dois caminhos de baixa.

**Extensões/testes.** Repetir todos os testes de mesa com comanda, incluindo tenant com mesmo ID, agrupamento, transferência de itens, pagamento parcial e baixa. O teste de fechamento já usa a mesma implementação para ambos os setores; ele é evidência estática/offline, não execução aqui.

<a id="ficha-ord-04"></a>

#### ORD-04 — Pedido ativo/conta e resolução do vínculo

**Finalidade.** Abrir a conta correta, exibir itens ativos e manter o pedido histórico intacto quando um ponteiro de mesa ficou obsoleto.

**Arquivos/símbolos.** `detailCurrentItem`, `detailActiveOrder`, `detailHasItems` e `detailPendingAmount` no Dashboard [src/components/Dashboard.tsx:L1338-L1365]; `rowToOrder`/`orderToRow` e `replaceStagedOrderState` no servidor [server.ts:L333-L336, L545-L565]; tipos em [src/types.ts:L79-L95].

**Fluxo de leitura.** Seleção -> `detailCurrentItem` -> procura `orders` pelo `currentOrder` com status não finalizado -> fallback para pedidos do mesmo `tableId`/`isComanda`, ordenados por timestamp. A conta calcula itens não removidos/não pagos, desconto de item e desconto da ordem; pagamentos parciais reduzem o pendente [src/components/Dashboard.tsx:L1350-L1365]. O servidor tem fallback adicional ao adicionar item: ponteiro atual, depois qualquer pedido ativo da entidade; se não encontrar, devolve snapshots atualizados e `ORDER_NOT_FOUND` [server.ts:L3100-L3127].

**Regras.** Pedido finalizado continua em `orders` para histórico. Pedido `aguardando_baixa` é ativo para visualização/baixa, mas não aceita novos itens. O servidor cria novo ID quando o ponteiro aponta para pedido finalizado, preservando o pedido antigo [server.ts:L2494-L2510, L2535-L2584]. O teste de fluxo verifica explicitamente novo ID e histórico preservado [scripts/test-order-release-flow.cjs:L463-L484].

**Falhas/recuperação.** `ORDER_NOT_FOUND`, `ORDER_FINALIZED` e `ORDER_AWAITING_BAIXA` retornam ACK falso com código; o provider recebe snapshot para reconciliar. O cliente fecha ou mantém modal conforme código em `handlePaymentComplete` [src/components/Dashboard.tsx:L2900-L2932].

**Dependências.** Tabelas/comandas, catálogo para preço efetivo, caixa, estoque, KDS, impressão, descontos e pagamento. A mudança na seleção do pedido impacta adição, remoção, transferência, histórico e total fiscal posterior.

**Testes recomendados.** Verificar pedido mais recente quando `currentOrder` está nulo, ordem de timestamps iguais, dois pedidos ativos anômalos e status `paid` legado. Não presumir que o fallback por timestamp substitui um reparo durável de vínculo.

<a id="ficha-ord-05"></a>

#### ORD-05 — Lançar item, convidados, remoção e descontos

**5.1 Lançamento de item**

**Finalidade.** Adicionar item novo à conta ativa ou criar pedido e ocupar mesa/comanda.

**Fluxo.** Se há pedido ativo, chama `runOrderCommand({event:'add_item_to_order', orderId, tableId, isComanda, item})`; caso contrário chama `new_order` com `tableId`, `isComanda`, `items`, `waiterId`, `waiterName` e convidados [src/components/Dashboard.tsx:L3440-L3466]. `order-command.ts` acrescenta tenant/requestId, valida escopo e espera ACK. No servidor, `add_item_to_order` valida caixa, waiter ativo, item, pedido e duplicidade pelo `item.id`, resolve tipo pelo menu, repara ponteiro free/stale, substitui estado e agenda commit crítico [server.ts:L3084-L3197]. `new_order` gera ID diário no servidor, deduplica item em pedido já ativo e emite KDS/impressão/redução de estoque [server.ts:L2438-L2584].

**5.2 Convidados**

`set_order_guests` troca `order.guests`, emite `update_orders` e usa `enqueueWrite`; `set_item_guest` altera `item.guestName`, emite e enfileira o pedido [server.ts:L3199-L3217]. São comandos tenant-scoped pelo wrapper, mas não têm ACK específico nem validação de existência retornada ao cliente. Alterações devem preservar guest de itens e não duplicar convidados.

**5.3 Remoção de item**

**UI.** ADM não abre remoção se item já pago ou se a ordem possui pagamento parcial; confirmação envia `remove_item` com `orderId`, `itemId`, `quantity`, `removedBy:'ADM'` e razão [src/components/Dashboard.tsx:L3282-L3314]. Remover todos envia um evento por item [src/components/Dashboard.tsx:L3316-L3336].

**Invariantes/falhas.** Item pago e pedido com pagamento parcial não podem ser removidos; a remoção parcial deve conservar preço unitário e quantidade residual. O servidor não devolve um ACK de remoção para o cliente: a UI mostra sucesso imediatamente após `socket.emit`, portanto o sucesso visual não confirma persistência. Isso é uma lacuna de feedback, não uma conclusão de perda de dados. Cenários recomendados: duplo clique, falha de save, remoção simultânea, todos removidos, quantidade maior que a atual, e item inexistente.

**5.4 Desconto**

`handleApplyDiscount` emite `apply_discount` diretamente e mostra sucesso imediato [src/components/Dashboard.tsx:L2970-L2973]. O servidor exige admin pelo `requireAdmin`, altera desconto de item ou pedido, salva `orders` e transmite `update_orders` [server.ts:L3745-L3761]. Não há ACK padronizado, validação de faixa visível no handler, nem lock explícito contra desconto concorrente. Qualquer alteração deve sincronizar cálculo do Dashboard e do servidor de `pay_items` [src/components/Dashboard.tsx:L1352-L1365; server.ts:L3400-L3411].

<a id="ficha-ord-06"></a>

#### ORD-06 — Histórico de hoje e pedidos finalizados

**Finalidade.** Permitir consultar a conta encerrada/itens do dia sem apagar pedidos e pagamentos.

**Entrada UI.** O ícone `Histórico de Vendas` abre `isHistoryModalOpen` e, no mesmo clique, busca notas fiscais por `/api/fiscal/notes/:tenantId`; a existência de histórico altera a indicação visual [src/components/Dashboard.tsx:L707-L712]. O modal contextual de hoje é aberto pela conta selecionada e titulado `Histórico de Hoje - Mesa/Comanda` [src/components/Dashboard.tsx:L9783-L9788]. O detalhe mantém itens removidos para exibição/contabilidade, enquanto totais operacionais filtram `removed`/`paid` conforme o caso.

**Fluxo/dados.** A lista operacional vem de `orders` já no snapshot; não há um endpoint de histórico de mesas observado neste domínio. O pedido `finalizada`, seu `paymentLog`, flags de remoção, transferência, desconto e itens pagos permanecem na linha JSON da tabela `orders`. `close_table`, baixa e force release mudam status e vínculos; não devem deletar pedido. `reset_system` documenta explicitamente atualização de pedidos ativos para `finalizada`, embora seja ação destrutiva sobre projeções em memória e manual, não deploy [server.ts:L4103-L4143].

**Convidado no pagamento (30/12/2026).** Na seção Pagamentos do histórico contextual, cada modalidade exibe ao lado o `paymentLog[].payer` registrado, por exemplo `Débito — dade` e `PIX — vovo`, sem repetir o nome abaixo. Nomes longos quebram linha; parcial, caixa, garçom, terminal Stone, horário e valor são preservados. Nome vazio/ausente não adiciona rótulo; não associar pelo valor, posição dos itens ou lista atual de convidados. Registros antigos sem `payer` não recebem preenchimento retroativo. Teste da renderização real: `scripts/test-history-payment-guests.mjs`.

**Dependências.** A busca fiscal e emissão pós-pagamento são vizinhas; este PRD não afirma integração fiscal concluída. `handlePaymentComplete` só agenda efeitos fiscais após ACK durável do pagamento, quando configuração fiscal adequada existe [src/components/Dashboard.tsx:L2934-L2964].

**Falhas/recuperação.** Falha na consulta fiscal é absorvida pelo `.catch(() => undefined)` do clique do histórico; o histórico local continua sendo a fonte de pedidos. Falta um contrato explícito de paginação/limite para muitos pedidos no snapshot. Não inferir que o histórico fiscal e o histórico de pedidos têm a mesma retenção.

**Testes/cenários.** Verificar pedido pago permanece visível depois de baixa/force release, pedido antigo com ponteiro final não é alterado por novo `new_order`, itens removidos continuam auditáveis, `paymentLog` não é duplicado em retry, e duas contas com IDs iguais não misturam histórico. A suíte de fluxo contém preservação de `paymentLog`/flags em force release [scripts/test-order-release-flow.cjs:L279-L339].

<a id="ficha-ord-07"></a>

#### ORD-07 — Pagamento de itens/valor parcial

**Finalidade.** Registrar pagamento por itens ou valor parcial, preservar log de pagamentos e decidir se a conta está aguardando baixa ou pode ser finalizada diretamente.

**Atores/permissões.** Dashboard admin envia `fromAdmin:true` e caixa ativo; waiter pode pagar conforme configuração/terminal e não ganha privilégio de ADM porque o servidor recalcula `isAdminPayment = fromAdmin === true && isAdminForTenant(tenantId)` [server.ts:L3382-L3387]. `onTenantCommand` exige admin/waiter aprovado e sessão atual antes do handler [server.ts:L1606-L1624].

**Fluxo servidor.** `pay_items` carrega tenant, encontra pedido, deduplica por `paymentLog[].requestId`, rejeita finalizado, valida quantidades/itens removidos/pagos, calcula total efetivo e divide item quando pagamento parcial por quantidade [server.ts:L3302-L3379]. Registra `payment` com valor, método, timestamp, tipo (`partial`/`items`), payer, caixa ou garçom; calcula total pago, total de itens e desconto; considera quitado quando arredondado fica dentro de 0,10 do total [server.ts:L3388-L3411].

**Origem do pagador (30/12/2026).** `PaymentModal.resolvePaymentPayer` prioriza o nome digitado. Sem nome digitado, aproveita o filtro de convidado explicitamente selecionado somente se houver itens com quantidade positiva e todos pertencerem ao convidado. `Todos`, seleção mista/desconhecida e divisão apenas por valor não inferem convidado. Callback e identidade da intenção usam o mesmo nome resolvido; retry da mesma intenção mantém `requestId`. O painel Stone recebe o mesmo nome resolvido, sem alterar `amountCents` ou `selectedItems`; filtro antigo não rotula divisão apenas por valor. O servidor continua usando o contrato existente `payerName` → `paymentLog[].payer`, sem alterações em valores, baixa ou banco. Testes de seleção/callback/idempotência em `scripts/test-history-payment-guests.mjs`.

**Falhas/recuperação.** Códigos observados: `ORDER_NOT_FOUND`, `ORDER_ALREADY_FINALIZED`, `PAYMENT_AMOUNT_INVALID`, `PAYMENT_QUANTITY_INVALID`; em pedido ausente o servidor envia snapshots antes do ACK falso [server.ts:L3306-L3315, L3341-L3355]. Retry com mesmo `requestId` retorna sucesso `alreadyApplied` sem segundo log [server.ts:L3317-L3321]. O cliente não repete automaticamente em timeout; deve conferir snapshot/estado antes de qualquer nova tentativa [scripts/test-order-command-client.cjs:L129-L142].

**Efeitos colaterais.** Auditoria, estoque re-deduzido quando item foi devolvido por estorno, emissão fiscal posterior, atualização do Dashboard e, no pagamento admin integral, invalidação da sessão de cliente. A emissão fiscal é downstream do ACK; este documento não confirma Stone nem envio de e-mail fiscal.

**Testes/cenários.** O teste de fluxo modela ADM integral, waiter aguardando baixa, parcial sem liberar, pedido finalizado, requestId duplicado e item já pago [scripts/test-order-release-flow.cjs:L341-L405]. O teste de comando verifica `fromAdmin` autenticado, dedupe por requestId e rejeição de finalizado [server-tests/test-order-command.cjs:L190-L199]. Não executado nesta análise.

<a id="ficha-ord-08"></a>

#### ORD-08 — Baixa pós-pagamento

**Finalidade.** Confirmar a baixa de conta já quitada pelo fluxo de garçom, fechar pedido, liberar todas as entidades vinculadas e invalidar a sessão pública.

**Fluxo servidor.** `confirm_baixa` carrega tenant e exige sessão atual; pedido ausente envia snapshots e ACK falso. Se status já é `finalizada`/`paid`, retorna sucesso `alreadyApplied`; se não é `aguardando_baixa`, rejeita. Cria cópia `finalizada`, captura caixa que fechou, coleta todas as mesas e comandas com `currentOrder` igual, usa `expectedCurrentOrder`, rededuz estoque de itens marcados `stockReturned`, aguarda `commitCriticalOrderState`, substitui estado, transmite os três snapshots e invalida sessões [server.ts:L3822-L3875].

**Invariantes.** Não liberar pela mesa selecionada apenas; liberar todas as entidades do mesmo pedido, inclusive aliases/linked. Não criar segundo pagamento nem alterar itens em retry. O ACK de `alreadyApplied` é sucesso de reconciliação, não motivo para novo commit. A RPC protege o vínculo esperado com lock e `tenant_id` [supabase/migrations/20261123_order_state_commit.sql:L39-L75].

**Falhas/recuperação.** `ORDER_NOT_FOUND` e `ORDER_NOT_AWAITING_BAIXA` têm mensagem e snapshot; falha de commit cai no wrapper como `ORDER_STATE_COMMIT_FAILED`/`COMMAND_FAILED`, sem ACK de sucesso [server.ts:L1624-L1636]. O cliente mostra erro e deixa o modal/pedido para nova sincronização [src/components/Dashboard.tsx:L11808-L11820].

**Dependências.** Caixa, estoque, impressão, fiscal pós-pagamento, sessão pública e relatório de vendas. Alterar o momento da impressão é especialmente sensível: o código gera comprovante depois do ACK, mas o transporte efetivo pertence ao domínio de impressão.

**Testes/aceitação.** Confirmar baixa deve finalizar e liberar mesa/comanda; retry não deve fazer segundo commit; baixa de outro tenant/ID igual não deve tocar conta vizinha; conflito de `current_order` deve falhar fechado. O teste offline cobre finalização e retry [scripts/test-order-release-flow.cjs:L407-L427]. Não executar como aprovação.

<a id="ficha-ord-09"></a>

#### ORD-09 — Liberação, estorno e reparo administrativo

**9.1 Force release de uma conta**

**Entrada.** O Dashboard mostra `Liberar Mesa` para pedido ativo e chama `force_release_table` com `orderId` [src/components/Dashboard.tsx:L4514-L4528]. O servidor protege por `requireAdmin`, carrega tenant e usa commit crítico [server.ts:L3887-L3951]. HTTP equivalente: `POST /api/force-release-table` requer `tenantId`/`orderId`, `requireAdminHttp`, carrega tenant frio, executa dentro da fila e retorna JSON com `ok`, status, `alreadyApplied` e quantidade liberada [server.ts:L6905-L6962].

**Regras.** Pedido ativo vira `finalizada` + `forceReleased=true`, sem inserir pagamento; todas as mesas/comandas que apontam para esse pedido ficam livres. Pedido já finalizado conserva `paymentLog`, status e flags e pode somente reparar vínculos residuais. Pedido ausente só pode liberar uma entidade explicitamente fornecida cujo `currentOrder` ainda corresponda ao ID; nunca inferir mesa por ID stale [server.ts:L3895-L3950].

**Falhas/recuperação.** `ORDER_ID_REQUIRED`, `ORDER_NOT_FOUND` e conflito de commit; retry de finalizado sem entidades livres retorna `alreadyApplied`. A API HTTP traduz pedido ausente para 404 e falha de commit para 503/erro codificado [server.ts:L6957-L6962].

**Testes.** O teste offline cobre preservação de histórico/flags, retry sem segundo commit, pedido mais novo não tocado, ausência de pagamento falso e tenant isolation [scripts/test-order-release-flow.cjs:L279-L339].

**9.2 `reopen_order` / estorno**

**Atores.** Admin (`requireAdmin`). O pedido precisa estar `finalizada` e a entidade correspondente precisa estar `free`; caso contrário não estorna [server.ts:L3763-L3779].

**Fluxo.** Clona o pedido para `preparing`, zera `paymentLog`, desfaz cópias de itens pagos quando consegue mesclar com original, devolve estoque e marca `stockReturned`, ocupa a mesa/comanda e faz commit crítico [server.ts:L3781-L3819]. Nova quitação pode rededuzir estoque no `pay_items` admin ou na baixa [server.ts:L3433-L3437, L3860-L3865].

**9.3 `close_table` legado**

`close_table` é `onTenantCommand`, encontra alvo/ultimate target, finaliza pedido, libera todos os vínculos da mesma cadeia, aguarda `saveToSupabase` e só então emite `update_orders`, `update_tables`, `update_comandas` [server.ts:L4008-L4087]. Não está no conjunto ACK; não há retorno semântico para o cliente. O teste dedicado garante que o pedido é finalizado antes do broadcast, que saves carregam tenant e que uma mesa sem pedido/vínculo ainda pode ser liberada [scripts/test-close-table-sync.cjs:L83-L180].

<a id="ficha-ord-10"></a>

#### ORD-10 — Agrupar/mesclar (`link_tables`)

**Finalidade.** Vincular mesa/comanda de origem ao alvo final e, quando há conta na origem, anexar itens/pagamentos/desconto ao pedido do alvo.

**Fluxo servidor.** Encontra origem/alvo na mesma coleção; segue alvo até o ultimate target; se origem tem pedido e alvo tem pedido, concatena itens, junta `paymentLog`, leva desconto de origem apenas se alvo não tem e marca origem `finalizada`. Se alvo não tem pedido, move `sourceOrder.tableId` ao alvo e ocupa alvo. Marca origem `linked`, `linkedTo=finalTarget`, `currentOrder=target.currentOrder` e atualiza aliases que apontavam para a origem [server.ts:L3462-L3527]. Persiste origem/alvo e o pedido do alvo com `saveToSupabase`; depois transmite os três snapshots [server.ts:L3528-L3542].

**Invariantes e efeitos.** A operação é intra-coleção (`tables` ou `comandas`), conserva flags `paid` nos itens concatenados e `paymentLog` da origem. O operador passa a ver a conta do alvo; o fechamento/baixa deve liberar a cadeia inteira.

**Testes/aceitação.** Mesclar origem vazia, origem com pedido e alvo vazio, dois pedidos, aliases em cadeia, pagamento parcial, desconto dos dois lados, item pago e retry/duplo clique. A aceitação segura deve verificar banco após cada save e reconexão, não somente broadcast.

<a id="ficha-ord-11"></a>

#### ORD-11 — Transferência total e transferência de itens

**11.1 Transferência total (`transfer_table`)**

**UI.** Modal mostra `Transferir Mesa/Comanda`; se o alvo está ocupado, o botão é `Mesclar Mesas`; se está livre, requer razão [src/components/Dashboard.tsx:L9582-L9622, L9749-L9763]. `handleTransferTable` emite origem, destino, setor e razão, fecha modal, seleciona destino e mostra sucesso imediato [src/components/Dashboard.tsx:L2998-L3013].

**Invariantes/limitações.** O servidor não bloqueia pagamento parcial nem itens pagos na transferência total e não combina `paymentLog` explicitamente quando mescla dois pedidos. O pedido fonte removido da memória não é apagado por uma operação durável observada; `saveToSupabase` pode conservar uma linha histórica que volta em reload. Isso é comportamento legado/incompleto, não uma afirmação de que ocorra em todo backend. O evento não tem ACK semântico.

**11.2 Transferência de itens (`transfer_items`)**

**UI.** O modal lista itens transferíveis `!removed && !paid`, impede itens já pagos e permite selecionar IDs; envia `sourceTableId`, `targetTableId`, `isComanda`, `itemIds` [src/components/Dashboard.tsx:L9613-L9622, L9749-L9755, L3016-L3039].

**Falhas/recuperação.** Entidade/pedido/itens inexistentes apenas geram `console.warn` e retorno; não há ACK/erro estruturado para UI, que mostra toast antes da confirmação de persistência. Falha no save após broadcasts pode deixar projeção otimista. Não há commit atômico entre todos os registros. Alterar exige definir contrato de retry e idempotency key antes de adicionar reenvio.

**Dependências.** Histórico (item original removido), estoque (não há redução/devolução no handler de transferência), pagamento parcial, impressão/KDS e status da mesa. Testes recomendados: transferência parcial, todos os itens, destino ocupado, origem linked, erro intermediário de save, reload e IDs string/número.

<a id="ficha-ord-12"></a>

#### ORD-12 — Solicitar conta e sessão pública

**12.1 Solicitação de conta**

`request_bill` recebe `tableId`/`isComanda`, marca entidade `bill_requested`, salva a coleção correspondente, transmite snapshots e emite `bill_requested` com timestamp [server.ts:L4008-L4017]. A UI/garçom que dispara o evento está fora do núcleo Dashboard analisado; o domínio deve preservar o status até pagamento/baixa ou outra ação explícita. Não há ACK do evento. O Dashboard reconhece `bill_requested` como status ocupado [src/components/Dashboard.tsx:L721-L724].

**12.2 Sessão pública cliente**

As rotas observadas são `GET /api/cliente-session/:tenantId/:mesaId` com `?comanda=1` e `/validate` com `token`/`comanda=1` [server.ts:L4730-L4745]. A sessão é ativada ao criar/atualizar pedido e invalidada depois de pagamento ADM integral ou baixa [server.ts:L2528-L2531, L3455-L3459, L3873-L3875]. O endpoint de pedido por mesa é `GET /api/order-by-table/:tenantId/:tableId`, que busca apenas pedido não finalizado e não comanda [server.ts:L4719-L4727].

<a id="ficha-ord-13"></a>

#### ORD-13 — Commit durável, chaves tenant e barreiras

**Finalidade.** Fazer a transição pedido + vínculo de mesa/comanda de forma consistente e evitar que write antigo sobrescreva estado novo.

**Dependências/configuração.** `USE_POSTGRES`, pool, cliente Supabase/service role, migration RPC, chaves compostas e RLS precisam existir no ambiente. Este snapshot não prova que a migration foi aplicada no banco live. `20261201_enable_rls_all_tables.sql` declara que backend usa service role e que anon/authenticated são bloqueados [supabase/migrations/20261201_enable_rls_all_tables.sql:L1-L50].

**Pontos de extensão.** Toda nova transição que muda simultaneamente pedido e entidade deve entrar em `commitCriticalOrderState`/`order_state_commit`; não usar `saveToSupabase` separado para uma operação que requer atomicidade. Manter `expectedCurrentOrder` em liberações e reparos. Não adicionar `tenantId` vindo do navegador dentro do objeto de pedido como fonte de autoridade.

**Testes.** [server-tests/test-order-command.cjs:L29-L188] cobre tenant explícito, rollback PG, conflito, RPC ausente/resposta inválida e barreira de write; [server-tests/test-persistence-races.cjs:L1-L150] cobre onConflict/tenant e filas; [server-tests/test-server-race-flows.cjs:L160-L193] cobre duas aberturas/adições rápidas. São testes no repositório, não executados nesta análise.

<a id="ficha-ord-14"></a>

#### ORD-14 — Limpeza manual, seed e proteção contra reset de deploy

**Reset de deploy.** A rotina automática foi removida: não existe `src/server/test-table-reset.ts`, o loader não deve consultar `PDV_TEST_RESET_ON_DEPLOY`/marcadores e Docker declara `ENV PDV_TEST_RESET_ON_DEPLOY=false` [server-tests/test-table-reset.cjs:L229-L242]. A regra operacional do snapshot é preservar cadastros, pedidos, pagamentos e histórico; deploy habitual é Easypanel após merge, sem presumir que a variável externa foi verificada. Não reintroduzir leitura da flag, marcador de build ou limpeza automática.

**Ações manuais existentes.**

- `force_release_all_tables`: admin, cancela todos os pedidos não finalizados em memória como `finalizada`/`forceReleased`, libera todas as mesas/comandas e persiste/broadcasta [server.ts:L3953-L4006]. É uma limpeza manual ampla, não baixa normal.
- `reset_system`: admin autenticado, captura tenant antes da fila, limpa projeções de pedidos/stockLog, libera entidades, fecha caixa e atualiza pedidos persistidos ativos para `finalizada`; também pode falhar após mudar memória [server.ts:L4092-L4143]. É destrutivo sobre a projeção e não deve ser acionado por deploy.
- `POST /api/fix-tables`: admin, cancela todos os ativos e libera todos os não livres, com persistência assíncrona e resposta `{ok,fixed,cancelled}` [server.ts:L6965-L7017].
- `POST /api/seed-tables`: admin, upsert apenas mesas por `(tenant_id,id)` sem apagar pedidos; é configuração/seed, não fluxo de ocupação [server.ts:L6836-L6864].
- `UpdateBanner` chama `force_release_all_tables` antes de atualização, mas o contrato deve ser tratado como operação administrativa explícita e potencialmente destrutiva, não como prova de reset automático [src/components/UpdateBanner.tsx:L90-L111].

### 17.4 CAT — Catálogo, estoque e configuração de pizza

<a id="ficha-cat-01"></a>

#### CAT-01 — Snapshot, isolamento e entrega do catálogo ao cliente

**Status:** implementado no código; proteção de tenant dependente de handshake/auth/configuração do backend; não verificado em execução.

**Finalidade de negócio.** Entregar ao administrador e ao garçom o catálogo/estoque/pizza corretos da conta, sem substituir um tenant vazio por exemplos de outra conta e sem aplicar updates recebidos antes de o snapshot autorizado estar pronto.

**Atores/permissões.** Administrador recebe o conjunto completo do tenant. Garçom aprovado recebe `menu`, `stock`, `stockLog` e listas de pizza no snapshot, mas só usa catálogo para selecionar itens; mutações de catálogo continuam restritas a admin. O provider define `isAdmin = !isWaiterMode` e bloqueia mutações até conexão/tenant/socket estarem alinhados [src/components/FirebaseProvider.tsx:L130-L185].

**Entrada UI/rota.** `/app/dashboard` recebe os dados do provider [src/App.tsx:L273-L300]. `/waiter` usa `WaiterRoute` com tenant da query ou scanner/localStorage, cria provider em `isWaiterMode` e passa menu/pizza ao `WaiterTerminal` somente após o garçom aprovado [src/App.tsx:L316-L390] [src/App.tsx:L478-L537].

**Fluxo clique → serviço → persistência → retorno.**

1. O socket autentica/solicita `request_init_data`; o servidor carrega o tenant e envia `init_data` com `stock`, `stockLog`, `menu`, `pizzaFlavors`, `pizzaCrusts`, `pizzaSizes` e `pizzariaConfig` [server.ts:L1768-L1819].
2. O provider valida tenant, época e socket, atualiza estados e cache local por tenant; o menu recebe apenas uma correção de nome para exibição (`Éxodo`/`bebidas` → `Bebidas`) [src/components/FirebaseProvider.tsx:L349-L413] [src/lib/firebaseSync.ts:L142-L146].
3. Alterações persistidas por outro cliente chegam como `update_menu`, `update_stock` e `update_stock_log` e são aceitas somente com provider pronto [src/components/FirebaseProvider.tsx:L307-L321] [src/components/FirebaseProvider.tsx:L718-L729]. Pizza chega por `init_data`/eventos dedicados e atualiza estados locais de `App.tsx` [src/App.tsx:L173-L200] [src/App.tsx:L478-L514].

**Dados/estado/tabelas.** `TenantState` mantém `menu`, `stock`, `stockLog`, `pizzaFlavors`, `pizzaCrusts`, `pizzaSizes` e `pizzariaConfig` em memória [server.ts:L191-L210]. O catálogo multitenant é lido de `menu`, estoque de `stock`, sabores de `pizza_flavors`, bordas de `pizza_crusts`; histórico é carregado de `config` com ID `${tenantId}:stockLog`, tamanhos de `config` `${tenantId}:pizzaria` [server.ts:L760-L773] [server.ts:L900-L918].

**Regras/invariantes.** `resolveTenantCatalogRead` exige tenant não vazio, lista válida e todos os rows com `tenant_id` exatamente igual ao tenant solicitado; erro ou payload malformado lança e não cai em seed [src/lib/menuIsolation.ts:L11-L35]. `tenantScopedCatalogId` usa `${tenant}:${id}` para IDs duráveis [src/lib/menuIsolation.ts:L38-L44]. `maySeedEmptyTenantCatalog` só retornaria verdadeiro em leitura bem-sucedida vazia com ação explícita de administrador [src/lib/menuIsolation.ts:L46-L56]. O carregamento de tenant autenticado vazio publica vazio; não deve recriar exemplos por restart/deploy, conforme a regra codificada e o teste de isolamento [scripts/test-menu-isolation.ts:L22-L31] [scripts/test-menu-isolation.ts:L45-L77].

**Dependências/efeitos colaterais.** O cache local pode servir visualização inicial do mesmo tenant, mas a fonte autorizada após handshake é o socket. Trocar `transformMenuForDisplay`, `init_data` ou os listeners impacta Dashboard, WaiterTerminal, KitchenDisplay e qualquer consumidor de `menu`. O fallback de defaults ainda existe para o tenant local/default durante boot (`defaultTenantState`); tenants autenticados começam vazios antes da leitura [server.ts:L231-L251].

**Falhas/recuperação.** Erro de leitura não vira seed automático; o provider ignora snapshots antigos/pre-auth e mantém readiness fechado até snapshot válido [src/lib/menuIsolation.ts:L11-L35] [src/components/FirebaseProvider.tsx:L349-L413]. Cache indisponível não impede o socket de ser autoritativo [src/lib/firebaseSync.ts:L130-L138]. Falta de backend/configuração pode deixar estado vazio ou retornar erro; isso não foi exercitado nesta revisão.

**Pontos de extensão.** Alterações de catálogo devem passar por `tenantScopedCatalogId`, `resolveTenantCatalogRead`, `persistSupabaseMenuSnapshot`/`persistPostgresMenuSnapshot` e pelo broadcast `update_menu`; alterações de estoque devem preservar o par `update_stock`/`update_stock_log`; alterações de pizza devem preservar os três eventos dedicados e `init_data`.

**Testes existentes.** `scripts/test-menu-isolation.ts` cobre tenants distintos, IDs locais iguais, vazio intencional, erro de leitura e ausência de escrita. `server-tests/test-menu-drag.cjs` verifica o wiring do provider e WaiterTerminal para `update_menu` [scripts/test-menu-isolation.ts:L41-L79] [server-tests/test-menu-drag.cjs:L147-L153].

<a id="ficha-cat-02"></a>

#### CAT-02 — Categorias, subcategorias e produtos do cardápio

**Status:** implementado no código; persistência de CRUD antigo é assíncrona best-effort; não verificado em execução.

**Finalidade de negócio.** Administrador cria, edita e remove a hierarquia de cardápio, produtos e atributos gerais/fiscais, mantendo a identidade do item e permitindo que o terminal consuma o resultado.

**Atores/permissões.** Somente admin via `requireAdmin`; itens reservados/gerenciados do Modo Parquinho não podem ser editados, removidos ou reclassificados pelos handlers gerais [server.ts:L2587-L2623] [server.ts:L2723-L2803]. Garçom é consumidor; não recebe UI de CRUD.

**Entrada UI/rota.** Aba `Produtos` do Dashboard é renderizada quando `activeTab === 'products'`; há navegação por categoria e, quando pizza está habilitada, âncoras para sabores, bordas e tamanhos [src/components/Dashboard.tsx:L5512-L5581]. Cada linha de item permite editar, excluir, alternar visibilidade e ativar/desativar estoque; categoria permite editar nome/tipo, visibilidade, `trackTime`, opcional milho/ervilha/cebola, criar subcategoria e excluir [src/components/Dashboard.tsx:L5593-L5655] [src/components/Dashboard.tsx:L5660-L5755]. Há modal de novo produto com categoria/subcategoria, nome, preço, ingredientes, preço original, imagem/vídeo e campos fiscais [src/components/Dashboard.tsx:L11053-L11280].

**Fluxo CRUD.**

- **Atualizar produto:** o modal envia `update_product` com `categoryName`, `subcategoryId`, `productId` e `updatedData`; o servidor altera o item dentro da categoria/subcategoria, emite `update_menu`, dispara `saveMenuToSupabase` e registra auditoria `product_updated` [src/components/Dashboard.tsx:L11018-L11048] [server.ts:L2587-L2610]. Se o nome mudou, sincroniza o `name` da entrada de estoque pelo `menuItemId` e emite/persiste `update_stock` [server.ts:L2612-L2621].
- **Criar produto:** o modal exige nome e preço truthy no cliente e envia `add_product`; o servidor cria ID `randomUUID()`, acrescenta em root ou subcategoria, emite `update_menu`, persiste menu e registra `product_created` [src/components/Dashboard.tsx:L11283-L11301] [server.ts:L2625-L2644]. A exigência de preço no cliente não é uma validação de contrato completa no handler.
- **Criar categoria:** o modal envia `add_category` com nome/tipo; servidor aceita tipos `lanches`, `pizzas`, `bebidas`, `porcoes`, `lacarte`, `outros`, caindo para `lanches` em tipo inválido. Categoria `pizzas` gera automaticamente subcategorias `Com Borda` e `Sem Borda` e um item por `pizzaSize` atual, com ID formado por prefixo, índice e timestamp [src/components/Dashboard.tsx:L12035-L12045] [server.ts:L2646-L2678].
- **Editar categoria:** `update_category` recebe nome antigo e patch; o handler sincroniza catálogo gerenciado do Parquinho antes de emitir/persistir [src/components/Dashboard.tsx:L5674-L5703] [server.ts:L2680-L2693]. Os botões de `trackTime` e `mostrarOpcionalMilhoCebola` usam o mesmo evento [src/components/Dashboard.tsx:L5715-L5737].
- **Excluir categoria:** confirmação do browser envia o nome em `delete_category`; o servidor remove a categoria inteira, emite/persiste e bloqueia se contiver item reservado [src/components/Dashboard.tsx:L5740-L5755] [server.ts:L2723-L2729].
- **Subcategoria:** `add_subcategory` recebe nome e `isAdicional`, cria `randomUUID()`, posição no final, visível, `trackTime:false` e `items:[]`; `update_subcategory` aplica patch de nome/visibilidade/tempo; `delete_subcategory` remove a subcategoria [src/components/Dashboard.tsx:L5773-L5818] [server.ts:L2731-L2780]. A exclusão não migra itens para root: eles são removidos junto com a subcategoria no snapshot em memória.
- **Campos fiscais:** o formulário oferece NCM, CFOP dentro/fora do estado, CSOSN, CST, unidade, PIS/COFINS CST e origem; o `update_product` atual envia parte desses campos (`cfop`, `csosn`, `cst`, `unidade`, `origem`, `pisCofinsCst`) e outros gerais [src/components/Dashboard.tsx:L10980-L11014] [src/components/Dashboard.tsx:L11020-L11039]. O tipo `MenuItem` também declara `ncm`, `cfop`, `csosn`, `cst`, `unidade`, `origem` e `pisCofinsCst` [src/types.ts:L123-L144]. O destino fiscal é consumido por domínio fiscal, não analisado aqui.

**Dados/estado.** `MenuCategory` tem `name`, `type`, `visible`, `trackTime`, `mostrarOpcionalMilhoCebola`, `position`, `subcategories` e `items`; `MenuSubcategory` tem `id`, `name`, `position`, `visible`, `trackTime`, `isAdicional` e `items`; `MenuItem` contém identidade, preço, descrição, estoque, visibilidade, mídias e campos fiscais [src/types.ts:L123-L165]. A ordem das categorias é o índice do array/snapshot; a UI ordena visualmente itens de subcategoria por nome antes de renderizar [src/components/Dashboard.tsx:L5593-L5603] [server.ts:L607-L616].

**Regras/invariantes.** O servidor, não o cliente, é a fonte do snapshot alterado. IDs de produto criados são novos UUIDs; edição preserva ID. `categoryName` é usado como chave de localização, portanto renomear categoria e concorrência de comandos merecem cuidado. O `type:'pizzas'` tem semântica própria e não deve ser trocado sem verificar itens/tamanhos. Item reservado do Parquinho é bloqueado por `isPlaygroundReservedItem` e não deve ser usado como produto genérico [server.ts:L2587-L2627] [server.ts:L2701-L2721].

**Dependências/efeitos colaterais.** Renomear produto atualiza estoque; apagar produto não apaga automaticamente um registro de estoque correspondente neste handler — a UI/servidor só remove menu e audita — portanto a relação `stock.menuItemId` pode precisar de fluxo separado. Alterar categoria/subcategoria/visibilidade altera imediatamente o cardápio do garçom e a resolução de tipo usada por KDS/entrega/impressão. Alterar campos fiscais impacta fiscal; não assumir que o domínio fiscal valida os campos aqui.

**Falhas/recuperação.** O CRUD antigo emite `update_menu` antes de aguardar `saveMenuToSupabase`; a função chama `saveToSupabase(...).catch(() => {})` por categoria [server.ts:L607-L616]. Portanto a UI mostra toast de sucesso imediatamente e não há ACK de persistência para `update_product`, `add_product`, categorias, subcategorias, visibilidade ou exclusão. Falha pós-broadcast pode deixar cliente com estado em memória diferente do banco até reload/reconexão. Isso é uma lacuna observável, não classificada automaticamente como vulnerabilidade. O drag e o import têm garantias diferentes e são descritos em CAT-08/CAT-09.

**Pontos de extensão.** Para novo campo de produto, atualizar `MenuItem`, formulários de edição/criação, payload de `update_product`, serialização JSON de `menu`, consumidores do terminal e eventuais consumidores fiscal/KDS. Para mudança de chave de categoria, revisar `menu-drag`, `saveMenuToSupabase`, `findMenuItem` e todos os payloads baseados em `categoryName`.

**Testes existentes.** `server-tests/test-menu-drag.cjs` cobre preservação de objeto/campos no movimento e incompatibilidade pizza; `server-tests/test-catalog-atomicity.cjs` cobre snapshot bulk de menu e IDs tenant-scoped [server-tests/test-menu-drag.cjs:L40-L76] [server-tests/test-catalog-atomicity.cjs:L24-L60]. Não foi identificado nesta revisão teste isolado que exercite todos os handlers CRUD/ACK/falha de persistência.

<a id="ficha-cat-03"></a>

#### CAT-03 — Visibilidade, ordenação de exibição e subcategorias de adicionais

**Status:** implementado no código; disponibilidade ao garçom depende de flags no catálogo e do filtro de item reservado; não verificado em execução.

**Finalidade de negócio.** Controlar o que aparece no cardápio de atendimento sem apagar registros, preservar subcategorias administrativas e oferecer adicionais somente no fluxo de seleção de item.

**Entrada e fluxo administrativo.** Categoria usa `toggle_category_visibility` com `{categoryName, visible}`; item usa `toggle_item_visibility` com categoria, subcategoria, ID e visibilidade [src/components/Dashboard.tsx:L5715-L5722] [src/components/Dashboard.tsx:L5621-L5640]. Subcategoria usa `update_subcategory` para `visible` [src/components/Dashboard.tsx:L5797-L5807]. Cada handler faz patch no array, emite `update_menu` e chama persistência assíncrona [server.ts:L2695-L2721] [server.ts:L2749-L2767].

**Fluxo de consumo no terminal.** `WaiterTerminal` cria `visibleCategories = menu.filter(cat => cat.visible !== false)` e `filteredSubcategories = selectedCat.subcategories.filter(s => s.visible !== false && !s.isAdicional)` [src/components/WaiterTerminal.tsx:L446-L449]. Ao renderizar, itens root e de subcategorias precisam ter `visible !== false` e não ser item de Parquinho; ao clicar, o item vai para `addToCart` [src/components/WaiterTerminal.tsx:L1789-L1818]. Categoria invisível, subcategoria invisível e item invisível deixam de aparecer para o garçom, mas não são apagados do snapshot.

**Regras/invariantes.** Visibilidade é display state; não deve apagar estoque, histórico ou pedidos. Item reservado do Parquinho fica desabilitado na UI do Dashboard e é filtrado do terminal genérico; o servidor também rejeita alterações de visibilidade para esse item [src/components/Dashboard.tsx:L5597-L5613] [server.ts:L2701-L2704]. O filtro de subcategoria de adicionais é separado do filtro de visibilidade e exige ambos: `visible !== false` e `isAdicional` conforme o contexto.

**Efeitos colaterais.** A UI administrativa mostra item oculto com opacidade e selo, mas continua permitindo que o admin o localize; o terminal não o lista. Uma mudança de visibilidade impacta pedidos futuros, não itens históricos já serializados. A alteração de `isAdicional` pode mudar a composição do carrinho sem alterar preço do cadastro-base.

**Falhas/recuperação.** A UI dispara toast sem esperar ACK nos CRUD gerais; em falha de persistência, a reconexão/snapshot é o mecanismo implícito de correção. Não há confirmação específica de que todos os itens de uma subcategoria continuam acessíveis antes de marcar a subcategoria como invisível.

**Testes/aceitação.** Adicionar subcategoria `isAdicional`, garantir que ela não aparece como aba normal, que aparece no modal de quantidade, que o adicional soma preço e persiste no carrinho; ocultar categoria/subcategoria/item e verificar ausência apenas em novos pedidos; reabrir pedido histórico e confirmar que seus itens continuam visíveis no histórico.

<a id="ficha-cat-04"></a>

#### CAT-04 — Rastreamento e manutenção de estoque por produto

**Status:** implementado no código; gravação depende do backend escolhido e do escopo admin/tenant; há lacunas de confirmação/atomicidade no comando atual; não verificado em execução.

**Finalidade de negócio.** Optar por controlar quantidade de itens do cardápio, definir quantidade atual, mínimo e unidade, alertar baixo estoque e associar entrada ao produto por `menuItemId`.

**Entrada UI.** Na aba `Produtos`, cada item tem toggle de estoque. Ao ativar, o cliente envia `toggle_stock_tracking` com `menuItemId`, categoria, subcategoria e `enabled`; ao desativar, envia o mesmo evento [src/components/Dashboard.tsx:L5617-L5631]. A aba `Estoque` informa que o rastreamento é ativado em Produtos e, se vazio, oferece retorno à aba [src/components/Dashboard.tsx:L5362-L5403].

**Fluxo de ativação/desativação.**

1. `toggle_stock_tracking` verifica item reservado; altera `trackStock` no menu [server.ts:L2805-L2829].
2. Ao ativar, encontra o item em root/subcategoria e, se não houver entrada, cria `{id, menuItemId, name, quantity:0, unit:'un', minQuantity:0}`, adiciona em memória e persiste a linha `stock` [server.ts:L2831-L2838].
3. Ao desativar, remove da lista em memória e filtra do `stockLog` as linhas pelo `itemName`; também faz delete em `stock` por ID `${tenant}:${menuItemId}` [server.ts:L2839-L2844].
4. Em ambos, emite `update_menu`, `update_stock`, `update_stock_log`, persiste menu e audita `stock_tracking` [server.ts:L2846-L2851].

**Fluxo servidor/persistência.** `update_stock_item` localiza pela chave `menuItemId ?? id`; se não encontra, retorna sem ACK/erro. Atualiza quantidade, mínimo e unidade, gera entrada de log somente quando a quantidade muda, mantém no máximo 100 entradas, emite `update_stock_log` e `update_stock`, salva `config.stockLog` e salva a linha de `stock` [server.ts:L2854-L2883]. O adaptador PostgreSQL converte `menuItemId` para `menu_item_id`, usa `quantity`, `min_quantity`, `unit`, `history` e grava com conflito `(tenant_id,id)` [src/db-pg.ts:L63-L81] [src/db-pg.ts:L149-L159].

**Dados/invariantes.** `StockItem` declara ID, nome, quantidade, unidade e mínimo [src/types.ts:L115-L121]; o schema tem `menu_item_id NOT NULL`, quantidade/mínimo numéricos default 0, unidade default `un` e `history` JSONB [supabase/schema.sql:L65-L74]. A regra visual de baixo estoque é `quantity <= minQuantity`; o servidor só produz alerta de transição quando o novo valor cruza para `<= minQuantity` e o anterior estava acima [src/components/Dashboard.tsx:L5421-L5425] [server.ts:L1254-L1272]. A UI não permite número negativo, mas o handler não faz validação explícita equivalente: alterações programáticas ou outro cliente podem enviar valor diferente do contrato da tela.

**Falhas/recuperação.** O cliente limpa `stockEdits` e mostra sucesso antes de ACK/persistência. `update_stock_item` captura erro de persistência apenas em `catch(console.error)` e já atualizou/emitiu estado; reload pode corrigir visualização, mas não há rollback explícito. Ao reduzir, fechar o modal sem confirmar deixa edição local pendente; ao confirmar, o motivo é obrigatório na UI, mas o servidor aplica fallback `Ajuste manual` quando ausente [server.ts:L2863-L2877].

**Testes existentes/lacunas.** `server-tests/test-persistence-races.cjs` cobre snapshots, fila de escrita, falha observável e tenants com IDs iguais, mas usa pedidos como fixture e não valida toda a UI de estoque [server-tests/test-persistence-races.cjs:L80-L141]. Não foi encontrado teste dedicado de toggle, motivo obrigatório, alerta de transição, colisão por nome ou falha pós-broadcast. Recomenda-se cobrir esses casos e a ausência de ACK.

<a id="ficha-cat-05"></a>

#### CAT-05 — Redução/estorno por venda, alertas e histórico de estoque

**Status:** implementado no código; dependente do fluxo de pedidos/baixa, que é domínio vizinho; histórico é limitado a 100 e parte é guardada em `config`; não verificado em execução.

**Finalidade de negócio.** Atualizar estoque quando o pedido é lançado/estornado, preservar trilha curta de movimentação, alertar o Dashboard quando cruza mínimo e permitir consulta/exportação/impressão visual do histórico.

**Entrada/evento.** O caminho de criação de pedido chama `applyStockReduction` depois de atualizar/persistir o estado crítico do pedido [server.ts:L2570-L2584]. O estorno chama `applyStockReturn` no fluxo de cancelamento/remoção do domínio de pedidos; aqui ficam documentados somente seus efeitos de estoque [server.ts:L1295-L1328]. O cliente assina `stock_low_alert` no Dashboard e, no primeiro carregamento não vazio, calcula itens abaixo do mínimo [src/components/Dashboard.tsx:L1206-L1227].

**Fluxo de baixa.** `applyStockReduction` percorre itens, encontra entrada pelo `menuItemId` ou por nome, subtrai `item.quantity || 1`, cria log `Venda`, atualiza stock, emite `update_stock_log`/`update_stock`, emite `stock_low_alert` se cruzar o mínimo e salva cada linha [server.ts:L1254-L1293]. `applyStockReturn` faz o inverso com razão `Estorno de pedido`, limita o log a 100, emite e persiste [server.ts:L1295-L1328]. Se não houver entrada, nada é reduzido; não há erro nesse helper.

**Dados/regras.** Log tem, na prática, `id`, `itemName`, `change`, `reason`, `timestamp`; estoque de pedido usa preço/quantidade de item somente para consumo, não há composição de receita por ingrediente. Histórico é salvo em `config` com `stockLog`; no carregamento, o servidor só substitui o array se `data.stockLog.length` for truthy [server.ts:L916-L919]. Portanto um histórico persistido vazio não gera broadcast de substituição no ramo mostrado; clientes podem manter cache anterior até outro snapshot/fluxo. Isso é uma lacuna observável a testar.

**Dependências/efeitos colaterais.** O lançamento/estorno de pedido, cancelamento e baixa podem alterar estoque; uma mudança no domínio de pedidos pode duplicar ou omitir redução se o helper for chamado em outra etapa. O matching por nome é fallback e pode atingir o registro errado em nomes duplicados; preferir `menuItemId` em novos fluxos. O histórico de estoque exibido no Dashboard não é o mesmo que `StockItem.history` do schema, pois o runtime grava `config.stockLog` [supabase/schema.sql:L65-L74] [server.ts:L1281-L1292].

**Falhas/recuperação.** Persistência de estoque/log é fire-and-forget em redução/retorno; se falhar, o pedido pode continuar durável e o estoque em memória/broadcast pode divergir. Não há reconciliação transacional entre pedido e estoque no helper. Desligar rastreamento filtra log apenas em memória e emite `update_stock_log`, mas não chama `saveToSupabase('config', {stockLog: ...})` antes de retornar [server.ts:L2839-L2851]; no reload, o log persistido anterior pode reaparecer. Isso deve ser tratado como lacuna observável de preservação de histórico, especialmente porque a regra do produto exige preservação de históricos.

**Testes/aceitação.** Criar pedido com quantidade >1 e item por `menuItemId`; confirmar decremento, log e alerta cruzando mínimo. Estornar e confirmar incremento/log. Repetir item por nome duplicado e confirmar comportamento ou bloquear ambiguidade. Simular falha de write sem apagar pedido. Desligar/religar rastreamento e verificar política explícita para histórico, evitando apagar dados por acidente. Filtrar histórico em intervalo que cruza meia-noite/local timezone e conferir limite de 100.

<a id="ficha-cat-06"></a>

#### CAT-06 — Sabores, bordas e tamanhos de pizza no Dashboard

**Status:** implementado no código; tamanhos dependem de `pizzariaConfig`, pizza depende de `pizzariaConfig.enabled`; persistência tem caminhos Supabase/PostgreSQL distintos e alguns writes broadcast-first; não verificado em execução.

**Finalidade de negócio.** Administrador mantém a biblioteca de sabores, bordas e tamanhos usada para montar pizza, definir preço-base, quantidade máxima de sabores e gerar categorias de pizza.

**Entrada UI.** Quando a pizzaria está habilitada e há catálogo de pizzas, o Dashboard mostra âncoras `Sabores Pizzas`, `Bordas` e `Tamanhos` [src/components/Dashboard.tsx:L5541-L5570]. As seções listam e permitem adicionar/editar/excluir sabor, adicionar/editar/excluir borda e adicionar/editar/excluir tamanho [src/components/Dashboard.tsx:L5850-L5970].

**Dados/invariantes.** O tipo runtime de tamanho no `TenantState` é `{name,slices,dim,people,maxFlavors,detail,basePrice?}` [server.ts:L191-L207]. O catálogo padrão declara tamanhos via itens `Com Borda`/`Sem Borda` e listas `PIZZA_FLAVORS`/`PIZZA_CRUSTS` em `constants.ts`; esses valores são modelos/defaults, não evidência de que todo tenant os tenha [src/constants.ts:L1-L38] [src/constants.ts:L170-L209]. Ao criar uma categoria pizza, cada tamanho atual gera item de preço 0 com `ingredients` derivado de seus campos [server.ts:L2650-L2664]. Editar o tamanho depois não atualiza automaticamente nomes/preços dos itens já criados da categoria; essa é uma consequência observável da implementação por snapshot.

**Fluxo até consumo.** App assina os eventos de pizza e passa arrays ao Dashboard e ao WaiterTerminal [src/App.tsx:L173-L200] [src/App.tsx:L520-L537]. O terminal usa `pizzaSizes` para calcular `maxFlavors` e preço-base quando o item não tem preço positivo [src/components/WaiterTerminal.tsx:L771-L784] [src/components/WaiterTerminal.tsx:L932-L941]. `pizzaFlavors` e `pizzaCrusts` alimentam os modais de seleção [src/components/WaiterTerminal.tsx:L1895-L1984].

**Dependências/efeitos.** `reorder_pizza_sizes` altera a ordem dos tamanhos no runtime/config, mas não reordena automaticamente as categorias ou itens já materializados. Alterar o nome de um sabor ou borda pode não reescrever pedidos históricos, o que é desejável para preservar histórico; novos pedidos resolvem a lista atual. Alterar `basePrice`/`maxFlavors` afeta seleção de novos pedidos e a geração de futuras categorias, não deve reprecificar item já lançado.

**Falhas/recuperação.** Os botões mostram sucesso imediatamente, sem ACK. Em Supabase, sabor/borda são broadcast-first e persistência é promise sem rollback; em PostgreSQL, o sabor tenta persistir depois do broadcast no CRUD isolado, enquanto importação faz writes antes do broadcast. Excluir por índice de tamanho é sensível a concorrência: outro cliente pode alterar a ordem antes do comando. Não existe validação server-side explícita de nome vazio, preço negativo, duplicação de sabor/borda ou `newOrder` com estrutura válida.

**Testes existentes.** `server-tests/test-catalog-atomicity.cjs` verifica contratos de persistência de sabor/borda no import, IDs e nome literal de borda [server-tests/test-catalog-atomicity.cjs:L106-L126]. `scripts/test-pizza-kitchen-print.cjs` verifica consumo dos campos de pizza na impressão PC/Bluetooth e preservação do formato legado de itens não pizza [scripts/test-pizza-kitchen-print.cjs:L323-L409] [scripts/test-pizza-kitchen-print.cjs:L443-L503].

<a id="ficha-cat-07"></a>

#### CAT-07 — Consumo do catálogo e configurador de pizza no WaiterTerminal

**Status:** implementado no código; criação de pedido pertence ao domínio vizinho de pedidos, mas a composição do item é deste domínio; depende de caixa aberto, garçom aprovado e `canSubmitOrder`; não verificado em execução.

**Finalidade de negócio.** Permitir que o garçom navegue somente por categoria/subcategoria/item visível, configure pizza com sabores/bordas/observações/convidado, configure quantidade/adicionais/bebidas e entregue ao pedido um item serializado com preço e detalhes.

**Atores/permissões.** Garçom aprovado no tenant. `WaiterTerminal` não exibe item reservado do Parquinho no cardápio genérico; também depende de `isCashRegisterOpen` para iniciar/adicionar pedido e bloqueia mesa aguardando baixa [src/components/WaiterTerminal.tsx:L1663-L1698] [src/components/WaiterTerminal.tsx:L1789-L1818]. O servidor de pedidos volta a rejeitar item reservado e valida caixa/garçom no comando `add_item_to_order` [server.ts:L3084-L3099].

**Falhas/recuperação.** Desconexão não envia pedido e mantém carrinho; socket/provider só libera mutações após snapshot. Não há validação server-side aqui de que sabor/borda ainda existem no catálogo no instante do `new_order`; o servidor de pedidos valida item como objeto, caixa e Parquinho, mas não revalida cada biblioteca de pizza no trecho lido [server.ts:L3084-L3099]. Um item pode continuar no carrinho enquanto admin altera ou oculta cadastro. Não classificar isso automaticamente como vulnerabilidade; é cenário de consistência a decidir.

<a id="ficha-cat-08"></a>

#### CAT-08 — Importar, exportar, restaurar e seed

**Status:** exportação/importação de catálogo implementadas; seed HTTP/socket administrativo implementado e destrutivo quando acionado; `src/lib/seed.ts` é legado/inconsistente com o fluxo efetivo; dependente de confirmação explícita de admin; não verificado em execução.

**8.1 Exportação e importação JSON**

**Entrada UI.** No painel de Dados do Dashboard, o botão Exportar monta JSON `version:'2.0'`, timestamp, `menu`, `pizzaFlavors`, `pizzaCrusts`, `stock`, `stockLog`, `printerConfig`, `pizzariaConfig`, `orders`, `waiters` e dados financeiros carregados via Supabase; baixa um arquivo nomeado por data [src/components/Dashboard.tsx:L8166-L8221]. O escopo do relatório é catálogo/estoque/pizza, mas a exportação inclui pedidos/garçons/financeiro e, portanto, é efeito colateral de preservação de outros domínios.

**Fluxo servidor.** `bulk_import` é admin-only. Menu/config são clonados; stock é colocado diretamente em memória e `update_stock`/`update_stock_log` são emitidos [server.ts:L2989-L3004]. No PostgreSQL, sabores e bordas importados são persistidos antes de serem publicados em memória; no Supabase, o handler apaga as linhas do tenant e recria uma por uma [server.ts:L3005-L3039]. Config importada é fundida com a atual e força `kdsEnabled:false`, depois normalizada pelo módulo Parquinho [server.ts:L3040-L3050]. Menu/config passam por reconciliação do catálogo gerenciado; se houver menu/config, o menu do tenant é apagado e salvo por snapshot, depois `update_menu`/`update_pizzaria_config` são emitidos [server.ts:L3052-L3074]. Ao final, o socket emissor recebe `import_complete` com contagens [server.ts:L3076-L3082].

**Invariantes e lacunas de durabilidade.**

1. O código não chama `saveToSupabase`/`pgSave` para cada item de `importedStock` nem salva `impStockLog` no ramo de `bulk_import`; o trecho só altera memória e emite eventos [server.ts:L2995-L3004]. Portanto o arquivo pode aparentar importação concluída enquanto estoque/log não ficam duráveis no backend. O backup local PostgreSQL pode capturar estado posteriormente, mas isso não substitui write durável na coleção e não deve ser presumido.
2. No PostgreSQL, sabores/bordas são escritos antes do broadcast; no Supabase, a recriação de sabores/bordas usa deletes/upsers sequenciais sem transação explícita no handler. Menu tem snapshot bulk/transação em seus helpers, mas a operação completa importação (menu + estoque + pizza + config) não é uma transação única.
3. Se a reconciliação menu/config falhar, o handler restaura `previousImportedMenu` e `previousImportedConfig`, mas não há restauração equivalente de stock, stockLog, sabores ou bordas que já tenham sido alterados/publicados [server.ts:L3069-L3074].
4. O UI mostra `import_complete` com sucesso somente no callback desse evento, mas a confirmação financeira ocorre em paralelo ao `bulk_import`; “Importação concluída” não comprova atomicidade de todas as coleções.
5. O campo `pizzaSizes` não é enviado como campo top-level pelo Dashboard; ele depende de estar dentro de `pizzariaConfig`. O runtime suporta tamanhos em configuração, mas a forma do arquivo deve ser preservada para que sejam restaurados [server.ts:L900-L905] [server.ts:L2935-L2938].

**8.2 Seed de cardápio e seed de banco**

`handleSeedMenu` usa `POST /api/seed-menu` com `tenantId`; a rota exige Supabase inicializado, tenant não vazio e admin, faz upsert de `MENU_CATEGORIES`, substitui `st.menu` e emite `update_menu` sem apagar pedidos, mesas ou sabores [src/components/Dashboard.tsx:L1792-L1800] [server.ts:L6866-L6892]. Apesar do texto “Atualizar Cardápio”, é substituição do catálogo pelo modelo constante e pode sobrescrever customizações.

**8.3 Seed legado/inativo**

`src/lib/seed.ts` exporta `seedDatabase`, usa Firestore, limpa collections inteiras de `orders`, `waiters`, `stock`, `pizzaFlavors` e `pizzaCrusts`, depois grava defaults de mesas, comandas, menu, sabores, bordas, estoque e config [src/lib/seed.ts:L1-L116]. `Dashboard.tsx` ainda importa `seedDatabase`, mas não há chamada ao símbolo no arquivo; a chamada efetiva é `/api/seed` + eventos acima [src/components/Dashboard.tsx:L1-L21] [src/components/Dashboard.tsx:L1803-L1823]. Classificação: implementação legada/importação não utilizada no caminho atual, não remover sem confirmar dependências de build; não documentar como mecanismo ativo.

**Testes existentes.** `server-tests/test-catalog-atomicity.cjs` cobre snapshot menu e contratos de import de pizza; `server-tests/test-persistence-races.cjs` cobre fila/snapshot/erro; `server-tests/test-table-reset.cjs` verifica que reset por build/variável antiga não reaparece; `server-tests/test-admin-http-auth.cjs` lista `/api/seed` e `/api/seed-menu` como rotas privadas [server-tests/test-catalog-atomicity.cjs:L24-L126] [server-tests/test-persistence-races.cjs:L80-L141] [server-tests/test-table-reset.cjs:L229-L242] [server-tests/test-admin-http-auth.cjs:L60-L74]. Não foram executados.

<a id="ficha-cat-09"></a>

#### CAT-09 — Drag-and-drop de produto entre categoria/subcategoria

**Status:** implementado com helper e handler dedicados, persistência atomizada de snapshot e testes isolados; não verificado em execução real.

**Finalidade de negócio.** Permitir mover um produto existente para outra categoria/subcategoria sem recriá-lo, perder campos, mudar ID ou cruzar a fronteira semântica de pizza.

**Entrada UI.** Na aba Produtos, cada item não reservado é `draggable`; `handleMenuDragStart` guarda `itemId`, categoria e subcategoria de origem no estado e no `dataTransfer`; cabeçalhos de categoria/subcategoria aceitam drop e mostram destino [src/components/Dashboard.tsx:L1127-L1150] [src/components/Dashboard.tsx:L5593-L5603] [src/components/Dashboard.tsx:L5660-L5671] [src/components/Dashboard.tsx:L5758-L5768]. Produto reservado é bloqueado antes de iniciar drag [src/components/Dashboard.tsx:L1135-L1145].

**Fluxo.** Ao soltar, o cliente exige `canMutate`, evita no-op na mesma localização e emite `move_menu_item` com `{itemId,targetCategoryName,targetSubcategoryId}` usando timeout de 10s; só mostra sucesso se ACK `ok` [src/components/Dashboard.tsx:L1150-L1179]. O handler captura tenant, verifica admin/conexão, passa pela fila `withTenantCommand`, busca menu autoritativo em `getState`, chama `moveMenuItem`, rejeita reservado, persiste snapshot inteiro, só então atualiza `state.menu`, emite `update_menu` e responde ACK [src/server/menu-drag-handler.ts:L23-L75].

**Invariantes do helper.** `moveMenuItem` rejeita request vazio, item inexistente/ambíguo, categoria/subcategoria inexistente, destino incompatível pizza/não-pizza e duplicata; no-op retorna `changed:false`. O menu original não é mutado, a referência lógica do item é preservada e campos desconhecidos continuam no item [src/server/menu-drag.ts:L53-L85] [src/server/menu-drag.ts:L88-L127] [src/server/menu-drag.ts:L129-L164]. Itens de uma categoria `type:'pizzas'` só podem permanecer em outra categoria pizza; isso protege `WaiterTerminal`, que interpreta pizza pela categoria/tipo e aplica configurador [src/server/menu-drag.ts:L100-L108] [src/components/WaiterTerminal.tsx:L786-L815].

**Falhas/recuperação.** Timeout do cliente não aplica estado otimista; o servidor mantém snapshot anterior até persistência concluída. Falha responde `PERSISTENCE_FAILED`, emite `error_message`, não altera nem transmite menu [src/server/menu-drag-handler.ts:L70-L88]. Falha de autorização retorna `UNAUTHORIZED`; destino inválido retorna código específico. A fila por tenant reduz reordenação concorrente, mas não há versão/ETag explícito no payload; dois comandos podem ainda depender da ordem da fila.

**Testes existentes.** `server-tests/test-menu-drag.cjs` cobre root→subcategoria, subcategoria→root, preservação de identidade/campos, limite pizza, subcategoria ausente, ACK/broadcast, isolamento tenant, falha de persistência e item reservado [server-tests/test-menu-drag.cjs:L40-L145]. `server-tests/test-catalog-atomicity.cjs` cobre um único upsert Supabase e BEGIN/COMMIT/ROLLBACK PostgreSQL [server-tests/test-catalog-atomicity.cjs:L24-L104].

<a id="ficha-cat-10"></a>

#### CAT-10 — Persistência, IDs tenant-scoped e escolha Supabase/PostgreSQL

**Status:** implementado no código; seleção de backend depende de configuração de ambiente; nenhum banco real foi acessado.

**Finalidade de negócio.** Gravar catálogo/estoque/pizza em uma fonte durável sem colisão entre tenants e oferecer caminho local PostgreSQL para instalação configurada.

**Invariantes de preservação.** IDs locais iguais em tenants diferentes não devem sobrescrever registros; o teste de isolamento verifica `${tenant}:same-product-id` e rejeita row fora do tenant [scripts/test-menu-isolation.ts:L51-L64]. A migração adiciona colunas/índices, mas o esquema efetivo depende de aplicação das migrações; não afirmar que o banco live tem a migração [supabase/migrations/20261029_add_tenant_id.sql:L1-L23]. A migração de RLS ampla existe no snapshot, porém sua execução live não foi verificada; este relatório não acessa banco.

**Dependências/efeitos.** Qualquer novo módulo que grave menu/stock/pizza deve escolher explicitamente ambos os caminhos e manter o mesmo contrato de IDs. `saveMenuToSupabase` antigo grava categorias separadamente e engole erros; drag usa snapshot atomizado; import mistura ambos. Não reutilizar writer antigo para operações que precisam de atomicidade sem definir o comportamento.

**Falhas/recuperação.** Fila de `pgSave` serializa o mesmo registro e clona snapshots; falha de uma escrita é observável ao chamador quando aguardada. Writes fire-and-forget do servidor podem apenas logar erro. O backup local PostgreSQL captura estado em arquivo temporário via debounce para o tenant default [server.ts:L1189-L1240], mas é fallback operacional e não substitui a persistência tenant-scoped.

**Testes/aceitação.** Rodar somente em fixture descartável: IDs iguais em tenants, snapshot menu com falha/rollback, dois writes sequenciais do mesmo registro, reload após debounce e backend alternativo. Manter teste que garanta que query/update/delete de catálogo sempre levam tenant.

<a id="ficha-cat-11"></a>

#### CAT-11 — Seed, defaults e catálogo gerenciado: limites de alteração segura

**Status:** defaults/modelos implementados; seed automático por deploy removido/inativo segundo código/testes/documentação; catálogo gerenciado do Parquinho é dependência imediata, não módulo analisado em profundidade.

**Defaults.** `constants.ts` contém `MENU_CATEGORIES`, `PIZZA_FLAVORS` e `PIZZA_CRUSTS`; `defaultTenantState` usa exemplos somente para tenant `default`, enquanto tenant autenticado começa com menu/sabores/bordas vazios e tamanhos default em memória [src/constants.ts:L1-L38] [src/constants.ts:L170-L209] [server.ts:L231-L251]. Leitura vazia de tenant não é autorização para copiar esses defaults [src/lib/menuIsolation.ts:L11-L56].

**Catálogo reservado.** O servidor impede que operações genéricas alterem produto reservado do Parquinho e o drag recebe `isReservedItem`; `synchronizePlaygroundCatalog` pode reconciliar o item ao editar configuração/importar [src/server/menu-drag-handler.ts:L60-L68] [server.ts:L2680-L2693] [server.ts:L3052-L3068]. O teste do catálogo verifica idempotência, preço, nome/unidade e que cópias legadas não dupliquem o item reservado [server-tests/test-playground-catalog.cjs:L34-L73]. Qualquer alteração em categoria `outros`, item `source:'parquinho'`, `isParquinho` ou IDs reservados pode impactar operador dedicado, pedidos e relatórios; não mover ou apagar como produto comum.

<a id="ficha-cat-12"></a>

#### CAT-12 — Matriz de dependências e impacto de alterações

| Alteração | Impacto direto | Domínios vizinhos que devem ser revalidados |
|---|---|---|
| Campo/ID/nome de produto | `MenuItem`, CRUD, estoque ligado por `menuItemId`/nome, carrinho | Mesas/comandas/pedidos, estoque/baixa, KDS, impressão, fiscal |
| `type` de categoria ou item | filtro/semântica do WaiterTerminal, pizza, entrega | KDS/cozinha, impressão, relatórios, pedidos |
| Visibilidade | terminal lista/não lista novos itens | Garçom, cliente/cardápio, pedidos em andamento |
| `isAdicional`/subcategoria | modal de quantidade e preço do carrinho | Pedidos, KDS/impressão, relatórios |
| `trackStock`/estoque | criação/remoção de linha, redução/estorno, alertas | Pedidos/baixa, caixa/relatórios de CMV se houver, histórico |
| `stockLog` | histórico/alertas/exportação, config por tenant | Operação, auditoria, backup/restauração |
| pizza sizes | geração futura de categoria, `maxFlavors`, preço-base | Pedido, KDS/impressão, fiscal se preço/cadastro fiscal derivar |
| sabor/borda | configurador e serialização do item | KDS/impressão, pedidos históricos |
| importação/seed | substituição de menu/config, possíveis perdas de estoque/log | Todos os domínios de dados; deploy/backup |
| tenant ID/IDs duráveis | isolamento e reload | Auth/tenant, Supabase/RLS, PostgreSQL local |
| item Parquinho | bloqueios genéricos e reconciliação | Operador Parquinho, pedidos/baixa, relatórios |

**Contrato mínimo para alterações futuras**

1. Não aceitar menu do cliente como autoridade para mover/editar sem comparar com snapshot do servidor; o drag já segue esse princípio [src/server/menu-drag.ts:L53-L59].
2. Não emitir sucesso visual de uma operação durável sem ACK ou política explícita de best-effort; CRUD geral atual e importação têm contratos diferentes.
3. Para operações de substituição, persistir todas as coleções abrangidas antes do broadcast ou implementar rollback completo; `bulk_import` atualmente não cumpre isso para stock/stockLog.
4. Manter `tenant_id` em toda leitura, upsert, update e delete; não confiar só em IDs com prefixo.
5. Preservar pedidos, pagamentos e históricos; modificar cadastro atual não deve reescrever item histórico já serializado.
6. Tratar `/api/seed`, `reset_system`, `bulk_import` e `/api/seed-menu` como ações explicitamente destrutivas/substitutivas, nunca como consequência de boot/deploy.
7. Não ativar envio de e-mail fiscal adiado, não afirmar integração Stone e não inferir configuração live a partir deste snapshot.

### 17.5 CUST — Garçom, cliente, chamadas, reservas e presença

<a id="ficha-cust-01"></a>

#### CUST-01 — Terminal do garçom, onboarding e identidade de tenant

**Finalidade de negócio**
Permitir que um colaborador aprovado opere o PDV em uma rota dedicada, mantendo a sessão vinculada ao estabelecimento e impedindo que a tela do terminal seja habilitada antes de `init_data` e aprovação.

**Atores e permissões**
- **Garçom:** registra/login com `name`, `password` e, no cadastro, `phone`, `cpf`, `birthDate`; cadastro nasce `pending`; somente `approved` recebe snapshot operacional e pode executar comandos protegidos.
- **Administrador:** aprova o cadastro; não deve ser rebaixado para garçom na mesma conexão.
- **Anônimo:** vê `SelfOnboarding`, mas não recebe o snapshot privado do PDV.

**Entrada UI/rota e símbolos**
- Montagem da rota e das propriedades em `src/App.tsx:393-551`, com `WaiterRouteInnerConnected`, `SelfOnboarding` e `WaiterTerminal` [src/App.tsx:L393-L551].
- `SelfOnboarding` alterna registro/login, salva `waiter_credentials` e `waiter_tenant_id` em `localStorage`, emite `waiter_identify_tenant`, `waiter_register` e `waiter_login` [src/components/SelfOnboarding.tsx:L21-L31] [src/components/SelfOnboarding.tsx:L88-L130].
- O wrapper reconecta/login apenas uma vez por socket/tenant, aguarda `waiter_approved`/`init_data` e renderiza `WaiterTerminal` apenas quando `isApproved` [src/App.tsx:L412-L455] [src/App.tsx:L516-L548].

**Fluxo clique → evento → serviço/estado → retorno**
1. O submit de cadastro gera um `waiterData` no cliente, mas o servidor decide o ID efetivo: usa CPF ou `randomUUID`, força `status: 'pending'` e persiste `waiters` antes do ACK [src/components/SelfOnboarding.tsx:L88-L118] [server.ts:L1980-L2079].
2. Login salvo ou manual emite `waiter_login`; o servidor carrega o tenant, compara credenciais, sanitiza a resposta, grava auditoria `waiter_connected`, envia `waiter_login_ack` e `waiter_approved` [server.ts:L2100-L2160].
3. Se aprovado, `switchSocketTenant` remove salas antigas, entra em `tenant:<id>` e emite `init_data` com `currentWaiter`, `waiters` projetados, pedidos, mesas, comandas, menu e configurações [server.ts:L2161-L2178].
4. O provider recebe o snapshot, mantém `canMutate` falso até conexão/socket/tenant estarem prontos e entrega dados ao terminal [src/components/FirebaseProvider.tsx:L162-L185] [src/App.tsx:L478-L537].
5. Cadastro duplicado não troca senha/status de um garçom ativo/aprovado; cadastro pendente com credenciais compatíveis pode ser atualizado/reutilizado [server.ts:L2013-L2055].

**Dados, estado e tabelas**
- Estado em memória: `TenantState.waiters`, `authContext`, `tenantId`, `tenantGeneration`.
- Persistência: coleção/tabela `waiters`; esquema base contém `id`, `name`, `cpf`, `password`, `status`, `uid`, `created_at` [supabase/schema.sql:L9-L18]. O backend multitenant usa `tenant_id` nas consultas de carga [server.ts:L751-L777].
- Projeção: `sanitizeWaiter` remove `password`; garçom recebe somente seu próprio perfil em `projectWaitersForActor` [src/server/waiter-auth.ts:L20-L37] [src/server/waiter-auth.ts:L95-L108].

**Regras e invariantes**
- `authActorSafe` aceita apenas role/tenant estabelecidos pelo servidor; ator garçom exige `waiterId` e `credentialsValidated === true` [src/server/waiter-auth.ts:L83-L93].
- `waiterForTenant` confirma que o ID autenticado corresponde a um garçom do tenant; `isApprovedWaiterSocket` libera comandos somente a admin ou garçom aprovado [server.ts:L1560-L1580].
- A seleção de tenant por `waiter_identify_tenant` é apenas hint/carga, não autorização nem entrada antecipada na sala [server.ts:L1945-L1977].
- Um owner/admin autenticado não pode ser silenciosamente convertido por credencial de garçom [server.ts:L2113-L2119].
- O payload do socket é sanitizado no ACK/snapshot; nunca usar dados salvos no browser como prova de autorização.

**Dependências, efeitos e falhas**
- Depende de conexão Socket.IO, Supabase Auth apenas para admin, estado tenant carregável e registro persistido.
- Falha de persistência no cadastro remove o registro pendente em memória e não confirma sucesso [server.ts:L2087-L2097].
- Login pendente devolve status pendente, não `init_data`; o terminal permanece bloqueado [server-tests/test-waiter-auth.cjs:L209-L217].
- Mudança de tenant/socket durante await é rejeitada por `tenantGeneration`/`pendingTenantId`.
- **Lacuna observável:** senha é comparada em texto no estado/registro (`waiterCredentialsMatch`); o snapshot nunca expõe a senha, mas uma alteração de armazenamento/autenticação deve preservar o contrato de migração [src/server/waiter-auth.ts:L39-L56]. Não classificar automaticamente como vulnerabilidade; é uma dependência de implementação real.

**Extensão e testes**
- Extensão correta: concentrar novo comando em `onTenantCommand`, nunca confiar em `tenantId` vindo do payload sem validação.
- Testes existentes, não executados: `server-tests/test-waiter-auth.cjs` cobre ACK após escrita durável, duplicata aprovada, projeção do próprio garçom, pendente e não downgrade [server-tests/test-waiter-auth.cjs:L142-L249].
- Aceitação recomendada: reconectar após troca de tenant sem visualizar pedidos do tenant anterior; cadastro falhando não deve deixar garçom autorizado; `init_data` nunca deve conter senha; garçom `pending/inactive/rejected` não deve operar.

<a id="ficha-cust-02"></a>

#### CUST-02 — Mesas, comandas, seleção e ciclo de ocupação

**Finalidade**
Selecionar uma mesa/comanda, mostrar o pedido ativo, manter vínculos e liberar o recurso somente pela transição correta de pedido/baixa/fechamento.

**UI e estado**
- `WaiterTerminal` mantém `selectionType`, `selectedId`, `isComandaSelected`, limita mesas por `pizzariaConfig.numTables`, respeita `comandasEnabled` e resolve `tableData` [src/components/WaiterTerminal.tsx:L382-L403].
- `currentOrder` prioriza `tableData.currentOrder`, ignora finalizados, procura pedido ativo com itens não pagos e possui fallback para pedido mais recente; pedido `aguardando_baixa` só retorna como último recurso [src/components/WaiterTerminal.tsx:L404-L444].
- A grade exibe `free`, `occupied`, `linked` e `aguardando_baixa`; o clique abre a mesa/comanda ou o alerta ativo [src/components/WaiterTerminal.tsx:L1245-L1327].
- Tipos reais: `Table.status` inclui `free`, `occupied`, `bill_requested`, `aguardando_baixa`, `linked`; `Order` preserva `paymentLog`, `deliveryLog`, `guests` [src/types.ts:L79-L102].

**Fluxo de novo pedido**
1. O garçom seleciona mesa/comanda, monta carrinho e emite `new_order`.
2. O servidor resolve tabela vinculada até o alvo final, rejeita caixa fechado, item reservado do Parquinho e mesa aguardando baixa; adiciona `waiterName`, timestamp e tipo resolvido pelo menu [server.ts:L2438-L2495].
3. Se já há pedido ativo, deduplica IDs, anexa itens/observações e chama `commitCriticalOrderState`; atualiza sessão de cliente, emite `update_orders`, `kitchen_new_order` e `kitchen_print_order` [server.ts:L2498-L2531].
4. Pedido novo recebe contador diário, `status: 'pending'`, ocupa a entidade e entidades vinculadas, emite `update_orders`, `update_tables`, `update_comandas`, depois agenda commit transacional [server.ts:L2535-L2584].

**Regras/invariantes e efeitos**
- Não adicionar item a `aguardando_baixa`, pedido finalizado/pago ou caixa fechado.
- Vínculos `linkedTo/currentOrder` devem continuar apontando ao pedido correto; a migração `order_state_commit` bloqueia linhas e compara `expected_current_order` por tenant [supabase/migrations/20261123_order_state_commit.sql:L39-L75].
- **Ponto crítico para alterações:** no caminho de pedido novo, o estado é transmitido e o commit é iniciado sem `await`; a falha somente é logada [server.ts:L2567-L2577]. O caminho de pedido existente aguarda o commit. Qualquer mudança de confiabilidade deve preservar a ordem “persistir → ACK/broadcast” e não deve apagar/recriar histórico.
- `generateOrderId` também persiste contador no config `app`; o contador não deve ser usado para inferir/excluir pedidos [server.ts:L1145-L1159].

**Fechamento/baixa/liberação**
- `pay_items` de garçom integral coloca pedido e mesa/comanda em `aguardando_baixa`; `confirm_baixa` do caixa/admin muda para `finalizada`, libera vínculos e invalida sessão pública [server.ts:L3427-L3459] [server.ts:L3822-L3875].
- Se `pizzariaConfig.waiterCanPayAndClose === true`, pagamento integral do garçom comporta-se como admin: pedido vai a `finalizada`, mesa/comanda é liberada imediatamente e sessão pública é invalidada — sem etapa de `confirm_baixa` [server.ts:L3427-L3461]. A flag é exibida como sub-toggle de "Garçom pode pagar" em Dashboard > Configurações > Operação [src/components/Dashboard.tsx:L7577-L7591].
- `close_table` finaliza o pedido e libera a cadeia de entidades vinculadas, persistindo pedido antes de emitir snapshots [server.ts:L4020-L4087].
- `force_release_table` é admin-only e só libera uma entidade explicitamente vinculada ao pedido quando o pedido não existe; não deve inferir mesa por ID antigo [server.ts:L3887-L3915].
- O carregamento/restart reconcilia somente vínculos sem pedido ativo; o teste de preservação exige que pedidos, pagamentos, entregas, mesas, comandas e sessões permaneçam intactos e que não haja delete/seed de reset [server-tests/test-table-reset.cjs:L160-L193].

**Falhas e aceitação**
- Conflito de `currentOrder` deve retornar conflito e snapshot atualizado, não liberar outra mesa.
- Repetição de comando deve ser idempotente quando suportada por `requestId`/ID do item.
- Aceitação: dois pedidos com mesmo ID em tenants distintos não cruzam estado; deploy não remove histórico; pedido integral de garçom não libera antes de baixa; pedido com todos itens removidos pode finalizar e liberar uma única vez.

<a id="ficha-cust-03"></a>

#### CUST-03 — Cardápio do terminal e carrinho/composição de itens

**Finalidade**
Transformar item do catálogo em item de pedido com preço, quantidade, sabores, borda, adicionais, observações, bebida e convidado, sem gravar antes do envio do pedido.

**UI e símbolos**
- `visibleCategories`, categoria/subcategoria e estado de pizza/bebida/lanche estão em `WaiterTerminal` [src/components/WaiterTerminal.tsx:L446-L582].
- `addToCart` localiza categoria/subcategoria, distingue pizza de outros itens, abre modal de sabores ou quantidade e cria/mescla item do carrinho [src/components/WaiterTerminal.tsx:L786-L876].
- `confirmQuantitySelection` agrega adicionais, opções de bebida, observações, quantidade e convidado [src/components/WaiterTerminal.tsx:L878-L917].
- `confirmPizzaSelection` calcula preço base + extras de sabores, sabores únicos, borda, ingredientes, observações e convidado [src/components/WaiterTerminal.tsx:L919-L959].
- `submitOrder` exige conexão, caixa aberto, mesa não aguardando baixa e carrinho não vazio; envia todos os itens em um `new_order` [src/components/WaiterTerminal.tsx:L961-L1013].

**Dados e invariantes**
- `PizzaItem` preserva `menuItemId`, `flavors`, `crust`, `extras`, `observations`, `price`, `quantity`, `removed/paid`, `waiterName`, `deliveredAt`, `kitchenStatus`, `guestName` e `adicionais` [src/types.ts:L1-L33].
- O servidor resolve novamente tipo e nome do garçom a partir do menu/sessão, adiciona timestamp e rejeita item reservado do Parquinho [server.ts:L2446-L2491].
- O servidor deduplica IDs ao anexar itens ao pedido existente; o cliente limpa carrinho apenas após emitir, não espera ACK [src/components/WaiterTerminal.tsx:L989-L1043]. **Implicação:** uma alteração de UX de “enviado” deve considerar ACK real e retry idempotente.
- O servidor aplica redução de estoque após broadcast/commit, e emite `kitchen_new_order`/`kitchen_print_order`; isso cruza catálogo, estoque, KDS e impressão [server.ts:L2518-L2527] [server.ts:L2576-L2583].

**Convidados e itemização**
- `Modo Convidados` mantém lista por pedido e pode atribuir `guestName` ao item [src/components/WaiterTerminal.tsx:L1362-L1435] [src/components/WaiterTerminal.tsx:L1498-L1555].
- `set_order_guests` e `set_item_guest` atualizam o pedido, emitem `update_orders` e usam `enqueueWrite` [server.ts:L3199-L3217].
- `PaymentModal` filtra itens por convidado, preserva `guestName` e permite pagamento parcial por pessoa [src/components/PaymentModal.tsx:L995-L1030].
- Aceitação: item sem convidado continua elegível; convidados não podem alterar tenant/pedido; remoção de item após pagamento parcial deve continuar bloqueada [server.ts:L3220-L3235].

**Extensões e falhas**
- Novos tipos de item devem ser refletidos em `types.ts`, resolução de tipo no servidor, `itemShouldTrackTime`, KDS, impressão e cardápio público.
- Item inválido/caixa fechado/mesa em baixa deve retornar código de rejeição e não persistir.
- `add_item_to_order` existe no servidor, com fallback de pedido por mesa, reparo de ponteiro e commit; não é emitido pelo `WaiterTerminal` observado, que usa `new_order` para adições [server.ts:L3084-L3197] [src/components/WaiterTerminal.tsx:L989-L1007]. Tratar como contrato alternativo/legado até confirmar consumidores externos; não removê-lo sem busca de consumidores.

<a id="ficha-cust-04"></a>

#### CUST-04 — Cardápio público

**Finalidade**
Permitir ao cliente da mesa consultar categorias, subcategorias, preços, disponibilidade, imagens e vídeos sem acessar dados operacionais completos.

**Rota e fluxo**
- Rota `/mesa/:tenantId/:mesaId` monta `ClientePage`; `CardapioView` chama `GET /api/menu/:tenantId` [src/App.tsx:L680-L682] [src/pages/ClientePage.tsx:L270-L285].
- A API usa estado tenant em memória ou consulta `menu` por `tenant_id`, filtra categorias/itens/subcategorias visíveis e projeta somente campos públicos [server.ts:L4765-L4810].
- UI oferece busca por nome/ingredientes, abas “Todos”, “Destaques”, categoria e subcategoria, e modal de vídeo [src/pages/ClientePage.tsx:L287-L328] [src/pages/ClientePage.tsx:L361-L513].

**Regras/dados**
- `available !== false` aparece como “Esgotado”; não há lançamento de pedido pelo cliente neste domínio [src/pages/ClientePage.tsx:L430-L470].
- `tenantInfo` é carregado por `GET /api/tenant-info/:tenantId`, com nome/logo [src/pages/ClientePage.tsx:L63-L69] [server.ts:L4748-L4763].
- Estado é tenant-scoped na leitura de menu, mas a rota é pública e o `tenantId` vem da URL; alterações devem manter filtro explícito no fallback DB.

**Falhas/aceitação**
- Menu vazio deve renderizar “Cardápio em breve”, sem seed automático no caminho público.
- Se item/categoria estiver invisível, não aparecer em nenhuma aba nem subcategoria.
- Aceitação: tenant A nunca recebe categoria de B; resposta não inclui senha, estoque, custo, logs ou dados de pedidos.

<a id="ficha-cust-05"></a>

#### CUST-05 — “Minha comanda” pública e sessão do cliente

**Finalidade**
Após o primeiro pedido da mesa/comanda, permitir ao cliente consultar itens abertos, pagos e cancelados em tempo real.

**Sessão**
- `new_order` cria/ativa `clientSessions` por chave `tenantId:(t|c):mesa`; adição de item existente renova `lastActivity`; pagamento administrativo integral/baixa invalida a sessão [server.ts:L1162-L1183] [server.ts:L2528-L2531] [server.ts:L2570-L2573] [server.ts:L3455-L3457] [server.ts:L3873-L3874].
- `GET /api/cliente-session/:tenantId/:mesaId` retorna estado/token; `/validate` compara token e renova `lastActivity` [server.ts:L4729-L4746]. O timeout depende de `clientSessionTimeoutMin`; o timer mostrado lê um identificador `pizzariaConfig` fora do `TenantState` neste trecho [server.ts:L1175-L1182]. Isso é uma dependência/lacuna observável a validar antes de alterar expiração.

**Fluxo UI**
1. `ClientePage` valida mesa/tenant, consulta sessão a cada 30s, busca tenant info e abre socket; no connect emite `client_connect` [src/pages/ClientePage.tsx:L34-L83].
2. `client_connect` rejeita socket já autenticado, marca cliente, troca sala tenant, carrega estado e envia `update_orders` [server.ts:L4271-L4286].
3. Ao abrir “Minha comanda”, `ComandaView` faz `GET /api/order-by-table/:tenantId/:tableId` e depois escuta `update_orders`; escolhe pedido da mesa não-comanda não finalizado [src/pages/ClientePage.tsx:L543-L586] [server.ts:L4719-L4727].
4. UI separa itens em aberto, pagos e cancelados e exibe totais; item cancelado mostra “Cancelado pelo garçom” [src/pages/ClientePage.tsx:L588-L612] [src/pages/ClientePage.tsx:L641-L695].

**Invariantes e lacunas**
- A visibilidade de “Minha comanda” e “Avaliar” depende de `hasSession`; cardápio permanece público [src/pages/ClientePage.tsx:L107-L115] [src/pages/ClientePage.tsx:L197-L259].
- O endpoint `order-by-table` observado não valida token e não recebe `comanda=1`; a UI também não envia o token retornado. O socket público recebe o snapshot completo da sala tenant após `client_connect`. Isso deve ser tratado como contrato atual, não como autorização implícita; uma mudança deve definir explicitamente a prova de sessão e a projeção mínima.
- A ordem de leitura REST evita condição de corrida visual, mas o endpoint usa estado em memória; após processo recém-iniciado depende de `loadTenantIfNeeded` em outro caminho.
- Aceitação: sem sessão a tela não mostra comanda; após baixa a sessão fica inativa; reconnect não exibe tenant anterior; dados históricos pagos/cancelados permanecem visíveis no pedido recebido.

<a id="ficha-cust-06"></a>

#### CUST-06 — Confirmação de entrega e dependência KDS

**Finalidade**
O garçom confirma entrega física de item elegível, deixando preparo, pagamento e entrega como estados distintos.

**UI → Socket.IO**
- `confirmDelivery` verifica `canSubmitOrder`, impede duas entregas simultâneas no mesmo terminal, emite `deliver_item` com `{orderId,itemId}`, aguarda ACK por até 8s e mostra erro sem afirmar sucesso [src/components/WaiterTerminal.tsx:L49-L81].
- O botão aparece para itens não removidos, não entregues e de tipos físicos, inclusive item já pago quando ainda precisa ser levado [src/components/WaiterTerminal.tsx:L1440-L1573].

**Servidor e dados**
- `registerKitchenSocketHandlers` instala `deliver_item`; `adminOrApprovedWaiter` usa identidade do socket/garçom aprovado, não `waiterName` do payload [src/server/kitchen-core.ts:L41-L47] [src/server/kitchen-core.ts:L161-L189].
- `applyDelivery` rejeita pedido fechado/item removido/Parquinho; aceita repetição idempotente se `deliveredAt` já existe; se KDS ativo, exige estágio `ready`; grava `deliveredAt`, `deliveredBy` e um único registro em `deliveryLog`; persiste antes de broadcast [src/server/kitchen-core.ts:L115-L153].
- `PizzaItem` e `DeliveryRecord` são a estrutura de retorno/histórico [src/types.ts:L1-L44].

**Dependências e testes**
- KDS habilitado exige transições admin `kitchen_start_item`, `kitchen_oven_item`, `kitchen_finish_item`; garçom só entrega quando pronto [src/server/kitchen-core.ts:L91-L113].
- Com KDS desabilitado, item não rastreado pode ser entregue sem inventar `kitchenStatus`.
- Testes existentes, não executados, cobrem autorização, pronto antes de entrega, item pago ainda entregue, concorrência idempotente, rollback em falha, KDS desligado, Parquinho e pedido fechado [server-tests/test-kds-handlers.cjs:L83-L254].
- Aceitação: falha de persistência restaura pedido e não emite `update_orders`; dois garçons concorrentes geram um único `deliveryLog`; ator registrado é o garçom autenticado.

<a id="ficha-cust-07"></a>

#### CUST-07 — Pagamento no terminal e baixa

**Finalidade**
Permitir pagamento integral/parcial por itens, valor e forma, preservar log de pagamento e distinguir encerramento administrativo da baixa posterior.

**UI**
- `PaymentModal` calcula itens ativos, descontos, parciais existentes, seleção por quantidade/convidado, dinheiro/troco, PIX e InfiniteTap; evita dupla submissão por `paymentRequestId`/intent [src/components/PaymentModal.tsx:L144-L211] [src/components/PaymentModal.tsx:L407-L447].
- Pagamento parcial seleciona valor igual ou avulso até o restante; após parcial, itens ficam bloqueados para evitar dupla dedução [src/components/PaymentModal.tsx:L382-L396] [src/components/PaymentModal.tsx:L250-L287].
- Modal envia `onPaymentComplete`; `WaiterTerminal` imprime opcionalmente e emite `pay_items` [src/components/PaymentModal.tsx:L618-L624] [src/components/WaiterTerminal.tsx:L1045-L1057].
- Formas visíveis são Crédito, Débito, PIX e Dinheiro; InfiniteTap/PIX dependem de configuração e APIs auxiliares. O snapshot não deve ser interpretado como prova de integração live.

**Servidor e invariantes**
- `pay_items` carrega tenant, verifica sessão atual, pedido existente, `requestId` já aplicado, estado finalizado, quantidades e valor positivo [server.ts:L3302-L3365].
- Item parcialmente pago é dividido em cópia marcada `paid`; pagamento é anexado em `paymentLog` com valor, método, timestamp, tipo, `requestId`, pagador e ator de caixa/garçom [server.ts:L3365-L3401].
- Total pago considera desconto; integral administrativo marca `finalizada` e libera mesa/comanda; integral de garçom marca `aguardando_baixa` e preserva vínculo [server.ts:L3400-L3447].
- Persistência usa `commitCriticalOrderState`; só depois substitui estado e emite `update_orders`, `update_tables`, `update_comandas`; ACK contém `ok`, `orderId`, `status` [server.ts:L3445-L3459].
- `confirm_baixa` só aceita `aguardando_baixa`, finaliza, libera entidades, rededuz estoque devolvido por estorno, persiste atomicamente e invalida sessão pública [server.ts:L3830-L3875].
- `apply_discount` é `requireAdmin`, grava desconto em item ou pedido e emite `update_orders` [server.ts:L3745-L3761].

**Integrações e falhas**
- `pix:paid` é evento Socket.IO ouvido pelo modal enquanto aguarda cobrança; confirmação manual também existe [src/components/PaymentModal.tsx:L547-L584].
- InfiniteTap usa deep link e confirmação manual; o código contém log/toast de URL de debug [src/components/PaymentModal.tsx:L587-L616]. Não remover segredo/valor em documentação; tratar como comportamento de homologação até validação operacional.
- Falha de quantidade, pedido ausente/finalizado, conflito de sessão ou persistência não pode criar novo log. `requestId` repetido retorna `alreadyApplied` sem segundo commit [server.ts:L3317-L3324] [server-tests/test-order-release-flow.cjs:L375-L405].
- Testes de fluxo, não executados, cobrem pagamento admin, pagamento de garçom aguardando baixa, parcial, finalizado, retry idempotente, item já pago e `confirm_baixa` [scripts/test-order-release-flow.cjs:L341-L420].

**Impactos de alteração**
Qualquer mudança em cálculo de total, `paymentLog`, status ou `currentOrder` impacta caixa/financeiro, fiscal, relatórios, sessão pública, impressão, histórico e preservação de deploy. Não apagar itens pagos: use as transições reais e migração transacional.

<a id="ficha-cust-08"></a>

#### CUST-08 — Chama Garçom, pedido de conta e alertas

**Chama Garçom**

- QR do dashboard é montado como `/chamar/:tenantId/:tableId?rl=<minutos>` e configurado em `Dashboard` [src/components/Dashboard.tsx:L1229-L1235].
- `ChamarGarcomPage` lê `rl`, conecta socket, emite `client_connect` e, no clique, `call_waiter` [src/pages/ChamarGarcomPage.tsx:L17-L48]. `ClientePage` usa o mesmo `call_waiter` para o CTA “Chamar garçom” [src/pages/ClientePage.tsx:L71-L89].
- O servidor rejeita mesa inválida, caixa fechado ou cooldown; chave de cooldown é `${tenant}:${mesa}`, limitada entre 1 e 60 minutos; sucesso emite `call_waiter_result` ao solicitante e `waiter_called` para a sala tenant [server.ts:L4288-L4312].
- `WaiterTerminal` e `Dashboard` escutam `waiter_called`, criam fila de alertas, som/vibração e dispensam localmente [src/components/WaiterTerminal.tsx:L294-L311] [src/components/Dashboard.tsx:L1184-L1204]. O evento não grava chamada em tabela/log no código observado; o cooldown é memória do processo.

**Pedido de conta**
- O servidor possui `request_bill({tableId,isComanda})`, marca `bill_requested`, persiste a mesa/comanda e emite `update_tables`, `update_comandas` e `bill_requested` [server.ts:L4008-L4017].
- `WaiterTerminal` escuta `bill_requested` e mostra fila verde [src/components/WaiterTerminal.tsx:L313-L330] [src/components/WaiterTerminal.tsx:L1146-L1174].
- **Comportamento público observado:** na `ClientePage`, o card “Pedir a conta” chama `handleCallWaiter`, que emite `call_waiter`, não `request_bill` [src/pages/ClientePage.tsx:L222-L234] [src/pages/ClientePage.tsx:L85-L89]. Logo, a UI pública atual solicita garçom, e não marca `bill_requested`; isso é uma divergência implementada, não inferência de produto. Corrigir somente definindo o contrato desejado e cobrindo efeitos em `bill_requested`/status.

**Modo alerta**
- Terminal calcula localmente alertas de item excedido/inatividade a cada minuto e envia `alert:ack` com `alertId`, mesa, comanda e tenant [src/components/WaiterTerminal.tsx:L157-L227] [src/components/WaiterTerminal.tsx:L332-L358] [src/components/WaiterTerminal.tsx:L1127-L1136].
- Servidor apenas retransmite `alert:item_exceeded`, `alert:table_idle` e `alert:ack` para `_room()` [server.ts:L4315-L4325]. Não há ledger persistente; alertas são efeito de sessão/processo.

**Proteção e aceitação**
- `client_connect` troca socket para tenant e rejeita socket já autenticado; porém `call_waiter` não verifica, no handler mostrado, se a mesa existe ou se o socket possui sessão pública válida. A identidade de cliente é estabelecida pelo próprio `client_connect` com `tenantId` de URL [server.ts:L4271-L4286]. Registrar como lacuna observável para uma alteração futura, sem classificá-la automaticamente como vulnerabilidade.
- Testar cooldown por tenant/mesa, caixa fechado, múltiplas chamadas/mesas, troca de tenant e a diferença entre `call_waiter` e `request_bill`.

<a id="ficha-cust-09"></a>

#### CUST-09 — Avaliação do atendimento

**Implementação UI**
- `AvaliacaoView` exibe cinco estrelas, exige `rating`, emite `cliente_avaliacao` com `tableId`, `rating` e timestamp e mostra sucesso local [src/pages/ClientePage.tsx:L702-L711] [src/pages/ClientePage.tsx:L722-L760].
- A opção só aparece quando `hasSession` [src/pages/ClientePage.tsx:L236-L259].

**Estado real do backend**
- Busca no snapshot não encontrou `cliente_avaliacao`, `rating`, `review` ou handler correspondente em `server.ts`; o único emissor está na UI [src/pages/ClientePage.tsx:L707-L710]. Portanto: **UI implementada; persistência/broadcast/consumo servidor não verificados e não localizados**.
- Não há tabela/migração de avaliação encontrada em `supabase`; o schema de domínio contém presença, mas não avaliação [supabase/schema.sql:L129-L153].

**Implicação**
Não documentar como feedback persistido. Antes de implementar, definir tenant, pedido/mesa, token/sessão, deduplicação, retenção e destino de relatório. Aceitação mínima: ACK real, falha visível, limite de uma avaliação por sessão/pedido conforme regra de negócio, sem aceitar `tenantId` arbitrário como autoridade.

<a id="ficha-cust-10"></a>

#### CUST-10 — Reservas e geração de PDF

**Entrada e UI**
- `ReservationButton` fica no overview do Dashboard e abre `ReservationModal` [src/components/Dashboard.tsx:L4785-L4797] [src/components/reservation/ReservationButton.tsx:L5-L19].
- `ReservationModal` alterna formulário, configurações e preview; ao gerar chama `generateReservationPdf({name, fieldConfig})` [src/components/reservation/ReservationModal.tsx:L36-L64].
- `ReservationForm` exige nome não vazio, máximo 100 caracteres; `ReservationConfig` valida PDF, 10 MB, `maxFontSize >= minFontSize`, salva config no `localStorage` e pode enviar template [src/components/reservation/ReservationForm.tsx:L8-L27] [src/components/reservation/ReservationConfig.tsx:L46-L99].
- `ReservationPreview` usa blob URL, iframe, download e revoga URL ao desmontar [src/components/reservation/ReservationPreview.tsx:L10-L20].

**Endpoints e fluxo**
- `POST /api/reservas/upload-template`: recebe `pdfBase64`, valida cabeçalho `%PDF`, limite de 10 MB e grava `public/templates/reserva.pdf` [server.ts:L7227-L7251].
- `POST /api/reservas/gerar-pdf`: valida nome/caracteres, procura `templateId` em `PDF_TEMPLATES` server-side, abre template, aplica draw operations, ajusta fonte, gera PDF e responde `application/pdf` [server.ts:L7253-L7353].
- Cliente recebe blob, cria URL local e deriva filename sanitizado [src/lib/pdf/generatePdf.ts:L15-L43].
- Config client-side usa chave `reservationConfig_v2`; `centerX`, `y` e `maxWidth` existem na interface/default, mas o backend aplica somente `maxFontSize`, `minFontSize` e `color`; posição vem do template server-side [src/lib/pdf/reservationConfig.ts:L1-L58] [server.ts:L7284-L7293].

**Escopo, dependências e legado**
- Não há `tenantId` nos endpoints de reserva, no upload nem no nome do template; o arquivo é global ao processo/volume público. O snapshot não mostra `requireAdminHttp` nesses dois handlers. Registrar como dependência operacional e ponto de isolamento antes de permitir uso multi-tenant concorrente.
- O arquivo `src/config/pdfTemplates.ts` contém catálogo equivalente, mas o servidor usa a declaração `PDF_TEMPLATES` em `server.ts:L7159-L7265`; tratar o arquivo separado como configuração compartilhada/possivelmente legada até confirmar pipeline de build.
- Upload altera filesystem do deploy/container; não confundir com uma configuração persistida por tenant. Falha de filesystem retorna erro; não há rollback do template anterior após `writeFileSync` parcial observável.
- Não há teste específico de reserva/PDF encontrado. Aceitação: nome inválido/limite, template inexistente, PDF inválido, upload concorrente, regeneração após restart e isolamento entre estabelecimentos; validar que a alteração não substitui o template de outro tenant.

<a id="ficha-cust-11"></a>

#### CUST-11 — QR de presença e registros diários

**Finalidade**
Gestor gera um QR diário; colaborador abre rota pública, seleciona o próprio nome e confirma presença uma vez por dia; Dashboard lê a matriz por período.

**Fluxo UI**
- `FinanceiroDashboard.openAttQr` chama `POST /api/attendance/token` com `tenantId`, monta `/presenca/<token>`, carrega registros do dia e permite impressão [src/pages/FinanceiroDashboard.tsx:L586-L648].
- `AttendancePage` chama `GET /api/attendance/:token`, exibe data e nomes ativos; ao confirmar chama `POST /api/attendance/:token/confirm` com `employee_id` [src/pages/AttendancePage.tsx:L10-L52].
- Dashboard consulta `GET /api/attendance/records/:tenantId?from=&to=` para matriz, dia atual e atualização a cada 30s [src/pages/FinanceiroDashboard.tsx:L426-L486].

**API, tabelas e invariantes**
- Token diário: busca `fin_attendance_tokens` por `tenant_id/date`; se não existe, insere ID/token e retorna token/data [server.ts:L7054-L7075].
- Página pública valida token e data do dia, busca `fin_employees` ativos `ativo/pago` do tenant e marca `confirmed` pelos registros [server.ts:L7077-L7095].
- Confirmação valida token/data, busca empregado, grava `fin_attendance_records` com ID determinístico tenant/employee/date e faz `upsert` [server.ts:L7098-L7128].
- Consulta de registros filtra por `tenant_id` e intervalo [server.ts:L7130-L7143].
- Schema define token único, uma combinação tenant/data e registro único tenant/employee/date; RLS das tabelas de presença está desabilitado [supabase/schema.sql:L129-L153].

**Proteção e lacunas observáveis**
- Os handlers `POST /api/attendance/token` e `GET /api/attendance/records/:tenantId` mostrados não chamam `requireAdminHttp`; o tenant é recebido do body/path. A UI presume Dashboard autorizado, mas a autorização não está visível no handler. Registrar para validação antes de exposição pública, sem alegar exploração.
- Confirmação busca `fin_employees` por `id` sem filtro explícito de tenant; o token define o tenant do registro. Deve ser revisado para garantir que o empregado selecionado pertence ao tenant do token.
- Token é gerado com `Math.random`; validade é a data corrente, sem expiração adicional. Não expor tokens/nomes de fixtures na documentação.
- Não há testes específicos de presença encontrados. Aceitação: token de outro tenant não lista empregados; empregado de tenant diferente é rejeitado; segunda confirmação é idempotente sem alterar indevidamente `confirmed_at`; QR de ontem retorna 410; consulta exige autorização administrativa e mantém filtros de data.

<a id="ficha-cust-12"></a>

#### CUST-12 — Contratos transversais de tenant, Socket.IO e persistência

**Isolamento de socket**
- `switchSocketTenant` remove toda sala `tenant:*`, define `socket.tenantId`, entra na sala e incrementa `tenantGeneration` [src/server/socket-tenant.ts:L1-L29].
- `onTenantCommand` rejeita `tenantId` do payload divergente, exige admin/garçom aprovado, fixa tenant/generation enquanto aguarda e devolve ACK padronizado [server.ts:L1552-L1625].
- `client_connect` usa a mesma troca de sala para cliente público, mas não transforma o cliente em ator autorizado para comandos internos [server.ts:L4271-L4286].

**Snapshots e eventos que o agente deve localizar**

**Entrada/auth:** `admin_connect`, `waiter_identify_tenant`, `waiter_register`, `waiter_login`, `waiter_login_ack`, `waiter_approved`, `request_init_data`, `init_data`, `auth_error`.  
**Estado operacional:** `update_orders`, `update_tables`, `update_comandas`, `update_waiters`, `update_menu`, `update_stock`, `update_pizzaria_config`, `update_cash_register`, `update_shift_started_at`.  
**Pedido/mesa:** `new_order`, `add_item_to_order`, `set_order_guests`, `set_item_guest`, `remove_item`, `pay_items`, `confirm_baixa`, `close_table`, `force_release_table`, `request_bill`, `bill_requested`, `apply_discount`.  
**Cozinha/entrega:** `kitchen_new_order`, `kitchen_print_order`, `kitchen_start_item`, `kitchen_oven_item`, `kitchen_finish_item`, `deliver_item`, respectivos ACKs `${event}_ack`.  
**Cliente/chamada:** `client_connect`, `call_waiter`, `call_waiter_result`, `waiter_called`, `alert:item_exceeded`, `alert:table_idle`, `alert:ack`, `cliente_avaliacao` (somente emissor UI localizado).  
**Pagamento externo:** `pix:paid`; o modal também usa deep link para InfiniteTap.

**Persistência crítica**
- `commitOrderState` normaliza tenant, pedido, mesas/comandas e escolhe PostgreSQL transacional ou RPC `order_state_commit`; falha de RPC ausente, conflito de vínculo ou DB indisponível vira erro tipado sem confirmar alteração [src/server/order-command.ts:L113-L239].
- RPC valida tenant não vazio, trava entidades por `tenant_id`, compara `expected_current_order` e faz upsert por chave tenant/ID [supabase/migrations/20261123_order_state_commit.sql:L6-L47] [supabase/migrations/20261123_order_state_commit.sql:L77-L146].
- Carga Supabase faz SELECT de cada coleção filtrado por `tenant_id`, aguarda escritas pendentes/revisões antes de aplicar snapshot e não consulta marcador/reset [server.ts:L751-L789].
- PostgreSQL também filtra todas as consultas por tenant [src/db-pg.ts:L228-L260].
- O schema base contém comentários sem tenant em algumas tabelas; as migrações multitenant adicionam chaves/colunas. Para alteração de schema, confirmar o estado efetivo das migrações, não usar apenas o `schema.sql` inicial [supabase/schema.sql:L9-L49] [supabase/migrations/20261029_add_tenant_id.sql].

**Regras para alterações seguras**
1. Capturar tenant antes de qualquer `await`; não reconsultar `socket.tenantId` depois de uma troca potencial.
2. Nunca emitir `update_*` de estado não persistido em comandos críticos; tratar o caminho assíncrono de `new_order`/`add_item_to_order` como ponto de endurecimento.
3. Não apagar pedidos, itens pagos, `paymentLog`, `deliveryLog`, histórico de presença ou registros de auditoria por deploy/restart.
4. Validar ator no servidor; `waiterName`, `removedBy`, `payerName`, `tenantId` e IDs enviados pelo browser são dados, não prova de permissão.
5. Preservar `requestId`/IDs de item para idempotência e retry; conflitos de vínculo devem retornar snapshot atualizado.
6. Ao mudar `status`, revisar simultaneamente Dashboard, WaiterTerminal, `ComandaView`, baixa, sessão pública, estoque, KDS, impressão e fiscal.
7. Não afirmar que Stone está integrado: não há evidência neste domínio de Stone; PIX/InfinitePay aparecem no `PaymentModal` condicionados a config. Não habilitar e-mail fiscal adiado; isso é vizinho e fora deste mapa.

### 17.6 KDS — KDS e produção de cozinha

<a id="ficha-kds-01"></a>

#### KDS-01 — Abrir KDS, ativação, configuração e sessão

**Finalidade de negócio**

Disponibilizar uma tela de produção em modo paisagem, ativável pelo estabelecimento, sem criar uma conta ou tenant especial para a cozinha. O KDS é uma visão do mesmo estado operacional do PDV; a entrada autenticada é administrativa e usa a sessão existente.

**Atores e permissões**

- **Proprietário/administrador autenticado:** entra em `/app/*`, recebe `FirebaseProvider` com `tenantId={ownerUser.id}` e pode usar o card de configurações se o plano não bloquear KDS [src/App.tsx:L650-L667; src/App.tsx:L273-L305].
- **Plano/configuração:** o card usa `planCfg.kdsLocked`; quando bloqueado, o botão fica desabilitado [src/components/Dashboard.tsx:L7490-L7503]. A origem de `planCfg` é vizinha ao domínio de licenciamento; o KDS não deve assumir que todo tenant tem a função.
- **Garçom:** a rota `/waiter` não monta `KitchenDisplay`; usa os badges e a entrega, não altera preparo. O handler de preparo também rejeita não-admin.
- **Sessão anônima:** não recebe a tela administrativa; a rota externa `/kds-scan` é separada e usa token de scan, descrita em `KDS-06`.

**Entrada UI/rota**

A rota interna é `<Route path="/kitchen" ...>` no `AppContent`, portanto o endereço operacional documentado pelo Dashboard é `/app/kitchen` [src/App.tsx:L270-L305]. A rota externa do scanner é `/kds-scan` [src/App.tsx:L631-L687]. O Dashboard exibe o link `/app/kitchen` quando `pizzariaConfig.kdsEnabled` é verdadeiro [src/components/Dashboard.tsx:L7504-L7510].

**Fluxo ponta a ponta**

1. Administrador abre o Dashboard e clica no toggle KDS.
2. A UI mantém a configuração atual, muda `kdsEnabled` e possivelmente cria `kdsScanToken` [src/components/Dashboard.tsx:L7496-L7502].
3. `updatePizzeriaConfig` envia `update_pizzaria_config`; `requireAdmin` impede o uso por socket sem `isAdminForTenant` [src/components/FirebaseProvider.tsx:L780-L797; server.ts:L1654-L1663].
4. O servidor grava `config` no tenant antes de atualizar `state.pizzariaConfig` e emitir `update_pizzaria_config` [server.ts:L1909-L1921].
5. O provider aplica o evento ao estado local; a rota `/app/kitchen` recebe `orders`, `menu`, `pizzariaConfig` e `canMutate` [src/components/FirebaseProvider.tsx:L383-L413; src/App.tsx:L304-L305].
6. Ao clicar em uma etapa no KDS, `canMutate` só permite emissão se o socket estiver conectado, o snapshot estiver pronto, o browser estiver online, o socket não tiver mudado e o tenant ainda for o mesmo [src/components/FirebaseProvider.tsx:L183-L185].

**Dados e regras**

- O default do servidor começa com `kdsEnabled: false` [server.ts:L231-L258]; o default do provider também é falso [src/components/FirebaseProvider.tsx:L60-L70]. A prop da rota passa explicitamente `pizzariaConfig?.kdsEnabled ?? false` [src/App.tsx:L304-L305].
- Desligar KDS não apaga `kdsScanToken`; o update envia a configuração mesclada e não há limpeza explícita do token [server.ts:L1871-L1907]. O endpoint ainda rejeita scan enquanto `kdsEnabled` for falso [server.ts:L4408-L4412].
- O KDS não altera pedidos ao abrir a tela. A tela apenas projeta os pedidos recebidos.
- O manifest usa `start_url: "/kitchen"`, `display: "fullscreen"` e orientação paisagem [public/manifest-kds.webmanifest:L1-L26], enquanto o link autenticado é `/app/kitchen`. Essa diferença deve ser preservada como ponto de validação de instalação, não corrigida de forma especulativa.

**Falhas e recuperação**

- Plano bloqueado: toggle desabilitado; não há fallback automático.
- Sem sessão/snapshot: `canMutate` retorna falso; ações não são emitidas e a tela administrativa depende do fluxo de autenticação.
- Falha de salvar configuração: o servidor restaura configuração/menu anteriores e retorna ACK de falha [server.ts:L1924-L1931].
- Configuração live não verificada: este snapshot não prova que o tenant real tem plano premium, `kdsEnabled` ou token.

**Pontos de extensão e impactos**

Alterar a rota, o toggle ou a estrutura de `pizzariaConfig` impacta autenticação/tenant, licenciamento, cache do provider, abertura por link do Dashboard, scanner e impressão. Alterar a regra de desligamento deve preservar pedidos, pagamentos e históricos; `PDV_TEST_RESET_ON_DEPLOY` não deve ser habilitado nem usado como mecanismo de migração.

**Testes e aceitação recomendada**

O script `scripts/test-kds-ui.ts` verifica que a rota contém `KitchenDisplay`, que não há default que sobrescreva KDS oficial e que o caminho de provider aceita cache tenant-scoped [scripts/test-kds-ui.ts:L78-L105]. Não foi executado. Aceitação recomendada: com KDS falso, `/app/kitchen` mostra aviso e não envia etapa; com KDS verdadeiro e plano permitido, o snapshot correto abre a tela; trocar tenant/socket durante carga não deve aceitar ação no tenant anterior; falha de persistência da configuração não deve alterar a projeção local.

<a id="ficha-kds-02"></a>

#### KDS-02 — Display de cozinha, filas e cartões

**Finalidade de negócio**

Dar à cozinha uma fila visual ordenada por antiguidade, com uma ação clara por item e separação entre pizzas e lanches. O display mostra o progresso por item, não por pedido inteiro.

**Módulos e símbolos**

`KitchenDisplay` recebe `orders`, `menu`, `kdsEnabled` e `canMutate` [src/components/KitchenDisplay.tsx:L14-L19; L307-L313]. `Section` divide cada lane entre até seis cartões grandes e até quatro mini cartões de fila [src/components/KitchenDisplay.tsx:L219-L237]. `ItemCard` renderiza estado, timer e ação; `MiniCard` renderiza somente resumo de fila [src/components/KitchenDisplay.tsx:L52-L171; L173-L217].

**Construção da fila**

Quando `kdsEnabled` é verdadeiro, a tela percorre cada ordem não finalizada, descarta itens `removed` ou com `deliveredAt`, resolve o tipo pelo catálogo e aceita apenas `pizzas`/`lanches` [src/components/KitchenDisplay.tsx:L402-L425]. Cada registro inclui `orderId`, `itemId`, `tableId`, `isComanda`, `name`, `flavors`, `ingredients`, `observations`, `crust`, `quantity`, `timestamp`, `type` e `kitchenStatus` [src/components/KitchenDisplay.tsx:L410-L424]. O array é ordenado pelo timestamp crescente e repartido em `pizzaItems`/`lancheItems` [src/components/KitchenDisplay.tsx:L429-L434].

**UI por estado**

- `waiting`: cartão mostra “Aguardando Preparo” e botão `Preparar`, que envia `kitchen_start_item` [src/components/KitchenDisplay.tsx:L81-L86; L124-L131].
- `preparing` + pizza: botão `Forno`, envia `kitchen_oven_item` [src/components/KitchenDisplay.tsx:L133-L140].
- `preparing` + lanche: botão `Pronto`, envia `kitchen_finish_item` [src/components/KitchenDisplay.tsx:L142-L149].
- `oven`: botão `Pronto`, envia `kitchen_finish_item` [src/components/KitchenDisplay.tsx:L151-L158].
- `ready`: não há ação de entrega no KDS; aparece “Aguardando Garçom” [src/components/KitchenDisplay.tsx:L160-L163]. A confirmação é feita no terminal do garçom (`KDS-05`).

**Fluxo clique → evento → retorno**

1. O operador clica em `Preparar`, `Forno` ou `Pronto` no `ItemCard`.
2. O callback constrói uma chave `${orderId}:${itemId}`; se já houver ação pendente, ignora novo clique [src/components/KitchenDisplay.tsx:L345-L357].
3. Se KDS estiver desligado, offline ou `canMutate()` falso, registra erro local sem emitir [src/components/KitchenDisplay.tsx:L348-L355].
4. Se permitido, emite `socket.emit(event, { orderId, itemId }, settle)` e inicia timeout de 8 segundos [src/components/KitchenDisplay.tsx:L364-L387].
5. O callback libera a ação pendente; se `ack.ok` for falso, mostra a mensagem do servidor. Em sucesso, o fluxo esperado é o broadcast `update_orders` atualizar o provider e reconstruir a fila; o KDS não faz mutação otimista do item.
6. O servidor também emite `${event}_ack` — por exemplo `kitchen_start_item_ack` — além do callback, mas `KitchenDisplay` usa o callback passado ao `socket.emit`, não registra listener próprio para os eventos ACK [src/server/kitchen-core.ts:L34-L39; L161-L187].

**Falhas, recuperação e invariantes**

- Timeout de ACK não desfaz nem reaplica ação; informa “A etapa continua pendente”. Uma reconciliação depende de nova sincronização `update_orders`/snapshot.
- Falha de persistência restaura o pedido completo antes de emitir erro; não há broadcast de estado não durável [src/server/kitchen-core.ts:L75-L89].
- O KDS não mostra bebidas, porções, à la carte ou `outros`, mesmo que o pedido contenha esses itens.
- Os campos `flavors`, `ingredients` e `crust` são carregados no modelo `KitchenItem`, mas o `ItemCard` atual mostra nome, quantidade e observação; os detalhes de pizza aparecem nos tickets de impressão, não no cartão [src/components/KitchenDisplay.tsx:L21-L35; L104-L121].
- `ItemCard` usa `key={item.itemId}` dentro das duas seções [src/components/KitchenDisplay.tsx:L257-L270]; a chave de ação inclui pedido, mas a chave React não. Se a origem produzir IDs de item apenas únicos dentro do pedido, uma alteração nessa identificação deve ser avaliada com cuidado.

**Dependências e impacto em domínios vizinhos**

O display depende do provider de sincronização, do catálogo para classificar item, da autenticação admin para mutação, da persistência de orders e da instalação PWA. Alterar filtros de fila pode mudar a semântica da entrega do garçom; alterar o nome/tipo de evento afeta `kitchen-core`, testes, socket e qualquer cliente legado.

**Testes e aceitação recomendada**

`scripts/test-kds-ui.ts` cobre a presença das ações e filtros fonte [scripts/test-kds-ui.ts:L78-L105]. `server-tests/test-kds-handlers.cjs` cobre etapas distintas por item [server-tests/test-kds-handlers.cjs:L129-L141]. Não foram executados. Aceitação recomendada: dois itens do mesmo pedido podem estar em etapas diferentes; item entregue desaparece do display após `update_orders`; item pago continua visível até entrega; uma perda de socket não causa mutação local nem clique duplicado; a fila permanece ordenada por timestamp.

<a id="ficha-kds-03"></a>

#### KDS-03 — Vocabulário de estados, transições e badge compartilhado

**Finalidade de negócio**

Centralizar a classificação e as invariantes para que KDS, garçom e Dashboard não inventem rótulos ou transições diferentes.

**Contrato de estados e eventos**

`KitchenStage` é `waiting | preparing | oven | ready`; os únicos eventos de preparo são `kitchen_start_item`, `kitchen_oven_item` e `kitchen_finish_item` [src/lib/kitchenStatus.ts:L3-L12]. Os rótulos canônicos são “A Preparar”, “Preparando”, “No Forno” e “Aguardando Garçom” [src/lib/kitchenStatus.ts:L14-L19].

**Badge compartilhado**

`KitchenItemStatusBadge` é consumido pelo terminal do garçom e pelo Dashboard [src/components/WaiterTerminal.tsx:L1463-L1473; src/components/Dashboard.tsx:L784-L797]. Sua ordem de decisão é:

**Regras de negócio e exclusões**

- `source: 'parquinho'`, marcador legado `isParquinho` e prefixo `parquinho:` não entram na cozinha [src/lib/kitchenStatus.ts:L21-L23].
- Classificação de catálogo prevalece para corrigir `type` stale quando `menuItemId`/nome encontra produto [src/lib/kitchenStatus.ts:L27-L35].
- A implementação atual só considera `pizzas` e `lanches` como filas KDS [src/lib/kitchenStatus.ts:L37-L40]. O terminal do garçom possui uma regra de entrega visual mais ampla para `pizzas`, `lanches`, `lacarte` e `porcoes` [src/components/WaiterTerminal.tsx:L1444-L1454]; essa diferença não deve ser removida sem revisar a regra de entrega física.

**Testes**

`scripts/test-kds-ui.ts` cobre tipo stale de subcategoria, exclusão de porções/bebidas/à la carte, exclusão de Parquinho, transições de pizza/lanche e `needsKitchenReadyForDelivery` com KDS ligado/desligado [scripts/test-kds-ui.ts:L30-L76]. Não foi executado. Aceitação recomendada: itens legados sem `kitchenStatus` começam em `waiting`; nenhuma transição retrocede; KDS desligado não bloqueia entrega; item entregue não volta a preparo.

**Pontos de extensão e impacto**

Qualquer novo setor de produção, como bebidas, deve alterar de forma coordenada `KitchenStage`/classificação, display, handler, scan, regra de entrega, impressão e testes. Adicionar somente um tipo ao `KitchenDisplay` sem alterar `canAdvanceKitchenStage` e `applyKitchenStage` produziria uma tela sem caminho persistente. Alterar a detecção de Parquinho afeta o domínio vizinho `playground-parquinho` e deve preservar a cobrança e a projeção dedicada.

<a id="ficha-kds-04"></a>

#### KDS-04 — Preparo via Socket.IO, autorização, persistência e broadcast

**Atores e permissões**

`registerKitchenSocketHandlers` registra os três eventos de preparo e `deliver_item` no socket [src/server/kitchen-core.ts:L161-L190]. Para preparo, `adminKds` exige `deps.isAdmin()` e retorna “Somente a cozinha autorizada pode alterar o preparo” para qualquer não-admin [src/server/kitchen-core.ts:L49-L52]. No servidor real, `isAdmin` é ligado a `!!socket.isAdmin` [server.ts:L1935-L1943], e `isAdmin` só é marcado após autenticação administrativa e carga do tenant [server.ts:L1383-L1410].

**Fluxo de uma etapa**

1. `KitchenDisplay` emite um dos eventos com `{ orderId, itemId }`.
2. `readPayloadAndAck` aceita payload + callback ou callback como primeiro argumento [src/server/kitchen-core.ts:L29-L32].
3. O handler obtém `tenantId`, roda `applyKitchenStage` dentro de `withTenantCommand` e, em sucesso, envia `{ok:true, message:'Status de preparo salvo.', item}` tanto no callback quanto em `${event}_ack` [src/server/kitchen-core.ts:L161-L171].
4. `applyKitchenStage` verifica tenant/estado, administrador, `kdsEnabled`, pedido existente, pedido aberto, item existente, não-Parquinho, item rastreado, não-entregue e transição legal [src/server/kitchen-core.ts:L91-L108].
5. O item recebe `kitchenStatus = target` somente se mudou. O pedido é clonado antes da alteração [src/server/kitchen-core.ts:L104-L111].
6. `persistThenBroadcast` aguarda `saveOrder`; em falha, restaura o pedido inteiro e relança; em sucesso, emite `update_orders` para `tenant:${tenantId}` [src/server/kitchen-core.ts:L75-L89].
7. O provider aplica o array de pedidos ao estado local [src/components/FirebaseProvider.tsx:L364-L367; L718-L725], o KDS reconstrói fila/contagens e o cartão muda de estado.

**Persistência e efeitos colaterais**

A gravação é do snapshot inteiro da ordem, não de uma coluna isolada. No modo Supabase, o servidor serializa a ordem e faz upsert na coleção `orders` com `tenant_id` e conflito `(tenant_id,id)` [server.ts:L400-L415]. No modo PostgreSQL, usa `pgSave` [server.ts:L400-L402]. O broadcast é posterior ao `await saveOrder`, portanto o ACK positivo da cozinha não deve preceder a persistência no caminho real [src/server/kitchen-core.ts:L82-L88].

**Falhas e recuperação**

- Tenant vazio: erro `Tenant inválido.`.
- Payload sem `orderId`/`itemId`: erro `Pedido e item são obrigatórios.`.
- Pedido inexistente, item ausente ou pedido encerrado: erro explícito [src/server/kitchen-core.ts:L60-L69].
- KDS desligado: erro `KDS desativado neste estabelecimento.` [src/server/kitchen-core.ts:L96-L100].
- Transição ilegal: erro com estágio atual/alvo [src/server/kitchen-core.ts:L104-L108].
- Storage indisponível: rollback do objeto e ausência de `update_orders` [src/server/kitchen-core.ts:L82-L89].
- Cliente: callback resolve em sucesso/erro ou timeout de 8s; não há retry automático [src/components/KitchenDisplay.tsx:L364-L387].

**Evidência de testes**

`server-tests/test-kds-handlers.cjs` usa `FakeSocket`/`FakeIO` e testa: garçom não altera preparo, anônimo não entrega, fluxo pizza completo, lanche sem forno, entrega após pronto e bloqueio de retrocesso [server-tests/test-kds-handlers.cjs:L83-L126]; itens do mesmo pedido em estágios diferentes [server-tests/test-kds-handlers.cjs:L129-L141]; item pago ainda precisa entrega física sem alterar finanças [server-tests/test-kds-handlers.cjs:L143-L158]; concorrência/idempotência e imutabilidade do ator [server-tests/test-kds-handlers.cjs:L160-L190]; rollback de storage [server-tests/test-kds-handlers.cjs:L192-L207]; KDS desligado [server-tests/test-kds-handlers.cjs:L209-L225]; tipos fora de fila/Parquinho e pedido encerrado [server-tests/test-kds-handlers.cjs:L227-L254]. Não foram executados.

**Impactos ao alterar**

Mudanças no handler afetam autenticação/tenant, persistência de `orders`, provider de snapshot, terminal de garçom, relatórios de entrega e qualquer impressão que lê o pedido. Deve-se preservar `paymentLog`, `paid`, preço, mesa/comanda e itens históricos; a alteração de etapa não é uma baixa financeira.

<a id="ficha-kds-05"></a>

#### KDS-05 — Entrega confirmada pelo garçom/admin

**Finalidade e ator**

A etapa `ready` significa “Aguardando Garçom”, não “entregue”. O garçom confirma o momento físico de retirada/entrega no terminal. O administrador também pode emitir `deliver_item` por possuir a autorização `adminOrApprovedWaiter`.

**Entrada UI**

Em `WaiterTerminal`, `confirmDelivery(orderId,itemId)` exige `canSubmitOrder()`, impede duas entregas pendentes simultâneas no cliente, emite `deliver_item` com callback e timeout de 8s [src/components/WaiterTerminal.tsx:L49-L81]. A UI mostra o botão quando o item não foi removido, não foi entregue, é de tipo visual de entrega (`pizzas`, `lanches`, `lacarte` ou `porcoes`) e atende `needsPhysicalDelivery` [src/components/WaiterTerminal.tsx:L1444-L1457; L1564-L1571].

**Fluxo servidor**

1. O socket recebe `deliver_item`; `readPayloadAndAck` extrai payload/callback [src/server/kitchen-core.ts:L175-L180].
2. `applyDelivery` resolve tenant e valida `adminOrApprovedWaiter`. Admin recebe nome `ADM`; garçom precisa ser encontrado em `state.waiters` pelo `socket.waiterId` e ter `status === 'approved'`; o nome vem do estado do waiter, não de `waiterName` arbitrário do payload [src/server/kitchen-core.ts:L41-L47; L115-L119].
3. `orderAndItem` rejeita payload incompleto, pedido/item ausente e pedidos fechados [src/server/kitchen-core.ts:L60-L69].
4. Item removido ou Parquinho é rejeitado; item já entregue retorna sucesso idempotente com `alreadyDelivered: true` sem nova gravação [src/server/kitchen-core.ts:L120-L123].
5. Se o item for rastreado e KDS estiver ligado, `needsKitchenReadyForDelivery` exige estágio `ready`; a checagem seguinte repete a mesma condição para o tipo rastreado [src/server/kitchen-core.ts:L123-L129]. Com KDS desligado, a exigência de preparo não bloqueia a entrega.
6. O servidor grava `deliveredAt` com `new Date().toISOString()`, `deliveredBy` com o ator autorizado e calcula `durationMinutes` arredondando a diferença desde `item.timestamp` [src/server/kitchen-core.ts:L130-L136].
7. Adiciona um registro a `order.deliveryLog` somente se ainda não houver o mesmo `itemId`, preservando `itemName`, tempos, mesa/comanda e ator [src/server/kitchen-core.ts:L137-L150].
8. Persiste a ordem e transmite `update_orders`; responde `deliver_item_ack` e callback com `Entrega registrada.` ou `Item já entregue.` [src/server/kitchen-core.ts:L151-L187].
9. O provider atualiza o terminal e o `KitchenItemStatusBadge` passa a mostrar “Entregue”; o toast do garçom informa sucesso [src/components/WaiterTerminal.tsx:L63-L80; src/components/KitchenItemStatusBadge.tsx:L22-L35].

**Invariantes**

- Confirmar entrega não paga, não finaliza pedido, não libera mesa/comanda e não altera preço ou `paymentLog`; os testes verificam essas propriedades [server-tests/test-kds-handlers.cjs:L143-L158; L209-L225].
- A operação é idempotente por `item.deliveredAt` e por deduplicação de `deliveryLog.itemId` [src/server/kitchen-core.ts:L122-L150].
- Concorrência deve ser serializada por `withTenantCommand` no servidor; o teste de duas confirmações espera um único registro no log e um broadcast [server-tests/test-kds-handlers.cjs:L160-L190].
- O servidor não aceita ator enviado pelo cliente; usa o waiter aprovado do estado.

**Falhas, recuperação e proteção tenant**

Sem conexão ou snapshot pronto, o cliente não envia. Sem ACK em 8s, mostra que a entrega continua pendente; não assume sucesso [src/components/WaiterTerminal.tsx:L49-L81]. Falha de storage deve reverter o pedido pelo mesmo `persistThenBroadcast` [src/server/kitchen-core.ts:L75-L89]. O tenant é pinado por `runCommand` e o broadcast fica restrito à sala do tenant [src/server/kitchen-core.ts:L155-L159].

**Lacunas e extensões**

A tela KDS não confirma entrega; deliberadamente termina em “Aguardando Garçom”. Se futuramente a cozinha puder marcar entrega, deve-se reutilizar `deliver_item` ou definir evento novo com a mesma autorização/idempotência, sem escrever `deliveredAt` localmente. A UI inclui `porcoes`/`lacarte` como entrega, enquanto o KDS não os rastreia; isso é coerente com KDS atual, mas deve ser documentado se um novo setor for criado.

<a id="ficha-kds-06"></a>

#### KDS-06 — Scan KDS via câmera e endpoint HTTP

**Ativação e entrada**

O Dashboard exibe um QR contendo o caminho `/kds-scan?token=<kdsScanToken>` quando KDS está ativo e o token existe [src/components/Dashboard.tsx:L7511-L7521]. O token é configurado em `pizzariaConfig.kdsScanToken` e a tela lê `useSearchParams().get('token')` [src/pages/KdsScanPage.tsx:L25-L34]. Sem token, mostra “Token inválido” e orienta escanear o QR das configurações [src/pages/KdsScanPage.tsx:L117-L125].

**Câmera e debounce**

Com token, a página exige `BarcodeDetector`; cria detector para `code_128` e `qr_code`; obtém câmera traseira via `navigator.mediaDevices.getUserMedia({video:{facingMode:'environment'}})` [src/pages/KdsScanPage.tsx:L36-L46; L102-L115]. O loop `requestAnimationFrame` ignora códigos sem `|`, pausa cinco segundos após o primeiro código aceito e processa apenas um por frame [src/pages/KdsScanPage.tsx:L47-L72]. O beep usa `AudioContext`; falha de áudio é ignorada [src/pages/KdsScanPage.tsx:L8-L22].

**Fluxo HTTP**

1. A câmera obtém valor Code 128/QR contendo `orderId|itemId`.
2. A página faz `POST /api/kds/scan`, `Content-Type: application/json`, corpo `{barcode, token}` [src/pages/KdsScanPage.tsx:L74-L84].
3. `server.ts` rejeita corpo sem barcode/token com HTTP 400; procura o token nos estados em memória `tenants` e retorna HTTP 401 se não encontrar [server.ts:L4392-L4401]. O endpoint não chama `loadTenantIfNeeded` para procurar token em armazenamento. Portanto, o scan depende de o tenant já estar carregado na memória do processo; isso é dependência operacional observável, não configuração live verificada.
4. O servidor separa no primeiro `|`, exige somente que ele não esteja na posição zero, localiza pedido/item, rejeita KDS desligado, pedido encerrado, item ausente/removido/entregue [server.ts:L4403-L4420].
5. Calcula o próximo estágio: `waiting → preparing`; `preparing → oven` para tipo pizza; `preparing → ready` para qualquer tipo não pizza; `oven → ready` para pizza; demais casos geram “Sem próximo estágio” [server.ts:L4421-L4436].
6. Clona pedido, altera `item.kitchenStatus`, persiste `orders`, restaura em erro e, em sucesso, emite `update_orders` na sala do tenant [server.ts:L4438-L4446].
7. Responde `{ok:true,message:"<item> → <label>"}`; erros do fluxo retornam HTTP 400 com `{ok:false,message}` [server.ts:L4447-L4453]. A página exibe banner, beep e retoma depois de cinco segundos [src/pages/KdsScanPage.tsx:L81-L99; L175-L182].

**Divergências e proteção**

- **Divergência de classificação:** ao contrário de `applyKitchenStage`, o scan não chama `isKitchenTracked` nem `isPlaygroundItem`. Como `isPizza` só é calculado pelo tipo, um item de bebida/Parquinho com estado inicial `waiting` pode ser avançado para `preparing` se possuir um barcode válido. O endpoint verifica KDS ligado, pedido/item e remoção/entrega, mas não a pertença à fila [server.ts:L4416-L4436]. Ao corrigir, a regra deve ser centralizada em `kitchenStatus.ts` para não haver duas máquinas de estado.
- **Divergência de autorização:** a capacidade do scan é o token, não a sessão admin/waiter do Socket.IO. O token é localizado globalmente na `Map` de tenants carregados; qualquer dispositivo que o possua pode postar enquanto o KDS estiver ligado. Isso é uma capacidade de operação deliberada no código, mas deve ser considerada em rotação/revogação futura.
- **Parsing permissivo:** `decodeKdsBarcode` e o endpoint aceitam o primeiro `|`; não validam formato, comprimento, itemId vazio ou caracteres adicionais além de a busca posterior falhar quando não encontra item. Não adicionar validações incompatíveis com IDs históricos sem plano de preservação.
- **Sem ACK Socket.IO:** o retorno do scan é HTTP; a única atualização para os demais clientes é `update_orders`.
- **Token em memória:** o endpoint não foi observado carregando tenants que não estejam na `Map`; a configuração pode estar persistida e ainda assim o scan falhar após processo novo até que o tenant seja carregado pela sessão administrativa. Não verificado em runtime.

**Extensões e aceitação**

A alteração segura é fazer o endpoint chamar uma função comum que derive `KitchenEvent`, `kitchenTargetStage`, `isKitchenTracked`, `isPlaygroundItem` e `canAdvanceKitchenStage`, preservando mensagens/HTTP compatíveis. Testes recomendados: token inválido/ausente; tenant não carregado; pizza nas três leituras; lanche em duas; bebida/porção/Parquinho rejeitados; pedido encerrado/removido/entregue; falha de storage sem broadcast; dois scans no debounce; KDS desligado; tenant A não aceitar order/item de B.

<a id="ficha-kds-07"></a>

#### KDS-07 — Barcode e impressão de produção

**Formato**

`encodeKdsBarcode(orderId,itemId)` retorna literalmente `${orderId}|${itemId}` [src/lib/kdsBarcode.ts:L1-L3]. `decodeKdsBarcode` procura a primeira barra vertical e devolve strings antes/depois [src/lib/kdsBarcode.ts:L5-L9], mas não há consumidor no snapshot além da própria definição; a busca de referências confirmou que o servidor e o scanner fazem parsing manual. Portanto, o helper é legado/inativo na cadeia atual até que um consumidor seja adicionado.

**Impressão pelo Dashboard**

`buildEscPosKitchenTicket` recebe `kdsEnabled` e `orderId` [src/components/Dashboard.tsx:L253-L261]. Depois do nome do garçom, se KDS estiver ligado e houver `orderId`, percorre `itemList`, ignora item sem `id`, codifica `orderId|item.id`, centraliza, escreve bytes Code 128 e retorna alinhamento à esquerda [src/components/Dashboard.tsx:L391-L406].

**Impressão Bluetooth**

`buildOrderTicket(order, establishmentName, kdsEnabled = false)` possui capacidade de anexar um barcode após cada item não removido, se `kdsEnabled` e `item.id` forem verdadeiros [src/lib/bluetoothPrinter.ts:L190-L197; L244-L281]. Porém, `WaiterTerminal.printOrder` chama o builder somente com ordem e nome do estabelecimento [src/components/WaiterTerminal.tsx:L656-L662], e a impressão automática após envio também omite o terceiro argumento [src/components/WaiterTerminal.tsx:L1015-L1037]. Logo, essas chamadas reais do garçom usam o default falso e não emitem código KDS, mesmo quando `pizzariaConfig.kdsEnabled` está ligado. Isso é implementação real do snapshot, não uma suposição.

**Invariantes de alteração**

- Não alterar o formato `orderId|itemId` sem atualizar o endpoint e todos os tickets já impressos.
- Não gerar barcode para item sem `id`; o scan não conseguiria localizar item.
- Não incluir códigos de item removido no ticket Bluetooth, pois o builder filtra `removed` [src/lib/bluetoothPrinter.ts:L244-L248]. O builder Dashboard recebe a lista já montada pelo fluxo de impressão; validar filtros antes de mudar.
- Preservar o ticket de recibo do cliente; o teste de bebidas compara o recibo Bluetooth atual ao HEAD para evitar efeito lateral [scripts/test-drink-kitchen-print.cjs:L225-L234].

**Testes e lacunas**

`test-pizza-kitchen-print.cjs` e `test-drink-kitchen-print.cjs` exercitam builders de produção PC/BT, detalhes de pizza/bebida, fallback HTML e regressão de recibo [scripts/test-pizza-kitchen-print.cjs:L546-L569; scripts/test-drink-kitchen-print.cjs:L216-L234]. O snapshot não mostra asserção dedicada de bytes do Code 128, decode round-trip ou compatibilidade do endpoint com o ticket impresso. Não executar esses scripts neste levantamento.

<a id="ficha-kds-08"></a>

#### KDS-08 — Histórico e relatório de entrega

O Dashboard tem uma visão `delivery_time` que percorre todos os pedidos do snapshot, filtra pela data do pedido, lê `o.deliveryLog`, relaciona o item original para `launchedBy` e monta linhas com item, mesa/comanda, horários, duração e atores [src/components/Dashboard.tsx:L6728-L6759]. Filtra por garçom, ordena por `deliveredAt` decrescente e calcula quantidade, média, máximo e mínimo [src/components/Dashboard.tsx:L6762-L6805]. A tabela exibe `Pedido em`, `Entregue em`, `Tempo`, `Lançado por` e `Entregue por` [src/components/Dashboard.tsx:L6807-L6849].

Não há endpoint KDS específico para o relatório: ele depende de `deliveryLog` chegar no `init_data`/`update_orders`. Uma entrega parcialmente persistida não deve ser aceita: `persistThenBroadcast` só transmite o pedido após salvar; uma falha restaura e não cria linha no relatório [src/server/kitchen-core.ts:L75-L89].

Ao alterar o formato de `DeliveryRecord`, impacta relatório, tipos, badge e qualquer exportação de pedidos. Não apagar nem compactar `deliveryLog` durante mudanças de status; a instrução do produto exige preservação de históricos.

### 17.7 PRINT — Impressão e agente local

<a id="ficha-print-01"></a>

#### PRINT-01 — Configurações/Impressão, estado e persistência

**Finalidade de negócio**
Permitir ao administrador indicar impressoras, setor de destino, impressão automática, largura de papel, identidade do cupom e destino de outro caixa. A aba é a tela real em `/app/dashboard` → Configurações → Impressão (`[Dashboard.tsx:L7666-L7681]`).

**Atores e permissões**

- O owner/admin edita e salva; o botão é desabilitado por `!canMutate()` (`[Dashboard.tsx:L7952-L7955]`).
- O servidor protege `save_printer_config` com `requireAdmin` e valida `config` como objeto, tenant declarado e branding canônico (`[server.ts:L1827-L1858]`).
- Um garçom aprovado pode receber `printerConfig` no `init_data` para operar o terminal, mas não pode salvar a configuração (`[server.ts:L1777-L1818]`). O transporte `print_escpos` aceita admin ou garçom aprovado (`[server.ts:L4207-L4211]`).

**Dados e estado**

Campos efetivamente observados no código:

**Fluxo clique → servidor/banco → retorno**

1. `AppContent` carrega defaults, mescla `localStorage.printerConfig` somente se `printerConfigTenantId` coincide com o owner, e reaplica branding de `ownerUser.user_metadata` (`[App.tsx:L63-L100]`).
2. O `useEffect` mantém o objeto em `localStorage`; o evento `init_data` mescla `data.printerConfig`, e `update_printer_config` aplica somente payload do tenant esperado (`[App.tsx:L164-L197]`).
3. Alterações de campos ficam em memória/localStorage; o clique Salvar chama `runOrderCommand({ event: 'save_printer_config', payload: snapshot })` (`[Dashboard.tsx:L2255-L2274]`).
4. `server.ts` remove `tenantId/requestId` do payload, não aceita `logo_url`, preserva/impõe logo canônica e grava `config` com `docId='printerConfig'`; o mapeamento grava a linha por tenant (`[server.ts:L1835-L1859]`, `[server.ts:L428-L434]`).
5. O ACK `{ ok, tenantId, config }` atualiza a tela apenas se o snapshot ainda for o atual; o servidor difunde `update_printer_config` na room do tenant (`[Dashboard.tsx:L2261-L2268]`, `[server.ts:L1857-L1867]`).
6. Na carga Supabase, o servidor lê `config.id = <tenant>:printerConfig`, aplica branding público e disponibiliza o objeto em `init_data` (`[server.ts:L761-L774]`, `[server.ts:L921-L932]`, `[server.ts:L1803-L1818]`). **Se a linha estiver vazia (novo tenant)**, `getDefaultPrinterFormat()` busca os campos de formatação do usuário modelo (`urbano70@gmail.com`) via `auth.admin.listUsers` + query `config`, com cache de 10 min em memória, e preenche `st.printerConfig` em memória (sem gravar no DB). Isso garante formatação correta imediatamente sem depender da migration SQL (`[server.ts:L329-L370]`).

**Regras/invariantes e impactos**

- O estado persistido de impressão é `config`/`printerConfig`, não uma tabela específica de impressoras. Preservar a linha existente é requisito para não perder destinos/configuração.
- O branding é canônico no perfil Auth; `save_printer_config` não pode virar canal de escrita de logo (`[server.ts:L1844-L1855]`).
- A troca de tenant limpa campos de identificação locais e só restaura branding do owner atual (`[App.tsx:L88-L116]`).
- Alterar nomes em `registeredPrinters` pode quebrar todos os destinos que referenciam o mesmo nome (`pizzas`, `drinks`, `kitchen`, `receipts`, `fiscal`); alteração segura deve atualizar referências ou bloquear renomeação inconsistente.
- **[2026-12-04 — PR #639]** Migration `20261204_printer_format_default_trigger.sql`: função `get_printer_format_defaults()` extrai os campos de formatação do usuário modelo (`urbano70@gmail.com`); trigger `trg_apply_printer_format_on_new_user` aplica automaticamente esses campos a cada novo usuário criado em `auth.users`; a mesma migration aplica a todos os tenants existentes via `DO $$` de migração de dados. Campos copiados: `paperWidth`, `kitchenPaperWidth`, `drinksPaperWidth`, `pizzasPaperWidth`, `itemFontSize`, `boldItems`, `printCopies`, `receiptTitle`, `receiptHeader`, `receiptFooter`, `showWaiter`, `showDateTime`, `showPaymentMethods`, `showItemObs`, `showRemovedItems`, `autoPrintKitchen`, `autoPrintDrinks`, `autoPrintPizzas`. Campos proprietários (impressoras, estabelecimento, CNPJ, logo) não são copiados.
- **[2026-12-07]** Code-level fallback `getDefaultPrinterFormat()` em `server.ts` replica em tempo de execução o que a migration faria: quando `printerConfig` está ausente no DB, o servidor busca o config do modelo, extrai os mesmos campos de formatação e os aplica em memória com cache de 10 min. `defaultPrinterConfig` em `App.tsx` também foi expandido para incluir `showDateTime`, `showPaymentMethods`, `showItemObs`, `showRemovedItems`, `printCopies`, `receiptTitle`, `receiptHeader`, `kitchenPaperWidth`, `drinksPaperWidth`, `pizzasPaperWidth` — garante UI correcta mesmo antes do socket conectar (`[App.tsx:L63-L100]`, `[App.tsx:L457-L476]`).
- **[2026-12-07 — migration 20261207]** Migration `20261207_printer_format_propagation_on_update.sql`: trigger `trg_propagate_printer_format_on_model_update` em `config` (`AFTER UPDATE FOR EACH ROW`) propaga automaticamente os 18 campos de formatação para **todos** os outros tenants sempre que o `printerConfig` do modelo (`urbano70@gmail.com`) for salvo. Lógica: detecta `NEW.tenant_id = modelo_id` E `NEW.id = modelo_id:printerConfig`; extrai campos via `jsonb_strip_nulls`; executa UPDATE (merge) nos existentes e INSERT nos que ainda não têm linha. Sem risco de loop: os UPDATEs nos outros tenants têm `tenant_id != modelo_id` e não acionam o trigger. Dependência: requer que a migration `20261204_*` já tenha sido executada.
- `autoPrintReceipts`, `showTimestamp`, `showLogo` e `kitchenLabel` aparecem apenas nos defaults/UI (quando aplicável) e não têm consumidor efetivo de impressão além do controle visual de `autoPrintReceipts`; tratá-los como **legado/inativo** até prova contrária (`[App.tsx:L67-L84]`, `[App.tsx:L457-L476]`, resultado de busca do snapshot).
- A opção de cupom da aba é usada de modo desigual: a baixa confirmada renderiza HTML diretamente; o Bluetooth usa `buildReceiptTicket`; a reimpressão monta outro builder ESC/POS.

**Falhas/recuperação**

- ACK negativo restaura o snapshot anterior em memória e mostra erro (`[server.ts:L1863-L1867]`, `[Dashboard.tsx:L2269-L2273]`).
- `localStorage` pode falhar silenciosamente; o servidor continua sendo a fonte persistida para admin/garçom.
- Não há versão de schema/validação forte de cada campo do objeto; campos desconhecidos passam pelo payload e podem ser preservados no JSON. Isso é uma lacuna de contrato, não classificada automaticamente como vulnerabilidade.

**Extensão e aceitação recomendada**

- Centralizar um schema versionado para `printerConfig`, mantendo campos desconhecidos durante migração e preservando cadastros.
- Aceitação: trocar tenant não mostra branding/destinos do tenant anterior; salvar/recarregar mantém todos os destinos; renomear uma impressora atualiza ou rejeita referências; falha do save não perde estado local; `PDV_TEST_RESET_ON_DEPLOY` permanece desabilitado e não é tocado pelo fluxo.

<a id="ficha-print-02"></a>

#### PRINT-02 — Instalação e ciclo de vida do agente local

**Finalidade**
Executar em Windows como processo de background, descobrir impressoras locais/rede e receber bytes ESC/POS do servidor. O pacote declara `start`, `build` para `node18-win-x64` e dependência `socket.io-client` (`[print-agent/package.json:L1-L20]`).

**Instalação e configuração**

1. `install.ps1` aceita os parâmetros `ServerUrl`, `AgentSecret`, `InstallDir`, cria a pasta e, se ausentes, solicita URL/senha (`[print-agent/install.ps1:L1-L13]`, `[print-agent/install.ps1:L26-L38]`).
2. Monta o download em `/download/fechaconta-agente.exe`, grava `config.json` com `serverUrl` e `agentSecret`, registra startup em `HKCU...Run`, cria atalho e inicia o processo (`[print-agent/install.ps1:L40-L79]`).
3. O Dashboard também baixa o `.exe` e, via `downloadAdminFile`, o `config.json` administrativo (`[Dashboard.tsx:L7735-L7751]`, `[admin-http.ts:L62-L105]`). A rota de config exige admin e retorna os nomes de campos `serverUrl`, `agentSecret`, `tenantId` (`[server.ts:L6894-L6903]`).

**Ciclo de vida local**

- `agent.js` escolhe `BASE_DIR`, `CONFIG_PATH`, `CACHE_PATH` e `agente.log`; captura `uncaughtException` e `unhandledRejection` no log ao lado do executável (`[print-agent/agent.js:L18-L37]`).
- Sem `config.json`, cria configuração inicial e inicia `startAgent`; em Windows instala startup, atalho e GUI de status (`[print-agent/agent.js:L645-L673]`).
- `--uninstall` remove o registro de startup e encerra (`[print-agent/agent.js:L46-L46]`, `[print-agent/agent.js:L231-L236]`).
- A GUI local escreve status em arquivo temporário, lista no máximo oito impressoras e oferece encerrar/minimizar (`[print-agent/agent.js:L238-L270]`, `[print-agent/agent.js:L300-L401]`).

**Dependências e lacunas**

- **Configuração:** o servidor usa `AGENT_SECRET` (`[server.ts:L1330-L1337]`). Se ele estiver preenchido, o agente precisa receber o mesmo segredo em `agentSecret`; o endpoint administrativo mostrado no snapshot gera campo vazio (`[server.ts:L6894-L6903]`). A operação live não foi verificada.
- **Configuração:** o executável servido é um artefato já presente no snapshot; o build não foi executado. O instalador não verifica hash/assinatura do `.exe` no código observado.
- **Legado/inativo:** comentários do instalador citam deploy em massa, mas não há serviço Windows dedicado; a implementação real é startup por usuário + processo/GUI.
- **Aceitação:** primeira execução cria arquivos locais sem apagar dados; reiniciar/reconectar recupera o tenant pareado; `--uninstall` remove somente startup do agente; nenhuma alteração deve introduzir reset de pedidos/cadastros/históricos.

<a id="ficha-print-03"></a>

#### PRINT-03 — Impressoras descobertas/cadastradas

**Descoberta no agente**

- `getWindowsPrinters()` usa `wmic printer get Name,PortName,PrinterStatus`, mapeia estados para texto e filtra impressoras virtuais como PDF/XPS/fax; há fallback PowerShell `Get-Printer` (`[print-agent/agent.js:L99-L138]`).
- `getLocalNetworkBase()` escolhe o primeiro IPv4 não interno; sem interface usa base padrão interna no código. `runLocalScan()` testa `.1`–`.254` em lotes de 20, usando `PRINTER_PORTS`, e retém apenas o primeiro resultado por IP (`[print-agent/agent.js:L63-L97]`, `[print-agent/agent.js:L158-L203]`).
- O cache é `printers_cache.json`, contém `results`, hostname e timestamp; cache de outra máquina é descartado (`[print-agent/agent.js:L140-L156]`). Cache é enviado imediatamente após pareamento com `cached: true`, seguido de scan completo (`[print-agent/agent.js:L452-L463]`).

**UI e fluxo**

1. Dashboard emite `scan_printers_request` ao clicar Buscar; o servidor exige sessão aprovada e encaminha ao agente, ou retorna `scan_printers_result` com `error: Agente offline` (`[Dashboard.tsx:L7752-L7758]`, `[server.ts:L4164-L4187]`).
2. A lista mostra `localName`/`portName`/status ou `ip`/porta; tenta extrair IPv4 de `portName` (`[Dashboard.tsx:L7760-L7772]`).
3. Adicionar cria entrada `{ name, ip, port, localName, portName }` apenas em estado/localStorage, abre modal de vinculação e não grava no servidor até Salvar configurações (`[Dashboard.tsx:L7784-L7799]`, `[Dashboard.tsx:L9197-L9208]`).
4. O cadastro manual cria `{ name: '', ip: '', port: 9100 }`; cada entrada permite apelido, IP, porta, teste e remoção (`[Dashboard.tsx:L7815-L7864]`).
5. O modal vincula o nome a `pizzas`, `drinks`, `kitchen`, `receipts` ou `fiscal`; a confirmação ainda instrui “Salve as configurações” (`[Dashboard.tsx:L9092-L9141]`).

**Regras/falhas**

- Duplicidade visual por mesmo nome ou IP é detectada apenas na UI (`[Dashboard.tsx:L7770-L7772]`); o servidor não normaliza a lista.
- A descoberta de rede não prova que a porta é ESC/POS; `PRINTER_PORTS` inclui portas RAW/LPD/IPP/Zebra/Epson, mas o envio real sempre escreve bytes TCP RAW quando usa IP (`[print-agent/agent.js:L90-L97]`, `[server.ts:L4247-L4267]`).
- Scan explícito limpa resultados; scan concorrente foreground/background é serializado com `isScanRunning`/`pendingForegroundScan` (`[print-agent/agent.js:L158-L167]`, `[print-agent/agent.js:L212-L216]`).
- Não há persistência de descoberta fora de `config` após o usuário salvar; o cache do agente é local e não é a fonte canônica do tenant.

**Extensão/testes**

- Manter contrato de `localName`/`portName` ao alterar o scanner; a impressão USB depende do `localName` e a UI depende de `portName` para extrair IP.
- Aceitação: Windows USB, Windows rede, rede IP e nenhum resultado; repetir scan durante scan; cache de host diferente; adicionar, vincular, recarregar e testar sem perder entradas.
- **Não verificado:** hardware, WMIC ausente, portas não-RAW e tempo real do scan.

<a id="ficha-print-04"></a>

#### PRINT-04 — Pareamento, status e proteção tenant do agente

**Fluxo**

1. Ao conectar, o agente cria Socket.IO com `query.tenant` quando possui tenant e emite `printer_agent_register` com `secret` e `tenantId` (`[print-agent/agent.js:L425-L450]`).
2. Se `AGENT_SECRET` existir e o segredo não coincidir, o servidor emite `printer_agent_rejected`; se não houver tenant válido, o agente fica em `pendingAgents` e o admin recebe `printer_agent_pairing_available` (`[server.ts:L1450-L1474]`).
3. O admin clica Parear, emitindo `claim_printer_agent`; o servidor valida `isAdminForTenant`, move o agente para a room/tenant, salva a referência em `st.printerAgentSocket`, emite aceite e `printer_agent_config_update` (`[server.ts:L1488-L1511]`).
4. Desconexão limpa `printerAgentSocket`, difunde offline e o agente tenta reconectar com backoff de 3 s até 30 s (`[server.ts:L1514-L1529]`, `[print-agent/agent.js:L627-L639]`).
5. Requisição de status recupera referência percorrendo sockets ativos do mesmo tenant; o print/scan também faz essa recuperação antes de encaminhar (`[server.ts:L4147-L4185]`, `[server.ts:L4224-L4237]`).

**Invariantes de isolamento**

- Sem segredo configurado, `tenantId` enviado por agente anônimo não é identidade autorizadora; o servidor força pareamento, não roteia por UUID controlado pelo chamador (`[server.ts:L1457-L1467]`).
- Após pareamento, `switchSocketTenant` coloca o agente no tenant e eventos são difundidos em `tenant:<tid>` (`[server.ts:L1478-L1485]`).
- Resultado de impressão só é aceito do socket atualmente rastreado pelo tenant; scan exige socket de agente e tenant (`[server.ts:L1533-L1549]`).
- O admin conecta por token Supabase, define `authContext.tenantId`, aguarda carga autoritativa e só então recebe `init_data` (`[server.ts:L1366-L1418]`).

**Lacunas/recuperação**

- Rejeição muda status para erro no agente e desconecta; a tela fornece “Verificar agente” e “Parear Agente” (`[print-agent/agent.js:L481-L486]`, `[Dashboard.tsx:L7683-L7715]`).
- `pendingAgents` é memória do processo; restart do servidor exige novo pareamento. Isso é **dependente de operação**, não verificado live.
- A UI encerra scan após 150 s se não houver resposta (`[Dashboard.tsx:L2564-L2575]`); o agente não tem timeout global para o scan inteiro, somente timeout por probe.
- Não existe fila persistida/ID de job para reentrega de uma impressão após queda do agente. Alterações que tentem retry precisam evitar duplicar cupons/itens.

<a id="ficha-print-05"></a>

#### PRINT-05 — Destino de impressão, ESC/POS e caixas ativos

**Roteamento do clique até a impressora**

1. `emitPrint` lê `printerConfig.targetPrintCaixa`; se diferente de `local`, adiciona `targetCaixaId` ao evento `print_escpos` (`[Dashboard.tsx:L624-L627]`, `[Dashboard.tsx:L2617-L2619]`).
2. `print_escpos` exige admin/garçom aprovado e bytes não vazios. Se existe caixa nomeado ativo, o servidor localiza seu socket em `openCashRegisters` e envia `relay_print_job` (`[server.ts:L4207-L4219]`).
3. O provider do caixa destino reemite `print_escpos` sem alvo; esse socket então usa seu próprio agente/rota TCP (`[FirebaseProvider.tsx:L292-L295]`).
4. Sem relay, o servidor tenta agente do mesmo tenant e emite `do_print` (`[server.ts:L4224-L4238]`).
5. Sem agente e sem `ip`, retorna falha explícita para USB; com `ip`, o servidor abre `net.Socket`, escreve `Buffer.from(data)`, retorna sucesso após o callback, ou timeout/erro em 6 s (`[server.ts:L4241-L4266]`).
6. No agente, destino `localName` tenta raw spooler Windows (`winspool.drv` + `WritePrinter`), depois IP extraído da porta em TCP 9100, depois `copy /b` para `USBxxx`, e finalmente erro diagnóstico (`[print-agent/agent.js:L488-L597]`). Sem `localName`, usa TCP para `ip:port` com timeout de 6 s (`[print-agent/agent.js:L600-L615]`).

**Regras e efeitos colaterais**

- “Sucesso” significa que o socket escreveu/aceitou os bytes; não há confirmação de papel, corte, impressão física ou conteúdo legível. Isso é **inferência direta** dos callbacks de `write`/`WritePrinter`.
- TCP direto do servidor só funciona se servidor e impressora estiverem na mesma rede; USB requer agente local (`[server.ts:L4203-L4206]`, `[server.ts:L4241-L4248]`).
- Destino remoto depende de `openCashRegisters` e do socket que mantém o caixa aberto; se o alvo cair, o código cai para fluxo normal do emissor (`[server.ts:L4214-L4222]`).
- O mesmo nome de caixa é usado como seletor de destino; mudanças no estado de caixa afetam impressão remota, embora não alterem pedidos/histórico.

**Extensão/testes**

- Não trocar o contrato `data: number[]`; builders retornam bytes ESC/POS e o agente/server fazem `Buffer.from(data)`.
- Aceitação: USB com agente; rede com agente; rede sem agente; caixa remoto online/offline; timeout; erro de spooler; retorno `localName` sem `ip` mostrado corretamente no Dashboard.
- A tipagem do handler server-side de `printer_agent_result` declara `ip` obrigatório, embora o agente emita `localName` em caminhos Windows (`[server.ts:L1534-L1538]`, `[print-agent/agent.js:L544-L545]`): registrar como lacuna de contrato a ser corrigida com compatibilidade, não como aprovação de mudança.

<a id="ficha-print-06"></a>

#### PRINT-06 — Cozinha, pizzas, bebidas e produção

**Gatilhos e atores**

- O servidor emite `kitchen_print_order` para o Dashboard admin registrado ao criar pedido ou adicionar item; o evento também existe como `kitchen_new_order` para KDS (`[server.ts:L2522-L2526]`, `[server.ts:L2578-L2582]`, `[server.ts:L3189-L3192]`).
- Dashboard registra o socket e, ao receber payload com itens, chama `printOrderToPrinters` (`[Dashboard.tsx:L2435-L2463]`).
- O terminal do garçom envia `new_order` com `tableId`, `isComanda`, `items`, `observations`, `waiterName` e convidados; essa conexão é dependência de pedidos, não um segundo caminho server-side de produção (`[WaiterTerminal.tsx:L990-L1007]`).

**Roteamento por setor**

`printOrderToPrinters` agrupa itens por nome da impressora, emitindo uma via por grupo (`[Dashboard.tsx:L2277-L2310]`, `[Dashboard.tsx:L2312-L2335]`):

**Conteúdo da via ESC/POS**

- `buildEscPosKitchenTicket` usa CP437 e largura 42 (`80mm`) ou 28 (demais larguras), cabeçalho “VIA PRODUCAO”, mesa/comanda, data/hora, itens, garçom e corte (`[Dashboard.tsx:L253-L294]`, `[Dashboard.tsx:L391-L414]`).
- Pizza: remove sufixos de sabores/borda do nome, imprime pizza em destaque, bordas antes de sabores, agrupa sabores repetidos, restaura tamanho/negrito e mantém compatibilidade para item não-pizza com `flavors` (`[Dashboard.tsx:L300-L360]`, `[pizzaKitchenDetails.ts:L7-L20]`).
- Bebida: `getDrinkProductionDetails` lê `observations` e fallback `obs`, reconhece somente serialização estrita de copos com `Gelo`/`Limão` e `Junto com pedido`, exclui quantidade zero e devolve observação restante (`[drinkPrintDetails.ts:L23-L77]`). O Dashboard imprime opções em negrito e observação comum sem duplicação (`[Dashboard.tsx:L361-L387]`).
- `guestName`, adicionais, observações e, quando `pizzariaConfig.kdsEnabled` e item tem ID, barcode Code 128 via `encodeKdsBarcode` são incluídos (`[Dashboard.tsx:L372-L407]`).
- O fallback HTML reproduz os helpers de pizza/bebida, mas é impressão do navegador, não confirmação ESC/POS (`[Dashboard.tsx:L2348-L2431]`).

**Dependências/efeitos**

- Mudar `item.type`, `flavors`, `crust`, `observations`, `adicionais`, `guestName`, IDs ou `pizzariaConfig.kdsEnabled` afeta produção; altera também catálogo/pizza/pedidos/KDS.
- Ao criar ou acrescentar item, o servidor pode reduzir estoque e persistir pedido paralelamente ao evento de impressão (`[server.ts:L2523-L2526]`, `[server.ts:L3189-L3192]`). A impressão não é transação do pedido: falha de impressão não desfaz pedido/estoque.
- O efeito do Dashboard tem dependências de flags/destinos/config; montar múltiplos Dashboards/socket listeners sem cleanup pode duplicar impressão, embora o efeito atual faça `off` (`[Dashboard.tsx:L2456-L2463]`).

**Testes existentes e aceitação**

- `scripts/test-drink-kitchen-print.cjs` extrai os builders reais, não inicia React/Socket.IO/banco/hardware, e cobre bebidas, opções, quantidade zero, desduplicação, reset de negrito, fallback HTML e preservação byte-a-byte do recibo (`[scripts/test-drink-kitchen-print.cjs:L4-L8]`, `[scripts/test-drink-kitchen-print.cjs:L159-L235]`).
- `scripts/test-pizza-kitchen-print.cjs` cobre ESC/POS PC/BT em `80mm`/`48mm`/`50mm`, duas bordas, sabores agrupados, wrap/count, reset de estilo, legado não-pizza e recibo contra HEAD (`[scripts/test-pizza-kitchen-print.cjs:L335-L429]`, `[scripts/test-pizza-kitchen-print.cjs:L462-L570]`).
- **Não executado:** os testes foram somente inspecionados. Aceitação recomendada: pedido misto gera exatamente uma via por setor; bebidas sem configuração avisam e não enviam; pizza preserva bordas/sabores; falha de impressora deixa pedido/histórico intactos; retry manual não duplica automaticamente a via.

<a id="ficha-print-07"></a>

#### PRINT-07 — Bluetooth BLE no terminal do garçom

**Finalidade/limite real**
É uma via direta do navegador para impressora térmica BLE, separada do agente local. A implementação declara BLE somente; Bluetooth clássico SPP não é acessível pelo browser (`[bluetoothPrinter.ts:L6-L10]`). Só há importação efetiva em `WaiterTerminal.tsx` (`[WaiterTerminal.tsx:L13-L15]`, resultado de busca do snapshot).

**Fluxo**

1. `/waiter` monta `WaiterTerminal` com `printerConfig` e `pizzariaConfig` após waiter aprovado (`[App.tsx:L520-L537]`).
2. Modal verifica `isBTAvailable()`, usa `navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices })`, guarda nome/ID em `bt_printer` e conecta GATT (`[WaiterTerminal.tsx:L601-L614]`, `[bluetoothPrinter.ts:L37-L52]`).
3. `connectBTPrinter` tenta três pares service/characteristic conhecidos e guarda `_char`; falha se nenhum serviço for reconhecido (`[bluetoothPrinter.ts:L54-L71]`).
4. `printBT` escreve `Uint8Array` em chunks de 200 bytes com 20 ms entre chunks (`[bluetoothPrinter.ts:L73-L83]`).
5. Pedido manual usa `buildOrderTicket`; comprovante manual usa `buildReceiptTicket`; `doPrint` bloqueia sem conexão, mostra toast e marca desconectado em erro (`[WaiterTerminal.tsx:L639-L667]`).
6. Se `btAutoPrint`, o terminal imprime o pedido após emitir `new_order` e o recibo antes de emitir `pay_items` (`[WaiterTerminal.tsx:L1013-L1057]`). Há também ação manual no modal e shortcut F4/fluxos de pagamento conforme o estado do terminal (`[WaiterTerminal.tsx:L1704-L1712]`, `[WaiterTerminal.tsx:L2679-L2688]`).

**Estado e invariantes**

- `btDevice` e `btAutoPrint` são locais (`bt_printer`, `bt_auto_print`), não parte de `printerConfig`/banco (`[WaiterTerminal.tsx:L584-L599]`).
- O objeto `BluetoothDevice` real não é serializado; reconexão após reload depende de `getConnectedDevice()` global e, se ausente, volta a seleção (`[WaiterTerminal.tsx:L616-L629]`, `[bluetoothPrinter.ts:L85-L92]`). Isto é uma limitação observável de UX, não uma falha de tenant.
- O estado local de dispositivo/auto-print não é prefixado por tenant. Em troca de estabelecimento no mesmo navegador, o dispositivo/flag pode permanecer; tratar como estado de dispositivo e considerar limpeza explícita em mudança de tenant antes de ampliar o uso.
- A via Bluetooth não passa por Socket.IO, servidor, banco ou agente; falha de transmissão não altera pedido/pagamento.
- `buildOrderTicket` recebe `kdsEnabled` opcional, mas as chamadas do WaiterTerminal não passam esse argumento (`[WaiterTerminal.tsx:L656-L662]`, `[WaiterTerminal.tsx:L1015-L1037]`); portanto barcode KDS não é inferido como ativo nessa via.

**Testes/aceitação**

- Os testes de bebida e pizza exercitam `buildOrderTicket`/`buildReceiptTicket`, mas não APIs Web Bluetooth, GATT, browser ou hardware (`[scripts/test-drink-kitchen-print.cjs:L4-L8]`, `[scripts/test-pizza-kitchen-print.cjs:L7-L10]`).
- Aceitação: browser sem Web Bluetooth mostra orientação; serviço desconhecido falha sem deixar `_char` parcialmente válido; payload grande chega em ordem; desconectar/reconectar; auto-print não impede ACK do pedido/pagamento; troca de tenant não herda configuração indevidamente.

<a id="ficha-print-08"></a>

#### PRINT-08 — Cozinha/recibos, baixa e reimpressão

**Recibo na baixa confirmada — caminho real**

- O modal inicia `printOnBaixa` como `true` e oferece toggle “Imprimir comprovante” (`[Dashboard.tsx:L1274-L1279]`, `[Dashboard.tsx:L11770-L11787]`).
- No clique Confirmar Baixa, o Dashboard primeiro envia `confirm_baixa` via `runOrderCommand`; só com ACK positivo fecha o modal, dispara eventual fluxo NFC-e e, se toggle ativo, monta HTML de recibo (`[Dashboard.tsx:L11797-L11823]`, `[Dashboard.tsx:L11845-L11868]`).
- O HTML considera itens ativos/removidos, descontos, pagamentos, garçom, abertura/fechamento, campos de exibição e `printCopies`; abre popup por cópia em intervalos de 600 ms e chama `window.print()`/`window.close()` (`[Dashboard.tsx:L11870-L11959]`).
- Esse caminho **não chama `print_escpos`**, não usa `printerConfig.receipts` para escolher impressora e não passa pelo agente. A opção de impressora de recibos da aba é usada em resumo/reimpressão/relatório, não neste recibo HTML. Essa distinção deve ser preservada ao alterar o fluxo.

**F4 e reimpressão**

- `printReceiptToPrinter` ligado ao F4 é deliberadamente informativo: não cria recibo nem envia bytes; informa que o fluxo de baixa confirmada é o dono da impressão (`[Dashboard.tsx:L2622-L2627]`). É **legado/inativo** como transporte.
- `reprintOrder` no histórico é outro caminho: exige `printerConfig.receipts` e cadastro correspondente; monta ESC/POS próprio, incluindo ativos, cancelados, descontos, pagamentos e rodapé, e envia por IP ou `localName` via `emitPrint` (`[Dashboard.tsx:L9810-L9886]`).
- Não há confirmação durável de que a reimpressão representa uma baixa nova; o texto marca `*** REIMPRESSAO ***`. Alterar este caminho pode impactar caixa, histórico e auditoria visual, mas não deve alterar o pedido original.

**Lacunas e aceitação**

- Popup bloqueado ou fechado não produz resultado `print_result`; a baixa já foi confirmada. Isso é efeito colateral de negócio importante: falha de papel/print não desfaz baixa.
- `printCopies` e opções `show*` são aplicados à baixa HTML, mas não uniformemente ao reprint ESC/POS/Bluetooth. Documentar qualquer unificação como mudança de layout, não simples refatoração.
- Aceitação: confirmação de baixa permanece idempotente e não duplica pedido; recibo opcional não é enviado quando toggle off; reprint só envia se impressora de recibos existir; cancelados não entram no total ativo; falha de transporte mantém histórico e oferece diagnóstico.

<a id="ficha-print-09"></a>

#### PRINT-09 — Fiscal, NFC-e/NF-e e DANFE

**Gatilho**

- Após `confirm_baixa`, o Dashboard escolhe emissão conforme `fiscalConfig.emissaoNfce` e último método de pagamento; em autorização NFC-e chama `autoPrintNfce` (`[Dashboard.tsx:L11821-L11843]`).
- Também há `fiscal_note_emitted`; para NFC-e autorizada o listener atualiza a nota e chama auto-print, enquanto NF-e não abre NFC-e automaticamente (`[Dashboard.tsx:L2508-L2525]`).
- `autoPrintNfce` só prossegue com tenant, `printerConfig.fiscal` diferente de `none` e `autoPrintFiscal` verdadeiro (`[Dashboard.tsx:L2663-L2667]`). Assim, envio fiscal de e-mail não aparece neste domínio nem deve ser habilitado por alteração de impressão.

**Impressão**

1. `printDanfeFiscal(chaveAcesso, modelo)` resolve a impressora fiscal cadastrada (`[Dashboard.tsx:L2639-L2645]`).
2. Sem impressora fiscal ou para modelo `55`, abre a rota visual `/danfe/nfe|nfce/:chaveAcesso` com `autoprint=1` e tenant na query (`[Dashboard.tsx:L2646-L2648]`). O caminho NF-e é portanto impressão browser, não ESC/POS.
3. Para NFC-e `65` com impressora, usa `adminFetch('/api/fiscal/danfe/:chaveAcesso?tenant=...')`, extrai `d.intencao` com `extrairDadosDanfe`, monta `buildEscPosDanfe` e encaminha por IP ou `localName` (`[Dashboard.tsx:L2650-L2660]`). `adminFetch` envia Bearer somente para API privada same-origin (`[admin-http.ts:L62-L85]`).
4. `buildEscPosDanfe` imprime cabeçalho fiscal, identificação, itens, totais, pagamentos, consumidor, protocolo, chave e QR ESC/POS; marca homologação/contingência quando os dados indicam; corta no fim (`[Dashboard.tsx:L417-L531]`).
5. O endpoint privado consulta `fiscal_notes` por `chave_acesso` e `tenant_id`, combinando `intencao_json`, protocolo/status/cStat/xMotivo/XML assinado (`[server.ts:L6194-L6221]`).

**Regras e lacunas**

- A integração Stone não é usada por este caminho; não inferir sua existência a partir de `printerConfig`.
- `autoPrintFiscal` é dependente de autorização fiscal e de configuração; não é prova de emissão/autorização. A impressão ocorre após a chave retornada/autorizada.
- O QR da NFC-e é bytes ESC/POS de URL fiscal da intenção; tamanho 6 para `80mm` e 4 para caminho estreito (`[Dashboard.tsx:L508-L520]`).
- `paperWidth` fiscal é fixado pelo builder default `80mm` na chamada observada, não pela largura por setor (`[Dashboard.tsx:L2654-L2656]`).
- Aceitação: nota rejeitada não imprime; pendente não imprime automaticamente; NFC-e autorizada com impressora envia bytes; ausência de impressora abre DANFE visual; NF-e modelo 55 não é forçada ao builder NFC-e.
- **Não verificado:** SEFAZ, API real, nota real, impressora fiscal, QR legível e popups.

<a id="ficha-print-10"></a>

#### PRINT-10 — Relatório de caixa e impressão

**Geração/persistência**

- Ao abrir/fechar caixa, o servidor salva snapshot em `cash_register_reports` (`type` `open|close`, `cash_register_name`, `shift_started_at`, `created_at`, `report_data`) sem bloquear a operação principal (`[server.ts:L2247-L2254]`).
- A migração real define `cash_register_reports` com `tenant_id`, `report_data JSONB` e índice `(tenant_id, created_at DESC)` (`[docs/migration-cash-register-reports.sql:L1-L16]`). O deploy/configuração da migração é pré-requisito; não foi aplicado neste levantamento.
- Fechamentos resumem pedidos finalizados do turno, pagamentos, produtos, categorias, descontos, cartões e flags de inventário por `summarizeCashRegisterOrders` (`[server.ts:L569-L592]`, `[cashRegisterReport.ts:L338-L431]`).
- Admin consulta por `get_cash_register_reports` com data UTC, tenant e campos selecionados; resposta é `cash_register_reports_response` (`[server.ts:L2280-L2298]`, `[Dashboard.tsx:L2500-L2503]`).

**Modelo e saídas**

- `normalizeCashRegisterReport` distingue dados disponíveis de “N/D”, normaliza meios de pagamento, cartões, vales, movimentações, produtos e classes, com largura 48 (`80mm`) ou 32 (`50mm`) (`[cashRegisterReport.ts:L434-L545]`).
- `buildCashRegisterReportDocument` gera linhas textuais; `buildCashRegisterReportEscPos` seleciona CP850, define área imprimível no `80mm`, alimenta e corta; `renderCashRegisterReportHtml` gera popup HTML seguro com escape de texto (`[cashRegisterReport.ts:L630-L711]`).
- No fechamento, o Dashboard calcula resumo local a partir de `orders`, escolhe `printerConfig.receipts`, envia ESC/POS por `emitPrint` se houver cadastro e, se não houver, abre popup HTML (`[Dashboard.tsx:L2577-L2615]`).
- Na tela histórica, cada snapshot repete a escolha localStorage → `registeredPrinters` → ESC/POS ou HTML (`[Dashboard.tsx:L6982-L7023]`).
- `buildCashRegisterReportTicket` em `bluetoothPrinter.ts` apenas delega para o builder ESC/POS; não há uso efetivo observado no terminal (`[bluetoothPrinter.ts:L94-L100]`).

**Regras/impactos**

- O filtro de turno usa `shiftStartedAt`, inclusive atravessando meia-noite; pagamentos preferem `paymentLog` e só usam `partialPayments` como fallback (`[cashRegisterReport.ts:L324-L355]`).
- Campos ausentes são “N/D”, não zero inventado; flags `paymentInventoryComplete`, `cardInventoryComplete`, `categoriesInventoryComplete`, `productsInventoryComplete` controlam disponibilidade (`[cashRegisterReport.ts:L444-L465]`, `[cashRegisterReport.ts:L536-L543]`).
- Relatório é snapshot; reimprimir histórico não recalcula pedidos. Alterar o modelo afeta caixa/financeiro e a interface do recibo.
- A consulta é admin e filtra `tenant_id`; preserva isolamento. A geração local usa o estado de pedidos recebido do mesmo tenant.

**Atualização 30/12/2026 — STONE (substitui o bloco CARTÕES).** Crédito e débito são agrupados separadamente por bandeira; PIX tem linha própria. O builder compartilhado mantém texto, popup HTML e ESC/POS 80/50 mm equivalentes. `TOTAL STONE BRUTO` soma recebimentos confirmados identificados como `STONE_CONNECT` ou `STONE_POS_APP`; não é liquidação bancária nem valor descontado de taxas/estornos. A observação impressa explicita que estornos não são deduzidos. Campos legados de cartões permanecem internos, sem atribuição presumida à Stone. As regras completas e os novos campos estão em FIN-03.

**Testes**

- `server-tests/test-cash-register-report.cjs` cobre resumo, pagamentos, descontos, conciliação por classe, quebra de linha, ESC/POS, HTML e disponibilidade “N/D”; carrega fixture local por caminho (`[server-tests/test-cash-register-report.cjs:L8-L74]`).
- **Não executado.** Aceitação: abertura/fechamento geram um snapshot por evento; data/tenant não cruzam dados; relatório sem impressora abre popup; ESC/POS respeita largura; ausências não viram zero; falha de impressão não reabre/não desfaz caixa.

<a id="ficha-print-11"></a>

#### PRINT-11 — QR das mesas e impressão do cartão

**Finalidade/atores**

Admin escolhe número de mesa na seção “QR Code das Mesas”; o QR é fixo por mesa e aponta para o atendimento cliente. A rota visual é `/mesa/:tenantId/:mesaId` (`[App.tsx:L680-L684]`).

**Fluxo**

1. A seção de configurações mantém `qrMesaSelected` e abre `qrMesaModal` (`[Dashboard.tsx:L8100-L8146]`).
2. O modal monta `url = <origin>/mesa/<tenantId>/<num>`, renderiza `QRCodeSVG` e constrói `printUrl` por serviço externo de geração de imagem (`[Dashboard.tsx:L12055-L12074]`).
3. Baixar dispara uma âncora com nome `qr-mesa-<num>.png`; Imprimir abre popup HTML com imagem, número da mesa e `window.print()` (`[Dashboard.tsx:L12079-L12108]`). Não passa por `printerConfig`, agente, ESC/POS ou `print_escpos`.
4. Ao escanear, `ClientePage` valida número/tenant, consulta sessão e tenant info, conecta Socket.IO e emite `client_connect({ tenantId })`; o botão de chamar garçom emite `call_waiter({ tableId })` (`[ClientePage.tsx:L34-L89]`, `[server.ts:L4271-L4289]`).

**Invariantes e lacunas**

- O tenant está incorporado na URL; mudar a composição da URL afeta cliente, sessão e chamada de garçom, não só a impressão.
- O browser depende de popup e do serviço externo de QR para a imagem impressa; `QRCodeSVG` visual é local, mas o download/impressão usa `printUrl` externo (`[Dashboard.tsx:L12058-L12060]`, `[Dashboard.tsx:L12072-L12095]`).
- Não há ação de “imprimir todas as mesas” nem envio ESC/POS; não inferir integração com agente.
- Aceitação: QR de cada mesa conserva tenant e número corretos; download e popup funcionam sem segredo na URL; mesa inválida mostra erro; impressão bloqueada não altera estado; cliente conecta apenas ao tenant da URL.
- **Não verificado:** leitura por câmera, disponibilidade do gerador externo, impressora do browser e fluxo live de chamada.

<a id="ficha-print-12"></a>

#### PRINT-12 — Observabilidade, recuperação e segurança operacional da impressão

**Logs e feedback**

- Agente grava exceções/rejeições em `agente.log`, logs de scan, conexão, spooler/TCP e erro final no console/arquivo conforme contexto (`[print-agent/agent.js:L31-L37]`, `[print-agent/agent.js:L169-L216]`, `[print-agent/agent.js:L488-L597]`).
- Dashboard mostra status do agente, scan, avisos de setor sem impressora, sucesso/falha por `print_result`, erro de popup e erro de NFC-e (`[Dashboard.tsx:L2443-L2453]`, `[Dashboard.tsx:L7676-L7758]`, `[Dashboard.tsx:L2658-L2660]`).
- Timeout de scan de 150 s é somente UI; TCP/spooler têm timeouts de 6 s/15 s no código (`[Dashboard.tsx:L2564-L2575]`, `[print-agent/agent.js:L539-L542]`, `[print-agent/agent.js:L562-L570]`, `[server.ts:L4252-L4266]`).

**Proteções observadas**

- Persistência de `printerConfig` usa `tenant_id`; leitura e upsert de `config` são tenant-scoped (`[server.ts:L761-L774]`, `[server.ts:L428-L434]`).
- Salvar é admin-only; imprimir/scan é aprovado/admin-only; agente sem segredo/tenant passa por pareamento; resultados são aceitos do socket rastreado (`[server.ts:L1827-L1867]`, `[server.ts:L4164-L4187]`, `[server.ts:L1533-L1549]`).
- `admin-http.ts` impede anexar Bearer em downloads públicos e exige same-origin para API privada (`[admin-http.ts:L20-L24]`, `[admin-http.ts:L62-L85]`).
- CORS do Socket.IO permite origem sem `origin` para agente e, no snapshot, o callback aceita qualquer origem em modo dev/comentário de produção (`[server.ts:L123-L135]`); isto é dependência de configuração/ambiente a revisar, não foi classificado automaticamente como vulnerabilidade.

**Lacunas observáveis**

1. Não há job ID, fila durável, deduplicação, confirmação física ou reimpressão automática; uma tentativa que escreve e perde a resposta pode ser ambígua. **Impacto:** qualquer retry exige escolha explícita do operador para não duplicar via.
2. Há builders ESC/POS duplicados: Dashboard CP437 (`[Dashboard.tsx:L184-L237]`) e Bluetooth CP850 (`[bluetoothPrinter.ts:L102-L169]`), além de builders separados para produção, reprint, DANFE e recibo. Alterar layout/codificação exige testes em todos os caminhos.
3. “Recibo” não é um único fluxo: baixa HTML, reprint ESC/POS, Bluetooth `buildReceiptTicket`, resumo/relatório ESC/POS e fallback popup. Não unificar sem preservar os contratos atuais.
4. A lista de campos defaults contém legado sem consumidor (`autoPrintReceipts`, `showTimestamp`, `showLogo`, `kitchenLabel`); remover ou ativar pode alterar backups/configs, portanto primeiro medir uso e manter compatibilidade.
5. `agent-config` gera `agentSecret` vazio enquanto a autenticação do servidor pode depender de `AGENT_SECRET`; operação pareada por código pode ser o caminho funcional, mas não foi verificada live.
6. A descoberta testa portas que não garantem protocolo ESC/POS, e o envio IP usa RAW TCP. Impressoras IPP/LPD descobertas não têm implementação de IPP/LPD no caminho de envio.
7. Configuração de impressão é JSON aberto, com validação estrutural limitada; mudanças devem normalizar sem descartar campos desconhecidos e sem apagar cadastros/históricos.

### 17.8 FISC — Fiscal, NFC-e/NF-e e documentos XML/DANFE

<a id="ficha-fisc-01"></a>

#### FISC-01 — Configurações/Fiscal, certificado A1 e disponibilidade SEFAZ

**Finalidade de negócio.** Permitir ao proprietário configurar emitente, ambiente, séries, CSC, comportamento de emissão e certificado A1 para NFC-e modelo 65 e NF-e modelo 55, sem retornar segredo do certificado ao navegador; também oferecer verificação de serviço para os dois modelos.

**Atores/permissões.** Proprietário/admin autenticado do tenant. A UI reside no Dashboard administrativo. As rotas GET/POST de configuração e status passam por `requireAdminHttp(req,res,[tenantId])` (`server.ts:4831–4859`, `4912–4927`). A lista de campos não implementa um papel fiscal separado; o ator efetivo é o owner confirmado pelo Auth.

**Entrada UI/rota.** Aba Fiscal em `Dashboard.tsx:8241–8533`. Campos reais: `ambiente` homologação/produção (`8249–8280`), CNPJ/IE/razão/nome fantasia/CRT/CNAE/telefone (`8282–8304`), endereço e código IBGE (`8307–8321`), quatro séries por modelo/ambiente (`8324–8335`), CSC de homologação/produção (`8336–8355`), arquivo `.pfx/.p12`, senha e indicador de certificado (`8358–8402`), política `emissaoNfce`, `emissaoAssincrona`, `permitirEdicaoValorNfce` e `itemConsolidado` (`8405–8477`). Os botões chamam `GET/POST /api/fiscal/config/:tenantId` e `GET /api/fiscal/status/:tenantId` (`Dashboard.tsx:8480–8529`).

**Fluxo clique → serviço/banco → retorno.**

1. Abrir a aba carrega `GET /api/fiscal/config/:tenantId`; o efeito de background também carrega a configuração assim que `tenantId` existe (`Dashboard.tsx:2791–2807`).
2. O arquivo é lido no browser com `FileReader` e convertido em base64 apenas para a requisição; a senha é preenchida no estado local (`Dashboard.tsx:8374–8401`).
3. O POST valida CNPJ e razão social, lê a configuração existente para preservar o certificado quando o GET o omitiu, chama `carregarCertificado`, `validarCNPJ`, `encryptPfx` e `encryptText`; quando há chave de criptografia, grava PFX/senha cifrados e remove os campos plain antes do upsert em `config` com `id = ${tenantId}:fiscal` e `tenant_id = tenantId` (`server.ts:4856–4904`).
4. O GET chama `tentarRecarregarCert` após restart, remove `certificadoA1Base64`, `certificadoSenha`, `pfxEncrypted` e `senhaCifrada` da resposta e devolve somente metadados como `certificadoCarregado`, fingerprint parcial, titular e validade (`server.ts:4817–4853`).
5. O servidor emite `update_fiscal_config` na sala `tenant:<tenantId>` sem os campos do certificado (`server.ts:4902–4909`).
6. O botão Verificar SEFAZ chama `verificarServico('65', ambiente, cert)` e `verificarServico('55', ambiente, cert)` em paralelo e devolve os objetos `nfce`/`nfe`; a UI deriva `online` de `cStat === '107'` quando necessário (`server.ts:4912–4931`; `Dashboard.tsx:8498–8516`).

**Dados/estado/tabelas.** Estado do servidor `TenantState.fiscalConfig` (`server.ts:191–215`), certificado em memória indexado pelo tenant em `certificate.ts`, e linha `config.data` identificada por `${tenantId}:fiscal`. O contrato `FiscalConfig` em `server.ts:91` é deliberadamente `any`, enquanto `src/lib/fiscal/types.ts` define `EstabelecimentoFiscal`, `AmbienteFiscal`, `ModeloFiscal`, `IntencaoFiscal` e estados. Nomes de configuração consumidos: `cnpj`, `ie`, `razaoSocial`, `nomeFantasia`, `crt`/legado `regime`, endereço, séries, CSC, `ambiente`, `emissaoNfce`, `emissaoAssincrona`, `permitirEdicaoValorNfce`, `itemConsolidado`, metadados do certificado.

**Regras/invariantes.** CNPJ e razão social são obrigatórios (`server.ts:4861–4862`); ambiente padrão é homologação nas emissões/status; certificado é obrigatório para status/emissão; certificado deve corresponder ao CNPJ (`server.ts:4878–4899`). O GET não deve devolver PFX, senha ou cifrados. O POST preserva campos cifrados existentes quando o cliente não envia novo certificado (`server.ts:4864–4876`). `CERT_ENCRYPTION_KEY` é dependência de configuração; sem ela há aviso e o código indica fallback de persistência plain (`server.ts:4895–4896`), ponto que merece decisão operacional antes de produção. `config` é protegida na migração de RLS geral apenas para `service_role` (`supabase/migrations/20261201_enable_rls_all_tables.sql:8,20–49`); o isolamento por tenant efetivo desta rota vem do servidor e do filtro `id`/`tenant_id`.

**Dependências/efeitos colaterais.** Alterar configuração impacta emissão, numeração, XML, CSC/QR Code, DANFE, política pós-pagamento e status. A inicialização carrega a linha fiscal depois do snapshot do tenant (`server.ts:930–938`). Se o banco não estiver disponível, as rotas respondem `503`; o servidor pode operar em modo PostgreSQL/local, porém `requireAdminHttp` fecha a autorização quando não há cliente Auth (`server.ts:147–176`, `4364–4387`).

**Falhas/recuperação.** Certificado ausente, inválido, expirado ou incompatível com CNPJ retorna erro 400; status de serviço sem certificado também retorna 400. Falha de persistência não é mascarada pelo fluxo de sucesso; a UI mantém o estado local e mostra toast. Após restart, `tentarRecarregarCert` tenta reidratar a partir dos campos gravados e ignora certificado inválido para que o status mostre a falha (`server.ts:4817–4828`).

**Extensão segura.** Centralizar um schema tipado/allowlist do `FiscalConfig` antes de adicionar campos; preservar a remoção de segredos na resposta; adicionar validação de UF/IBGE/série/CSC por ambiente sem reescrever `config`; manter a chave de configuração e o tenant_id existentes para não migrar cadastros.

**Testes existentes/aceitação recomendada.** `server-tests/test-admin-http-auth.cjs` cobre token confirmado, ausente, forjado, tenant estrangeiro e Auth indisponível, além de confirmar a presença das rotas privadas; não executa banco real nem certificado. `server-tests/test-fiscal-authorization-date.ts` cobre data de autorização. Recomenda-se aceitar: GET nunca contém qualquer campo de certificado; POST sem novo certificado preserva o existente; CNPJ incompatível é recusado; tenant A não lê/salva configuração de B; status falha fechado sem certificado; troca homologação/produção seleciona séries/CSC distintos. **Não verificado em execução.**

<a id="ficha-fisc-02"></a>

#### FISC-02 — Intenção fiscal, XML, assinatura, QR Code e numeração direta SEFAZ-MT

**Finalidade de negócio.** Transformar um pedido e a configuração do estabelecimento em snapshot fiscal imutável, numerar sem colisão por tenant/modelo/série/ambiente, gerar XML 4.00, assinar com A1, gerar QR Code de NFC-e e transmitir por SOAP direto à SEFAZ-MT.

**Arquivos/símbolos.** `src/lib/fiscal/types.ts` (`FiscalDocStatus`, `AmbienteFiscal`, `ModeloFiscal`, `EstabelecimentoFiscal`, `ItemNota`, `IntencaoFiscal`); `xml-nfce.ts:gerarXmlNFCe`; `xml-nfe.ts:gerarXmlNFe`; `certificate.ts` (`carregarCertificado`, `encryptPfx`, `decryptPfx`, `validarCNPJ`); `endpoints.ts` (`T_PAG`, `TP_AMB`, URLs/serviços); `sefaz-soap.ts` (montadores e extratores de autorização/status/evento/inutilização); `sefaz-direct.ts` (`reservarNumero`, `sincronizarContador`, `autorizarNFCe`, `autorizarNFe`, `consultarNFCe`, `consultarNFe`, `cancelarNFCe`, `cancelarNFe`, `inutilizarNumeracao`). O ADR afirma emissão direta sem API intermediária (`docs/fiscal/ADR-01-emissao-direta-sefaz-mt.md:11–23`), e `server.ts:64–77` confirma a remoção da integração DotCompany do caminho atual.

**Atores/entrada.** Somente handlers administrativos FISC-03/04/05 chamam esses serviços. Não há chamada direta do browser para SOAP. A intenção recebe `tenantId`, `orderId`, modelo, ambiente, série, `tpEmis`, emitente, itens, pagamentos, totais, consumidor/destinatário, observações, hash e timestamps (`server.ts:5086–5099`, `5395–5423`).

**Fluxo.** O handler escolhe série por ambiente e consulta o maior número já persistido; `sincronizarContador`/`reservarNumero` usa `fiscal_series_next` quando há DB e fallback em memória quando `db=null` (`sefaz-direct.ts` e `docs/fiscal/migration-fiscal-series.sql`). A intenção é persistida em `fiscal_notes` antes da transmissão como `VALIDACAO_PENDENTE`; depois o adaptador gera XML, assina, envia o SOAP apropriado, extrai cStat/chave/protocolo/dhRecbto/XML processado, e o servidor atualiza a mesma intenção com os XMLs/resultados. O hash é SHA-256 do conjunto `{orderId, items, total}` (`server.ts:5094–5098`, `5418–5422`).

**Dados/invariantes.** Modelos aceitos são `55` NF-e e `65` NFC-e; ambientes são `homologacao`/`producao`; status incluem `VALIDACAO_PENDENTE`, `PENDENTE_TRANSMISSAO`, `AUTORIZADO`, `AUTORIZADO_COM_ALERTA`, `REJEITADO`, `RESULTADO_DESCONHECIDO`, `EPEC_AUTORIZADO`, `CONTINGENCIA_PENDENTE_TRANSMISSAO`, `CANCELADO`, `INUTILIZADO` conforme `types.ts`. Itens removidos não entram; descrições são limitadas a 120 caracteres nos handlers; defaults fiscais existem para NCM/CFOP/CSOSN/CST/unidade, portanto configuração incompleta pode gerar documento com defaults. A numeração é separada por `tenant_id`, modelo, série e ambiente; as leituras usam `order(...).limit(1)` e filtros explícitos de tenant (`server.ts:4993–5003`, `5291–5298`). `<vTotTrib>` (Lei 12.741/2012) é calculado em `xml-nfce.ts:xmlItem` e `xml-nfe.ts:xmlItemNFe` como soma de ICMS (12% do `valorTotal` para Regime Normal; 0 para Simples Nacional) + `vPIS` + `vCOFINS` pré-calculados no item; o total da nota em `<ICMSTot>` é a soma dos itens. O DANFE (`danfe-nfce.ts`) extrai `vTotTrib` do XML assinado e renderiza "Tributos Totais Incidentes (Lei F)" quando o valor é maior que zero.

**Falhas/recuperação/efeitos.** Erros de XML, assinatura, SOAP ou cStat rejeitado resultam em atualização `REJEITADO` com `error_detail` e resposta não-2xx nos handlers. Resultado ambíguo fica para consulta/reconciliação FISC-06. Retentar emissão sem respeitar os estados de duplicata pode produzir conflito; os handlers verificam `fiscal_notes` por pedido antes de transmitir. A mudança de item fiscal, descontos, formas de pagamento, séries ou configuração pode alterar o hash/XML e impactar contabilidade; a intenção persistida é o snapshot que DANFE/exportação devem usar, não uma releitura posterior de `orders`.

**Testes/aceitação.** `server-tests/test-fiscal-xml-boundaries.ts` e `test-fiscal-xml-export.ts` cobrem limites XML/exportação; `test-fiscal-authorization-date.ts` cobre a escolha de data oficial. Recomenda-se aceitar: dois tenants não colidem número; retry da mesma requisição devolve conflito sem nova transmissão; hash/intenção persistida não muda após edição do pedido; XML assinado não é retornado a GET de configuração; cStat de autorização, rejeição e retorno ambíguo é mapeado corretamente. **Não verificado com SEFAZ ou certificado real.**

<a id="ficha-fisc-03"></a>

#### FISC-03 — Emissão NFC-e pós-pagamento e emissão normal

**Finalidade de negócio.** Emitir NFC-e depois de um pagamento durável, manualmente após confirmação, automaticamente por método de pagamento ou sempre, preservando a operação de pagamento mesmo se a emissão falhar.

**Dados/regras.** A NFC-e grava `fiscal_notes` com `tenant_id`, `order_id`, modelo 65, série, ambiente, total, hash, intenção, chave, QR, protocolo, `cstat`, `xmotivo`, `xml_assinado`, `xml_proc_nfe`, `autorizado_em`. Pagamento é mapeado por `T_PAG`; valores usam descontos do pedido no caminho pós-pagamento, mas o handler normal usa sua própria construção de itens — alteração de cálculo deve ser analisada junto com `Dashboard.tsx` e `server.ts`. Pedido sem itens retorna 400.

**Falhas/recuperação/extensão.** Falha de emissão não desfaz o ACK do pagamento; fica registrada como rejeitada ou pendente. Alterar emissão assíncrona impacta UX, evento socket, reconciliação e impressão. Cuidado: o cliente usa `fetch` simples no endpoint normal em `emitirNfceAuto`, enquanto `adminFetch` é a política segura de APIs privadas; qualquer alteração deve padronizar autenticação sem abrir bypass. **Não verificado em execução.**

**Revisão 30/12/2026 — valor fiscal editável.** Os modais manuais NFC-e e NF-e abrem com o total líquido do pedido e campo `Valor da nota (R$)` sempre editável, independentemente de `permitirEdicaoValorNfce`. Cada abertura reinicializa o campo para o pedido escolhido. A UI aceita ponto ou vírgula e envia `valorOverride` numérico; vazio, zero, negativo, não finito ou precisão acima de duas casas são rejeitados sem emissão. O servidor valida antes de numeração/persistência e rateia os itens fiscais em centavos determinísticos. Total da intenção, pagamento fiscal, XML e snapshot usado pelo DANFE refletem o valor informado, sem atualizar preços/total da venda ou `paymentLog`. Os caminhos sem override mantêm o cálculo anterior. A emissão automática Stone mantém seus pagamentos externos reais e não aceita override manual combinado com `integratedPayment`. A partir da correção de cobertura pós-pagamento, a edição também é sempre exibida no diálogo Pagamento Confirmado e transportada para NF-e, sem depender da flag legada permitirEdicaoValorNfce. A configuração antiga é preservada nos dados, mas deixou de bloquear a edição. Teclas de navegação/Enter dentro de inputs não acionam os botões do diálogo. Testes locais: `scripts/test-fiscal-editable-value.mjs` (79 cenários dos handlers reais, XML e callbacks/inputs da UI). Sem emissão real ou migração.

<a id="ficha-fisc-04"></a>

#### FISC-04 — Emissão NF-e, destinatário e cadastros auxiliares

**Finalidade de negócio.** Emitir NF-e modelo 55 para pedido, com destinatário PF/PJ, endereço, tributos e DANFE, além de consultar/persistir cadastro de cliente para reduzir digitação.

**Regras/falhas.** Configuração CNPJ e certificado são obrigatórios; pedido sem itens retorna 400; duplicata autorizada retorna 409; endereço informado no UI exige código IBGE. A tela abre `d.urlDanfe` em nova janela quando autorizada (`2773–2777`). A UI não atualiza explicitamente sua lista local de notas para NF-e do mesmo modo que NFC-e; depende do evento socket/listagem posterior — inferência do código. `destinatario` é um snapshot da intenção e deve ser preservado para DANFE/contabilidade.

**Dependências/efeitos.** Impacta `clientes`, `orders`, catálogo fiscal dos itens, numeração modelo 55, XML NF-e, eventos de autorização e DANFE NF-e. Dados de pessoa/empresa são sensíveis; não logar payload completo nem ampliar o retorno das rotas sem necessidade.

**Testes/aceitação.** Recomenda-se: destinatário PF e PJ com campos mínimos; CEP preenche IBGE sem sobrescrever logradouro já digitado; cliente de tenant A nunca aparece em B; duplicata não retransmite; desconto por item e por pedido conserva total XML; DANFE mostra destinatário. **Não verificado em execução nem em fontes externas.**

**Revisão 30/12/2026 — valor fiscal editável.** Os modais manuais NFC-e e NF-e abrem com o total líquido do pedido e campo `Valor da nota (R$)` sempre editável, independentemente de `permitirEdicaoValorNfce`. Cada abertura reinicializa o campo para o pedido escolhido. A UI aceita ponto ou vírgula e envia `valorOverride` numérico; vazio, zero, negativo, não finito ou precisão acima de duas casas são rejeitados sem emissão. O servidor valida antes de numeração/persistência e rateia os itens fiscais em centavos determinísticos. Total da intenção, pagamento fiscal, XML e snapshot usado pelo DANFE refletem o valor informado, sem atualizar preços/total da venda ou `paymentLog`. Os caminhos sem override mantêm o cálculo anterior. A emissão automática Stone mantém seus pagamentos externos reais e não aceita override manual combinado com `integratedPayment`. A partir da correção de cobertura pós-pagamento, a edição também é sempre exibida no diálogo Pagamento Confirmado e transportada para NF-e, sem depender da flag legada permitirEdicaoValorNfce. A configuração antiga é preservada nos dados, mas deixou de bloquear a edição. Teclas de navegação/Enter dentro de inputs não acionam os botões do diálogo. Testes locais: `scripts/test-fiscal-editable-value.mjs` (79 cenários dos handlers reais, XML e callbacks/inputs da UI). Sem emissão real ou migração.

<a id="ficha-fisc-05"></a>

#### FISC-05 — Contingência NFC-e offline, EPEC e SVC-RS

**Finalidade de negócio.** Permitir emissão quando a disponibilidade/estratégia fiscal exige contingência, registrando justificativa e início da contingência e mantendo XML/chave para posterior regularização.

**Entrada UI.** O modal `nfceModal` oferece Normal, Offline NFC-e `tpEmis=9`, EPEC NF-e `tpEmis=4` e SVC-RS NF-e `tpEmis=7` (`Dashboard.tsx:12535–12600`). Para contingência, exige `dhCont` e `xJust` com pelo menos 15 caracteres (`12631–12654`), escolhe endpoint em `12657–12673` e apresenta estados `EPEC_AUTORIZADO`, `CONTINGENCIA_PENDENTE_TRANSMISSAO`, `PENDENTE_TRANSMISSAO`, `RESULTADO_DESCONHECIDO` e outros (`12549–12584`).

**Revisão 30/12/2026.** Offline NFC-e, EPEC e SVC-RS recebem e validam o mesmo `valorOverride` do modal, com rateio em centavos e pagamento fiscal coerente. Não ignorar o campo ao trocar o modo. `dhCont`, `xJust`, autenticação, tenant, numeração, estados e serviços de contingência permanecem preservados.

<a id="ficha-fisc-06"></a>

#### FISC-06 — Histórico, consulta, cancelamento, inutilização e reconciliação

**Histórico/listagem.** `GET /api/fiscal/notes/:tenantId` exige owner, retorna no máximo 50 notas, ordenadas por `created_at` decrescente, selecionando estado, chave, modelo, série, número, protocolo, cStat/xMotivo e erro (`server.ts:6563–6572`). A UI lista notas na aba Fiscal (`Dashboard.tsx:8590–8694`) e oferece Atualizar/Reconciliar/Inutilizar.

**Consulta por chave.** O formulário exige 44 dígitos no browser (`Dashboard.tsx:8696–8746`) e chama `GET /api/fiscal/consultar/:chaveAcesso?tenantId=...`. O handler lê ambiente/modelo/data anterior por chave, mas a leitura inicial mostrada em `server.ts:6488–6494` não filtra `tenant_id`; depois, ao atualizar, usa `.eq('chave_acesso', chave).eq('tenant_id', tenantId)` (`6501–6521`). Antes de qualquer alteração, corrigir/confirmar esse ponto de lookup para não depender de unicidade global da chave. `consultarNFe`/`consultarNFCe` executam SOAP e mapeiam cStat para status persistido, usando `authorizationDateFromResult` para não fabricar data de autorização.

**Cancelamento.** A UI calcula limite NFC-e 30 minutos e NF-e 24 horas, exige motivo de 15 caracteres e chama `POST /api/fiscal/cancel/:chaveAcesso` (`Dashboard.tsx:8639–8687`, `8874–8945`). O handler exige owner, motivo, certificado e protocolo; encontra modelo/ambiente/tpEmis por `fiscal_notes` filtrado por chave e tenant; chama `cancelarNFCe`, `cancelarNFe` ou `cancelarNFeSvcRs`; grava `CANCELADO` e evento `tp_evento:'110111'` em `fiscal_note_events` com XML/protocolo (`server.ts:6055–6116`). Resposta diferencia cancelamento autorizado de falha de arquivamento (`eventPersisted`, `eventWarning`). O limite é validado no browser, mas o handler não mostra validação de janela de tempo própria; não tratar UI como única barreira fiscal sem confirmar regra SEFAZ/serviço.

**Dados/invariantes.** Não apagar notas, eventos ou intenções ao reconciliar/cancelar; atualizar somente o status/resultado e preservar XML/histórico. A exportação usa `autorizado_em` oficial, com fallback controlado para registros sem data; não transformar `created_at` em autorização retrospectivamente (`supabase/migrations/20261123_fiscal_xml_export.sql:5–13`, `src/lib/fiscal/authorization-date.ts`).

**Testes/aceitação.** Recomenda-se testar chave pertencente a outro tenant, nota sem protocolo, cancelamento fora do prazo, motivo curto, evento já persistido, cStat 100/101/102/110/150/301/302 e retorno desconhecido seguido de reconciliação. O snapshot não comprova esses casos em execução.

<a id="ficha-fisc-07"></a>

#### FISC-07 — DANFE NFC-e/NF-e e impressão

**Finalidade de negócio.** Renderizar o documento auxiliar a partir do snapshot da intenção fiscal armazenado, sem reconstruir dados por pedido atual; permitir abertura em rota protegida e impressão automática/ESC-POS para NFC-e.

**Falhas/segurança.** Sem banco, intenção ou XML, DANFE responde 503/404; a UI mostra erro. Não colocar Bearer no link `window.open`; a abertura da rota DANFE pode não carregar header por ser navegação direta, então o fluxo seguro deve usar a página protegida que busca via `adminFetch`, conforme `src/lib/admin-http.ts:62–105` e `docs/playground-http-security.md`. A chave de acesso pode aparecer na UI/URL por necessidade funcional; não logar payload fiscal completo.

**Extensão/testes.** Alterar layout exige atualizar extrator + componente + impressão ESC/POS + contingência/QR. Aceitação: DANFE usa `intencao_json` imutável, modelo 55/65 não cruza, homologação exibe sem valor fiscal, QR Code permanece válido, acesso de tenant B retorna 401/403/404. **Não verificado em browser/impressora.**

<a id="ficha-fisc-08"></a>

#### FISC-08 — Exportação XML individual e ZIP mensal

**Finalidade de negócio.** Entregar XML assinado ou processado de uma nota e montar pacote mensal determinístico para contabilidade, incluindo eventos de cancelamento e manifesto de registros sem XML, sem gerar pacote silenciosamente incompleto.

**Regras/efeitos.** Exportação inclui documentos autorizados e cancelados conforme `FISCAL_EXPORT_STATUSES`; ausências são manifestadas, não reconstruídas. Mudanças em status, data oficial, eventos ou schema fiscal alteram a entrega contábil; preservação histórica é obrigatória. Aceitação: mês em UTC−4 correto, produção/homologação identificadas, XML processado preferido, cancelamento arquivado, limite 10.000 impede ZIP incompleto, tenant A não recebe documentos de B. Os testes `server-tests/test-fiscal-xml-boundaries.ts` e `test-fiscal-xml-export.ts` são evidência de cobertura estática/funcional de fronteiras, sem execução nesta auditoria.

<a id="ficha-fisc-09"></a>

#### FISC-09 — E-mail fiscal adiado

**Estado atual.** O recurso existe em duas implementações distintas, mas a decisão operacional do snapshot é mantê-lo adiado/não presumir configuração live. A UI oferece campo do contador e botão `Enviar ZIP` e informa que o envio só ocorre por clique (`Dashboard.tsx:8790–8840`). Ela chama `adminFetch('/api/fiscal/xml-email')`, portanto o caminho atual é a rota Express, não a Edge Function (`Dashboard.tsx:8814–8822`).

<a id="ficha-fisc-10"></a>

#### FISC-10 — Legado, compatibilidade e lacunas observáveis

1. `src/lib/dotcompany.ts` e `src/lib/_legacy_dotcompany.ts` ainda contêm cliente/contratos da antiga API intermediária; `server.ts:64–77` importa o caminho direto e `server.ts:1331–1332` mantém `DOTCOMPANY_API_KEY` vazio apenas para compatibilidade de compilação. Não há chamada atual encontrada para DotCompany. Classificação: **legado/inativo**, não reativar nem documentar como integração existente.
2. `src/lib/validacoes.ts` exporta `validarLimiteNFCe`, `validarIdentificacaoObrigatoria`, `deveUsarNFe` e `verificarPrazoCancelamento`; a busca de chamadas não encontrou uso no servidor/UI atual. A UI possui algumas validações próprias (15 caracteres, janela visual, código IBGE), mas não há evidência de que todas as regras do módulo sejam aplicadas. Classificação: biblioteca implementada, integração efetiva não verificada.
3. `docs/fiscal/migration-fiscal-notes.sql` e `migration-fiscal-series.sql` são SQL documental/legado; as migrações versionadas em `supabase/migrations/` acrescentam colunas/fila/eventos, mas não há neste snapshot uma migration geral atual criando toda `fiscal_notes`. Antes de alterar schema, confirmar catálogo live sem apagar ou recriar tabelas; esta auditoria não acessou banco.
4. A migração documental de `fiscal_notes` prevê RLS por `current_setting('app.tenant_id')`, enquanto `20261223_fiscal_xml_export.sql` e a fila usam service-only. O backend service role filtra tenant explicitamente, mas a coexistência de modelos de policy precisa ser tratada como dependência de operação, não como prova de segurança live.
5. `server.ts` usa `FiscalConfig = any`; defaults fiscais (NCM/CFOP/CSOSN, município, séries, CRT) podem produzir documentos mesmo quando cadastro está incompleto. Antes de endurecer validações, preservar cadastros e pedidos; preferir validação aditiva/erro explícito a sobrescrita.
6. `fiscal_contingencia_queue` não possui chamada encontrada no caminho HTTP/Socket/timer; existe biblioteca e SQL, mas a promessa de “transmitir automaticamente quando voltar” não pode ser afirmada sem um worker/trigger real.
7. O histórico limita a 50 registros (`server.ts:6568–6571`), enquanto exportação pagina até 10.000; não confundir a lista operacional com arquivo contábil completo.
8. O snapshot contém `process.env`/secrets de servidor e endpoints externos; este documento registra somente nomes de variáveis. Nenhum valor de segredo, token, URL privada de conexão ou dado pessoal de fixture foi reproduzido.

### 17.9 FIN — Caixa, relatórios e gestão financeira

<a id="ficha-fin-01"></a>

#### FIN-01 — Entradas, sessão, permissões e configuração do domínio

**Finalidade de negócio**
Disponibilizar os dois ambientes do domínio: (a) o botão de caixa, relatórios e auditoria no Dashboard PDV; (b) o ambiente separado de Gestão Empresarial, com colaboradores, remuneração, presença e despesas.

**Atores e permissões**
* **Administrador/owner do tenant no PDV:** requerido por `requireAdmin` para `toggle_cash_register`, `force_close_cash_register`, `get_cash_register_reports` e `get_audit_log` [server.ts:L2185-L2189, L2257-L2280, L2300-L2317].
* **Usuário owner autenticado:** suficiente para montar `/financeiro` no roteamento atual [src/App.tsx:L674-L680]. Não há um segundo guard explícito no componente `FinanceiroDashboard` além de `ownerUser`/`tenantId`; a autorização efetiva das operações Supabase depende do cliente/RLS/configuração do projeto.
* **Colaborador:** acessa apenas a página pública derivada do token de presença; não usa Socket.IO autenticado no fluxo público [src/pages/AttendancePage.tsx:L20-L29, L31-L52].

**Entrada UI/rota**
* Indicador e botão de caixa no Dashboard [src/components/Dashboard.tsx:L4291-L4320].
* Cartão de Relatório de Caixa na área de relatórios [src/components/Dashboard.tsx:L6152-L6161].
* Botão Auditoria na área de dados/configurações [src/components/Dashboard.tsx:L8216-L8233].
* `/financeiro` com tabs `Geral`, `Colaboradores`, `Despesas` [src/pages/FinanceiroDashboard.tsx:L904-L932].
* `/presenca/:token` com lista pública de colaboradores [src/pages/AttendancePage.tsx:L88-L141].

**Estado/dados**
O PDV recebe `isCashRegisterOpen`, `shiftStartedAt`, `openCashRegisterNames` e `pizzariaConfig` pelo snapshot Socket.IO; o provider atualiza esses valores e os cacheia por tenant [src/components/FirebaseProvider.tsx:L362-L410]. O nome de caixa ativo é mantido em `localStorage` por tenant [src/components/FirebaseProvider.tsx:L82-L96]. A Gestão Empresarial usa `tenantId = ownerUser?.id || ''` [src/pages/FinanceiroDashboard.tsx:L298-L301] e chaves locais `fin_tab_${tenantId}`, `fin_subtab_${tenantId}`, `fin_config_${tenantId}` e outras chaves de folga/justificativa.

**Regras/invariantes**
* O provider bloqueia abertura enquanto `canMutate()` não estiver sincronizado [src/components/FirebaseProvider.tsx:L801-L806].
* O servidor nunca aceita comando de tenant diferente do tenant da sessão [server.ts:L1606-L1615].
* Para o PDV, autorização administrativa é por actor e tenant, não por um `tenantId` arbitrário do payload [server.ts:L1560-L1564].
* Para a página financeira, leituras usam `.eq('tenant_id', tenantId)` [src/pages/FinanceiroDashboard.tsx:L678-L696], mas várias escritas usam somente `.eq('id', id)`; isso deve ser tratado como ponto de revisão de isolamento, não como conclusão automática de vulnerabilidade [src/pages/FinanceiroDashboard.tsx:L562-L564, L663-L666, L789-L821, L865-L886].

**Dependências, efeitos e falhas**
A Gestão Empresarial não entra pelo provider do PDV; sua leitura/escrita Supabase ocorre diretamente no componente. Se as tabelas não existem, `loadAll()` detecta código `42P01` e mostra `SetupScreen` [src/pages/FinanceiroDashboard.tsx:L678-L705]. O provider trata snapshots antigos/pré-autenticados como não aceitos e mantém o estado atual durante reconexão [src/components/FirebaseProvider.tsx:L349-L360], reduzindo risco de limpar o tenant visível por snapshot fora de escopo.

**Extensão segura**
Ao alterar autorização, preservar a cadeia `_tid()` → `onTenantCommand()` → `requireAdmin()` e não adicionar tenant confiado pelo browser. Ao alterar Gestão Empresarial, padronizar filtros `tenant_id` também nas mutações, sem remover dados históricos nem confiar em `ownerUser.id` sem confirmar a política do cliente Supabase.

**Testes/aceitação**
Aceitar apenas quando: owner de tenant A não recebe dados de B; comando com tenant divergente é rejeitado; reconexão não limpa estado; usuário sem `ownerUser` não monta `/financeiro`; e tabelas ausentes mostram o setup sem tentar inventar dados. Não verificado em execução.

<a id="ficha-fin-02"></a>

#### FIN-02 — Abertura, fechamento, múltiplos caixas e conflitos

**Finalidade de negócio**
Controlar o ciclo lógico do caixa, permitir mais de um caixa nomeado por tenant, impedir uso simultâneo do mesmo nome e permitir que o administrador assuma ou feche remotamente um caixa.

**Entrada UI e fluxo**
1. O usuário clica no indicador de caixa. Se fechado, abre o picker; se aberto, o Dashboard verifica mesas/comandas ocupadas e abre o modal de fechamento [src/components/Dashboard.tsx:L4300-L4313].
2. Para abrir caixa existente, informa senha e o client emite `toggle_cash_register` com `{ isOpen: true, cashRegisterName, password }` [src/components/Dashboard.tsx:L4622-L4632]. Para criar, salva novo item de `pizzariaConfig.cashRegisters` via `updatePizzeriaConfig` e em seguida emite o mesmo evento [src/components/Dashboard.tsx:L4633-L4650].
3. O handler servidor é `onTenantCommand("toggle_cash_register", requireAdmin(...))` [server.ts:L2185-L2255].
4. Ao abrir, valida senha configurada; se o nome já tiver socket conectado, emite `cash_register_conflict`. Com `forceAssume`, notifica e desconecta o socket anterior [server.ts:L2200-L2232].
5. O servidor chama `markShiftStart`, `openCashRegisterState`, atualiza o estado e emite `update_shift_started_at`, `update_cash_register`, `update_open_cash_register_names` e `update_my_cash_register_name` [server.ts:L2226-L2247].
6. Ao fechar, rejeita mesas/comandas não livres; chama `closeCashRegisterState`, persiste config, grava snapshot não bloqueante e auditoria [server.ts:L2191-L2199, L2241-L2254].
7. O modal oferece “Imprimir e Fechar”, “Fechar sem imprimir” e “Cancelar” [src/components/Dashboard.tsx:L4564-L4606].

**Estado e símbolos exatos**
* `CashRegisterState`: `isCashRegisterOpen`, `shiftStartedAt`, `openCashRegisters` [src/server/cash-register-state.ts:L10-L14].
* `openCashRegisters` é mapa nome → socket; nome presente é abertura lógica, valor vazio significa sem claim físico ativo [src/server/cash-register-state.ts:L1-L7].
* `getOpenCashRegisterNames()` retorna nomes não vazios [src/server/cash-register-state.ts:L27-L29].
* `restoreOpenCashRegisterOwners()` reidrata nomes persistidos sem inventar socket [src/server/cash-register-state.ts:L31-L39].
* `shouldStartCashRegisterShift()` só inicia turno na transição global fechado → aberto [src/server/cash-register-state.ts:L42-L52].
* `openCashRegisterState()` preserva o turno ao abrir caixa adicional, assumir ou reconectar [src/server/cash-register-state.ts:L54-L72].
* `closeCashRegisterState()` remove um nome e só deixa `isCashRegisterOpen=false` quando não restam nomes [src/server/cash-register-state.ts:L86-L107].

**Invariantes**
* Mesas/comandas ocupadas impedem fechamento normal, no client e no servidor; a validação do servidor prevalece [src/components/Dashboard.tsx:L4305-L4312; server.ts:L2191-L2196].
* Abrir segundo caixa não reinicia `shiftStartedAt`; fechar A não fecha globalmente se B permanecer aberto [src/server/cash-register-state.ts:L63-L70, L101-L105].
* Desconexão libera somente claim do socket e mantém a abertura lógica [server.ts:L1522-L1529; src/server/cash-register-state.ts:L74-L83].
* Estado legado sem nome continua representado pelo booleano global [src/server/cash-register-state.ts:L42-L46].
* O servidor persiste `isCashRegisterOpen`, `shiftStartedAt` e `openCashRegisterNames` no registro de config `app` [server.ts:L347-L354, L2247-L2248].

**Conflito e fechamento remoto**
O client recebe `cash_register_conflict`, mostra confirmação e reemite `toggle_cash_register` com `forceAssume: true` [src/components/Dashboard.tsx:L4728-L4751]. O administrador também pode clicar “Fechar” em outro caixa; isso emite `force_close_cash_register` [src/components/Dashboard.tsx:L7270-L7290]. O servidor notifica o dono com `update_my_cash_register_name` nulo e `error_message`, fecha apenas aquele nome, persiste config, salva snapshot e grava `caixa_force_close` [server.ts:L2257-L2277]. O solicitante recebe `force_close_cash_register_ok` [server.ts:L2275-L2277; src/components/Dashboard.tsx:L2542-L2547].

**Falhas/recuperação**
* Senha incorreta: `error_message` “Senha incorreta.” e nenhum claim é aberto [server.ts:L2201-L2207].
* Conflito sem `forceAssume`: `cash_register_conflict`; o modal permite cancelar ou assumir [server.ts:L2211-L2221; src/components/Dashboard.tsx:L4728-L4751].
* Caixa com ocupação: erro explícito; usuário precisa quitar/baixar/liberar antes [server.ts:L2191-L2196].
* Falha na persistência de config ocorre depois da emissão de updates no fluxo atual; o código não implementa rollback do estado de caixa neste handler. Registrar isso como cenário de aceitação para alteração futura, não como comportamento garantido.
* `saveCashRegisterReport(...).catch(() => {})` é deliberadamente não bloqueante; falha de tabela/insert não impede fechamento [server.ts:L2249-L2250].

**Proteção tenant e impactos**
O handler está sob `onTenantCommand` e `requireAdmin`; broadcasts usam `_room()` do tenant pinado [server.ts:L2185-L2247]. O estado é carregado/restaurado por tenant; porém a configuração de caixas (`pizzariaConfig.cashRegisters`) é salva pelo fluxo geral `update_pizzaria_config`, que pertence ao domínio de configuração do estabelecimento. Alterar nome, senha ou formato de `cashRegisters` impacta Dashboard, pagamentos do pedido e relatório por caixa [src/components/Dashboard.tsx:L2583-L2590; server.ts:L3382-L3396].

**Testes existentes**
`server-tests/test-cash-register-state.cjs` cobre dois caixas no mesmo turno, fechamento parcial, desconexão, reidratação após restart, fechamento do último caixa, próximo turno e compatibilidade legada [server-tests/test-cash-register-state.cjs:L29-L87]. O teste não foi executado.

**Aceitação recomendada**
Testar sem escrita real: abrir A, abrir B e confirmar mesmo `shiftStartedAt`; fechar A e manter B; desconectar socket e reidratar; assumir A e confirmar desconexão anterior; impedir fechamento com mesa/comanda não livre; falhar de forma observável se persistência de config ou snapshot não estiver disponível; preservar cadastro/histórico em todas as transições.

<a id="ficha-fin-03"></a>

#### FIN-03 — Cálculo, normalização e impressão do relatório de caixa

**Finalidade de negócio**
Transformar pedidos finalizados e `paymentLog` em um resumo de turno e renderizá-lo para recibo 80/50 mm, HTML ou ESC/POS, sem inventar dados que não foram coletados.

**Arquivos e símbolos**
* Tipos de entrada/modelo: `CashRegisterReportInput`, `CashRegisterReportData`, `CashReportModel` [src/lib/cashRegisterReport.ts:L35-L100].
* Seleção de pagamentos: `getCashReportPayments()` prefere `paymentLog`, depois `partialPayments` como compatibilidade [src/lib/cashRegisterReport.ts:L324-L328].
* Valor líquido de item: `getCashReportItemNet()` aplica desconto percentual ou valor e limita a zero [src/lib/cashRegisterReport.ts:L330-L336].
* Resumo: `summarizeCashRegisterOrders()` [src/lib/cashRegisterReport.ts:L338-L431].
* Modelo: `normalizeCashRegisterReport()` [src/lib/cashRegisterReport.ts:L434-L545].
* Documento textual: `buildCashRegisterReportDocument()` [src/lib/cashRegisterReport.ts:L630-L637].
* ESC/POS: `buildCashRegisterReportEscPos()` e conversão CP850 [src/lib/cashRegisterReport.ts:L650-L685].
* HTML: `renderCashRegisterReportHtml()` [src/lib/cashRegisterReport.ts:L694-L711].

**Fluxo**
O Dashboard monta `reportData` a partir de `orders`, `shiftStartedAt`, nome ativo e nomes de categoria [src/components/Dashboard.tsx:L2577-L2590]. O botão “Imprimir e Fechar” chama `buildAndPrintCashRegisterReport()` e depois fecha o caixa [src/components/Dashboard.tsx:L4580-L4586]. O cálculo client-side é para impressão local; o servidor também calcula o snapshot de fechamento em `saveCashRegisterReport()` [server.ts:L569-L589].

**Regras e dados calculados**
* Filtra pedidos pelo início persistente do turno quando `shiftStartedAt` é válido; inclui pedidos sem timestamp válido [src/lib/cashRegisterReport.ts:L342-L349].
* Usa somente pedidos `status === 'finalizada'` e exclui `forceReleased` [src/lib/cashRegisterReport.ts:L349-L350].
* Filtra pelo caixa quando existe nome e há pagamentos atribuídos a caixa; sem atribuição, mantém todos os pedidos para compatibilidade [src/lib/cashRegisterReport.ts:L351-L357].
* Consolida `methodTotals`, `enteredTotals`, `cardTotals`, `totalCash`, produtos, classes/categorias, bruto, descontos, líquido, total pago e quantidade de pedidos [src/lib/cashRegisterReport.ts:L358-L431].
* Métodos são agrupados por chave normalizada: dinheiro, cartão, cheque, fiado, PIX, bônus, cashback, iFood e devolução [src/lib/cashRegisterReport.ts:L146-L170].
* Campos ausentes são representados como `N/D`, com disponibilidade separada para pagamentos, produtos, categorias, cartões, vales e movimentações [src/lib/cashRegisterReport.ts:L467-L545].
* O documento contém meios de pagamento, movimentações, vendas, STONE, classes, vales e usuário (`buildCashReportLines`); o bloco CARTÕES anterior não é mais renderizado.
* Detalhamento Stone: `stoneCreditTotals`, `stoneDebitTotals`, `stonePixTotal`, `stoneUnknownTotal` e `stoneInventoryComplete` são gravados no `report_data` JSON existente, sem migração. O modelo usa `stoneCredit`, `stoneDebit`, `stonePixTotal`, `stoneUnknownTotal`, `totalStone` e `availability.stone`.
* Só entram providers explícitos `STONE_CONNECT` e `STONE_POS_APP`. Modalidade vem de `paymentMethod`/`method` reconhecido, nunca da bandeira. Bandeira vem da raiz (`brand`) ou de `stone.brand` no terminal; ausente aparece como “Bandeira não informada”. Modalidade não identificada tem linha própria. Pagamento manual com bandeira ou método Crédito/Débito/PIX não prova origem Stone.
* O detalhamento soma centavos e deduplica por identidade de operação disponível (provider + requestId, transação ou tentativa do terminal), nunca apenas por cobrança, bandeira ou valor. Uma cobrança pode conter várias transações. Os filtros existentes de turno, caixa, finalização e `forceReleased` permanecem.
* **MEIOS DE PAGAMENTO (consolidação de 30/12/2026):** PIX soma manual + Stone; Cartão soma manual + crédito/débito Stone de todas as bandeiras. Modalidades já canônicas já entravam na soma; o helper também resolve `paymentMethod`/aliases antes de alimentar `methodTotals` e `enteredTotals`. Não adiciona `stone*Totals` aos métodos, pois são apenas o detalhamento dos mesmos recebimentos. Bandeira do terminal também alimenta o inventário genérico de cartões.
* Uma seleção única de recebimentos aceitos alimenta meios de pagamento, `totalPaid` e seção STONE: duplicidades identificadas, entradas de estorno e Stone pendente/falho/cancelado/estornado ou sem valor positivo são excluídos das novas somas. Dinheiro/demais métodos manuais, produtos, descontos e processamento real de pagamentos não mudam. Modalidade Stone desconhecida não é presumida pela bandeira. Reimpressão usa `methodTotals` salvos sem recompor a soma a partir do detalhamento Stone ou regravar históricos.
* São recebimentos históricos brutos: `refunded`/`refunds` do recebimento original não viram nova entrada nem subtração silenciosa; entradas de estorno e estados não confirmados não entram na nova soma. A seção informa “Valores brutos; estornos não deduzidos.” e `TOTAL STONE BRUTO`. Não altera ledger, fechamento, estorno, emissão fiscal ou conciliação de taxas.
* Snapshot antigo sem os novos dados exibe “N/D — detalhamento Stone não coletado”; `cardTotals`/`methodTotals` legados nunca são usados para inventar origem Stone. Um inventário novo completo sem Stone, por outro lado, mostra zero conhecido. Os campos legados de cartões continuam disponíveis internamente.
* O ESC/POS inicializa, seleciona CP850, aplica largura 80/50 mm, bold/double, alimenta e corta no fim [src/lib/cashRegisterReport.ts:L660-L684].

**Invariantes e limitações**
O relatório não é um livro-caixa independente: depende dos campos já gravados nos pedidos/pagamentos. `enteredTotals`, bandeira, vales, suprimento/sangria e usuário só aparecem se a origem fornecer os campos esperados. A normalização evita converter ausência em zero; isso é requisito de preservação de histórico e conciliação.

O campo `paymentInventoryComplete` é produzido como `true` pelo resumo atual, mas snapshots antigos ou externos podem não o trazer. Não adicionar novas linhas no relatório assumindo zero; seguir a semântica `N/D` testada [server-tests/test-cash-register-report.cjs:L60-L71].

**Testes existentes**
`server-tests/test-cash-register-report.cjs` cobre filtro por início do turno inclusive após meia-noite, múltiplos pagamentos sem duplicar `partialPayments`, bruto/desconto/líquido, dinheiro/cartão, categorias, 80 mm, texto longo, HTML, ESC/POS e campos indisponíveis [server-tests/test-cash-register-report.cjs:L16-L71]. Não executar este teste foi uma restrição desta análise.

**Extensão segura**
Qualquer mudança de cálculo deve atualizar simultaneamente: `summarizeCashRegisterOrders`, `normalizeCashRegisterReport`, impressão client-side, `saveCashRegisterReport` servidor e os testes de fixture. Alterar o critério `finalizada` ou o significado de `forceReleased` impacta pedidos, baixa, Parquinho e conciliação histórica.

<a id="ficha-fin-04"></a>

#### FIN-04 — Snapshot e consulta de relatórios de caixa

**Finalidade de negócio**
Guardar um snapshot de abertura/fechamento e permitir consulta administrativa por data.

**Persistência**
`saveCashRegisterReport(tenantId, type, cashRegisterName, st)` não faz nada se `db` não existir; em `close`, calcula resumo com `shiftStartedAt`, nome do caixa e mapa de categorias; em `open`, grava `report_data: {}`. Insere `tenant_id`, `type`, `cash_register_name`, `shift_started_at`, `created_at` e `report_data` em `cash_register_reports` [server.ts:L569-L593]. O disparo é não bloqueante nos fluxos de abertura/fechamento [server.ts:L2249-L2250, L2273-L2275].

A migração manual documentada espera `cash_register_reports(id uuid, tenant_id text, type open|close, cash_register_name, shift_started_at, created_at, report_data jsonb)` e índice `(tenant_id, created_at desc)` [docs/migration-cash-register-reports.sql:L1-L17]. A migração está em `docs/`, com instrução para executar no SQL Editor antes do deploy; não há evidência de que tenha sido aplicada neste snapshot.

**Extensão Stone de 30/12/2026.** O retorno do helper compartilhado já é persistido integralmente em `report_data`; não há coluna, tabela ou migração nova. Novos fechamentos guardam o detalhamento por modalidade/bandeira. Snapshots existentes não são regravados nem recalculados; sua reimpressão mostra N/D para Stone quando faltam os novos dados. Abertura mantém o contrato existente. Tenant, consulta administrativa e fluxo de fechamento não foram alterados.

**Consulta UI → Socket → banco → UI**
O cartão de relatório emite `get_cash_register_reports` com a data escolhida [src/components/Dashboard.tsx:L6152-L6161]. O seletor e botão repetem o evento [src/components/Dashboard.tsx:L6947-L6965]. O servidor exige admin, usa janela UTC `00:00:00.000Z`–`23:59:59.999Z`, seleciona somente `id, type, cash_register_name, shift_started_at, created_at, report_data`, filtra `tenant_id`, ordena ascendente e emite `cash_register_reports_response` [server.ts:L2280-L2297]. O client instala listener e encerra loading em `handleCashRegReports` [src/components/Dashboard.tsx:L2538-L2556].

**Falhas/recuperação**
Sem `db` ou com erro de query, o servidor responde `cash_register_reports_response` como `[]`; a UI deve tratar como ausência, não como dia sem vendas [server.ts:L2280-L2297]. Como o snapshot é não bloqueante, fechamento bem-sucedido não garante relatório durável. A alteração recomendada é tornar o estado de disponibilidade explícito na UI, sem apagar ou reprocessar snapshots antigos.

**Proteção e dependência**
A query filtra `tenant_id` e o handler exige admin. A migração `20261201_enable_rls_all_tables.sql` habilita RLS em `cash_register_reports` e cria policy somente para `service_role` [supabase/migrations/20261201_enable_rls_all_tables.sql:L1-L5, L20-L42]. Como o DDL da tabela está apenas em documento manual e não no `schema.sql` examinado, estado aplicado é **não verificado**.

**Aceitação recomendada**
Verificar em ambiente controlado: snapshot de abertura e fechamento não duplicam a interpretação do turno; consulta de data não atravessa tenant; tabela ausente mostra estado de configuração/indisponibilidade; relatório antigo continua legível; falha de insert não altera abertura/fechamento nem remove histórico.

<a id="ficha-fin-05"></a>

#### FIN-05 — Auditoria financeira/operacional

**Finalidade de negócio**
Dar visibilidade administrativa a eventos de caixa, pagamentos, itens, produtos, estoque e conexão de garçom.

**Gravação**
`writeAudit(tenantId, type, actor, description, metadata)` insere em `audit_log` `tenant_id`, `type`, `actor`, `description`, `metadata` e `timestamp`; é fire-and-forget e apenas registra erro no log [server.ts:L595-L605]. Neste domínio, o servidor grava `caixa_open`, `caixa_close` e `caixa_force_close` nos fluxos de caixa [server.ts:L2251-L2254, L2273-L2277]. O mesmo mecanismo é usado por pagamentos do pedido, itens e estoque em handlers vizinhos [server.ts:L3193-L3196, L3261-L3264, L3451-L3458, L2874-L2877].

**Consulta e UI**
Ao abrir o botão Auditoria, o Dashboard emite `get_audit_log` com `startDate` e `endDate` [src/components/Dashboard.tsx:L8231-L8233]. O modal também permite buscar período e filtro local `all`, `caixa`, `item`, `payment`, `product`, `stock`, `waiter` [src/components/Dashboard.tsx:L3718-L3758]. O servidor exige admin, seleciona `*`, filtra tenant, ordena por `timestamp desc`, limita a 500 e emite `audit_log_response`; sem banco/erro responde `[]` [server.ts:L2300-L2317].

**Regras e lacunas**
O filtro de tipo é client-side sobre os 500 registros recebidos; não há paginação UI. A UI tem labels para eventos específicos, inclusive `caixa_open`, `caixa_close`, `caixa_force_close`, `payment`, `item_added`, `item_removed`, `stock_adjusted` e outros [src/components/Dashboard.tsx:L3750-L3805]. A tabela `audit_log` não aparece como criação no `schema.sql` ou na lista de migrações financeiras localizada; portanto, gravação e consulta dependem de schema externo. Não há evidência no snapshot de retenção, imutabilidade por banco ou rotina de exportação da auditoria.

**Impactos**
Adicionar evento de negócio deve definir: tipo estável, actor, descrição sem dados pessoais desnecessários, metadata mínima, tenant explícito, rótulo/filtro no Dashboard e política de retenção. Não reutilizar `description` como fonte financeira; a fonte de verdade permanece pedido/config/finanças.

**Aceitação recomendada**
Buscar período retorna apenas tenant atual e no máximo 500 registros; `[]` é distinguível de erro de backend; fechamento normal/forçado grava os tipos esperados quando a tabela está configurada; falha de auditoria não desfaz o fluxo principal, mas deve ser observável por telemetria operacional.

<a id="ficha-fin-06"></a>

#### FIN-06 — Gestão Empresarial: configurações de departamentos, setores e cargos

**Finalidade de negócio**
Permitir que o gestor configure listas usadas para filtrar e classificar colaboradores, descontos, vales e pagamentos em lote.

**Entrada e persistência**
Na rota `/financeiro`, o botão `Configurações` abre modal com subabas `Departamentos`, `Setores` e `Cargos` [src/pages/FinanceiroDashboard.tsx:L904-L932, L1983-L2058]. `loadFinConfig()` lê `fin_config_${tenantId}`; `saveConfig()` grava JSON no `localStorage` e atualiza estado local [src/pages/FinanceiroDashboard.tsx:L51-L61, L310-L321]. Adição, edição, remoção e cor são somente locais [src/pages/FinanceiroDashboard.tsx:L323-L334, L2010-L2046].

**Dados/regras**
Itens têm `id`, `name` e, exceto cargos, `color`; as opções alimentam selects de colaboradores e filtros de descontos/vales/pagamento em lote [src/pages/FinanceiroDashboard.tsx:L2010-L2038, L2197-L2211, L2318-L2332, L2644-L2665]. O filtro de “Setor” usa inclusão textual em `observations`, não uma coluna de setor dedicada [src/pages/FinanceiroDashboard.tsx:L2218-L2243].

**Dependências e riscos de alteração**
A configuração não é persistida em Supabase nem no servidor Socket.IO; outro dispositivo/limpeza de storage não a recebe. O tenant está embutido na chave local, mas não existe sincronização ou versionamento. Não substituir por configuração global sem decidir migração; preservar listas existentes e a semântica de filtros.

**Aceitação recomendada**
Salvar e recarregar no mesmo tenant mantém listas; tenant A não lê as chaves de B; filtro por departamento/cargo continua consistente em colaboradores, descontos, vales e pagamentos em lote; setor continua sendo tratado como observação até existir coluna/schema real.

<a id="ficha-fin-07"></a>

#### FIN-07 — Gestão Empresarial: Geral e indicadores financeiros

**Finalidade de negócio**
Exibir folha, pagamentos e despesas por ciclo atual, mês ou ano sem criar lançamentos; é uma visão derivada dos dados carregados.

**Entrada UI**
A aba `Geral` oferece filtros `Ciclo atual`, `Por mês`, `Por ano` [src/pages/FinanceiroDashboard.tsx:L936-L966]. Os cards mostram ativos/pagos, total bruto, descontos, acréscimos, folha líquida, custos por departamento, pagamentos recentes, despesas pendentes/pagas, despesas por categoria e lista resumida [src/pages/FinanceiroDashboard.tsx:L968-L1090].

**Cálculos**
* `getEffectiveDays()` exclui folga individual e dia global fechado; para diarista, `empCalcGross = daily_rate * dias`; para mensalista, usa `monthly_salary`; `empCalcNet = bruto + additions - discounts` [src/pages/FinanceiroDashboard.tsx:L707-L721].
* No ciclo, ativos são status `ativo` ou `pago`; `totalFolha`, bruto, descontos, acréscimos e despesas pendentes são derivados em memória [src/pages/FinanceiroDashboard.tsx:L723-L736].
* Mês/ano filtram `fin_payments.period` e `fin_expenses.due_date`; o cálculo histórico usa `amount_net` já gravado [src/pages/FinanceiroDashboard.tsx:L738-L778].
* Despesas pagas no ciclo/mês/ano são calculadas separadamente de despesas pendentes [src/pages/FinanceiroDashboard.tsx:L1035-L1055].

**Invariantes e limitações**
Os indicadores não reconciliam automaticamente pagamento bancário, caixa PDV ou `cash_register_reports`; são uma visão de folha/despesas. `period` no pagamento é preenchido com `thisPeriod` (período atual no momento do lançamento), mesmo quando `paid_at` recebe data escolhida pelo usuário [src/pages/FinanceiroDashboard.tsx:L827-L844]. Alterar esse comportamento impacta histórico e filtros.

**Testes/aceitação**
Conferir mensalista, diarista com folga, dia fechado, descontos/acréscimos, pagamento fora do mês corrente e despesa paga/pendente. Preservar valores originais em `fin_payments`; não recalcular pagamentos históricos retroativamente ao alterar cadastro.

<a id="ficha-fin-08"></a>

#### FIN-08 — Colaboradores e remuneração

**Finalidade de negócio**
Cadastrar, editar, filtrar, excluir e acompanhar colaboradores, com regime, salário/diária, status e valores de ciclo.

**Modelo e configuração inicial**
As interfaces `Employee`, `Payment` e `Expense` estão no topo do componente [src/pages/FinanceiroDashboard.tsx:L64-L109]. Se `fin_employees` não existir, `SetupScreen` exibe SQL manual com `fin_employees`, `fin_payments`, `fin_expenses`, campos financeiros, `tenant_id` e RLS [src/pages/FinanceiroDashboard.tsx:L214-L270]. Isso é **dependente de configuração**, não prova de migração aplicada.

**Entrada e fluxo CRUD**
* Lista com busca por nome/cargo, filtro de departamento/status e botão Novo Colaborador [src/pages/FinanceiroDashboard.tsx:L1098-L1123].
* Modal coleta nome obrigatório, CPF, cargo, departamento, regime, tipo de pagamento, salário mensal/diária, status, folga e observações [src/pages/FinanceiroDashboard.tsx:L1516-L1623].
* `saveEmployee()` valida nome, compõe payload com `tenant_id`, faz `insert` ou `update`, grava folga individual em `emp_restdays_${tenantId}` apenas na edição, fecha modal e chama `loadAll()` [src/pages/FinanceiroDashboard.tsx:L780-L811].
* `deleteEmployee()` pede confirmação, deleta por id, remove a folga local e recarrega [src/pages/FinanceiroDashboard.tsx:L813-L822].
* `loadAll()` lê as três tabelas por tenant e ordena colaboradores por nome, pagamentos por `paid_at desc`, despesas por `due_date` [src/pages/FinanceiroDashboard.tsx:L678-L696].

**Regras/invariantes**
* Nome é obrigatório no client; não há validação de CPF, valores não negativos ou transição de status no servidor deste componente [src/pages/FinanceiroDashboard.tsx:L789-L797].
* Editar colaborador com status `pago` apresenta o status como `ativo` no formulário, evitando manter `pago` como status editável [src/pages/FinanceiroDashboard.tsx:L781-L786].
* A tabela exibe bruto/líquido calculados e badge de pagamento se existe pagamento do ciclo ou status `pago` [src/pages/FinanceiroDashboard.tsx:L1210-L1230].
* Exclusão de `fin_employees` pode colidir com o FK `fin_payments.employee_id ... on delete cascade` que o SetupScreen sugere [src/pages/FinanceiroDashboard.tsx:L235-L246]; preservar histórico de pagamentos é requisito do domínio, portanto uma alteração de schema deve substituir cascade por estratégia de retenção antes de produção.

**Tenant/proteção**
Leituras incluem `.eq('tenant_id', tenantId)`, insert inclui tenant; update/delete usam somente id [src/pages/FinanceiroDashboard.tsx:L678-L685, L792-L815]. A migração RLS encontrada declara `fin_employees`, `fin_payments` e `fin_expenses` como `service_role` only [supabase/migrations/20261201_enable_rls_all_tables.sql:L9-L12, L20-L42], enquanto o SetupScreen oferece policies baseadas em `auth.uid()` [src/pages/FinanceiroDashboard.tsx:L262-L270]. Essa diferença precisa ser resolvida/configurada antes de confiar no CRUD direto do browser.

**Aceitação recomendada**
Cadastrar e editar sem perder a chave local de folga; confirmar que update/delete não conseguem tocar outro tenant mesmo com id conhecido; confirmar política de preservação de pagamentos/histórico antes de qualquer exclusão; testar tabela ausente e erro Supabase com mensagem sem apagar estado local.

<a id="ficha-fin-09"></a>

#### FIN-09 — Descontos, vales, folgas e ciclo

**Finalidade de negócio**
Aplicar descontos por falta ou manualmente, registrar vales/acréscimos e explicar o ciclo atual de cada colaborador.

**Descontos**
A ação `Descontos` abre modal com ciclo de sete dias, filtros por nome/departamento/cargo/setor, valor, motivo, data, seleção múltipla e marcação de faltas [src/pages/FinanceiroDashboard.tsx:L1125-L1144, L2063-L2278]. `applyDiscounts()` exclui dia global de folga/fechado, exclui folga individual do colaborador, calcula diária (`daily_rate` ou `monthly_salary/30`), tenta evitar repetição por texto de observação e atualiza `discounts`/`observations` em `fin_employees` [src/pages/FinanceiroDashboard.tsx:L505-L572].

A deduplicação de faltas depende de texto: procura `Falta` e a data localizada em `observations` [src/pages/FinanceiroDashboard.tsx:L535-L547]. Não é uma tabela de lançamentos de desconto; editar o texto ou importar colaborador pode alterar o resultado. O `discAmount` é aplicado uma vez por colaborador selecionado [src/pages/FinanceiroDashboard.tsx:L552-L562].

**Vales**
A ação `Vales` coleta valor obrigatório, motivo, data e seleção múltipla. `applyVales()` soma `valeAmount` em `fin_employees.additions` e concatena texto em `observations` [src/pages/FinanceiroDashboard.tsx:L574-L584, L650-L675]. Não existe tabela financeira de vales no código observado; o valor só passa a integrar o pagamento quando o lote grava o estado atual do colaborador.

**Folgas e calendário**
* `disc_cycle_start_${tenantId}` define início do ciclo; padrão segunda-feira.
* `disc_folga_dow_${tenantId}` define folga global; padrão domingo.
* `disc_fechado_dow_${tenantId}` define dia fechado; padrão nenhum.
* `emp_restdays_${tenantId}` guarda folga individual [src/pages/FinanceiroDashboard.tsx:L468-L503].
* `Tabela de Folgas` permite configurar esses valores, selecionar colaborador e imprimir uma tabela HTML em janela A4 paisagem [src/pages/FinanceiroDashboard.tsx:L2400-L2623].

**Ciclo atual e faltas justificadas**
O botão `$` carrega as presenças da semana via endpoint, lê justificativas de `excused_${tenantId}_${employeeId}` e mostra bruto, descontos, acréscimos, faltas, desconto por falta e líquido projetado [src/pages/FinanceiroDashboard.tsx:L439-L456, L1636-L1810]. “Remover”/“Restaurar” falta justificada grava somente a data no `localStorage`; não altera presença nem `fin_employees` [src/pages/FinanceiroDashboard.tsx:L1742-L1765].

**Invariantes e impactos**
Dias de folga/dia fechado não viram falta nem desconto; dias futuros não viram ausência; a tabela de presença e o cálculo de remuneração usam as mesmas chaves locais, portanto renomear/remover essas chaves muda projeções. Qualquer alteração em `observations` impacta o detalhamento de descontos/vales e o histórico exibido no pagamento.

**Falhas/recuperação**
As operações usam `Promise.all` e exibem toast genérico em erro; não há transação multi-colaborador nem rollback parcial [src/pages/FinanceiroDashboard.tsx:L520-L571, L653-L675]. Em alteração segura, registrar operação idempotente e manter observações/histórico antes de zerar valores.

**Aceitação recomendada**
Aplicar desconto a um e vários colaboradores, validar não desconto em folga/fechado, repetir a mesma falta sem duplicar, aplicar vale, reabrir o ciclo, justificar e restaurar ausência, e simular falha parcial preservando valores já existentes. Não declarar atomicidade atual.

<a id="ficha-fin-10"></a>

#### FIN-10 — Histórico e registro de pagamentos

**Finalidade de negócio**
Registrar o pagamento líquido de colaboradores, zerar pendências do ciclo e consultar o histórico individual.

**Histórico**
O botão `History` abre “Registros de Pagamentos”; o modal filtra em memória `payments` por `employee_id` e mostra período, data, bruto, descontos, acréscimos, líquido e notas interpretadas por `parseObservations` [src/pages/FinanceiroDashboard.tsx:L1233-L1253, L1823-L1912]. Não existe update/delete de pagamento na UI, o que preserva a natureza histórica do registro.

**Pagamento em lote**
A toolbar abre `batchPayModal` com data, busca, filtros e seleção múltipla [src/pages/FinanceiroDashboard.tsx:L1158-L1167, L2628-L2735]. `applyBatchPayments()` calcula bruto/líquido de cada colaborador, insere em `fin_payments` com `employee_name`, `amount_gross`, `discounts`, `additions`, `amount_net`, `period`, `paid_at` e `notes`, depois zera `discounts`, `additions` e `observations` do colaborador [src/pages/FinanceiroDashboard.tsx:L827-L859].

**Regras/limitações**
* A data escolhida altera `paid_at`, mas `period` recebe `thisPeriod`, calculado pelo relógio atual da página [src/pages/FinanceiroDashboard.tsx:L732-L735, L830-L844].
* O lote usa `Promise.all`: insert do pagamento e reset do colaborador são duas escritas separadas por colaborador; falha intermediária pode deixar pagamento gravado sem reset ou reset incompleto. O código não implementa reconciliação/rollback.
* Não há proteção de duplicidade por ciclo/colaborador no client; idempotência deve vir de schema/constraint ou de mudança explícita.
* O reset de `observations` remove também texto de descontos/vales após copiar `detailNotes` para `notes`; preservar `fin_payments.notes` é obrigatório.

**Tenant e efeitos**
Insert inclui `tenant_id`; update de reset usa somente id [src/pages/FinanceiroDashboard.tsx:L838-L849]. O pagamento em Gestão Empresarial não é o mesmo que `pay_items` do pedido PDV. Não misturar tabelas: `fin_payments` é remuneração; pagamentos do pedido ficam no pedido e alimentam relatório de caixa [server.ts:L3302-L3459].

**Aceitação recomendada**
Registrar lote com data futura/passada e verificar `period`/`paid_at`; falhar entre insert e reset sem apagar histórico; tentar repetir lote e observar se há duplicidade; abrir histórico sem recalcular valor; confirmar retenção de notas e tenant.

<a id="ficha-fin-11"></a>

#### FIN-11 — Despesas

**Finalidade de negócio**
Cadastrar, editar, excluir, filtrar, marcar como paga e resumir despesas empresariais.

**Entrada e fluxo**
A aba `Despesas` oferece filtro de categoria, `Nova Despesa`, tabela com nome, categoria, valor, vencimento, recorrência, status e ações [src/pages/FinanceiroDashboard.tsx:L1437-L1492]. O modal coleta nome obrigatório, categoria, valor, vencimento, recorrência (`avulsa`, `mensal`, `semanal`, `anual`), forma de pagamento, pago e observações [src/pages/FinanceiroDashboard.tsx:L1914-L1981].

`saveExpense()` inclui `tenant_id`, faz insert/update em `fin_expenses`, fecha e recarrega; `deleteExpense()` pede confirmação e deleta; `togglePaid()` inverte `paid` [src/pages/FinanceiroDashboard.tsx:L861-L887].

**Regras e limitações**
A lista de categorias é constante no componente; recorrência é apenas valor de cadastro, sem rotina observada que gere lançamentos futuros. O indicador Geral soma despesas por `due_date` e separa pagas/pendentes [src/pages/FinanceiroDashboard.tsx:L744-L753, L1031-L1090]. Não há vínculo automático com caixa, pagamento bancário ou `audit_log`.

**Tenant/proteção**
Leitura filtra tenant; insert inclui tenant; update/delete/toggle usam id somente [src/pages/FinanceiroDashboard.tsx:L681-L685, L865-L886]. O RLS da migração declara `fin_expenses` service-only [supabase/migrations/20261201_enable_rls_all_tables.sql:L9-L12, L20-L42], em tensão com o uso direto do componente. Tratar como dependência de configuração a validar, não afirmar que está ativo.

**Aceitação recomendada**
Criar/editar despesa sem perder tenant; marcar paga e recarregar; filtrar categoria; verificar que recorrência não cria registros automaticamente; confirmar que exclusão não remove histórico financeiro que o negócio exige preservar ou, se for permitida, substituir por arquivamento antes de produção.

<a id="ficha-fin-12"></a>

#### FIN-12 — QR e confirmação pública de presença

**Finalidade de negócio**
Gerar um QR diário para o estabelecimento, permitir que cada colaborador selecione seu nome e confirme presença uma vez por data.

**Gestão → endpoint → UI**
`openAttQr()` chama `POST /api/attendance/token` com `{ tenantId }`, monta `${window.location.origin}/presenca/${token}`, busca os registros do dia e exibe QR/link/impressão [src/pages/FinanceiroDashboard.tsx:L586-L620]. O modal mostra validade “apenas hoje”, link copiável, botão de impressão e confirmados [src/pages/FinanceiroDashboard.tsx:L2737-L2816].

**Rotas reais do servidor**
* `POST /api/attendance/token`: exige `db`, `tenantId` no body, usa data UTC de `todayDateStr()`, retorna token existente do dia ou insere `fin_attendance_tokens` com id derivado, tenant, data e token [server.ts:L7048-L7073].
* `GET /api/attendance/:token`: busca token, rejeita inexistente/expirado, lê `fin_employees` do tenant do token com status `ativo`/`pago`, lê `fin_attendance_records` da data e retorna nomes com `confirmed` [server.ts:L7075-L7094].
* `POST /api/attendance/:token/confirm`: valida token/data, lê nome em `fin_employees`, monta `rec_${tenant}_${employee}_${today}` com tenant, employee, nome, data, horário e token_id, e faz upsert em `fin_attendance_records` [server.ts:L7096-L7130].
* `GET /api/attendance/records/:tenantId`: lê registros por `tenant_id`, ordena data/horário e aceita `from`/`to` [server.ts:L7132-L7144].

**Página pública**
`AttendancePage` faz GET ao montar, mostra erro de QR inválido/expirado, lista colaboradores, impede seleção de confirmados, abre confirmação e faz POST com `employee_id`; após sucesso marca somente o item como confirmado e mostra tela de sucesso [src/pages/AttendancePage.tsx:L20-L52, L58-L86, L88-L141, L144-L181]. O texto de UI declara uma confirmação por colaborador/dia; a idempotência efetiva vem do id determinístico/upsert do servidor [server.ts:L7111-L7128].

**Dados/configuração e proteção**
As tabelas `fin_attendance_tokens` e `fin_attendance_records` não aparecem na DDL do `SetupScreen`, na `schema.sql` examinada ou na migração `20261201_enable_rls_all_tables.sql`. Logo o fluxo é implementado no código, mas depende de schema externo não identificado no snapshot. As rotas mostradas não passam por `requireAdminHttp`; o token é criado com `tenantId` enviado no body e registros são consultáveis por `tenantId` na URL. Isso é uma decisão/limitação observável de proteção que exige revisão antes de exposição live; não classificar automaticamente como vulnerabilidade sem validar o middleware/ambiente completo.

**Falhas/recuperação**
Sem banco: HTTP 503. Token inexistente: 404. Token do dia anterior: 410. Colaborador ausente: 404. Erro de insert/upsert: 500. A página exibe erro genérico ou “QR Code Inválido” e não tenta escrever novamente silenciosamente [server.ts:L7051-L7053, L7080-L7083, L7104-L7130; src/pages/AttendancePage.tsx:L20-L29, L41-L52].

**Aceitação recomendada**
Gerar uma vez por tenant/data e reutilizar; rejeitar token antigo; confirmar duas vezes com upsert sem duplicar; não revelar colaboradores de outro tenant; impedir employee id de tenant diferente do token; listar somente `ativo`/`pago`; validar timezone/data de negócio antes de alterar `todayDateStr()`.

<a id="ficha-fin-13"></a>

#### FIN-13 — Matriz e painel de presença

**Finalidade de negócio**
Permitir ao gestor acompanhar presença atual/anterior, ausências, folgas e confirmações recebidas via QR.

**Matriz**
Ao entrar na subaba `Presença`, `loadAttMatrix()` consulta `/api/attendance/records/${tenantId}?from=...&to=...`; `loadTodayAttRecords()` carrega a data atual; há refresh a cada 30 segundos [src/pages/FinanceiroDashboard.tsx:L408-L488]. A UI permite navegar para ciclos anteriores, não para o futuro, calcula confirmados por data/employee_id, conta presenças, faltas e folgas e exibe `presenças/dias úteis` [src/pages/FinanceiroDashboard.tsx:L1264-L1432].

Regras de dia útil: folga individual, folga global e dia fechado não contam como falta; data futura aparece como ponto; ausência passada sem confirmação aparece como `✕` [src/pages/FinanceiroDashboard.tsx:L1378-L1416]. O resumo de “Faltas Hoje” exclui igualmente folgas/fechado [src/pages/FinanceiroDashboard.tsx:L1301-L1341].

**Painel administrativo**
O QR modal abre o painel por `openAttPanel()`, que consulta o endpoint para uma data [src/pages/FinanceiroDashboard.tsx:L623-L633]. O painel lista presenças, calcula ausentes com `employees.filter(status === 'ativo')`, mostra nome/horário e permite escolher outra data [src/pages/FinanceiroDashboard.tsx:L2818-L2919]. Existe diferença intencional entre a lista pública (ativo/pago) e contagem de ausentes do painel (somente ativo); não “corrigir” sem decidir regra de negócio.

**Dependências e limites**
A matriz depende de `tenantId` local e do endpoint sem Socket.IO. Não há edição manual de presença, correção de horário ou exportação observada. Justificativa de falta é local por tenant/employee, sem tabela auditável. O refresh silenciosamente ignora erros HTTP/JSON [src/pages/FinanceiroDashboard.tsx:L426-L456, L458-L465].

**Aceitação recomendada**
Verificar ciclo atual/anterior, timezone, data futura, folga global/individual, colaborador inativo, registro confirmado depois do refresh e falha 404/503. Preservar registros de presença; qualquer correção manual futura deve ser append/auditável, não sobrescrever confirmação original.

<a id="ficha-fin-14"></a>

#### FIN-14 — Backup e importação financeira

**Finalidade de negócio**
Exportar um JSON de backup e restaurar dados financeiros junto com catálogo/configuração a partir do Dashboard operacional.

**Fluxo exportação**
O botão Exportar consulta `fin_employees`, `fin_payments` e `fin_expenses` por `tenant_id`, ordena colaborador/nome, pagamento/data e despesa/vencimento, e inclui essas listas no JSON junto com menu, pedidos, garçons, estoque, config e impressora [src/components/Dashboard.tsx:L8213-L8219].

**Fluxo importação**
O seletor aceita `.json`, exige `menu` ou `stock`, lê `finEmployees`, `finPayments`, `finExpenses` opcionais e pede confirmação [src/components/Dashboard.tsx:L8171-L8213]. Na confirmação, emite `bulk_import` para catálogo/config e faz upsert financeiro com `tenant_id` sobrescrito para o tenant atual, `onConflict: 'id'` [src/components/Dashboard.tsx:L8189-L8205].

**Regras, efeitos e risco de preservação**
A própria UI avisa que cardápio, insumos, configurações e dados financeiros serão substituídos [src/components/Dashboard.tsx:L8183-L8188]. A parte de catálogo pode deletar/regravar coleções em `bulk_import`; a parte financeira faz upsert, não exclusão de linhas ausentes no arquivo. O import é uma operação administrativa destrutiva para partes vizinhas e não deve ser usado como mecanismo de migração sem backup verificável. A rotina não importa `fin_attendance_*`, `cash_register_reports` ou `audit_log`.

**Aceitação recomendada**
Nunca oferecer importação sem confirmação explícita; validar tenant e schema antes de upsert; preservar pedidos, pagamentos de pedidos, pagamentos de folha, presença e auditoria que não estejam no arquivo; testar arquivo parcial, IDs duplicados, falha de uma tabela e reprocessamento idempotente. O requisito de preservação do projeto prevalece sobre o texto antigo da UI.

<a id="ficha-fin-15"></a>

#### FIN-15 — Isolamento, persistência, configuração externa e pontos de revisão

**O que existe no snapshot**
* `cash_register_reports` tem DDL manual em `docs/migration-cash-register-reports.sql`, mas não há prova de aplicação [docs/migration-cash-register-reports.sql:L1-L17].
* `fin_employees`, `fin_payments` e `fin_expenses` têm DDL embutido no `SetupScreen` [src/pages/FinanceiroDashboard.tsx:L214-L270], mas não foram localizadas como `CREATE TABLE` no schema/migrações pesquisados.
* `audit_log`, `fin_attendance_tokens` e `fin_attendance_records` são consumidas pelo código; não foram localizadas como DDL neste snapshot.
* `20261201_enable_rls_all_tables.sql` habilita RLS e policy service-only para caixas/financeiro, mas não cria tabelas [supabase/migrations/20261201_enable_rls_all_tables.sql:L1-L49].
* O SetupScreen sugere policies baseadas em `auth.uid()`, diferentes do service-only da migração [src/pages/FinanceiroDashboard.tsx:L262-L270].

**Distinção de estado**
Esses achados são **dependências de configuração e não verificados em execução**. Não afirmar que a tabela está ausente no banco live nem que o fluxo funciona/funcionará após deploy habitual Easypanel. Não acessar banco real como parte desta documentação.

**Pontos de revisão prioritários para alterações futuras**
1. **Tenant em mutações do FinanceiroDashboard:** adicionar escopo tenant nas escritas ou garantir formalmente que RLS/cliente impede colisão; fazer isso sem remover/alterar históricos.
2. **Preservação de histórico:** não usar `ON DELETE CASCADE` para colaboradores se pagamentos de folha precisam sobreviver; o SQL atualmente exibido sugere cascade [src/pages/FinanceiroDashboard.tsx:L235-L246].
3. **Atomicidade de lote:** pagamentos e reset de colaborador precisam de operação idempotente/transacional ou estado intermediário auditável [src/pages/FinanceiroDashboard.tsx:L827-L859].
4. **Caixa e relatório:** snapshot é fire-and-forget; não bloquear fechamento, mas expor disponibilidade e retry controlado sem duplicar snapshots [server.ts:L2247-L2254].
5. **Auditoria:** gravação assíncrona e sem confirmação ao usuário; definir retenção, schema e observabilidade sem incluir segredos/dados pessoais desnecessários [server.ts:L595-L605].
6. **Presença:** formalizar DDL, RLS/escopo das rotas, regra de timezone e criação do token; preservar confirmação original e tornar correções auditáveis.
7. **Config local:** migrar `fin_config_*`, `emp_restdays_*`, `excused_*` somente com plano de compatibilidade; são parte dos cálculos atuais e podem variar por dispositivo.
8. **Interdomínio:** alterações em `paymentLog`, status `finalizada`, `forceReleased`, `cashRegister`, `pizzariaConfig.cashRegisters`, `shiftStartedAt`, mesas/comandas ou importação podem alterar caixa, relatórios, pedidos, Parquinho, estoque e backup.
9. **Flags e deploy:** este domínio não habilita `PDV_TEST_RESET_ON_DEPLOY`; qualquer planejamento deve mantê-la desabilitada e não inferir configuração live a partir do código.

**Testes identificados**
Foram localizados somente os testes unitários/funcionais estáticos específicos `server-tests/test-cash-register-report.cjs` e `server-tests/test-cash-register-state.cjs`, descritos em FIN-02/FIN-03. Não foram localizados testes dedicados para `FinanceiroDashboard`, CRUD financeiro, endpoints públicos de presença, auditoria ou RLS. Nenhum teste foi executado.

### 17.10 PAY — Pagamentos e integrações de pagamento

<a id="ficha-pay-01"></a>

#### PAY-01 — Modal e registro de pagamento

**Estado:** implementado no código; dependente do consumidor (Dashboard administrativo ou terminal de garçom) e do estado de conexão/caixa.  
**Finalidade de negócio:** permitir selecionar o que será pago, escolher uma ou mais formas, confirmar o operador e registrar o valor no pedido sem perder histórico nem aplicar o mesmo comando duas vezes.

**Atores e permissões**

- **Administrador/caixa:** `Dashboard` chama `handlePaymentComplete`, exige `canMutate()` e caixa aberto, envia `fromAdmin: true` e o caixa ativo; o servidor só considera pagamento administrativo quando `fromAdmin === true && isAdminForTenant(tenantId)` (`[src/components/Dashboard.tsx:L2892-L2918]`, `[server.ts:L3382-L3385]`).
- **Garçom aprovado:** `WaiterTerminal` pode abrir o modal e emite `pay_items`; a autorização final é feita pelo wrapper `onTenantCommand`, que aceita administrador ou garçom aprovado (`[src/components/WaiterTerminal.tsx:L1045-L1058]`, `[server.ts:L1571-L1615]`).
- `PizzeriaConfig.waiterCanPay` existe no tipo de configuração (`[src/types.ts:L46-L75]`), mas não há, no handler de pagamento observado, uma checagem específica desse campo. Não inferir que a flag restrinja `pay_items`.

**Entrada UI/rotas e arquivos**

- Componente: `src/components/PaymentModal.tsx`, props e callback em `[src/components/PaymentModal.tsx:L13-L37]`.
- Dashboard abre o modal com `detailActiveOrder` e injeta `handlePaymentComplete` em `[src/components/Dashboard.tsx:L9502-L9516]`.
- Terminal de garçom abre o modal com `currentOrder` em `[src/components/WaiterTerminal.tsx:L2576-L2591]`.
- Atalho F8/abertura dos consumidores está fora do componente; o modal recebe um pedido já carregado e devolve o registro pelo callback.

**Fluxo clique → comando → persistência → retorno**

1. Ao abrir, o efeito do modal rejeita pedido sem itens ativos ou sem saldo e reinicializa seleção, pagamentos, flags de integração, `paymentRequestIdRef` e `paymentIntentRef` (`[src/components/PaymentModal.tsx:L127-L248]`).
2. O operador seleciona itens ou inicia pagamento parcial; `handleFinishPayment` valida saldo, monta seleção ajustada para pagamento parcial de itens ou abre a confirmação final (`[src/components/PaymentModal.tsx:L449-L506]`).
3. A confirmação chama `confirmFinal`, que delega a `submitPayment` (`[src/components/PaymentModal.tsx:L618-L622]`).
4. `submitPayment` serializa a intenção (`orderId`, itens, valor, método e pagador), cria um `requestId` estável para a mesma intenção, trava reentrada, chama `onPaymentComplete` e só fecha após resultado aceito; `false` é rejeição, enquanto `undefined` é tratado como sucesso por compatibilidade antiga (`[src/components/PaymentModal.tsx:L398-L447]`).
5. No Dashboard, `handlePaymentComplete` chama `runOrderCommand` com evento `pay_items`, `requestId`, `tenantId`, seleção, valor, método, pagador e contexto administrativo (`[src/components/Dashboard.tsx:L2892-L2923]`). O helper envia uma vez, espera ACK, rejeita timeout/scope/ACK inválido e não faz retry automático de comandos financeiros (`[src/lib/order-command.ts:L109-L203]`).
6. No terminal de garçom, o callback chama `socket.emit('pay_items', ...)` diretamente e não passa o quinto argumento `requestId` recebido pelo `PaymentModal`; também não fornece callback de ACK (`[src/components/WaiterTerminal.tsx:L1045-L1058]`). Como o modal trata `undefined` como sucesso, a confirmação visual/fechamento pode ocorrer antes da confirmação do servidor — comportamento implementado e ponto de atenção para qualquer alteração.
7. No servidor, `onTenantCommand('pay_items', ...)` carrega o tenant, encontra o pedido, verifica idempotência, valida estado/quantidade/valor, cria o registro de pagamento, calcula total e executa `commitCriticalOrderState` (`[server.ts:L3302-L3339]`, `[server.ts:L3341-L3398]`).
8. Depois do commit, substitui o snapshot, emite `update_orders`, `update_tables` e `update_comandas`, registra auditoria e retorna ACK com `ok`, `orderId` e `status` (`[server.ts:L3445-L3459]`).
9. O Dashboard, depois do ACK durável, atualiza o método fiscal em memória e pode iniciar o fluxo de NFC-e conforme configuração (`[src/components/Dashboard.tsx:L2934-L2967]`). Isso é efeito downstream; não há, neste domínio, envio de e-mail fiscal.

**Dados, estado e tabelas relevantes**

- Estado local: `selectedItems`, `payments`, `isSubmitting`, `paymentRequestIdRef`, `paymentIntentRef`, `isConfirming`, `payerName`, `pixStep` e `infiniteTapStep` (`[src/components/PaymentModal.tsx:L47-L55]`, `[src/components/PaymentModal.tsx:L111-L142]`).
- Pedido: itens ativos são `!removed && !paid`; pagamentos parciais somam somente entradas `type === 'partial'` (`[src/components/PaymentModal.tsx:L144-L185]`).
- Persistência lógica: `Order.paymentLog`/`orders.payment_log`; o mapeamento server-side entre objeto e coluna está em `[server.ts:L335-L336]`.
- Entrada criada em `pay_items`: `amount`, `method`, `timestamp`, `type` (`partial` ou `items`), opcional `requestId`, `payer`, `cashRegister` e `closedByWaiter` (`[server.ts:L3387-L3398]`).

**Invariantes e regras**

- Pedido `finalizada` ou `paid` rejeita novo pagamento antes de adicionar log (`ORDER_ALREADY_FINALIZED`, `[server.ts:L3317-L3324]`).
- Mesmo `requestId` encontrado em `order.paymentLog` retorna sucesso `alreadyApplied` sem segundo registro (`[server.ts:L3317-L3321]`).
- Pagamento parcial sem itens exige valor positivo; seleção de itens exige quantidade válida, item não removido/não pago e valor positivo (`[server.ts:L3326-L3364]`).
- Pagamento integral administrativo finaliza e libera mesa/comanda; pagamento integral de garçom vai para `aguardando_baixa` e mantém o vínculo até baixa (`[server.ts:L3411-L3442]`).
- O total considera descontos do item/pedido; o servidor usa limiar de quitação `totalPaid >= finalTotal - 0.1` (`[server.ts:L3400-L3411]`).
- O modal soma formas habilitadas, mas `confirmFinal`/`handleFinishPayment` escolhe a primeira forma habilitada com valor positivo para o campo `method`; ativar várias formas não cria vários registros automaticamente (`[src/components/PaymentModal.tsx:L203-L211]`, `[src/components/PaymentModal.tsx:L449-L465]`, `[src/components/PaymentModal.tsx:L618-L622]`).

**Falhas, recuperação e proteção tenant**

- Falhas locais: modal mostra erro e permanece aberto; trava reentrada com `isSubmittingRef`; impede fechamento manual durante envio (`[src/components/PaymentModal.tsx:L58-L61]`, `[src/components/PaymentModal.tsx:L412-L447]`).
- Falhas de conexão/escopo/timeout no Dashboard não são repetidas; o helper solicita reconciliação/snapshot quando aplicável (`[src/lib/order-command.ts:L76-L83]`, `[src/lib/order-command.ts:L139-L192]`).
- O wrapper server-side rejeita tenant informado diferente da sessão, exige sessão aprovada e preserva geração da conexão (`[server.ts:L1582-L1621]`). O commit recebe `tenantId` derivado do servidor, não do payload confiado do navegador (`[server.ts:L3302-L3310]`, `[server.ts:L3445-L3447]`).
- O servidor emite mudanças somente após o commit crítico; qualquer mudança de `pay_items` deve preservar essa barreira.

**Extensões e aceitação recomendada**

- Se for necessário rastrear adquirência, acrescentar uma camada explícita de tentativa antes/depois do `pay_items`, sem substituir o `paymentLog` histórico sem migração e compatibilidade.
- Se o terminal de garçom passar a aguardar ACK, alterar também `WaiterTerminal`, o contrato do callback e a UX de impressão; não introduzir retry cego.
- Aceitação recomendada: pagamento integral ADM libera e preserva log; integral de garçom vai a `aguardando_baixa`; parcial não libera; pedido finalizado rejeita; quantidade já paga rejeita sem escrita; mesma intenção idempotente não cria segundo log; troca de tenant/sessão antes do ACK não fecha o pedido errado.
- Evidência existente, não executada: `scripts/test-order-release-flow.cjs:L341-L405` cobre essas transições; `server-tests/test-order-command.cjs:L190-L199` verifica guards do servidor; `scripts/test-provider-auth-recovery.cjs:L139-L163` verifica que recuperação não repete `pay_items`.

<a id="ficha-pay-02"></a>

#### PAY-02 — Formas, divisão, dinheiro e descontos

**Estado:** formas básicas e divisão implementadas; desconto implementado para administrador; validação efetiva ocorre no servidor.  
**Finalidade:** compor o valor a cobrar, permitir pagamento por itens ou por parte da conta, informar troco e aplicar desconto no item/total antes do registro.

**Visibilidade compartilhada (30/12/2026).** `PaymentModal` recebe `paymentDisplayMode` do mesmo `pizzariaConfig` no Dashboard e no WaiterTerminal. `all` ou configuração ausente mantém Crédito/Débito/PIX/Dinheiro e integrações opcionais conforme flags. `cash_stone` exibe apenas Dinheiro e o painel Stone se já habilitado; também oculta PIX InfinitePay e InfiniteTap para cumprir a exibição restrita. A grade e o teclado usam a mesma lista `PAYMENT_METHODS`; o índice é reiniciado na troca e as setas respeitam o tamanho real. Rascunhos locais de modalidades ocultas são desmarcados e zerados, preservando Dinheiro; totais e método de confirmação desconsideram ocultos imediatamente. Cliques antigos não ativam formas ocultas nem iniciam PIX/Tap. Não cancela cobranças externas já enviadas: listeners de confirmação continuam ativos. Preferência de interface, não nova autorização de backend; sem alterar valores, pedidos, histórico, permissões ou emissão fiscal. Testes: `scripts/test-payment-method-visibility.mjs`.

**Layout proporcional (30/12/2026).** Etapa de métodos usa limite desktop de 672 px (`max-w-2xl`), mantendo 896 px na seleção de itens. Cabeçalho, cartões, ícones, bordas e espaçamentos são compactos; Dinheiro não vira um bloco alto quando é a única modalidade. Modalidades usam ícone e nome em linha, com alvo de toque mínimo de 44 px. Pagador e Finalizar ficam lado a lado em telas maiores e empilhados no celular; erro continua visível e texto longo pode quebrar. Painel Stone mantém seus avisos e condições, mas ações deixam de se esticar por toda a largura desktop e seguem largura integral no celular. Sem alteração de callbacks, payloads, valores, permissões, teclado, estados ou lógica financeira. Testes: `scripts/test-payment-modal-layout.mjs`, com 6 cenários do modal e 7 estados Stone; captura local opcional usa CSS compilado e dados fictícios, não produção.

**Dinheiro compacto e rodapé contextual (revisão de 30/12/2026).** Em `cash_stone`, o cartão Dinheiro inativo usa largura do conteúdo, sem padding externo duplicado, alvo de toque de 44px e ícone de 28px; selecionado, limita-se a 256px para valor/troco. A grade não estica o cartão. O botão Finalizar Pagamento não aparece nesse modo: Confirmar no submodal Dinheiro já abre a confirmação final existente e Stone permanece confirmada pela integração. Preservar o retorno para itens/convidados após liquidação Stone. Quando o valor de Dinheiro é editado e deixa diferença no saldo, exibir Confirmar valor ajustado usando o handler existente, sem perder pagamento parcial. No modo `all`/ausente, manter Finalizar para modalidades manuais. Nenhum handler financeiro, valor, requestId, callback, disabled ou contrato de servidor foi alterado.

**Stone à esquerda e Dinheiro à direita (30/12/2026).** Em `cash_stone` com Stone habilitada, painel Stone inteiro na coluna esquerda e Dinheiro compacto na direita, na mesma linha a partir de640px, com Dinheiro centralizado horizontal e verticalmente na área direita. Coluna direita160px, com valor/troco adaptados quando selecionado. Em celular estreito, Stone vem acima de Dinheiro para preservar avisos e campos legíveis. `all`/ausente e Stone desligada preservam a disposição anterior, sem coluna vazia. Props, callbacks, disabled, valores, confirmação, convidados, polling e backend não mudam.

**Entrada e fluxo de formas**

- A tela de métodos oferece `Crédito`, `Débito`, `PIX` e `Dinheiro` (`[src/components/PaymentModal.tsx:L624-L624]`, `[src/components/PaymentModal.tsx:L1264-L1345]`). InfiniteTap é bloco separado, não uma entrada em `payments`.
- Para crédito/débito/PIX, habilitar a forma preenche o valor restante; o operador pode editar o valor (`[src/components/PaymentModal.tsx:L290-L323]`, `[src/components/PaymentModal.tsx:L1299-L1316]`).
- Dinheiro abre submodal, calcula valor devido, recebido e troco; só habilita confirmação se o recebido cobre o devido (`[src/components/PaymentModal.tsx:L290-L327]`, `[src/components/PaymentModal.tsx:L1526-L1642]`).
- Pagamento parcial pode ser dividido igualmente ou por valor avulso; o valor avulso não pode exceder `remainingOrderTotal`, e o fluxo segue para métodos (`[src/components/PaymentModal.tsx:L382-L396]`, `[src/components/PaymentModal.tsx:L862-L946]`).
- Após pagamento parcial existente, a seleção de itens fica bloqueada e o resumo mostra total, parciais e restante (`[src/components/PaymentModal.tsx:L980-L992]`, `[src/components/PaymentModal.tsx:L1136-L1165]`).
- Filtro por convidado apenas seleciona itens por `guestName`; não cria identidade financeira nem registro separado (`[src/components/PaymentModal.tsx:L995-L1030]`).

**Desconto: clique → evento → banco → volta**

1. O operador abre desconto de item/total; o modal permite percentual ou valor fixo e calcula visualmente valor final (`[src/components/PaymentModal.tsx:L773-L860]`).
2. `handleApplyDiscount` chama `onApplyDiscount`; tanto Dashboard quanto terminal emitem `apply_discount` (`[src/components/PaymentModal.tsx:L508-L512]`, `[src/components/Dashboard.tsx:L2970-L2973]`, `[src/components/WaiterTerminal.tsx:L1060-L1062]`).
3. O servidor registra `discount`/`discountType` no item ou pedido, salva `orders` e emite `update_orders`, mas o handler está protegido por `requireAdmin` (`[server.ts:L3745-L3761]`). Portanto, a UI do terminal pode conter controles, mas a permissão efetiva de alterar desconto é administrativa.
4. O pagamento posterior recalcula o total descontado no modal e no servidor; mudar essa regra impacta caixa, fechamento e NFC-e downstream.

**Regras, falhas e extensões**

- Desconto percentual usa `total * (1 - discount/100)`; valor fixo usa `max(0, total - discount)` no modal (`[src/components/PaymentModal.tsx:L156-L177]`) e regra equivalente no servidor para quitação (`[server.ts:L3400-L3408]`).
- Não há, no handler observado, limite explícito de percentual entre 0 e 100; valores negativos ou acima de 100 devem ser tratados como decisão de produto antes de endurecer validação, pois podem alterar históricos existentes.
- O modal não fecha com erro de desconto; o servidor emite `error_message` quando o wrapper/permissão rejeita. Aceitação: garçom não altera desconto; administrador altera item/total; aplicação é persistida antes do broadcast.

<a id="ficha-pay-03"></a>

#### PAY-03 — PIX via Checkout InfinitePay

**Estado:** implementado no código e dependente de `pixEnabled`, `infiniteTapHandle` e `pixApiKey`; não presume configuração live.  
**Finalidade:** gerar checkout PIX/QR Code por proxy server-side, aguardar confirmação webhook ou permitir confirmação manual e então registrar `PIX` via `pay_items`.

**Configuração e atores**

- Defaults: `infiniteTapEnabled: false`, `pixEnabled: false`, `pixApiKey: ''` em `[src/components/FirebaseProvider.tsx:L58-L72]`.
- Tipo de configuração: `infiniteTapHandle` é usado como conta recebedora, `pixEnabled` controla a seção e `pixApiKey` é a chave de Checkout (`[src/types.ts:L65-L76]`).
- Dashboard administrativo ativa/desativa PIX e grava `pixApiKey` no `updatePizzeriaConfig`; a entrada é visualmente `password`, mas o valor é enviado ao estado/configuração pelo evento (`[src/components/Dashboard.tsx:L7617-L7659]`). O relatório não reproduz nenhum valor de chave.
- A UI reutiliza `infiniteTapHandle` como `pixHandle` e alerta quando a conta recebedora não está configurada (`[src/components/Dashboard.tsx:L7635-L7646]`, `[src/components/PaymentModal.tsx:L37-L37]`).

**Fluxo completo**

1. Com `pixEnabled`, o botão “PIX via InfinitePay” aparece. Clique chama `handleGeneratePixQR` (`[src/components/PaymentModal.tsx:L1348-L1362]`).
2. O handler exige `pixHandle` e `pixApiKey`, calcula o restante ou parcela, converte reais para centavos com `toBRL`, exige mínimo de 100 centavos, cria `pixOrderIdRef` e chama `createPixCharge` (`[src/components/PaymentModal.tsx:L547-L564]`).
3. `createPixCharge` faz `POST /api/infinitepay/pix/create` com JSON e, em erro, extrai `error`/`message` do corpo; em sucesso retorna URL/slug (`[src/lib/infinitepay-pix/service.ts:L1-L30]`).
4. O servidor valida campos, monta webhook com `tenant_id` e `order_id`, envia ao endpoint externo de links com método PIX, `single_payment` e evento `paid`, e retorna `url`, `slug` e `orderNsu` (`[server.ts:L7536-L7587]`).
5. O modal mostra `pixChargeUrl` em `QRCodeSVG`, deixa estado `waiting` e desabilita o botão geral de finalizar enquanto aguarda (`[src/components/PaymentModal.tsx:L1371-L1404]`, `[src/components/PaymentModal.tsx:L1510-L1518]`).
6. O webhook, se receber `status === 'paid'`, emite `pix:paid` para `tenant:<tenantId>` com `orderId`, NSUs, slug e amount (`[server.ts:L7611-L7647]`). O modal aceita somente o mesmo `orderId` guardado em `pixOrderIdRef`, marca confirmado e chama `submitPayment(..., 'PIX')` (`[src/components/PaymentModal.tsx:L572-L584]`).
7. Também existe botão “Confirmar manualmente”, que chama o mesmo `submitPayment` sem consultar o endpoint de status (`[src/components/PaymentModal.tsx:L1386-L1403]`).

**Dados e invariantes**

- `PixChargeParams`: `handle`, `amount` em centavos, `orderId`, `tenantId`, `apiKey`; resultado: `url`, `slug`, `orderNsu` (`[src/lib/infinitepay-pix/types.ts:L1-L13]`).
- O QR Code não é persistido no pedido; a cobrança é identificada em memória por `pixOrderIdRef`.
- A conclusão financeira é o mesmo `pay_items` do PAY-01, portanto preserva as regras de idempotência, tenant e liberação do pedido.
- O modal usa apenas `result.url`; `slug` e `orderNsu` retornados não entram no registro de `paymentLog`.

**Falhas, recuperação e lacunas observáveis**

- Falha de configuração ou valor mínimo retorna erro local e volta a `pixStep='idle'`; falha HTTP é apresentada com status/mensagem (`[src/components/PaymentModal.tsx:L547-L564]`, `[src/lib/infinitepay-pix/service.ts:L14-L30]`).
- `checkPixPayment` e seu endpoint existem como fallback, mas não há chamada a `checkPixPayment` no modal nem outro consumidor no snapshot; estado de status não é usado para concluir automaticamente (`[src/lib/infinitepay-pix/service.ts:L33-L51]`). Classificação: implementado como contrato, inativo no fluxo atual.
- A confirmação manual permite registrar PIX sem a resposta do webhook e sem o check; isso é comportamento existente, não uma afirmação de aprovação externa.
- O webhook só emite evento e não grava `orders.payment_log`, `payment_attempts` ou uma deduplicação própria. O registro só ocorre se um modal compatível estiver aberto e chamar `pay_items`.

**Proteção tenant e efeitos colaterais**

- O evento Socket.IO fica limitado à sala `tenant:<tenantId>` e o modal confere o `orderId` local antes de registrar (`[server.ts:L7630-L7639]`, `[src/components/PaymentModal.tsx:L574-L580]`). O registro final ainda passa pela autorização de `pay_items`.
- Na rota HTTP de criação, a validação observável é presença de `handle`, `amount`, `orderId`, `tenantId` e `apiKey`; o trecho não mostra guard de autenticação/tenant adicional antes da chamada externa (`[server.ts:L7539-L7552]`). O `tenantId` do corpo é usado para construir a query do webhook. Alterações devem manter o tenant derivado da sessão e não confiar somente no corpo do navegador.
- A rota webhook aceita `tenant_id` da query e verifica apenas sua presença antes de emitir; não há assinatura/segredo de webhook ou validação observável de valor/order NSU no trecho (`[server.ts:L7616-L7638]`). Registrar como lacuna de robustez/integridade observável, sem classificar automaticamente como vulnerabilidade.

**Extensões e aceitação recomendada**

- Persistir tentativa deve usar uma unidade idempotente coerente com `requestId` e o pedido, sem remover o histórico atual.
- Validar no servidor a correspondência entre tenant, pedido, valor e identificadores retornados antes de aceitar webhook; preservar a confirmação manual somente se for decisão explícita de operação.
- Aceitação: chave ausente não chama Checkout; checkout devolve URL e QR; webhook de tenant A não confirma modal de tenant B; `pix:paid` de outro `orderId` é ignorado; status diferente de `paid` não confirma; timeout do webhook não cria segundo pagamento; manual usa exatamente o caminho de idempotência do `pay_items`.

<a id="ficha-pay-04"></a>

#### PAY-04 — InfiniteTap / pagamento via deep link

**Estado:** implementado no cliente, dependente de configuração e de app/dispositivo compatível; não há API server-side InfiniteTap no snapshot.  
**Finalidade:** abrir o app InfinitePay com valor/identificador, receber callback aprovado/recusado e registrar o resultado aprovado pelo mesmo `pay_items`.

**Construção e abertura**

- Contrato de request, callback, status e configuração está em `[src/lib/infinitetap/types.ts:L1-L50]`.
- `buildInfiniteTapUrl` valida valor inteiro positivo em centavos, `orderId` e `resultUrl`; adiciona `amount`, `order_id`, `result_url`, `app_client_referrer`, método/parcelas opcionais, handle sem `$`, documento somente dígitos e `af_force_deeplink` (`[src/lib/infinitetap/service.ts:L7-L40]`).
- `openInfiniteTap` apenas atribui `window.location.href` e retorna se o disparo foi possível; o próprio código informa que isso não garante que o app abriu (`[src/lib/infinitetap/service.ts:L100-L119]`).
- No modal, clique exige mínimo de R$ 1,00, cria `paymentRequestIdRef` com prefixo `itap` se ainda não houver, usa callback fixo `fechaconta://payment/tap-result`, injeta handle/documento e força deep link (`[src/components/PaymentModal.tsx:L587-L610]`).
- A URL completa é escrita no `console.log` e mostrada em toast de debug temporário (`[src/components/PaymentModal.tsx:L606-L609]`); qualquer alteração deve remover/mascarar esse diagnóstico antes de uma operação que possa conter dados sensíveis.

**Callback e registro**

1. Enquanto o modal está aberto, InfiniteTap habilitado e `infiniteTapStep === 'waiting'`, `useDeepLink` fica ativo (`[src/components/PaymentModal.tsx:L529-L545]`).
2. Em browser/PWA, o hook parseia `window.location.search`, dispara uma vez e limpa a query com `history.replaceState`; em Capacitor registra `App.addListener('appUrlOpen', ...)` e também evita URL duplicada (`[src/hooks/useDeepLink.ts:L21-L63]`).
3. `parseInfiniteTapCallback` aceita URL completa ou query, exige `order_id` e `status`, normaliza status desconhecido para `error` e extrai `nsu`, `aut`, `card_brand`, `amount` e `payment_method` (`[src/lib/infinitetap/service.ts:L59-L97]`).
4. O modal ignora callback de outro `orderId`. Em `approved`, mostra NSU/AUT/bandeira, marca confirmado e chama `submitPayment` com o valor calculado localmente e método `InfiniteTap`; em outros status volta a idle e mostra erro (`[src/components/PaymentModal.tsx:L529-L545]`).
5. Há confirmação manual durante `waiting`, que chama `submitPayment` sem exigir callback aprovado (`[src/components/PaymentModal.tsx:L1458-L1474]`).

**Invariantes e lacunas**

- O `orderId` do callback é conferido contra o identificador de solicitação local, mas `amount` e `paymentMethod` retornados não são comparados com a cobrança/seleção atual; o valor usado no `pay_items` é recalculado da UI (`[src/components/PaymentModal.tsx:L531-L539]`).
- Não há verificação server-side de assinatura, NSU, valor ou status; a persistência é somente o log de pedido produzido por `pay_items`.
- `isInfiniteTapAvailable()` existe como helper que só verifica `window`, mas não é usado pelo modal; `InfiniteTapConfig` é exportado, mas não há leitura de uma tabela/configuração específica desse tipo no fluxo (`[src/lib/infinitetap/service.ts:L100-L109]`, `[src/lib/infinitetap/types.ts:L43-L50]`). Classificação: capacidade auxiliar/incompleta.
- O bloco InfiniteTap não é uma forma dentro de `payments`; alterar sua integração exige preservar a distinção entre `infiniteTapStep` e formas tradicionais (`[src/components/PaymentModal.tsx:L137-L142]`, `[src/components/PaymentModal.tsx:L1421-L1480]`).

**Permissões, tenant, falhas e aceitação**

- A flag e os dados são administrativamente configurados no Dashboard; a confirmação aprovada, entretanto, passa pelo mesmo guard de tenant/ator do `pay_items`.
- Se o app não abrir, `openInfiniteTap` não promete detecção; o operador pode cancelar ou confirmar manualmente. Não há fila/reconciliação automática no cliente.
- Aceitação: URL tem centavos/order/callback corretos; callback aprovado do mesmo pedido registra uma vez; callback recusado/cancelado/erro não registra; callback de outro pedido é ignorado; app ausente não deixa a tela presa sem cancelar; alteração de tenant/sessão antes do ACK não fecha pedido indevido.

<a id="ficha-pay-05"></a>

#### PAY-05 — Página de teste/deep link

**Estado:** implementado como ferramenta de desenvolvimento; não é evidência de homologação nem caminho de produção.  
**Entrada:** rota direta `/dev/infinitetap/teste` em `[src/App.tsx:L674-L688]`; no trecho de roteamento ela é declarada diretamente, sem guard específico visível.

**Capacidades reais**

- `InfiniteTapTestPage` mantém valor, order ID, scheme/path de callback, método e parcelas no estado local (`[src/pages/InfiniteTapTestPage.tsx:L18-L33]`).
- “Gerar URL” chama `toBRL` e `buildInfiniteTapUrl`; não injeta handle, documento ou `af_force_deeplink` (`[src/pages/InfiniteTapTestPage.tsx:L46-L63]`).
- “Abrir InfiniteTap” chama `openInfiniteTap`; a página só informa que o app pode não estar instalado (`[src/pages/InfiniteTapTestPage.tsx:L65-L69]`, `[src/pages/InfiniteTapTestPage.tsx:L201-L225]`).
- O parser pode consumir query atual da página ou texto colado, exibindo status, order ID, valor, NSU, autorização, bandeira e método (`[src/pages/InfiniteTapTestPage.tsx:L35-L44]`, `[src/pages/InfiniteTapTestPage.tsx:L71-L83]`, `[src/pages/InfiniteTapTestPage.tsx:L284-L333]`).

**Dependências e diferenças relevantes**

- O default da ferramenta é `fechaconta://pagamento/resultado`, enquanto o modal de produção usa `fechaconta://payment/tap-result` (`[src/pages/InfiniteTapTestPage.tsx:L11-L16]`, `[src/components/PaymentModal.tsx:L598-L605]`). O parser é genérico, mas um teste que valide apenas o default da página não prova o callback efetivo do modal.
- Não há chamada a `pay_items`, API, tenant, tentativa ou persistência na página; ela testa somente geração/abertura/parsing local.
- Aceitação recomendada: testar URL com query codificada, status conhecido/desconhecido, ausência de `order_id`/status, retorno em browser e `appUrlOpen` em Capacitor; não usar a página como teste de confirmação financeira.

<a id="ficha-pay-06"></a>

#### PAY-06 — Webhook e status PIX

**Estado:** endpoints implementados; confirmação automática depende do modal aberto; status fallback não conectado ao fluxo.

**Webhook**

- Endpoint: `app.post('/api/infinitepay/pix/webhook', express.json(), ...)` em `[server.ts:L7611-L7647]`.
- Lê `tenant_id` e `order_id` da query, exige `tenant_id`, lê `body.status`, registra log operacional e, somente em `paid`, emite `pix:paid` na sala do tenant com `orderId`, `order_nsu`, `transaction_nsu`, `slug` e `amount` (`[server.ts:L7616-L7642]`).
- Retorna `{ received: true }` mesmo quando status não é `paid`; não grava transação e não chama `pay_items` diretamente.
- Falha não tratada retorna `500 { error: 'internal error' }` (`[server.ts:L7643-L7647]`).

**Status fallback**

- Endpoint: `app.post('/api/infinitepay/pix/check', express.json(), ...)` lê `handle`, `order_nsu`, `transaction_nsu`, `slug`, chama `payment_check` e converte `status === 'paid'` em `{ paid: true }` (`[server.ts:L7594-L7607]`).
- Serviço cliente correspondente: `checkPixPayment` em `[src/lib/infinitepay-pix/service.ts:L33-L51]`.
- Não há botão/efeito no `PaymentModal` que invoque essa função. “Confirmar manualmente” é um comando de registro, não uma consulta de status (`[src/components/PaymentModal.tsx:L567-L570]`, `[src/components/PaymentModal.tsx:L1386-L1403]`).

**Proteção e pontos de extensão**

- Proteção observável do webhook é apenas presença do tenant e roteamento para sua sala; a confirmação final depende da checagem local de order ID e do `pay_items` autenticado.
- Para evolução segura, separar: recebimento idempotente do evento, validação de assinatura/tenant/pedido/valor, persistência da tentativa e comando financeiro. Não fazer o webhook alterar diretamente o pedido sem preservar a barreira de commit e a idempotência atual.

<a id="ficha-pay-07"></a>

#### PAY-07 — Migrações de integrações e tentativas

**Estado:** esquema criado pela migração, mas legado/inativo no código consumido pelo fluxo atual.

**Estrutura criada**

- `payment_integrations`: chave `id`/`tenant_id`, `provider` default `infinitetap`, `enabled`, `config` JSONB e timestamps (`[supabase/migrations/20261130_payment_integrations.sql:L1-L10]`).
- `payment_attempts`: `id`, `tenant_id`, `order_id`, `provider`, `status`, `amount_cents`, `payment_method`, `installments`, `request_params`, `response_data`, `idempotency_key` e timestamps, com índices por tenant, pedido, status e idempotência (`[supabase/migrations/20261130_payment_integrations.sql:L12-L34]`).
- Ambas têm trigger `set_updated_at` (`[supabase/migrations/20261130_payment_integrations.sql:L36-L65]`).
- A migração original desabilita RLS; a migração posterior habilita RLS e permite `FOR ALL` somente a `service_role` (`[supabase/migrations/20261130_payment_integrations.sql:L67-L69]`, `[supabase/migrations/20261201_payment_tables_enable_rls.sql:L1-L15]`).

**Estado real de uso**

- Busca no snapshot encontrou referências às tabelas somente nas duas migrações; não há chamadas server/client que leiam ou gravem `payment_integrations`/`payment_attempts`.
- O fluxo atual não grava `request_params`, `response_data`, provider, status ou NSUs nessas tabelas; usa `requestId` dentro de `orders.payment_log` e estado transitório no modal.
- A descrição de `idempotency_key` da migração (“orderId + timestamp”) não corresponde ao `requestId` randômico gerado por `createOrderRequestId` e deduplicado no `paymentLog` (`[supabase/migrations/20261130_payment_integrations.sql:L23-L27]`, `[src/lib/order-command.ts:L58-L62]`, `[server.ts:L3317-L3321]`). Tratar a tabela como contrato planejado/incompleto, não como histórico já existente.

**Plano de extensão sem perda de histórico**

1. Não remover nem reescrever `orders.payment_log`; ele é a fonte vigente para saldo, histórico, relatórios e baixa.
2. Definir relação inequívoca entre tentativa externa e registro financeiro, com tenant, pedido, valor em centavos, provedor, status e chave idempotente.
3. Persistir a tentativa em backend service-role, mantendo RLS service-only e sem expor a chave de API ao cliente além do contrato atual — idealmente mover a configuração sensível para backend/configuração segura em mudança futura.
4. Reconciliar webhook/status antes de chamar `pay_items`; preservar ACK, commit crítico e tratamento de pedido finalizado.
5. Criar migração/adaptadores somente após teste de compatibilidade com pedidos/históricos existentes. Nenhuma dessas mudanças foi aplicada neste trabalho.

<a id="ficha-pay-08"></a>

#### PAY-08 — Assinatura de planos e Checkout Transparente AbacatePay v2

**Estado:** implementado no código e verificado via build + testes unitários (`scripts/test-billing-abacatepay.mjs`); dependente de configuração de variáveis de ambiente, aplicação da migração SQL e cadastro do webhook em produção pós-merge.

**Finalidade de negócio.** Contratar planos dinâmicos do FechaConta PDV (atualmente Gratuito 10 mesas/30 dias e Pro `R$ 240,79/mês`, preparado para novos planos via tabela `subscription_plans`) com Checkout Transparente integrado à API v2 da AbacatePay (Pix e Cartão de Crédito, sem boleto), vencimento fixo todo dia 10 do mês e envio automático do código de ativação por e-mail após confirmação de pagamento.

**Regra de cobrança (dia 10 + proporcional + R$ 1,00)** (`src/lib/billingMath.ts`, fuso `America/Sao_Paulo`):

- Fórmula proporcional: `arredondar(mensalidade_centavos * (dias_ate_proximo_dia_10 / 30))`, piso mínimo `R$ 15,00` (`1500` centavos).
- Proporcional `>= R$ 15,00`: cobra o valor proporcional hoje e agenda a 1ª mensalidade cheia para o próximo dia 10.
- Proporcional `< R$ 15,00` (Opção B) ou contratação no próprio dia 10: os dias residuais até o dia 10 imediato são concedidos em cortesia; cobra **R$ 1,00 de validação hoje** (tanto no Cartão de Crédito para gerar `cardToken` recorrente quanto no Pix via QR Code) e agenda a 1ª mensalidade cheia para o dia 10 do mês seguinte, descontando automaticamente o `R$ 1,00` pago na validação (`mensalidade - 100` centavos).

**Rotas HTTP e webhooks (`src/server/billing-routes.ts`, `src/server/abacatepay.ts`, `server.ts`):**

- `GET /api/plans`: catálogo público dinâmico de planos ativos (`subscription_plans` com fallback em `DEFAULT_PLANS`).
- `POST /api/checkout/preview`: prévia da cobrança proporcional/validação para um `planSlug`.
- `POST /api/checkout/start`: valida CPF/CNPJ, WhatsApp, e-mail, senha e aceite dos Termos (`termsAccepted: true`), persiste `checkout_sessions` e `terms_acceptances`; provisiona plano gratuito imediatamente ou devolve `sessionId` + `abacatePayPublicKey` para pagamento.
- `POST /api/checkout/:sessionId/pay`: cria cobrança transparente na API v2 da AbacatePay (`POST /v2/transparents/create`) em `PIX` (retorna QR Code e copia-e-cola) ou `CARD` (recebe `cardToken` `ctok_` tokenizado no navegador via `https://abacatepay.com/abacatepay.js`, cobra e salva o `cardToken` para recorrência).
- `GET /api/checkout/:sessionId/status`: consulta status local e reconcilia com a AbacatePay (`GET /v2/transparents/check` para Pix ou `GET /v2/transparents/get` para Cartão), disparando provisionamento idempotente se confirmado.
- `POST /api/checkout/:sessionId/simulate-pix`: habilitado apenas quando `ABACATEPAY_API_KEY` começa com `abc_dev_` (`POST /v2/transparents/simulate-payment`).
- `POST /api/webhooks/abacatepay`: captura `req.rawBody` no Express, valida `ABACATEPAY_WEBHOOK_SECRET` (comparação timing-safe) e opcionalmente `X-Webhook-Signature` HMAC-SHA256 (`ABACATEPAY_WEBHOOK_PUBLIC_KEY`), registra idempotência em `abacatepay_webhook_events`, provisiona usuário/assinatura/fatura inicial e envia código de ativação via Resend.
- `POST /api/auth/resend-activation`: reenvia código de ativação com nova validade de 24h (com cooldown de 60s).
- `GET /api/account/subscription`: consulta assinatura e faturas do owner autenticado.
- `POST /api/dev/billing/run-cycle` + agendador periódico (`BILLING_SCHEDULER_ENABLED`): executa ciclo de faturamento mensal do dia 10 (cobrança One Click Buy com `cardToken` para Cartão ou geração/envio de QR Code Pix por e-mail para assinaturas Pix).

**Persistência (`supabase/migrations/20261207_billing_abacatepay.sql`):**

- Tabelas novas (RLS habilitado, acesso gerenciado via `service_role` e leitura pública apenas de planos ativos): `subscription_plans`, `checkout_sessions`, `terms_acceptances`, `subscriptions`, `subscription_invoices`, `abacatepay_webhook_events`.
- Preserva integralmente todas as tabelas operacionais do PDV (`orders`, `tables`, `comandas`, `payment_log`, etc.).

**Variáveis de ambiente (nomes apenas):** `ABACATEPAY_API_KEY`, `ABACATEPAY_PUBLIC_KEY`, `ABACATEPAY_WEBHOOK_SECRET`, `ABACATEPAY_WEBHOOK_PUBLIC_KEY` (opcional), `CHECKOUT_ENCRYPTION_KEY` (opcional), `BILLING_SCHEDULER_ENABLED`, `RESEND_API_KEY`, `RESEND_FROM`.

#### PAY-10 — Terminal Stone POS (APK FechaConta POS: garçom e entregador)

**Estado:** implementado no código e dependente de configuração. Testes locais aprovados (rotas com estado em memória, incluindo os 10 cenários da v2, e SQL em PGlite descartável); sem terminal físico, sem pagamento real e sem homologação Stone. A migração `20261216_stone_terminal_pos_payments.sql` só deve ser aplicada após aprovação do merge.

**Finalidade de negócio.** O APK nativo `br.com.fechaconta.pos` (repositório `fechaconta-pos-garcom`, Sunmi P2-B) usa a maquininha Stone como terminal do garçom e do entregador. O garçom vê mesas e comandas, lança itens (inclusive pizza multissabor e bebida com copos), organiza convidados, cancela e confirma a entrega de itens, recebe alertas e recebe pagamentos (total, parcial por valor, por itens ou por convidado). O entregador vê as entregas atribuídas a ele, cobra no cartão as de `card_delivery` e confirma a entrega. O APK fala somente HTTPS com `https://api.fechaconta.app`; o pagamento usa o Deeplink Stone `payment-app://pay`.

**Login por perfil.** O operador escolhe Garçom ou Entregador e digita o PIN de 4 dígitos. `POST /api/stone-terminals/login` recebe `{pin, role}` (`role` padrão `waiter`). Garçom: busca somente no cadastro de garçons aprovados. Entregador: busca somente em `delivery_riders` ativos (hash `scrypt$salt$hex`, mesmo formato do fechaconta-delivery). PIN repetido no mesmo cadastro devolve 409 `STONE_TERMINAL_PIN_AMBIGUOUS` com mensagem para o gerente corrigir; PIN inexistente devolve 401 com mensagem do perfil.

**Rotas (todas sob `/api/stone-terminals`, sessão de terminal + sessão de usuário Bearer).**

- Garçom: `GET tables`, `GET commands`, `GET tables/:id`, `GET commands/:id` (detalhe completo com itens, convidados, pagamentos, totais, `canAddItems`, `canPay`, `canCancelItems`, `canEditGuests` e, por item, `deliveryPending`/`readyForDelivery`, sabores e borda; serve também para a conferência de mesa impressa no terminal), `GET work-items`, `GET work-items/:orderId` (legado), `GET menu` (categorias, itens, adicionais, tamanhos, sabores e bordas; por pizza `maxFlavors`, `requiresCrust`, `basePrice`; por categoria `drinkOptions` e `withoutOptions`; bloco `pizza` com sabores disponíveis e bordas), `GET alerts?since=` (polling de chamados, pedidos de conta, preparo excedido e mesa ociosa), `POST alerts/ack`, `POST orders`, `PUT orders/:orderId/guests`, `POST orders/:orderId/items/:itemId/guest`, `POST orders/:orderId/items/:itemId/cancel`, `POST orders/:orderId/items/:itemId/deliver`.
- Entregador: `GET deliveries` (todas as entregas ativas do próprio entregador, com `paymentMethod`, `canCharge`, `mustCollectCash`, `cashChangeFor` e `canConfirmDelivered`), `POST deliveries/:deliveryOrderId/delivered`.
- Ambos: `POST payment-attempts`, `GET payment-attempts/:id`, `POST payment-attempts/:id/abandon`, `POST payment-attempts/:id/result`.

**Lançamento (`POST orders`).** Corpo `{kind: 'table'|'command', targetId, items: [{menuItemId, quantity, adicionais[], observations, guestName, flavors[], crusts[], crustObservations, drink, without[]}], guests[], observations, requestId}`. O preço vem do cardápio do servidor (item + adicionais, linha = unitário × quantidade); preço enviado pelo terminal é ignorado. Pizza segue o `confirmPizzaSelection` do app web: 1 a `maxFlavors` sabores disponíveis (repetir = dobrar), borda obrigatória (1 a 2) só quando a subcategoria tem "com" no nome (ou o produto "com borda"), preço = preço do produto (ou `basePrice` do tamanho) + acréscimo de cada sabor, nome `Produto (2x Sabor / Sabor) + Borda A / B`, `flavors`, `crust`, ingredientes e observação `borda | sabores`. Bebida aceita `drink: {servings: [{cups, ice, lemon}], withOrder}` e produto com `mostrarOpcionalMilhoCebola` aceita `without: ['Sem milho'|'Sem ervilha'|'Sem cebola']`; o servidor monta a observação como o web (`2 copos (Gelo+Limão) · 1 copo · Junto com pedido · Sem cebola · obs`). `guestName` vincula o item ao convidado e os convidados entram em `order.guests`. Regras iguais ao `new_order`: caixa aberto, garçom ativo, segue mesas vinculadas, `aguardando_baixa` bloqueia, mesa ocupada recebe append, senão cria pedido `ddmmyyyy` + contador. IDs dos itens são `pos-<requestId>-<n>`: reenviar o mesmo `requestId` devolve 200 `alreadyApplied` sem duplicar. Executa em `withTenantCommand`, faz `commitCriticalOrderState` com `expectedCurrentOrder` **antes** de aplicar em memória e transmitir `update_*`; depois emite `kitchen_new_order` e `kitchen_print_order` (mesma impressão por setor configurada no Dashboard), baixa estoque e ativa a sessão do cliente da mesa.

**Convidados, cancelar e entregar.** `PUT guests` troca a lista (até 30 nomes de 40 caracteres; recusa 409 `STONE_GUEST_IN_USE` se um convidado removido ainda tem itens) e `POST items/:itemId/guest {guestName|null}` vincula ou desvincula o item, como `set_order_guests`/`set_item_guest`; o detalhe também deriva convidados dos itens, porque `order.guests` não é persistido pelo PDV. `POST cancel {requestId, quantity?, reason?}` espelha `remove_item`: exige `waiterCanCancelItem` (403), recusa conta com pagamento `partial` (409), item pago ou já removido; quantidade parcial vira item removido com id `<itemId>-cancel-<requestId>`; reenvio do mesmo `requestId` é idempotente; todos os itens removidos finalizam a conta com `forceReleased` e liberam mesa/comanda no mesmo commit crítico; auditoria `item_removed`/`force_release`. `POST deliver` espelha `applyDelivery`: com KDS, pizza/lanche só depois de `ready` (409 `STONE_ITEM_NOT_READY`); grava `deliveredAt`, `deliveredBy` e `deliveryLog`; repetido devolve `alreadyDelivered`.

**Alertas.** `GET alerts` devolve, com `alertId` igual ao do app web, `waiter_called`, `bill_requested` e, só com `pizzariaConfig.enabled` e `alertModeEnabled`, `item_exceeded` (pizza/lanche não removido, não pago e não entregue há `redMinutes`) e `table_idle` (conta ativa sem item novo há `inactivityMinutes`, contados do último item ou do último OK). `POST alerts/ack {alertId, kind, id}` registra o OK em memória e emite `alert:ack` para a sala; o `alert:ack` vindo do app web também é registrado, então um OK vale para todos os aparelhos.

**Pagamento.** `POST payment-attempts` cria a tentativa com provider `STONE_POS_APP` em `payment_attempts`, isolada de `STONE_CONNECT`. O valor vem do servidor: saldo da conta (ou valor parcial ≤ saldo, ou soma dos itens `items: {itemId: qtd}` pelo preço efetivo, limitada ao saldo; com `items` o valor não pode ser enviado) para o garçom, com `payerName` opcional; total de `delivery_orders.total` para o entregador. Chave de idempotência repetida devolve a mesma tentativa; com dados diferentes, 409. Outra tentativa aberta há menos de 15 minutos para a mesma conta devolve 409 `STONE_PAYMENT_ATTEMPT_PENDING`. `POST result` grava uma única vez (update condicional `status = 'CREATED'`) o código, ATK, ITK, autorização, bandeira e parcelas; o mesmo ATK não quita duas tentativas. Itens e pagador ficam em `request_params` (sem migração). Aprovado no salão: entrada `paymentLog` tipo `partial` (ou `items`, marcando os itens pagos e separando quantidade parcial em `<itemId>-paid-<attemptId>`, como `pay_items`) com `payer` e `requestId = stone-pos:<attemptId>` (idempotente); se os itens mudaram entre a cobrança e o resultado, o valor cobrado é registrado como `partial` com `reconciliation = ITEMS_CHANGED_RECORDED_AS_PARTIAL`; regra `waiterCanPayAndClose` igual ao `pay_items` (`finalizada` libera a mesa; senão `aguardando_baixa`), auditoria e broadcast após commit. Aprovado na entrega: `delivery_orders.payment_status = 'paid'`, `collected_amount` e `payment_attempt_id`; o pedido do PDV recebe o pagamento somente se estiver em memória.

**Entrega concluída (entregador).** `POST deliveries/:id/delivered` só para entrega do próprio entregador em `ready`/`dispatched`; cartão na entrega ainda não pago responde 409 `STONE_DELIVERY_PAYMENT_PENDING`. Chama a RPC `delivery_transition_status(..., 'delivered', 'entregador:<nome>', null, riderId)` do fechaconta-delivery, que já grava `orders.status = 'finalizada'` e o evento de saída; o PDV só alinha o status em memória e transmite `update_orders`, sem regravar o pedido. Repetir devolve `alreadyDelivered`. Quando o pagamento foi registrado mas a conta não pôde ser atualizada, a resposta é 202 com `reconciliation`.

**Fiscal.** A rota do terminal não emite NFC-e. A emissão continua no fluxo existente do caixa/baixa (`confirm_baixa`) ou do fechamento já configurado.

**Compatibilidade.** Os handlers de socket `new_order`, `pay_items`, `remove_item`, `deliver_item`, `set_order_guests`, `set_item_guest` e o app garçom web não foram alterados; em socket só há o registro efêmero do `call_waiter` e do `alert:ack` (o relay continua igual) para o polling de alertas. A impressão por setor do Dashboard continua recebendo `kitchen_print_order` no lançamento. Modo `DATABASE_URL` não oferece o perfil entregador.

**Pendências.** Aplicar a migração após o merge (a v2 não traz migração nova); PIN único no cadastro de garçons e de entregadores (o `riders.ts` do fechaconta-delivery ainda aceita duplicados); schema do delivery aplicado no mesmo Supabase; homologação Stone do APK; impressão da conferência pelo mecanismo de impressão Stone a confirmar.

### 17.11 SYNC — Sincronização, persistência, API e isolamento de dados

<a id="ficha-sync-01"></a>

#### SYNC-01 — Provider, cache local e prontidão

**Finalidade de negócio**
Entregar para Dashboard/terminal um estado coerente do estabelecimento, permitindo leitura imediata do último snapshot admin sem liberar mutações até que o servidor confirme tenant, papel, socket e snapshot autoritativo.

**Atores, permissões e entradas**
- `FirebaseProvider` recebe `tenantId?` e `isWaiterMode?`; admin é `!isWaiterMode` [src/components/FirebaseProvider.tsx:L128-L151]. O nome do componente é legado; a comunicação observada é Socket.IO.
- Entradas de tela são o mount do provider, mudança de tenant/modo e chamadas do contexto: `refreshSnapshot`, `updatePizzeriaConfig`, `toggleCashRegister`, `updateTableStatusLocal`, `optimisticAddItemToOrder`.
- Garçom não usa cache local no mount (`isWaiterMode ? null`) e não recebe a lista completa de garçons [src/components/FirebaseProvider.tsx:L135-L147].

**Arquivos e símbolos**
- `src/components/FirebaseProvider.tsx`: `FirebaseProvider`, `canMutate`, `persistPatch`, `handleInitData`, `identifyConnection`, `handleReconnect`, `handleDisconnect`, `handleAuthError`, `refreshSnapshotRef`.
- `src/lib/firebaseSync.ts`: `normalizeTenantId`, `getTenantCacheKey`, `getTenantStorageKey`, `readTenantCache`, `writeTenantCache`, `isInitDataForTenant`, `isInitDataAccepted`, `getSnapshotEpoch`, `getSnapshotBuildId`, `transformMenuForDisplay`.
- `src/lib/socket.ts`: singleton `socket`, dedup de `admin_connect`, `clearAdminConnectDedup`, `setSocketAuthRole`.

**Fluxo clique → evento/serviço → estado → retorno**
1. O provider normaliza `tenantId`, lê `pdv_init_cache_<tenant>` somente em modo admin, inicializa `loading` a partir da existência do cache e popula arrays de `tables`, `comandas`, `orders`, `waiters`, `stock`, `stockLog`, `menu`, caixa, config e turno [src/components/FirebaseProvider.tsx:L133-L160].
2. Ao montar ou mudar tenant, incrementa o ciclo de vida, troca todo o estado para o cache daquele tenant, invalida readiness/socket anterior e remove listeners apenas com as referências próprias [src/components/FirebaseProvider.tsx:L205-L255][src/components/FirebaseProvider.tsx:L743-L775].
3. Listeners de `update_*` somente aceitam arrays/valores se `readyRef.current` e o ciclo ainda forem válidos. Depois de aceitos, atualizam React state e persistem patch local por tenant [src/components/FirebaseProvider.tsx:L257-L327].
4. `init_data` extrai `currentWaiter`, remove `password` do waiter, valida tenant/epoch/readiness e só então troca o estado completo, ajusta `clockOffset`, marca socket e provider prontos e grava cache [src/components/FirebaseProvider.tsx:L329-L414]. Snapshot vazio é aplicado como vazio, não mesclado com o cache.
5. O contexto devolve `ready`, `syncError`, dados e `canMutate`. `updateTableStatusLocal` e `optimisticAddItemToOrder` são apenas otimistas e não substituem o commit server-side [src/components/FirebaseProvider.tsx:L187-L203].

**Dados/estado/tabelas**
- Cache local: chave `pdv_init_cache_<tenant>`; nome de caixa ativo em `activeCashRegisterName_<tenant>` [src/lib/firebaseSync.ts:L17-L26][src/components/FirebaseProvider.tsx:L82-L97].
- Estado exposto: `tables`, `comandas`, `orders`, `waiters`, `stock`, `stockLog`, `menu`, `isCashRegisterOpen`, `pizzariaConfig`, `shiftStartedAt`, `openCashRegisterNames`, `currentWaiter`.
- A transformação de menu é somente de apresentação: categoria `Éxodo` com `type === bebidas` é exibida como `Bebidas`; o shape do evento do servidor não é reescrito [src/lib/firebaseSync.ts:L141-L147].

**Regras, falhas e recuperação**
- `normalizeTenantId` rejeita vazio/whitespace; cliente sem tenant nunca usa cache `default` [src/lib/firebaseSync.ts:L10-L25].
- `readTenantCache` descarta JSON inválido e cache com tenant incompatível; falha de `localStorage` não impede o socket autoritativo [src/lib/firebaseSync.ts:L106-L138].
- `isInitDataAccepted` rejeita tenant errado, `ready: false`, `initReady: false`, `initialized: false` e epoch incompatível [src/lib/firebaseSync.ts:L76-L104].
- Desconexão/reconexão preserva a tela visível, mas revoga mutação até novo `init_data`; `auth_error` faz o mesmo e não limpa arrays visíveis [src/components/FirebaseProvider.tsx:L614-L685].
- Timeout de handshake é 18 segundos e produz `syncError`, sem liberar mutação [src/components/FirebaseProvider.tsx:L441-L456].
- **Ponto de atenção implementado:** `toggleCashRegister` emite `toggle_cash_register` diretamente e atualiza `isCashRegisterOpen` localmente sem usar o helper de ACK/rollback [src/components/FirebaseProvider.tsx:L801-L812]. Uma alteração nessa função pode criar divergência entre UI e config persistida; o servidor persiste depois, mas o cliente não espera confirmação.

**Extensões e impactos**
- Alterar o shape de `init_data` requer atualizar `isInitDataAccepted`, testes do provider e ambos os consumidores (`App`/`FirebaseProvider`), além de manter `tenantId`, `ready`, `buildId` e `serverNow`.
- Alterar chaves de cache impacta troca de conta, F5 e coexistência de abas.
- Alterar a regra `canMutate` impacta inclusão de item, pagamento, baixa, force release e qualquer tela que usa o guard.

**Testes/cenários**
- `scripts/test-firebase-sync.ts:L15-L70`: tenant cache separado, snapshot vazio autoritativo, epoch/tenant/readiness e reconnect.
- `scripts/test-provider-auth-recovery.cjs:L126-L272`: perda de readiness, snapshot estrangeiro/stale, timeout, token grande, reconexão e waiter sem admin handshake.
- `scripts/test-client-connection-guards.cjs:L15-L83`: matriz do predicado `canMutate` e cleanup seguro de listeners compartilhados.
- Aceitação recomendada: abrir tenant A com cache, trocar para B durante handshake, forçar reconnect e confirmar que A nunca fica visível nem mutável em B; receber snapshot vazio e confirmar que não reaparece pedido histórico local.

<a id="ficha-sync-02"></a>

#### SYNC-02 — Handshake, autenticação, reconexão e snapshot autoritativo

**Finalidade de negócio**
Provar ao servidor a identidade administrativa ou de garçom antes de enviar dados privados e recuperar a sessão sem reexecutar mutações após queda de conexão.

**Fluxo administrativo**
1. `src/lib/socket.ts` cria singleton com query `tenant` apenas como dica, reconexão infinita, timeout 20s e backoff de 1–10s [src/lib/socket.ts:L5-L13]. O wrapper de `emit` deduplica o mesmo `admin_connect` por socket/token [src/lib/socket.ts:L15-L38].
2. `FirebaseProvider.identifyConnection` tenta, nesta ordem: `refreshViaProxy`, refresh direto do SDK, `getSession` e leitura do localStorage; rejeita token grande ou sessão contendo logo inline [src/components/FirebaseProvider.tsx:L457-L525]. Nomes de variáveis envolvidas na configuração: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `SUPABASE_URL`.
3. Com token aceitável, define papel `admin`, emite `admin_connect` e agenda fallback `request_init_data` após 2s [src/components/FirebaseProvider.tsx:L526-L563].
4. O servidor valida o token por `db.auth.getUser`, usa `user.id` como tenant, executa `switchSocketTenant`, aguarda `loadTenantIfNeeded`, marca `authContext.ready`, e emite `init_data` com estado tenant-scoped [server.ts:L1366-L1447].
5. `request_init_data` só carrega e responde se actor admin pronto ou waiter aprovado; durante `admin_connect` pendente responde `status: pending`, não libera snapshot parcial [server.ts:L1768-L1825].

**Fluxo de garçom**
- `waiter_identify_tenant` apenas troca a dica/estado pendente e carrega dados para validar cadastro; não entra na sala antes de aprovação [server.ts:L1945-L1978].
- `waiter_register` grava waiter antes de ACK, atribui `authContext.role = waiter` e emite `waiter_login_ack`/`waiter_approved`; senha é removida nos snapshots públicos por `sanitizeWaiter`/`buildWaiterAuthAck` [server.ts:L1980-L2097].
- `waiter_login` carrega tenant, procura credencial no estado, troca papel para waiter e emite aprovação/status [server.ts:L2100-L2183].
- Em waiter mode, o provider não dispara `admin_connect`; espera aprovação e pede init por `request_init_data` [src/components/FirebaseProvider.tsx:L431-L440][src/components/FirebaseProvider.tsx:L597-L609].

**Reconexão e auth error**
- `connect` invalida socket/readiness anteriores e executa cadeia completa de token; token velho não é reutilizado [src/components/FirebaseProvider.tsx:L614-L634].
- `disconnect` mantém dados visíveis, mas bloqueia mutações até novo snapshot [src/components/FirebaseProvider.tsx:L636-L647].
- `auth_error` revoga readiness imediatamente, limita retries automáticos a dois e nunca replaya comando de pedido/pagamento [src/components/FirebaseProvider.tsx:L649-L685].
- `auth.ts` implementa proxy `/api/auth/refresh`, controla rotação de refresh token entre abas, rejeita sessão que mudou de usuário, token acima de 48.000 caracteres ou metadata de logo inline [src/lib/auth.ts:L77-L124][src/lib/auth.ts:L135-L205].
- O servidor redige valores sensíveis em erros de Auth e valida concessão upstream antes de responder; a fonte de autorização HTTP continua sendo `getUser` [server.ts:L4527-L4657].

**Regras e impactos**
- Nunca usar `tenant` de query, body ou payload como prova de identidade administrativa. O tenant admin é `user.id` retornado pelo Auth.
- Uma mudança em logo/metadata pode alterar tamanho do JWT e acionar proxy/limpeza de sessão; não remover as guardas de sessão limpa.
- Troca de tenant enquanto há comando em fila é rejeitada; `__commandTenantId` e geração de socket impedem redirecionamento de um await para outra conta [server.ts:L1366-L1407][server.ts:L1552-L1643].

**Testes/cenários**
- `scripts/test-provider-auth-recovery.cjs:L126-L272` cobre refresh, foreign init, timeout, token oversized, reconnect e waiter.
- `scripts/test-auth-proxy-scope.cjs`, `test-logo-auth-session.cjs`, `test-logo-removal-session.cjs` e `test-logo-sdk-session.cjs` cobrem escopo de refresh/metadata; não foram executados.
- Aceitação recomendada: atrasar o primeiro refresh, trocar tenant e reconectar; somente o token/tenant da conexão nova deve emitir `admin_connect`.

<a id="ficha-sync-03"></a>

#### SYNC-03 — Estado server-side, carga tenant e snapshot inicial

**Finalidade de negócio**
Manter em memória uma projeção por tenant para realtime de baixa latência, recarregável do banco sem misturar contas e sem restaurar exemplos por acidente.

**Arquivos e símbolos**
- `server.ts`: `TenantState`, `defaultTenantState`, `tenants`, `getState`, `loadFromSupabase`, `loadTenantData`, `loadTenantIfNeeded`, `startupReady`.
- `TenantState` guarda pedidos, mesas, comandas, garçons, menu, estoque, log, sabores/bordas/tamanhos de pizza, caixa/turno, configs fiscal/impressora/branding, sockets e `loaded` [server.ts:L191-L215].

**Carga Supabase**
`loadTenantData(tenantId)` primeiro aguarda writes do tenant e captura revisão. Executa selects paralelos filtrados por `tenant_id` para `waiters`, `orders`, `tables`, `comandas`, `config:app`, `menu`, `stock`, `pizza_flavors`, `pizza_crusts`, `config:pizzaria`, `config:stockLog` e `config:printerConfig` [server.ts:L751-L778]. Se revisão muda durante os selects, drena e recarrega em vez de aplicar snapshot stale [server.ts:L779-L784].

Mapeamentos observados:

**Carga PostgreSQL local**
Se `DATABASE_URL` existe, `loadFromSupabase` chama `pgLoad('default')`, atualiza somente a instância local/default e emite updates. Não há tenant autenticado adicional neste modo; `loadTenantIfNeeded` rejeita tenant diferente de `default` [server.ts:L619-L749][server.ts:L976-L993].

**Inicialização e reset**
- `startupReady` é iniciado somente depois de declarar `clientSessions`; carrega backend e, em seguida, chama `seedBebidasSubcategories('default')` [server.ts:L7911-L7917]. Esse seed automático é legado/limitado à instância `default`; não deve ser generalizado para tenant autenticado.
- O loader explicitamente não consulta flag/build/marcador para reset [server.ts:L786-L788]. O caminho de reset existe apenas como comando/API administrativo explícito (`reset_system`, `/api/seed`, `/api/fix-tables`), nunca como efeito de deploy.
- Falha de leitura deixa `st.loaded = false`, lança erro e não deve emitir snapshot vazio [server.ts:L969-L974].

**Extensões e impactos**
Alterar a ordem da carga impacta cache do provider, KDS, estoque, caixa, menu público, Parquinho e todos os consumidores de `init_data`. Alterar a regra de reparo pode liberar mesa errada; qualquer mudança deve manter `expectedCurrentOrder` e a barreira de writes.

**Testes/cenários**
`server-tests/test-table-reset.cjs:L160-L227` testa matriz de builds/env/marcadores, múltiplos reloads, preservação de pedidos/pagamentos/entregas, falha de leitura e reparo não destrutivo. `server-tests/test-server-race-flows.cjs:L195-L239` testa init somente após tenant/admin pronto. Não foram executados.

<a id="ficha-sync-04"></a>

#### SYNC-04 — Salas, atores, guards, ACK e isolamento de sessão

**Finalidade de negócio**
Garantir que uma conexão só veja/controle o tenant e o papel que o servidor confirmou, mesmo quando o cliente fornece tenant, muda de conta ou tem comandos pendentes.

**Roteamento de sala**
`switchSocketTenant` remove todas as salas `tenant:*`, define `socket.tenantId`, entra em `tenant:<id>` e incrementa `tenantGeneration`; não deixa sala anterior presa [src/server/socket-tenant.ts:L1-L29]. O query tenant inicial é armazenado como `pendingTenantId`, mas não entra automaticamente na sala [server.ts:L1355-L1364].

**Atores e helpers**
- `isAdminForTenant` exige `socket.isAdmin`, `authContext.ready`, papel `admin` e tenant igual [server.ts:L1560-L1564].
- `waiterForTenant` exige actor waiter, tenant igual e waiter ainda válido/aprovado no estado [server.ts:L1565-L1573].
- `isApprovedWaiterSocket` aceita admin pronto ou waiter aprovado.
- `onTenantCommand` extrai tenant do contexto do servidor, rejeita `payload.tenantId` divergente, exige actor, serializa por tenant, revalida geração e cria ACK único [server.ts:L1575-L1643].
- Apenas `new_order`, `add_item_to_order`, `pay_items`, `confirm_baixa` e `force_release_table` estão em `ackCommandEvents` [server.ts:L1575-L1599]. Os demais handlers podem não ter ACK estruturado; não adicionar UI que dependa de ACK sem alterar essa lista/contrato.
- `requireAdmin` rejeita socket não-admin com `error_message` e callback `{ok:false}` [server.ts:L1654-L1664].

**HTTP administrativo**
`authorizeAdminRequest` extrai Bearer preferencialmente, aceita body/query/params somente por compatibilidade, chama `getUser` em toda requisição e compara todos os tenants reivindicados ao `user.id`; sem Auth configurado falha 503 [src/server/admin-auth.ts:L62-L145]. `requireAdminHttp` adapta isso às rotas [server.ts:L4364-L4387].

`PRIVATE_ADMIN_API` cobre establishment profile, fiscal, backup, seed, seed-menu, agent-config, fix-tables, force-release-table e create-waiter; o cliente injeta Bearer apenas nessa allowlist same-origin [src/lib/admin-http.ts:L1-L24][src/lib/admin-http.ts:L62-L85].

**Risco/recuperação**
- Um socket autenticado não pode ser rebaixado silenciosamente para waiter nem cliente; `admin_connect`, `waiter_login` e `client_connect` rejeitam transições incompatíveis [server.ts:L1366-L1377][server.ts:L2113-L2119][server.ts:L4271-L4286].
- `client_connect` é público, mas muda a sala apenas após `switchSocketTenant`, carga e validação de geração; envia somente `update_orders` ao cliente de mesa [server.ts:L4271-L4286]. A autorização de leitura é um limite funcional a validar antes de ampliar payload.
- Em HTTP, `tenantId` informado no corpo/URL é apenas uma reivindicação comparada ao usuário Auth; nunca deve ser usado isoladamente.

**Testes/cenários**
`test-client-connection-guards.cjs:L85-L100` verifica remoção completa das salas antigas. `test-admin-http-auth.cjs:L30-L80` verifica token forjado, tenant de outro usuário, ausência de Auth e allowlist. Recomenda-se teste de comando queued + troca de tenant: comando deve terminar no tenant capturado ou ser rejeitado, nunca redirecionado.

<a id="ficha-sync-05"></a>

#### SYNC-05 — Persistência single-writer, debounce, barreiras e shutdown

**Finalidade de negócio**
Evitar que snapshots rápidos percam itens, que reload leia estado anterior a uma gravação pendente ou que duas atualizações do mesmo registro terminem fora de ordem.

**Fluxo real**
1. `clonePersistenceData` faz cópia JSON antes de enfileirar. `saveToSupabaseRaw` escolhe `pgSave` se `USE_POSTGRES`, ou upsert Supabase service-role por coleção [server.ts:L356-L360][server.ts:L400-L440].
2. `saveToSupabase` cria chave `${tenant}:${collection}:${docId}`, serializa writes do mesmo registro por `_tenantWriteTails`, observa rejeições para não gerar unhandled rejection e retorna o erro ao chamador [server.ts:L442-L461].
3. `enqueueWrite` agrupa writes rápidos por 80ms; substitui payload anterior pelo último snapshot e chama `saveToSupabase` em background [server.ts:L463-L485].
4. `waitForTenantWrites` drena timers/payloads do tenant, espera todas as caudas e é usado antes/depois de cargas e comandos [server.ts:L378-L397]. `_tenantWriteRevisions` detecta write que iniciou durante SELECT [server.ts:L361-L370][server.ts:L779-L784].
5. `withTenantCommand` serializa mutações críticas por tenant, drena writes antes/depois e atualiza projeção do Parquinho sem transformar falha de broadcast em falso erro de cobrança [server.ts:L488-L516].
6. `commitCriticalOrderState` marca chaves afetadas na barreira, chama `commitOrderState`, notifica `orderWrites` após sucesso e impede writer legado de ultrapassar commit atômico [server.ts:L518-L543].
7. No shutdown, timers são drenados, payloads restantes são salvos, caudas aguardadas e o processo tem no máximo oito segundos de espera [server.ts:L7919-L7948].

**Coleções e mapeamento**
`saveToSupabaseRaw` persiste `orders`, `tables`, `comandas`, `waiters` via RPC `upsert_waiter`, `menu`, `stock`, `config`, `pizzaFlavors` e `pizzaCrusts` com `tenant_id` e conflitos tenant-scoped [server.ts:L400-L440]. `src/db-pg.ts` mantém mapeamento equivalente, com JSON de itens/logs, stock history e config [src/db-pg.ts:L22-L81][src/db-pg.ts:L97-L193].

**Falhas e lacunas**
- Writes não críticos chamados com `.catch(() => {})` podem deixar memória adiantada em relação ao banco; a política é aceitável somente quando o próximo snapshot/reload detectar erro. Comandos críticos devem usar `commitCriticalOrderState`.
- O debounce é eficiente, mas aumenta a janela de perda em kill abrupto; shutdown drena apenas sinais tratados e tem timeout.
- `markTenantWrite` incrementa revisão, mas não é journal/event log. Não usar como confirmação de durabilidade.

**Testes/cenários**
`server-tests/test-persistence-races.cjs:L80-L140` testa cópia imutável, serialização por registro, dreno de debounce, erro observável e mesmo ID em tenants diferentes. `server-tests/test-order-command.cjs:L134-L188` verifica que commit crítico participa da barreira e não é ultrapassado por writer legado. Não foram executados.

<a id="ficha-sync-06"></a>

#### SYNC-06 — Commit atômico de pedido, mesa e comanda

**Finalidade de negócio**
Gravar pedido e vínculos de mesa/comanda como uma unidade, evitando pedido sem mesa, mesa liberada sobre vínculo novo, pagamento duplicado ou baixa parcial.

**Cliente/helper**
`src/lib/order-command.ts` fornece `orderToCommitRow`, `entityToCommitRow`, `normalizeTenant`, `commitOrderState`, `makeAck` e `OrderCommandError` [src/lib/order-command.ts:L1-L77][src/lib/order-command.ts:L242-L246]. Campos duráveis são `id`, `table_id`, `waiter_id`, `waiter_name`, `status`, `is_comanda`, `timestamp`, `items`, `payment_log`, `delivery_log`; entidades exigem ID inteiro e podem carregar `expected_current_order` [src/lib/order-command.ts:L41-L70].

**Supabase**
`commitOrderState` chama RPC `order_state_commit(p_tenant_id,p_order,p_tables,p_comandas)`, valida `data.ok === true` e tenant da resposta; mapeia RPC ausente para `ORDER_STATE_COMMIT_RPC_MISSING` 503, conflito para 409 e resposta inválida para 503 [src/lib/order-command.ts:L200-L240].

**PostgreSQL local**
`commitPostgres` abre `BEGIN`, bloqueia `tables`/`comandas` por `tenant_id,id FOR UPDATE`, compara vínculo esperado, insere/upserta pedido e entidades, faz `COMMIT`; qualquer erro faz `ROLLBACK` e libera client [src/lib/order-command.ts:L113-L198].

**RPC/migração**
`supabase/migrations/20261123_order_state_commit.sql` valida tenant, shape JSON, IDs e vínculo atual, faz `FOR UPDATE`, upsert em `orders`, `tables`, `comandas` com `ON CONFLICT (tenant_id,id)` e retorna `{ok,tenantId,orderId}` [supabase/migrations/20261123_order_state_commit.sql:L6-L140]. Execução é revogada de `PUBLIC`, `anon` e `authenticated`, concedida somente a `service_role` [supabase/migrations/20261123_order_state_commit.sql:L143-L148].

**Handlers e retorno**
- `new_order`: exige caixa aberto, recusa item reservado, resolve mesa/comanda ligada, gera ID diário no servidor, atualiza memória, persiste config do contador, faz commit crítico e emite `update_orders`, `update_tables`, `update_comandas`, `kitchen_new_order` [server.ts:L2438-L2585]. Há caminho de pedido existente que deduplica item por ID.
- `add_item_to_order`: localiza por orderId ou fallback mesa, rejeita finalizado/aguardando baixa, repara pointer da mesa, faz commit crítico, emite update/kitchen/print e reduz estoque [server.ts:L3084-L3197].
- `pay_items`: usa `requestId` para idempotência no `paymentLog`, rejeita finalizado antes do log, calcula parcial/itens/desconto, distingue caixa/admin de garçom e grava commit atômico; pagamento integral do garçom vira `aguardando_baixa`, admin pode finalizar e liberar [server.ts:L3302-L3459].
- `confirm_baixa`: aceita somente `aguardando_baixa`, finaliza pedido, libera todas as entidades apontando para ele, rebaixa estoque devolvido e invalida sessão de cliente [server.ts:L3822-L3876].
- `force_release_table` e API HTTP equivalente preservam pedido finalizado, exigem vínculo esperado e somente inferem mesa quando `tableId` explicitamente aponta para o orderId [server.ts:L3887-L3951][server.ts:L6905-L6963].
- `close_table` finaliza pedido antes de emitir mesas livres e persiste todas as entidades ligadas ao alvo [server.ts:L4008-L4087].

**Invariantes e impactos**
- Nunca reintroduzir save independente de pedido/mesa para uma mutação que altera ambos; usar `commitCriticalOrderState`.
- `paymentLog` é histórico append-only lógico; retry deve reconhecer `requestId`, não criar segundo pagamento.
- A baixa e o pagamento afetam estoque, sessão de cliente, relatórios/auditoria, impressão e fiscal; alterações aqui atravessam `tables-comandas-orders`, `cash-finance-reports`, `payment-integrations`, `printing-agent` e `fiscal-documents`.

**Testes/cenários**
`server-tests/test-order-command.cjs:L29-L132` cobre tenant explícito, rollback PG, conflito expected link, RPC ausente/resposta inválida. `scripts/test-order-command-client.cjs:L103-L202` cobre not-ready sem emissão, ACK falso, timeout sem retry, scope change, ID server-side, alreadyApplied e pagamento rejeitado sem efeitos downstream. `scripts/test-close-table-sync.cjs:L104-L180` cobre fechamento, linked entities e persistência após writes. Não executar como evidência de aprovação.

<a id="ficha-sync-07"></a>

#### SYNC-07 — Catálogo/menu, IDs tenant-scoped e snapshot atômico

**Finalidade de negócio**
Persistir o menu inteiro como snapshot de categorias, mantendo IDs locais iguais isolados entre tenants e evitando gravação parcial durante drag/import.

**Contratos**
- `tenantScopedCatalogId(tenantId, localId)` produz `<tenant>:<id>` e rejeita tenant/id vazio [src/lib/menuIsolation.ts:L38-L43].
- `resolveTenantCatalogRead` rejeita linha de tenant errado, erro de leitura e shape não-array; retorna `empty` somente para leitura bem-sucedida vazia [src/lib/menuIsolation.ts:L16-L35].
- `buildMenuSnapshotRows` exige array, tenant e identificador por nome/id; grava `position`, `type`, `visible`, `items`, `subcategories` [src/server/menu-persistence.ts:L11-L31].

**Persistência Supabase/PG**
- Supabase faz um único `db.from('menu').upsert(rows,{onConflict:'tenant_id,id'})`; erro é lançado [src/server/menu-persistence.ts:L33-L48].
- PG abre `BEGIN`, insere todas as categorias numa instrução bulk com `ON CONFLICT (tenant_id,id)`, faz commit ou rollback e sempre libera client [src/server/menu-persistence.ts:L50-L103].
- `registerMenuDragHandler` usa `pgSaveMenuSnapshot` ou `persistSupabaseMenuSnapshot` [server.ts:L1666-L1681].

**Entradas de UI/evento**
Admin pode `update_product`, `add_product`, `add_category`, `update_category`, `toggle_category_visibility`, `toggle_item_visibility`, `delete_category`, `add_subcategory`, `update_subcategory`, `delete_subcategory`, `delete_product`, `toggle_stock_tracking`, além de `bulk_import` [server.ts:L2587-L2852][server.ts:L2989-L3082]. Cada mutação altera estado, emite `update_menu` e chama persistência; item reservado do Parquinho é rejeitado.

`bulk_import` lê arquivo no Dashboard, apresenta confirmação e envia `bulk_import`; persiste sabores/bordas antes do broadcast em PG, substitui menu/config em memória, reconcilia produto gerenciado, apaga menu do tenant e grava snapshot; em erro restaura memória anterior de menu/config [server.ts:L2989-L3074][src/components/Dashboard.tsx:L8171-L8205]. A restauração financeira ocorre em writes diretos do cliente para `fin_*`, não no snapshot de orders/waiters.

**Regras e lacunas**
- Um catálogo vazio lido de tenant existente não autoriza seed de exemplo. A ação explícita de seed é separada (`/api/seed-menu`, `handleSeedMenu`) e destrutiva para o menu.
- A persistência de menu não faz delete de categorias ausentes em `persistSupabaseMenuSnapshot`; o caminho de importação faz delete explícito antes do bulk save. Uma alteração que espera “snapshot completo com remoção” precisa decidir qual caminho está sendo chamado.
- Renomear categoria muda ID derivado por nome; revisar histórico de itens e estoque antes de alterar a convenção.

**Testes**
`server-tests/test-catalog-atomicity.cjs:L24-L127` verifica único bulk upsert Supabase, transação/rollback PG, preservação de subcategorias e IDs de borda. `scripts/test-menu-isolation.ts:L41-L79` verifica tenant vazio sem seed, IDs iguais separados e erro de leitura fail-closed. Não executar.

<a id="ficha-sync-08"></a>

#### SYNC-08 — Adaptadores Supabase/PostgreSQL e modelo de persistência

**Seleção de backend**
- `server.ts` define `USE_POSTGRES = !!process.env.DATABASE_URL`; se verdadeiro chama `initPg`, se falso cria Supabase com `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` e agenda backup [server.ts:L147-L175]. São modos mutuamente exclusivos no código.
- `src/lib/supabaseAdmin.ts` exige `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY`, usa `persistSession:false` e transporte `ws`; a chave de service role bypassa RLS e nunca deve ser importada no browser [src/lib/supabaseAdmin.ts:L1-L18].
- `src/lib/supabase.ts` cria cliente browser com `VITE_SUPABASE_URL`/`VITE_SUPABASE_ANON_KEY`; comentário explicita respeito a RLS [src/lib/supabase.ts:L1-L12].

**PostgreSQL local**
`src/db-pg.ts` usa `Pool`, `tenant()` com fallback `default`, `writeTails` por tenant/coleção/registro, mapeia orders/tables/stock/menu/config/pizza e carrega tudo por tenant [src/db-pg.ts:L13-L20][src/db-pg.ts:L201-L265]. `pgLoad` retorna pedidos, mesas, comandas, garçons, menu, estoque, configs `app`/`pizzaria`, sabores e bordas. `pgDeleteMenu`, `pgDeleteLike`, `pgDeleteOrdersByWaiterLike` são operações administrativas/destrutivas e não devem entrar em carga normal [src/db-pg.ts:L287-L301].

**Modelo lógico observado**
- `orders`: ID textual, mesa/garçom, status, timestamp, JSON de itens/logs.
- `tables`/`comandas`: ID inteiro, status, `current_order`, `linked_to`.
- `waiters`: identidade e atributos salvos; a forma canônica depende das migrações de colunas.
- `menu`: uma linha por categoria, arrays JSON de itens/subcategorias.
- `stock`: uma linha por item monitorado, quantidade, mínimo, unidade e history JSON.
- `pizza_flavors`/`pizza_crusts`: catálogo auxiliar.
- `config`: documento por tenant e sufixos `app`, `pizzaria`, `stockLog`, `printerConfig`, `fiscal`.
- `cash_register_reports`, `audit_log`, `fiscal_notes`, `clientes`, `payment_*` e tabelas financeiras são persistências auxiliares usadas pelo server/áreas vizinhas; não aparecem todas no schema base, dependem de outras migrações/configuração.

**Efeitos de alteração**
Alterar um mapper em `db-pg.ts` sem mudar `server.ts` cria divergência entre os dois backends. Alterar `onConflict` ou ID exige migração compatível antes do deploy. O fallback `default` é somente compatibilidade local; não deve ser adotado para autorizar tenant ausente.

<a id="ficha-sync-09"></a>

#### SYNC-09 — Topologia realtime e contratos HTTP

**9.1 Eventos Socket.IO de handshake/controle**
Eventos recebidos pelo servidor: `request_app_version`, `admin_connect`, `printer_agent_register`, `claim_printer_agent`, `disconnect`, `printer_agent_result`, `scan_printers_result`, `register_print_socket`, `request_init_data`, `waiter_identify_tenant`, `waiter_register`, `waiter_login`, `client_connect`, `call_waiter`, `alert:item_exceeded`, `alert:table_idle`, `alert:ack` [server.ts:L1353-L1549][server.ts:L1768-L2183][server.ts:L4271-L4325].

Eventos enviados ou retransmitidos do domínio:

**9.2 Eventos de mutação**
Comandos críticos são `new_order`, `add_item_to_order`, `pay_items`, `confirm_baixa`, `force_release_table`; outros comandos tenant-scoped incluem `toggle_cash_register`, `force_close_cash_register`, `set_order_guests`, `set_item_guest`, `remove_item`, `link_tables`, `transfer_table`, `transfer_items`, `apply_discount`, `reopen_order`, `update_order_status`, `force_release_all_tables`, `request_bill`, `close_table`, além de `bulk_import` e catálogo/estoque/pizza admin. Não inventar ACK para eventos que não estão em `ackCommandEvents`.

**9.3 HTTP público/cliente**
- `GET /api/health` e `GET /api/version`: públicos, sem dados de tenant [server.ts:L4388-L4390][server.ts:L4714-L4717].
- `GET /api/order-by-table/:tenantId/:tableId`: lê estado em memória e retorna pedido aberto não-comanda; não há guard admin observado [server.ts:L4719-L4727].
- `GET /api/cliente-session/:tenantId/:mesaId` e `/validate`: token em memória por tenant/mesa/comanda; validação atualiza `lastActivity` [server.ts:L4729-L4746].
- `GET /api/tenant-info/:tenantId`: nome/logo projetados; usa Auth/profile e config tenant-scoped [server.ts:L4748-L4763].
- `GET /api/menu/:tenantId`: publica somente categorias/itens/subcategorias visíveis, usa memória ou fallback Supabase filtrado pelo tenant [server.ts:L4765-L4810].
- `POST /api/kds/scan`: usa token KDS encontrado em estados carregados, serializa por tenant e persiste pedido; domínio KDS vizinho, mas o write usa a mesma fila [server.ts:L4392-L4453].

**9.4 HTTP de Auth e privado**
- `/api/auth/refresh`, `/api/auth/signup`, `/api/auth/signin` são proxies same-origin para Auth; usam nomes de configuração `SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` e retornam sessão limpa quando necessário [server.ts:L4527-L4712].
- Rotas de backup, fiscal, seed, agente, release/fix e criação de garçom passam por `requireAdminHttp`; teste de allowlist confirma isso [server-tests/test-admin-http-auth.cjs:L60-L80].
- Rotas `/api/fiscal/*` persistem `config:<fiscal>`, `orders`, `fiscal_notes`, clientes e eventos; ficam fora da análise funcional fiscal, mas qualquer mudança no modelo de `orders/config/tenant_id` impacta esses fluxos [server.ts:L4831-L4910][server.ts:L4934-L5211][server.ts:L6563-L6707]. Não habilitar envio de e-mail fiscal adiado por inferência deste mapa.

<a id="ficha-sync-10"></a>

#### SYNC-10 — Backup, cache local e importação/restauração

**Backup Supabase Storage**
`src/lib/backup.ts` implementa `executarBackup` para as tabelas `orders`, `fiscal_notes`, `config`, `tables`, `comandas`; pagina em blocos de 1000, monta JSON, envia ao bucket privado `backups`, retém sete dias e retorna contagens/erros [src/lib/backup.ts:L1-L16][src/lib/backup.ts:L18-L85]. `agendarBackupDiario` agenda o primeiro backup cinco minutos após startup e depois a cada 24h [src/lib/backup.ts:L107-L135]. O server chama o agendamento somente no modo Supabase [server.ts:L159-L175].

Rotas admin:
- `GET /api/backup/list`: lista até 30 arquivos.
- `GET /api/backup/download/:nome`: cria URL assinada válida por 300s.
- `POST /api/backup/now`: executa backup imediato.

**Cache/backup local PostgreSQL**
Em `DATABASE_URL`, `saveLocalBackup` grava em `data/local-state.json` após 800ms contendo orders, tables, comandas, waiters, menu, stock, stockLog, caixa e config; `loadLocalBackup` mescla o arquivo na memória no startup [server.ts:L1185-L1240]. É fallback local de continuidade, não substituto do banco: restaura somente se arquivo existir, ignora listas vazias e não tem restauração de todas as tabelas auxiliares.

**Exportação/importação UI**
O Dashboard exporta JSON com menu, sabores, bordas, stock/log, config, orders, waiters e dados financeiros; o diálogo de importação aceita menu/stock/config/sabores/bordas e regrava finanças via cliente Supabase [src/components/Dashboard.tsx:L8163-L8223]. `bulk_import` não regrava orders nem waiters e não é restauração completa de histórico. O texto de UI diz “substitui” menu/insumos/config/finanças; isso é uma operação explícita e diferente do deploy.

**Lacuna de restauração**
Não existe endpoint server-side que leia um arquivo do bucket e restaure automaticamente todas as tabelas críticas. Download é exportação; importação UI é parcial. Planejamento de recuperação deve definir procedimento externo e preservar pedidos/pagamentos/históricos, sem reutilizar `/api/seed` ou `/api/fix-tables` como restauração.

**Cenários**
- Confirmar que um backup com erro parcial retorna `erros` sem anunciar sucesso completo.
- Testar retenção sem apagar backup recente.
- Confirmar que download exige owner autenticado e não coloca Bearer em URL; contrato do cliente está em [src/lib/admin-http.ts:L62-L105].
- Não chamar `executarBackup`, Storage, banco ou rotas live nesta análise.

<a id="ficha-sync-11"></a>

#### SYNC-11 — Schema, tenant keys, RLS e migrações

**Schema base e conflito operacional**
`supabase/schema.sql` cria tabelas equivalentes às coleções antigas (`waiters`, `tables`, `comandas`, `orders`, `menu`, `stock`, `pizza_flavors`, `pizza_crusts`, `config`), habilita publicação Realtime das principais e desabilita RLS [supabase/schema.sql:L9-L127][supabase/schema.sql:L155-L167]. `schema_multitenant.sql` adiciona `tenants`, `tenant_id` com FK/cascade, índices e unique `(id,tenant_id)` em config, mas deixa backfill manual comentado [supabase/schema_multitenant.sql:L3-L42].

Portanto, `schema.sql` e `schema_multitenant.sql` não são por si evidência de schema aplicado. O runtime assume colunas/constraints adicionais; verificar migrações antes de liberar uma versão.

**Sequência de migrações relevantes**
1. `20261029_add_tenant_id.sql`: adiciona `tenant_id NOT NULL DEFAULT 'default'` às tabelas runtime e índices [L1-L24]. O default preserva linhas antigas, mas não resolve procedência de dados multi-tenant; a migração seguinte exige revisão explícita.
2. `20261116_tenant_scoped_primary_keys.sql`: em uma transação com lock de 5s, valida tabelas normais, colunas, not-null, ausência de NULL/duplicatas, FKs e índices únicos globais; troca PK de `id` para `(tenant_id,id)`, não apaga linhas e verifica contagem antes/depois [L8-L231]. Faz `NOTIFY pgrst` após commit e é idempotente [L236-L255].
3. `20261123_menu_catalog_tenant_keys.sql`: aplica a mesma proteção a `menu`, `config`, `stock`, `pizza_flavors`, `pizza_crusts`; recusa tenant nulo, pares duplicados, PK customizada e unique adicional global [L1-L96].
4. `20261123_order_state_commit.sql`: cria RPC SECURITY DEFINER, limita `search_path`, bloqueia entidades, valida vínculos e concede execução somente a `service_role` [L6-L148].
5. Migrações de waiter adicionam `name`, `phone`, `birth_date`, `cpf`, `password`, `status`, `uid`, `tenant_id` [supabase/migrations/20261117_waiters_add_name_column.sql:L1-L2][supabase/migrations/20261117_waiters_add_phone_birthdate.sql:L1-L3][supabase/migrations/20261117_waiters_add_missing_columns.sql:L1-L9]. `20261117_waiters_upsert_fn.sql` cria RPC SECURITY DEFINER, mas seu `ON CONFLICT (id)` precisa ser compatível com a PK aplicada no banco [L1-L30].
6. `20261201_enable_rls_all_tables.sql` habilita RLS em tabelas críticas e cria policy `service_only` para `service_role` [L1-L50]. Isso é diferente do RLS desabilitado no schema base; a ordem aplicada é determinante.
7. `20261130_payment_integrations.sql` cria `payment_integrations`/`payment_attempts` com idempotency key e RLS inicialmente desabilitado [L1-L69]; `20261201_payment_tables_enable_rls.sql` depois habilita policies service-only [L1-L15]. Isso não prova provider de pagamento ativo.

**RLS e isolamento**
A aplicação web usa anon client em `src/lib/supabase.ts`, mas o server usa service role; as policies atuais não filtram por `tenant_id` para service role, portanto o isolamento efetivo do backend depende de guards/queries/IDs/rooms. Não chamar isso automaticamente de vulnerabilidade: é a arquitetura observada e depende de `SUPABASE_SERVICE_ROLE_KEY` ficar somente no servidor. Qualquer futura leitura direta do browser precisa de policies tenant-aware, não apenas `tenant_id` no payload.

**Regras para migração segura**
- Aplicar backup/exportação antes de DDL; nunca usar scripts `test-*` no banco real.
- Confirmar `tenant_id` não nulo, pares únicos e FKs antes de trocar PK.
- Não remover dados, não copiar catálogo da conta modelo e não inferir tenant ausente.
- Após DDL, conferir PostgREST schema cache/RPC antes de liberar comandos.
- Não alterar RLS de forma a bloquear o `service_role` usado pelo server sem migrar o runtime.
- Estado live das migrações não foi verificado.

**Testes**
`test-tenant-scoped-primary-keys.mjs` e `.sql` exercitam rollback, preservação, coexistência de IDs iguais e idempotência em Postgres-WASM [scripts/test-tenant-scoped-primary-keys.mjs:L41-L116]. Não usar os valores sintéticos do teste como dados de produção.

<a id="ficha-sync-12"></a>

#### SYNC-12 — Firestore e auxiliares legados

**O que existe**
`src/lib/firebase.ts` inicializa Firestore a partir de `__FIREBASE_CONFIG__` injetado pelo Vite e testa conexão somente fora de produção [src/lib/firebase.ts:L1-L29]. `src/lib/firebaseService.ts` fornece `syncCollection` via `onSnapshot`, `updateDocument`, `createDocument`, `saveOrder`, `updateTableStatus` e `toggleCashRegister` usando coleções globais sem `tenant_id` [src/lib/firebaseService.ts:L20-L94].

**Classificação**
- **Legado/inativo para o server atual (inferência forte):** `FirebaseProvider` não importa `firebaseService`; importa `socket`, Auth e `firebaseSync` [src/components/FirebaseProvider.tsx:L1-L15]. `server.ts` cria Supabase/PostgreSQL, não Firestore.
- **Não remover sem busca de consumidores:** helper pode ainda ser usado por módulos fora das entradas do escopo ou por builds históricos; confirmar referências antes de deletar.
- **Risco de dupla fonte:** reativar `syncCollection` junto com Socket.IO sem escopo tenant poderia reintroduzir mistura ou sobrescrever snapshot atual. Qualquer migração deve fazer leitura somente após definir tenant e abandonar listeners concorrentes.

**Firestore rules**
`firestore.rules`, `DRAFT_firestore.rules`, `firebase-blueprint.json` e `firebase-applet-config.dev.example.json` são artefatos auxiliares/documentais; não são a prova do caminho runtime atual nem da configuração live. Não usar seus READMEs/blueprints para contradizer o código atual.

### 17.12 PWA — PWA, mobile nativo e atualização do aplicativo

<a id="ficha-pwa-01"></a>

#### PWA-01 — Build Vite, Workbox e entrega de assets

**Finalidade de negócio.** Produzir uma versão única do servidor e do frontend, com service worker capaz de servir a SPA e os três manifests, mantendo a atualização sob controle do operador. O build é a base tanto do deploy Node/Docker quanto do `cap:sync` [package.json:L6-L15].

**Atores/permissões.** Processo de build/deploy; não há permissão de usuário para gerar o build em runtime. A execução habitual do deploy é externa ao snapshot; não foi presumida configuração live.

**Entrada, arquivos e símbolos.** `npm run build` executa `build:server` e depois `vite build` [package.json:L6-L10]. `scripts/build-server.mjs` chama `prepareBuildInfo()`, empacota `server.ts` para `server.js` e injeta `__BUILD_ID__`, `__BUILD_VERSION__` e `__BUILD_TS__` [scripts/build-server.mjs:L1-L36]. `scripts/build-info.mjs` persiste `.build-info.json`, usa `randomUUID()` para cada novo metadata e valida UUID, versão e timestamp [scripts/build-info.mjs:L82-L118]. `vite.config.ts` lê esse metadata e define os mesmos três valores no bundle frontend [vite.config.ts:L9-L15; vite.config.ts:L40-L47].

**Fluxo build → serviço → volta.** O processo gera metadata; empacota o servidor; o Vite aplica `VitePWA`; o resultado esperado é `dist/sw.js`, Workbox e assets. Em produção, `server.ts` entrega `dist`, não faz cache de `index.html`, `sw.js` ou `workbox-*`, e permite cache imutável para assets com hash [server.ts:L7890-L7908]. O servidor também monta um objeto `appVersion` com `buildId`, `version` e `builtAt`, publicado pelo Socket.IO em PWA-08 [server.ts:L1339-L1353]. O snapshot não contém `.build-info.json`, `server.js` nem `dist`; portanto essa cadeia está documentada pelo código, não verificada como artefato gerado.

**Dados/estado.** Não há tabela PWA. Os dados são `.build-info.json` durante o build, constantes compiladas e caches do service worker no navegador. O build ID é opaco e comparado por igualdade exata, não por ordem semântica [src/lib/appUpdate.ts:L7-L11].

**Falhas/recuperação.** Falha de leitura/JSON/validação de `.build-info.json` interrompe o build, salvo ausência simples, quando o script cria metadata novo [scripts/build-info.mjs:L99-L118]. Falhas de rede/cache não foram simuladas; o fluxo de UI e SW está coberto somente pelos harnesses de PWA-13.

**Extensão segura.** Qualquer mudança em `registerType`, `skipWaiting`, `navigateFallback`, padrões de precache ou headers de cache deve ser tratada como mudança de ciclo de atualização de todos os terminais. Validar uma única publicação de server/frontend gerada do mesmo `.build-info.json`; não alterar o reset de deploy e não remover o no-cache de `sw.js`/`index.html` sem teste de atualização real.

**Testes/aceite.** `scripts/test-app-update.cjs` faz asserções de fonte para `prompt`, `injectRegister:null`, `skipWaiting:false` e `clientsClaim:true` [scripts/test-app-update.cjs:L256-L271]. Aceite recomendado: um build completo produz server/frontend com o mesmo `buildId`, `sw.js` chega sem cache, `/api` e `/socket.io` não passam pelo fallback e uma navegação direta às rotas PWA retorna a SPA sem substituir o service worker automaticamente.

<a id="ficha-pwa-02"></a>

#### PWA-02 — Hook PWA e seleção dinâmica de manifest

**Finalidade de negócio.** Transformar a mesma SPA em três experiências instaláveis, escolhendo nome, orientação, tema e `start_url` conforme o terminal ativo.

**Atores/permissões.** Usuário do Dashboard, KDS ou Garçom em navegador compatível. Não há autorização de negócio para exibir o prompt; a disponibilidade vem do browser e da montagem do componente.

**Entrada UI/rota e arquivos.** `usePWA(app)` recebe `'dashboard'`, `'kds'`, `'waiter'` ou `null` [src/hooks/usePWA.ts:L3-L10]. O hook é usado por `Dashboard`, `KitchenDisplay` e `WaiterTerminal` [src/components/Dashboard.tsx:L1395-L1402; src/components/KitchenDisplay.tsx:L306-L314; src/components/WaiterTerminal.tsx:L34-L40].

**Fluxo clique → browser → retorno.** Ao montar, o hook verifica `display-mode: fullscreen` ou `standalone`; se `app` existir, cria/reutiliza `link[rel="manifest"]`, aponta para o manifest correspondente e ajusta `#theme-color-meta` (`#0f172a` no KDS, `#141414` nos demais) [src/hooks/usePWA.ts:L14-L34]. Um listener captura `beforeinstallprompt`, chama `preventDefault()` e guarda o evento. O botão terminal chama `install()`, que executa `prompt()`, aguarda `userChoice` e limpa o prompt apenas em `accepted` [src/hooks/usePWA.ts:L36-L54]. `appinstalled` marca `isInstalled` e limpa o prompt.

**Dados/estado e invariantes.** Estado é somente React (`installPrompt`, `isInstalled`); não existe persistência de instalação no banco. `canInstall` é falso se não houver prompt ou se já estiver instalado [src/hooks/usePWA.ts:L10-L16; src/hooks/usePWA.ts:L47-L54]. O manifest é mutável por rota e há somente um link no `head`.

**Falhas/recuperação.** O hook não captura exceção de `prompt()`/`userChoice`; um browser que rejeite o prompt pode gerar rejeição não tratada no clique. O `appinstalled` é registrado com função anônima e a limpeza remove somente o listener de `beforeinstallprompt` [src/hooks/usePWA.ts:L36-L45]. Não há botão alternativo ou instruções manuais para browser que não emita `beforeinstallprompt`. Como o hook só monta quando o terminal chega à UI, o evento pode ser perdido se o navegador o emitir antes da montagem; isto é uma lacuna observável, não verificada em execução.

**Extensão segura.** Ao adicionar um quarto modo, atualizar o tipo `PWAApp`, a seleção de href/tema, o manifest público, a tela que oferece o botão e os critérios de rota. Não inserir manifest estático no `index.html` sem decidir o efeito sobre a seleção dinâmica.

**Testes/aceite.** Não foram encontrados testes específicos de `usePWA`, `beforeinstallprompt`, manifest ou `appinstalled`. Aceite recomendado por browser: cada rota deve expor o manifest correto no DOM, refletir orientação/`start_url`, mostrar o botão apenas quando o browser oferecer prompt e deixar a tela intacta em `dismissed`/erro.

<a id="ficha-pwa-03"></a>

#### PWA-03 — PWA Dashboard

**Finalidade de negócio.** Oferecer ao administrador instalação do Dashboard na tela inicial, com orientação horizontal e retorno direto a `/app/dashboard`.

**Atores/permissões.** Dono/admin já autenticado e desbloqueado pela rota `/app/*`; o código do botão não faz chamada de autorização própria. A rota é protegida pelo fluxo de autenticação/lock do `App` [src/App.tsx:L650-L672].

**Entrada UI/rota.** `Dashboard` executa `usePWA('dashboard')`; no cabeçalho, se `canInstall && !isInstalled`, mostra “Instalar app” e chama `install` [src/components/Dashboard.tsx:L1401-L1402; src/components/Dashboard.tsx:L4258-L4266]. O manifest aponta para `/app/dashboard` [public/manifest-dashboard.webmanifest:L5-L10].

**Fluxo.** Clique → `usePWA.install()` → prompt nativo do navegador → escolha do usuário → `appinstalled` altera estado; não há API, Socket.IO ou banco no caminho. O `UpdateBanner` continua montado em paralelo e pode consultar a versão enquanto a instalação está sendo oferecida [src/App.tsx:L631-L634].

**Dados/invariantes.** O estado de instalação é local do browser; a identidade admin/tenant é mantida pelo fluxo da rota e pelo `FirebaseProvider`, não pelo manifest. Não há persistência de cadastro, pedido ou histórico neste módulo.

**Falhas/recuperação.** Sem `beforeinstallprompt`, o botão não aparece; sem `isInstalled`, o estado visual é controlado apenas por media query e `appinstalled`. Não há fallback de instrução nem teste de navegador no snapshot.

<a id="ficha-pwa-04"></a>

#### PWA-04 — PWA KDS

**Finalidade de negócio.** Instalar o terminal de cozinha em fullscreen/horizontal e retornar direto à tela KDS.

**Atores/permissões.** Operador/cozinha na rota `/kitchen`; ações KDS dependem de socket, `kdsEnabled` e `canMutate`, mas a instalação em si não altera pedidos [src/App.tsx:L304-L305; src/components/KitchenDisplay.tsx:L307-L314].

**Entrada UI.** `KitchenDisplay` chama `usePWA('kds')`; o header exibe “Instalar” quando `canInstall` [src/components/KitchenDisplay.tsx:L436-L450]. O manifest usa `/kitchen`, `fullscreen` e `landscape-primary` [public/manifest-kds.webmanifest:L5-L10].

**Fluxo.** Clique → `install()` → prompt do browser → estado local de instalação. A tela continua ouvindo `connect`, `disconnect`, `online` e `offline` para indicar conectividade [src/components/KitchenDisplay.tsx:L316-L336]; isso é vizinho funcional, não parte do prompt PWA.

**Dados/estado.** Não há tabela PWA. O KDS constrói a fila de itens a partir de `orders`/`menu` em memória e usa ações de cozinha Socket.IO; o service worker não deve interceptar `/socket.io` por causa da denylist do Vite [vite.config.ts:L24-L30].

**Falhas/recuperação.** Sem prompt, não instala. O update fora do Dashboard é silencioso pelo PWA-06 e pode recarregar o KDS durante uma operação; o código atual não faz limpeza prévia de pedidos nessa rota. O scanner separado `/kds-scan` não usa `usePWA('kds')` e é PWA-12.

<a id="ficha-pwa-05"></a>

#### PWA-05 — PWA Garçom, start URL e tenant persistido

**Finalidade de negócio.** Permitir que o terminal do garçom seja instalado em portrait/fullscreen e reabra em `/waiter` mantendo o estabelecimento selecionado, inclusive no APK sem query inicial.

**Atores/permissões.** Garçom aprovado; o navegador pode ser anônimo antes do login, mas comandos de pedido dependem de socket autenticado e sessão aprovada. A rota executa transição de papel quando uma sessão admin navega para `/waiter` [src/App.tsx:L318-L368].

**Entrada UI/rota.** `WaiterTerminal` usa `usePWA('waiter')` e mostra “Instalar app” no header [src/components/WaiterTerminal.tsx:L34-L40; src/components/WaiterTerminal.tsx:L1206-L1217]. O manifest aponta `/waiter` e portrait/fullscreen [public/manifest-waiter.webmanifest:L5-L10].

**Fluxo tenant/login.**

1. `/waiter` lê `?tenant` e configura `WaiterRoute`; se a conexão atual é admin, desconecta/reconecta para não reutilizar papel administrativo [src/App.tsx:L318-L354].
2. `WaiterRouteInner` escolhe `tenantIdProp`, depois `localStorage['waiter_tenant_id']`; em plataforma nativa sem nenhum dos dois, monta `NativeQRScanner` [src/App.tsx:L371-L390].
3. Quando há tenant, o efeito persiste novamente `waiter_tenant_id`; se há `waiter_credentials`, lê nome/senha, emite `waiter_identify_tenant` e `waiter_login` com callback [src/App.tsx:L405-L455].
4. O servidor não trata a dica de tenant como autorização: `waiter_identify_tenant` bloqueia troca durante comando, impede retarget de sessão admin, carrega o tenant e define `pendingTenantId`; o login aprovado troca a sala, envia `init_data` com dados do tenant e status atual [server.ts:L1945-L1977; server.ts:L2100-L2177].
5. Só depois de `isApproved` o `WaiterTerminal` recebe dados e `canSubmitOrder`; o componente usa a chave persistida como fallback para o tenant [src/App.tsx:L520-L548; src/components/WaiterTerminal.tsx:L34-L40].

**Dados/estado.** `waiter_tenant_id` e `waiter_credentials` são armazenamento local do dispositivo; o conteúdo das credenciais não é reproduzido aqui. `init_data` entrega `orders`, `tables`, `comandas`, `menu`, configurações e `currentWaiter`; não há tabela PWA nova. A instalação só usa o browser.

**Invariantes/proteção tenant.** QR não é autenticação; o ID deve ser validado no login. O servidor vincula `authContext` a `role: waiter`, `tenantId` e `waiterId`, verifica aprovação antes de comandos e impede sessão admin de ser rebaixada no mesmo socket [server.ts:L1560-L1580; server.ts:L2100-L2163]. O socket singleton lê o tenant da query apenas uma vez e reconecta automaticamente; a transição explícita e `waiter_identify_tenant` cobrem o start URL sem query [src/lib/socket.ts:L5-L13; src/App.tsx:L405-L455].

**Falhas/recuperação.** Sem socket, a rota mostra “Conectando ao terminal”; sem credenciais ou após timeout de 8s, cai no onboarding; login rejeitado exibe erro e não habilita aprovação [src/App.tsx:L356-L369; src/App.tsx:L415-L455]. Se o tenant persistido estiver errado, o servidor deve rejeitar/retornar dados apenas do tenant carregado; alterar o mecanismo de persistência exige limpar valores de outros tenants.

<a id="ficha-pwa-06"></a>

#### PWA-06 — Atualização manual, “Mais tarde” e aviso global

**Finalidade de negócio.** Informar que há um build remoto diferente sem interromper automaticamente a operação; no Dashboard o admin escolhe “Mais tarde” ou “Atualizar agora”.

**Atores/permissões.** `UpdateBanner` é montado globalmente, mas só desenha o aviso quando `location.pathname` começa com `/app/dashboard`; fora do Dashboard, o código atual faz reload silencioso ao detectar atualização [src/components/UpdateBanner.tsx:L8-L29; src/components/UpdateBanner.tsx:L60-L74]. A limpeza pré-update exige admin no servidor, mas o componente não verifica papel antes de emitir; o ACK/timeout define a continuidade.

**Entradas, eventos e estado.** O componente usa `useLocation`, `useRegisterSW`, `socket`, `LATEST_PR`, `isDifferentBuild` e `updateAppManually` [src/components/UpdateBanner.tsx:L1-L7]. Estado: `remoteBuildId`, `dismissed`, `externalUpdate`, `updating`, `error`, `showConfirm`, `cleaning`, registro do SW. A chave de dismiss é `pdv_update_dismissed:${__BUILD_ID__}` em `sessionStorage` [src/components/UpdateBanner.tsx:L11-L20].

**Fluxo de verificação.** Ao montar, ao conectar, ao ganhar foco e no `check()` inicial, emite `request_app_version` e, se online, chama `registration.current.update()` sem bloquear a tela [src/components/UpdateBanner.tsx:L31-L58]. `app_version` diferente vira `remoteBuildId`; `server_version` numérico maior que `LATEST_PR` gera `legacy:<n>` para compatibilidade [src/components/UpdateBanner.tsx:L31-L45]. O SW também pode sinalizar `needRefresh` ou `onNeedReload`; outra aba não recarrega esta aba, apenas seta `externalUpdate` [src/components/UpdateBanner.tsx:L21-L29].

**Fluxo “Mais tarde”.** Se houver `updateKey` e o Dashboard estiver ativo, renderiza o banner. “Mais tarde” grava `updateKey` no `sessionStorage` e esconde o banner sem reload; um novo build remoto tem chave diferente [src/components/UpdateBanner.tsx:L60-L75; src/components/UpdateBanner.tsx:L160-L175]. Não há countdown/intervalo na UI atual; a documentação de testes também registra que reload automático por contagem e listener global de `controllerchange` foram removidos [scripts/README-update-tests.md:L1-L3].

**Fluxo “Atualizar agora” e efeito destrutivo.** O clique abre confirmação. O texto informa que pedidos abertos serão cancelados e mesas liberadas [src/components/UpdateBanner.tsx:L92-L155]. Ao confirmar, o componente emite `force_release_all_tables` com payload `{}` e aguarda ACK por no máximo 5s; se não houver ACK, continua o update mesmo assim [src/components/UpdateBanner.tsx:L96-L111]. O servidor, sob `requireAdmin`, resolve `_tid()`, carrega o estado do tenant, marca todo pedido cujo status não seja `finalizada`/`paid` como `finalizada` com `forceReleased:true`, libera mesas e comandas, agenda `saveToSupabase` para `orders`, `tables` e `comandas`, emite `update_orders`, `update_tables`, `update_comandas`, grava auditoria e retorna `{ok:true, freed, cancelled}` [server.ts:L3953-L4005]. As gravações Supabase são disparadas com `.catch(() => {})`, não aguardadas antes do ACK.

**Fluxo de atualização do banner.** Depois da confirmação, `doUpdate()` chama `updateAppManually(registration, navigator.serviceWorker, window.location.reload)`. No Dashboard, erro mantém a tela e mostra mensagem; fora do Dashboard, o `catch` atual faz `window.location.reload()` mesmo se o helper rejeitar [src/components/UpdateBanner.tsx:L62-L89].

**Falhas/recuperação.** Sem socket, a versão pode não chegar; `check()` ignora erro de `registration.update()`. Sem ACK, a limpeza continua após 5s. Se o helper rejeitar no Dashboard, não recarrega; se rejeitar fora do Dashboard, recarrega pela política silenciosa. `sessionStorage` não é persistência entre perfis/dispositivos. O banner não oferece rollback nem restauração de pedido cancelado.

**Extensão segura.** Separar “detectar build” de “preparar operação” e fazer update não destrutivo. Se a operação realmente exigir estado limpo, implementar confirmação de encerramento por ordem, ACK durável, idempotência e relatório de falhas; não usar `force_release_all_tables` como housekeeping automático. Preservar `app_version`, `request_app_version`, `onNeedReload` sem reload automático em outra aba.

<a id="ficha-pwa-07"></a>

#### PWA-07 — Helper de instalação/ativação do service worker

**Finalidade de negócio.** Centralizar a ativação manual e só recarregar depois de atualizar/ativar o worker capturado, evitando reload por evento global ou por outra aba.

**Arquivos e símbolos.** `src/lib/appUpdate.ts`: `isDifferentBuild`, `waitForInstallation`, `activateWaitingWorker`, `updateAppManually` [src/lib/appUpdate.ts:L1-L84]. O helper é chamado somente pelo botão/fluxo explícito do `UpdateBanner`, apesar do fluxo silencioso fora do Dashboard [src/components/UpdateBanner.tsx:L62-L89].

**Fluxo detalhado.** `updateAppManually` chama `registration.update()`. Se houver `registration.installing`, aguarda `installed`/`activated`; `redundant` rejeita e um timer de 8s rejeita com mensagem de download pendente [src/lib/appUpdate.ts:L13-L28]. Depois captura uma vez `registration.waiting` para evitar corrida com outra aba; `activateWaitingWorker` observa `statechange` e `controllerchange`, envia `{type:'SKIP_WAITING'}` ao worker capturado e considera `activated` sucesso [src/lib/appUpdate.ts:L30-L66]. Ao terminar, chama o callback de reload; erros não chamam esse callback, exceto a política externa de PWA-06.

**Dados/invariantes.** Não há banco. O worker waiting precisa ser o worker alvo; `controllerchange` sozinho não é prova suficiente; worker já `activated` não deve receber novo `postMessage`. Listener de estado/controle é removido ao resolver/rejeitar.

**Falhas e lacuna observável.** `postMessage` que lança ou worker `redundant` rejeitam. Porém o timeout de ativação de 8s chama `finish()` sem erro, mesmo sem confirmar `state === 'activated'` [src/lib/appUpdate.ts:L47-L53]. Assim, um worker preso em `activating` pode resolver e provocar reload; isso é diferente de “falha não recarrega” e precisa de decisão de produto/teste. A justificativa no código diz que a navegação carregará a nova versão, mas o snapshot não prova essa garantia em todos os browsers.

**Testes/aceite.** O teste unitário simulado cobre instalação pendente, ativação via `statechange`, `controllerchange` isolado, worker já ativado, erro de `update()` e erro de `postMessage` [scripts/test-app-update.cjs:L115-L221]. O harness real de Chromium cobre página inicialmente sem controller, duas abas, ativação antes do clique e worker “broken” [scripts/test-pwa-activation-browser.cjs:L575-L745]. Nenhum foi executado. Aceite recomendado: definir se timeout deve rejeitar e manter a tela, ou resolver e recarregar; testar explicitamente worker preso em `activating`, worker `redundant`, aba externa e registro sem `waiting`.

<a id="ficha-pwa-08"></a>

#### PWA-08 — Protocolo de versão Socket.IO/build ID

**Finalidade de negócio.** Avisar clientes quando o server/frontend publicado não coincide com o bundle local, sem depender somente do número legado de PR.

**Entrada e eventos exatos.** No `connection`, o servidor emite `server_version` com `LATEST_PR` e `app_version` com `{buildId, version, builtAt}`; atende `request_app_version` reemitindo `app_version` [server.ts:L1339-L1353]. O cliente ouve `app_version`, `server_version`, `connect` e `focus`, e emite `request_app_version` [src/components/UpdateBanner.tsx:L31-L58].

**Fluxo.** `build:server` e Vite recebem o mesmo metadata do build. O cliente compara apenas `payload.buildId !== __BUILD_ID__`; qualquer string não vazia diferente, inclusive rollback, é considerada nova/diferente [src/lib/appUpdate.ts:L7-L11]. Se o payload não tiver `buildId`, a compatibilidade numérica só sinaliza quando `server_version > LATEST_PR` (`LATEST_PR` atual é 353) [src/version.ts:L1-L1; src/components/UpdateBanner.tsx:L36-L41].

**Atores/permissões e tenant.** O evento de versão é enviado antes da autenticação do socket e não carrega tenant; serve para o bundle global da instância. A decisão de atualizar no Dashboard exige admin apenas na limpeza posterior, não no recebimento do aviso.

**Dados/estado.** `remoteBuildId` vive em React; `dismissed` em `sessionStorage`; `appVersion` vive no processo Node. Não há tabela. O socket singleton reconecta indefinidamente com backoff de 1–10s e timeout de 20s [src/lib/socket.ts:L5-L13].

**Falhas/recuperação.** Se o cliente montar após o evento inicial, o `check()` imediato pede novamente. Se a conexão cair, o listener `connect` pede novamente. O servidor não oferece semântica de canal por versão além do payload; uma instância que publique server e frontend em momentos distintos pode gerar aviso legítimo.

**Extensão segura.** Manter `buildId` opaco e estável durante uma publicação; não fazer ordenação lexical/numericamente. Se houver múltiplas instâncias, garantir que server/frontend e cache sejam publicados em conjunto. Não remover o evento numérico enquanto houver clientes legados sem alternativa de compatibilidade.

<a id="ficha-pwa-09"></a>

#### PWA-09 — Android/Capacitor e intent-filter

**Finalidade de negócio.** Empacotar a aplicação web em um APK `FechaConta PDV`, carregar o terminal configurado e receber callbacks de deep link.

**Fluxo deep link Android.** `MainActivity` é `BridgeActivity`; a activity é `singleTask`, exportada e possui intent-filter MAIN/LAUNCHER e outro VIEW/BROWSABLE com `android:scheme="fechaconta"`, `autoVerify="false"` [android/app/src/main/AndroidManifest.xml:L12-L31]. O filtro declara somente o scheme, não restringe host/path. O plugin `@capacitor/app` entrega `appUrlOpen` ao hook React [android/app/capacitor.build.gradle:L10-L14; src/hooks/useDeepLink.ts:L38-L58].

**Estado legado/inativo.** `android/app/src/main/res/values/strings.xml` ainda declara `custom_url_scheme` com o identificador do app, enquanto o manifest efetivo usa o scheme `fechaconta` [android/app/src/main/res/values/strings.xml:L3-L6; android/app/src/main/AndroidManifest.xml:L25-L31]. Isso parece herança/template e não deve ser tratado como o callback efetivo sem validar a geração do APK. Arquivos `app/src/main/assets/public`, `capacitor.config.json` e `capacitor.plugins.json` são ignorados e não estão presentes; seriam gerados por `cap sync` [android/.gitignore:L92-L100].

**Permissões e scanner.** O manifest declara apenas INTERNET [android/app/src/main/AndroidManifest.xml:L46-L49]; não há permissão de câmera explícita no arquivo, portanto a câmera depende da ponte/WebView/manifesto final gerado e da permissão runtime. Não há `@capacitor/barcode-scanner`; o QR do tenant é PWA-11.

**Falhas/recuperação e não verificado.** Não há configuração de assinatura, flavor, versionCode incremental ou script de assemble/release no snapshot. Nenhum `cap sync`, Gradle, APK, intent dispatch, retorno `appUrlOpen` ou permissão foi executado. O teste instrumentado é template e espera outro package name [android/app/src/androidTest/java/com/getcapacitor/myapp/ExampleInstrumentedTest.java:L16-L25]. Há possível desalinhamento de versão entre `@capacitor/cli` 8.x e `@capacitor/android/core/app` 9.x no `package.json` [package.json:L17-L21]; é uma dependência observável, não uma falha afirmada.

**Extensão segura.** Antes de alterar URL remota, scheme, `singleTask`, `webDir` ou versão Android, validar preservação de tenant, cold start e callback em APK de teste. Não trocar `cleartext:false` nem inserir URL privada em documentação. Definir processo de assinatura/versionamento fora deste snapshot.

<a id="ficha-pwa-10"></a>

#### PWA-10 — Deep link InfiniteTap e retorno ao pagamento

**Finalidade de negócio.** Abrir o app externo de pagamento, retornar por deep link e confirmar o pagamento do pedido sem exigir digitação manual, mantendo uma confirmação manual de contingência.

**Entrada UI/rota e atores.** O recurso é exibido no `PaymentModal` quando `infiniteTapEnabled`; pode ser usado no Dashboard ou terminal do garçom, conforme o modal pai. A página `/dev/infinitetap/teste` é uma ferramenta manual de desenvolvimento para gerar/parsing, montada sem guard de rota adicional [src/App.tsx:L683-L687; src/pages/InfiniteTapTestPage.tsx:L18-L44]. Nenhuma evidência de Stone é usada ou afirmada neste domínio.

**Fluxo callback → pagamento → persistência.**

1. O hook rejeita callback se o modal não estiver aberto/em espera ou se `data.orderId` não for o `paymentRequestId` corrente [src/components/PaymentModal.tsx:L529-L545].
2. Em `approved`, grava NSU/aut/bandeira, marca `confirmed` e chama `submitPayment` com itens/valor corrente e método `InfiniteTap`; em outros status retorna a `idle` e mostra erro [src/components/PaymentModal.tsx:L529-L545].
3. `submitPayment` cria/recicla `requestId`, bloqueia concorrência, chama `onPaymentComplete` e só fecha o modal após sucesso [src/components/PaymentModal.tsx:L407-L447].
4. No Dashboard, `onPaymentComplete` exige `canMutate`, exige caixa aberto, executa `runOrderCommand` no evento `pay_items` com `fromAdmin:true`, aguarda ACK e só depois permite efeitos fiscais downstream [src/components/Dashboard.tsx:L2892-L2945]. No Garçom, o callback pai emite `pay_items` com ordem/itens/valor/método/nome [src/components/WaiterTerminal.tsx:L1045-L1058].
5. O servidor verifica tenant/sessão, impede pedido inexistente/finalizado, trata idempotência por `requestId`, valida quantidade/valor, adiciona entrada em `paymentLog`, recalcula total, grava `orders`/mesas/comandas de forma crítica e emite `update_orders`, `update_tables`, `update_comandas` [server.ts:L3302-L3459].

**Dados/estado.** Estado transitório: `paymentRequestIdRef`, `paymentIntentRef`, `infiniteTapStep`, `infiniteTapResult`, seleção/valor e order atual. Dados duráveis downstream: `orders.paymentLog`, itens pagos, status da ordem e estados de mesa/comanda; o módulo PWA não cria tabela própria.

**Invariantes/proteção tenant.** O callback vincula somente a `orderId` e ao request id local; o comando final usa o tenant autenticado do socket e `ensureCurrentCommandSession`. No Dashboard há verificação de admin/caixa; no Garçom há verificação de garçom aprovado no wrapper `onTenantCommand` [server.ts:L1582-L1610; server.ts:L3302-L3323]. O parser não valida assinatura, scheme/path, amount retornado ou método contra a intenção antes de aceitar `approved`; o vínculo de order id é a proteção explícita observada. Isso é uma lacuna de integridade a considerar em alteração, não é classificado automaticamente como vulnerabilidade neste relatório.

**Falhas/recuperação.** App externo não instalado pode deixar a etapa esperando; existe “Confirmar manualmente” e “Cancelar” [src/components/PaymentModal.tsx:L1421-L1477]. `submitPayment` impede duplicação local e o servidor usa `requestId` para idempotência. Se o modal mudar para outro pedido, `currentOrderIdRef` impede fechar a ordem nova [src/components/PaymentModal.tsx:L431-L439]. Se `App.addListener` rejeitar, o hook ignora como browser puro. Se o componente desmontar antes do import assíncrono de `@capacitor/app` terminar, o cleanup pode não remover um listener que ainda não havia sido atribuído; isso precisa de teste de lifecycle.

**Extensão segura.** Adicionar validação de scheme/path e de amount/order intent; preservar idempotência; não chamar banco direto do hook; manter callback pai como ponto de integração. Qualquer mudança impacta pagamento, caixa, fiscal downstream e Android intent-filter. Não transformar a página de teste em fluxo de produção sem guard/autorização deliberada.

**Testes/aceite.** Não há teste automatizado específico listado para `useDeepLink`, Android ou retorno real do app externo. Aceite recomendado: callback aprovado/recusado/unknown, callback duplicado, callback de outro order, app cold start, app já aberto, listener desmontado, valor divergente, reconexão do socket e idempotência de `requestId`; confirmar que histórico/pagamento só muda após ACK durável de `pay_items`.

<a id="ficha-pwa-11"></a>

#### PWA-11 — Scanner nativo de QR para escolher tenant

**Finalidade de negócio.** Permitir que o APK do garçom seja instalado sem tenant na URL: o operador aponta a câmera para o QR do estabelecimento e o app escolhe o tenant para iniciar login.

**Entrada UI/rota.** `WaiterRouteInner` monta `NativeQRScanner` somente quando `Capacitor.isNativePlatform()` é verdadeiro e não existe tenant em query/storage [src/App.tsx:L371-L390]. O componente é `src/components/NativeQRScanner.tsx`.

**Fluxo câmera → estado → login.** `getUserMedia({video:{facingMode:'environment'}})` cria stream; o video é reproduzido; a cada `requestAnimationFrame`, o frame é desenhado em canvas, `jsQR` procura um código e `extractTenantFromQR` aceita URL com query `tenant` ou UUID textual [src/components/NativeQRScanner.tsx:L10-L19; src/components/NativeQRScanner.tsx:L29-L73]. Ao encontrar, o loop para, tracks são encerradas, `waiter_tenant_id` é salvo e `onTenantFound` atualiza o estado da rota; o fluxo de login/identificação é PWA-05.

**Dados/estado.** `videoRef`, `canvasRef`, `rafRef`, `streamRef`, `error` e `scanning` são locais. O único dado persistido é o tenant ID textual; não há tabela, evento Socket.IO ou endpoint chamado diretamente pelo scanner.

**Falhas/recuperação.** Erro de câmera mostra mensagem de permissão sem botão de tentar novamente; exceções de `getUserMedia` e `jsQR` não são detalhadas. O cleanup cancela animation frame e tracks [src/components/NativeQRScanner.tsx:L76-L82]. Não há fallback para selecionar tenant por texto/URL dentro do scanner.

**Efeitos colaterais e extensão.** A câmera é processada em CPU por frame e todo o frame é copiado ao canvas; mudança de resolução/formato pode afetar desempenho de aparelhos de cozinha. Adicionar scanner nativo real exigiria dependência, permissões, Android manifest e caminho de lifecycle; hoje não existe plugin nativo de barcode no package.

**Testes/aceite.** Não há teste específico encontrado. Aceite recomendado em dispositivo: permissão concedida/negada, QR de URL, QR de UUID, texto inválido, QR de outro tenant, rotação, app background/foreground, cancelamento e novo scan após erro. Confirmar que nenhum `init_data` ou comando é recebido antes de login aprovado.

<a id="ficha-pwa-12"></a>

#### PWA-12 — Scanner web do KDS

**Finalidade de negócio.** Oferecer uma tela de câmera independente para escanear o código de item do KDS e avançar o estágio de produção sem tocar na UI principal da cozinha.

**Entrada UI/rota.** Rota pública da SPA `/kds-scan`; o QR/link é gerado no Dashboard, mas a tela só lê `?token=` [src/App.tsx:L684-L687; src/pages/KdsScanPage.tsx:L25-L34]. A tela não chama `usePWA('kds')`; o manifest KDS corresponde a `/kitchen`, não a `/kds-scan`.

**Fluxo câmera → endpoint → socket/estado.** A tela exige `BarcodeDetector` com formatos `code_128` e `qr_code`, abre `getUserMedia` com câmera traseira, detecta valores contendo `|`, pausa cinco segundos para debounce e faz `POST /api/kds/scan` com `{barcode, token}` [src/pages/KdsScanPage.tsx:L36-L80]. Mostra sucesso/erro por 2,5s, emite beep e retoma após cinco segundos [src/pages/KdsScanPage.tsx:L81-L114].

**Dados/estado/invariantes.** O token vem da URL e fica em estado derivado de `useSearchParams`; `result`, `paused`, `supported` e stream são locais. A transição de status não deve ultrapassar o estágio permitido nem alterar item encerrado. A persistência durável é `orders`/itens; não há tabela de scanner.

**Falhas/recuperação.** Sem token, mostra “Token inválido”; sem `BarcodeDetector` ou acesso à câmera, “Câmera indisponível”; falha de rede mostra “Falha na conexão” e o loop continua depois do debounce [src/pages/KdsScanPage.tsx:L117-L137]. Erros de detecção são ignorados. Token expirado/inválido e ordem encerrada retornam mensagem HTTP exibida no banner.

**Extensão segura.** Alterar formato do barcode deve ser sincronizado entre gerador do QR, `split('|')`, endpoint e `BarcodeDetector`. Evitar aceitar uma segunda codificação sem delimitação inequívoca. Se o token virar sessão autenticada, revisar QR do Dashboard e não presumir que `?token` seja segredo durável.

**Testes/aceite.** Não há teste dedicado de `KdsScanPage`/`/api/kds/scan` encontrado. Aceite recomendado: token ausente/inválido, KDS desligado, pedido/item ausente, item removido/entregue, cada transição válida, transição inválida, falha de persistência com rollback, resposta 4xx e debounce de código repetido. Testar Chrome Android e fallback quando `BarcodeDetector` não existe.

<a id="ficha-pwa-13"></a>

#### PWA-13 — Testes, fixtures, lacunas e operação de mudança

**Testes existentes no snapshot (não executados).**

1. `scripts/test-app-update.cjs` empacota apenas `src/lib/appUpdate.ts`, testa comparação opaca de build, instalação/ativação simulada, corrida de duas abas, erros sem reload e asserções de UI/servidor/Vite [scripts/test-app-update.cjs:L5-L10; scripts/test-app-update.cjs:L115-L221; scripts/test-app-update.cjs:L224-L270]. Não cobre browser real, manifest, Android ou câmera.
2. `scripts/test-update-notification-browser.cjs` monta `UpdateBanner` real com React/DOM e Socket.IO isolado, usa stub de `virtual:pwa-register/react`, bloqueia service workers e cobre oito cenários, inclusive 35s sem reload, “Mais tarde”, reconexão e bundle novo [scripts/test-update-notification-browser.cjs:L1-L15; scripts/test-update-notification-browser.cjs:L366-L464]. A própria fixture registra que não é teste de PWA/deploy real [scripts/test-update-notification-browser.cjs:L466-L496].
3. `scripts/test-pwa-activation-browser.cjs` usa Chromium real, servidor loopback e service workers reais, mas exercita apenas o helper e fixture mínima; cobre baseline, ativação sem `controllerchange`, múltiplas abas, ativação prévia e worker quebrado [scripts/test-pwa-activation-browser.cjs:L4-L33; scripts/test-pwa-activation-browser.cjs:L615-L745]. Não monta `App`/`UpdateBanner` nem publica Easypanel.
4. Não foram encontrados testes específicos para `usePWA`, os três manifests, `beforeinstallprompt`, Android/Gradle/intent-filter, `useDeepLink`, `NativeQRScanner`, `KdsScanPage` ou o endpoint `/api/kds/scan`. Os testes Android presentes são templates; um deles espera package name diferente do app [android/app/src/androidTest/java/com/getcapacitor/myapp/ExampleInstrumentedTest.java:L16-L25].

### 17.13 PLAY — Modo Parquinho e operador dedicado

<a id="ficha-play-01"></a>

#### PLAY-01 — Terminal Parquinho e sessão do operador

**Finalidade de negócio**
Oferecer ao operador dedicado uma tela limitada para selecionar mesa, informar uma ou mais crianças, visualizar somente os lançamentos do Parquinho daquela mesa e criar lançamentos na conta normal. O operador não administra o PDV, não paga, não dá baixa, não edita catálogo e não recebe os demais itens.

**Atores e permissões**
- Operador `pending`: pode cadastrar/login e aguardar aprovação; recebe somente status de aprovação.
- Operador `approved`: pode consultar a projeção e usar `parquinho_add_entry`.
- Operador `inactive`: perde a sessão e volta à autenticação.
- ADM: não usa o terminal para operar; administra pelo painel e pelos eventos ADM.
- Não há identidade Supabase Auth administrativa no terminal. A permissão do operador é a combinação de socket dedicado, tenant, token de sessão em memória do servidor e status persistido `approved`.

**Entrada UI/rota e símbolos**
- `PlaygroundRoute()` extrai `searchParams.get('tenant')` e monta `PlaygroundTerminal` fora do `FirebaseProvider` [src/App.tsx:L553-L559].
- A rota é `/parquinho` [src/App.tsx:L674-L680].
- `PlaygroundTerminal` mantém `screen` (`loading`, `auth`, `pending`, `terminal`), `operator`, `data`, `selectedTableId`, `childNames`, `pending` e estados de conexão/erro [src/components/PlaygroundTerminal.tsx:L23-L68].
- O cliente dedicado é criado por `createPlaygroundSocket`; a sessão não usa `src/lib/socket` compartilhado [src/lib/playgroundClient.ts:L37-L48].

**Fluxo ponta a ponta**
1. A rota monta o terminal com `tenantId` e `buildId`; o `useEffect` cria o socket dedicado, lê o formulário pendente da `sessionStorage` e registra `connect`, `disconnect`, `parquinho_data`, `parquinho_operator_status` e `error_message` [src/components/PlaygroundTerminal.tsx:L110-L182].
2. Ao conectar, se houver token do tenant, `resumeSession` emite `parquinho_resume`; sem token, mostra login [src/components/PlaygroundTerminal.tsx:L83-L108], [src/components/PlaygroundTerminal.tsx:L127-L133].
3. O formulário chama `parquinho_register` ou `parquinho_login`; no ACK, grava token por tenant em `sessionStorage`, guarda o operador e a projeção e muda para terminal ou pendente [src/components/PlaygroundTerminal.tsx:L198-L237].
4. A tela mostra mesas da projeção. Clique em uma mesa abre o popup; a seleção de criança e a validação local determinam `canSubmit` [src/components/PlaygroundTerminal.tsx:L253-L268], [src/components/PlaygroundTerminal.tsx:L401-L427], [src/components/PlaygroundTerminal.tsx:L438-L490].
5. O botão chama `submitLaunch`, que emite `parquinho_add_entry` e aguarda ACK. Para uma criança, grava antes o formulário pendente e reutiliza o mesmo `requestId` em retry; para várias, emite sequencialmente um request ID por criança [src/components/PlaygroundTerminal.tsx:L270-L331].
6. Em sucesso, o servidor atualiza o estado, emite `update_orders`/`update_tables` ao PDV comum, publica `parquinho_data` e retorna o ACK [src/server/playground.ts:L473-L496]. O terminal atualiza `data`, limpa o formulário e informa sucesso [src/components/PlaygroundTerminal.tsx:L302-L314].
7. Logout emite `parquinho_logout`, remove o token da `sessionStorage`, limpa estado e volta para login [src/components/PlaygroundTerminal.tsx:L240-L251].

**Dados e estado relevantes**
- `PlaygroundData`: `tenantId`, `ready`, `buildId`, `config`, `tables`, `entries`, `isCashRegisterOpen`, `shiftStartedAt`, `serverNow` [src/lib/playgroundTypes.ts:L47-L57].
- `PlaygroundTable`: `id`, `occupied`, `currentOrderId`, `activeEntryIds`; `PlaygroundEntry` traz mesa, pedido/item, criança, operador, preços, turno e status [src/lib/playgroundTypes.ts:L20-L45].
- `sessionStorage` usa chaves `playground:token:<tenant>` e `playground:form:<tenant>`; `scopedKey` faz `encodeURIComponent` do tenant [src/lib/playgroundClient.ts:L9-L12], [src/lib/playgroundClient.ts:L33-L35], [src/lib/playgroundClient.ts:L142-L195]. Não há uso de `localStorage` no cliente do Parquinho.
- `PlaygroundPendingForm` contém apenas `requestId`, `tenantId`, `tableId`, `childName`, `buildId` opcional e `submittedAt` [src/lib/playgroundClient.ts:L14-L21].

**Regras e invariantes**
- O botão só habilita com snapshot pronto, socket conectado, operador aprovado, módulo ativo, preço numérico não negativo, caixa aberto, mesa selecionada, nome válido e sem formulário pendente [src/components/PlaygroundTerminal.tsx:L262-L268]. O servidor repete as regras; a UI não é a autoridade.
- Nome é trimado no cliente e normalizado/compactado no servidor; nome vazio vira `null` quando opcional [src/lib/playgroundClient.ts:L94-L115], [src/server/playground-core.ts:L58-L61].
- Preço zero é válido; `null`, negativo, `NaN` ou infinito não são válidos [src/lib/playgroundClient.ts:L83-L92].
- O terminal não aceita envio automático após desconexão: informa que o formulário será preservado e que nada será enviado automaticamente [src/components/PlaygroundTerminal.tsx:L383-L386].
- Uma única criança tem recuperação idempotente explícita. Em lote, cada criança possui request ID próprio e um erro depois de ACKs anteriores não desfaz os lançamentos já confirmados [src/components/PlaygroundTerminal.tsx:L287-L329]. Isso é comportamento real e deve ser considerado antes de transformar o lote em transação única.

**Dependências, efeitos colaterais e proteção de tenant**
- A conexão usa `app=parquinho`, transportes websocket/polling e reconexão infinita; o socket não entra na sala comum `tenant:<tenant>` [src/lib/playgroundClient.ts:L37-L48], [server.ts:L1355-L1364].
- `parquinho_data` é aceito somente quando `snapshot.tenantId === tenantId` [src/components/PlaygroundTerminal.tsx:L134-L138].
- O token fica somente em `sessionStorage` do navegador e a sessão correspondente fica em mapas de memória do processo; reinício do servidor torna o token inválido, exigindo login novamente. O TTL observado é de 12 horas [src/server/playground.ts:L28-L36], [src/server/playground.ts:L218-L285].
- A consulta de dados exige `requireApprovedSession`; ela compara a sessão com o tenant atual e revalida o operador no armazenamento [src/server/playground.ts:L273-L285], [src/server/playground.ts:L438-L447].

**Falhas e recuperação**
- Timeout de comunicação: ACK sintético `ok:false` após 12 s; no lançamento unitário, o formulário e request ID ficam preservados para retry manual [src/lib/playgroundClient.ts:L51-L77], [src/components/PlaygroundTerminal.tsx:L302-L305].
- Sessão expirada/inválida: o terminal remove token e retorna para autenticação quando a mensagem indica token/sessão [src/components/PlaygroundTerminal.tsx:L89-L97].
- Operador inativado/revogado: o broadcast muda a tela para auth; o servidor remove a sessão não aprovada [src/components/PlaygroundTerminal.tsx:L139-L158], [src/server/playground.ts:L520-L528].
- Persistência indisponível: o backend retorna falha; no caminho PostgreSQL o comentário de `db-pg.ts` registra que não existe fallback em snapshot quando a migração não está disponível [src/db-pg.ts:L303-L307].

**Extensões e testes/cenários de aceitação**
Pontos de extensão: `PlaygroundTerminalProps`, `PlaygroundData`, `emitPlaygroundAck`, `makePlaygroundLaunch`, e os eventos da allowlist. Uma mudança no payload deve atualizar os tipos, o cliente, o handler, a função SQL e os testes de retry.

Cenários existentes no código de teste: socket dedicado não monta `FirebaseProvider` nem usa o socket comum; usa `sessionStorage`; mantém pending form e request ID [scripts/test-playground-ui.ts:L51-L63]. Os handlers cobrem reconexão/resume, token cross-tenant e remoção da sala para operador inativo [server-tests/test-playground-handlers.cjs:L274-L299]. Esses scripts não foram executados nesta análise.

<a id="ficha-play-02"></a>

#### PLAY-02 — QR, cadastro, login, aprovação e operador dedicado

**Finalidade de negócio**
Permitir que o ADM entregue um QR específico do estabelecimento, receba cadastros de operadores e aprove/inative/revogue cada cadastro sem misturar credenciais, IDs ou permissões de garçons.

**Atores e permissões**
- ADM do tenant: vê QR/lista e pode definir status `approved`, `inactive` ou `revoke`.
- Candidato/operador: registra nome, senha e campos opcionais; não aprova a si próprio.
- O cadastro público não recebe papel administrativo; `publicOperator` remove `password_hash` e `role` da resposta [src/server/playground-core.ts:L122-L132].
- A tabela exige `role = 'playground_operator'` [supabase/migrations/20261116_playground_mode.sql:L7-L22].

**Entrada UI/rota e símbolos**
- `PlaygroundOperatorAccessCard` monta a URL `${origin}/parquinho?tenant=${encodeURIComponent(tenantId)}` e a renderiza como `QRCodeSVG` [src/components/PlaygroundOperatorAccessCard.tsx:L9-L15], [src/components/PlaygroundOperatorAccessCard.tsx:L48-L51].
- O card fica na gestão de equipe e só carrega/mostra QR quando `enabled` é verdadeiro [src/components/Dashboard.tsx:L5180-L5186], [src/components/PlaygroundOperatorAccessCard.tsx:L25-L34], [src/components/PlaygroundOperatorAccessCard.tsx:L48-L51].
- `load` emite `parquinho_get_operators`; `setStatus` emite `parquinho_set_operator_status` [src/components/PlaygroundOperatorAccessCard.tsx:L16-L40].

**Fluxo ponta a ponta**
1. ADM clica atualizar: `load` emite `parquinho_get_operators` no socket compartilhado; o servidor exige `isAdmin`, usa `deps.getTenantId()`, consulta operadores e retorna apenas `publicOperator` [src/components/PlaygroundOperatorAccessCard.tsx:L16-L23], [src/server/playground.ts:L500-L510].
2. ADM clica aprovar/inativar/revogar: `setStatus` emite o evento com `operatorId` e status. Após ACK, o card atualiza a lista; `revoke` remove a linha local [src/components/PlaygroundOperatorAccessCard.tsx:L36-L41].
3. O servidor persiste o status com filtro por `tenant_id` e ID, transmite `parquinho_operator_status` na sala `playground:<tenant>` e remove sessões cujo status deixou de ser aprovado [src/server/playground.ts:L127-L134], [src/server/playground.ts:L512-L529].
4. O candidato lê o QR, abre a rota, registra/login. `parquinho_register` normaliza nome, verifica duplicidade, hash da senha e salva; pendentes entram na sala para receber a aprovação [src/server/playground.ts:L309-L347].
5. Login aprovado cria token opaco em memória, associa token/socket/tenant/operator, coloca o socket na sala dedicada e devolve token, operador público e projeção inicial [src/server/playground.ts:L349-L397]. Login pendente não cria sessão de lançamento; login inativo falha [src/server/playground.ts:L365-L383].
6. `parquinho_resume` compara token, tenant, expiração e status atual; substitui o socket antigo, renova TTL e devolve projeção [src/server/playground.ts:L399-L428].

**Dados, persistência e regras**
- `parquinho_operators`: UUID, `tenant_id`, nome, `password_hash`, telefone/CPF/nascimento opcionais, status, timestamps e papel [supabase/migrations/20261116_playground_mode.sql:L7-L22].
- Índices: unicidade de `(tenant_id,id)`, unicidade de nome case-insensitive por tenant, status e CPF não nulo por tenant [supabase/migrations/20261116_playground_mode.sql:L23-L31].
- `hashPlaygroundPassword` exige senha entre 4 e 256 caracteres e grava scrypt com salt; `verifyPlaygroundPassword` usa comparação segura [src/server/playground-core.ts:L98-L120].
- Cadastro existente é encontrado por CPF igual ou nome normalizado + telefone. Se existe e a senha informada não confere, o cadastro não é tomado; se confere, a senha/dados são atualizados e o status existente é preservado [src/server/playground.ts:L314-L335].
- Estados válidos são somente `pending`, `approved`, `inactive`; o cliente apresenta os rótulos correspondentes [src/server/playground-core.ts:L18-L19], [src/server/playground-core.ts:L328-L332], [src/lib/playgroundClient.ts:L212-L216].

**Falhas, recuperação e tenant**
- Sem conexão ou ACK, o card mostra erro; não exibe sucesso antes da confirmação [src/components/PlaygroundOperatorAccessCard.tsx:L16-L23], [src/components/PlaygroundOperatorAccessCard.tsx:L36-L41].
- A sessão só pode ser retomada se `session.tenantId === tenantId`; o próprio SQL/adapter consulta `tenant_id` [src/server/playground.ts:L403-L412], [src/db-pg.ts:L316-L324].
- `getDedicatedTenant` aceita tenant da query ou payload, rejeita divergência entre os dois e rejeita conexão que não seja dedicada [src/server/playground.ts:L293-L302].
- O ADM opera no tenant derivado da sessão administrativa (`deps.getTenantId`), não no tenant enviado pelo candidato [src/server/playground.ts:L503-L505], [src/server/playground.ts:L517-L519].
- O texto do QR identifica o tenant, mas não contém senha ou token; a aprovação permanece obrigatória pelo código. A existência de um QR acessível não é, isoladamente, uma autorização de lançamento.

**Extensões e testes/cenários de aceitação**
Extensões: adicionar status exige alterar tipo, CHECK SQL, `isValidPlaygroundStatus`, rótulos, botões e o ciclo de remoção de sessão. Alterar a chave de unicidade requer alinhar `parquinho_operators_tenant_*`, `pgPlaygroundUpsertOperator` e o caminho Supabase.

Os testes de handlers cobrem cadastro pendente, impedimento de takeover por senha diferente, aprovação e allowlist de eventos [server-tests/test-playground-handlers.cjs:L157-L168], [server-tests/test-playground-handlers.cjs:L301-L333]. O script SQL cobre operadores do mesmo nome em tenants diferentes e RLS em banco PGlite descartável [scripts/test-playground-migration.mjs:L51-L62]. Não expor nem reutilizar os valores de fixtures ao criar testes reais.

<a id="ficha-play-03"></a>

#### PLAY-03 — Lançamento por mesa/criança e idempotência

**Finalidade de negócio**
Lançar uma cobrança de Parquinho de exatamente uma unidade por criança, vinculada a uma mesa e ao pedido normal. O cliente informa apenas mesa, nome e chave de requisição; preço, produto, operador e validade comercial são resolvidos no backend/banco.

**Entrada UI e payload**
- Clique na mesa abre o popup; cada campo de criança representa um lançamento independente [src/components/PlaygroundTerminal.tsx:L401-L427], [src/components/PlaygroundTerminal.tsx:L490-L536].
- `makePlaygroundLaunch` envia `{ requestId, tableId, childName }` e `buildId` opcional; não há preço, produto ou operador confiável no payload [src/lib/playgroundClient.ts:L118-L131].
- O handler exige `requestId` não vazio com no máximo 160 caracteres e `tableId` inteiro >= 1 [src/server/playground.ts:L287-L291], [src/server/playground.ts:L450-L456].

**Fluxo ponta a ponta**
1. O terminal valida localmente estado, caixa, preço e nome; para uma criança salva `PlaygroundPendingForm` com `requestId` antes de emitir [src/components/PlaygroundTerminal.tsx:L270-L302].
2. `parquinho_add_entry` identifica o tenant da conexão, chama `requireApprovedSession`, carrega `state.pizzariaConfig`, encontra mesa/pedido e escolhe `orderId` existente ou novo [src/server/playground.ts:L457-L482].
3. O comando passa por `withTenantCommand` quando disponível, que é a fronteira de serialização de comandos de tenant; em seguida chama `atomicAddEntry` [src/server/playground.ts:L473-L494].
4. No backend Supabase, `atomicAddEntry` chama RPC `playground_add_entry` com tenant, request ID, mesa, criança, operador do servidor, pedido e turno; no caminho PostgreSQL, `pgPlaygroundAddEntry` chama a mesma função SQL [src/server/playground.ts:L147-L173], [src/db-pg.ts:L373-L393].
5. O resultado atualiza `state.orders`/`state.tables`, emite `update_orders` e `update_tables` ao tenant comum, reconstrói e publica a projeção Parquinho e responde o ACK [src/server/playground.ts:L200-L216], [src/server/playground.ts:L483-L496].

**Regras e invariantes do handler**
- Exige módulo ativo, preço canonicalizável, caixa aberto, nome se configurado, mesa existente e pedido aberto; estados `aguardando_baixa`, finalizados, pagos e cancelados bloqueiam novo lançamento [src/server/playground.ts:L461-L472].
- A operação usa o nome e ID do operador retornados de `requireApprovedSession`, ignorando valores equivalentes que um navegador tente enviar [src/server/playground.ts:L473-L480].
- Pedido existente recebe item adicional; pedido inexistente é criado pela rotina SQL com status `pending`, mesa e operador no cabeçalho. Não há conta paralela do Parquinho [supabase/migrations/20261116_playground_mode.sql:L291-L304].
- Preço e produto são canônicos no servidor: ID `parquinho:<tenant>`, nome `Parquinho`, tipo `outros`, origem `parquinho`, quantidade 1, `unitPrice`/`price` iguais ao valor de configuração e `parquinhoEntryId` associado [supabase/migrations/20261116_playground_mode.sql:L269-L289].
- A função SQL aceita `p_operator_name` por compatibilidade de assinatura, mas monta o item/ledger a partir de `operator_row.name`; não tratar esse argumento como fonte de confiança [supabase/migrations/20261116_playground_mode.sql:L198-L216], [supabase/migrations/20261116_playground_mode.sql:L269-L313].
- A mesa unificada (`linked_to` não nulo ou status `linked`) é rejeitada; a função não separa silenciosamente a mesa [supabase/migrations/20261116_playground_mode.sql:L247-L263].
- `parquinho_entries.original_quantity` só aceita 1; `original_price`, `unit_price` e `total_price` exigem valores >= 0 [supabase/migrations/20261116_playground_mode.sql:L33-L55].

**Idempotência e recuperação**
- A chave única `(tenant_id, request_id)` é a barreira de duplicação [supabase/migrations/20261116_playground_mode.sql:L58-L67].
- Antes de criar, a SQL consulta o registro existente. Repetição com mesmo operador, mesa e criança retorna a mesma entrada/pedido/mesa e `idempotent=true`; reutilização com outro contexto falha [supabase/migrations/20261116_playground_mode.sql:L217-L229].
- A função também cria a chave única `(tenant_id, order_item_id)`, impedindo duas entradas para o mesmo item de pedido [supabase/migrations/20261116_playground_mode.sql:L58-L61].
- A operação bloqueia operador, mesa e pedido nas etapas relevantes e grava item, entrada e ocupação no mesmo fluxo SQL [supabase/migrations/20261116_playground_mode.sql:L213-L229], [supabase/migrations/20261116_playground_mode.sql:L247-L320].
- Se o RPC/DB falhar, o handler retorna `ok:false` antes de atualizar/broadcastar o estado local; o cliente unitário pode tentar novamente com o mesmo request ID [src/server/playground.ts:L450-L498], [src/components/PlaygroundTerminal.tsx:L302-L305].
- Em lote, ACKs anteriores permanecem e apenas o índice que falhou é reportado; não existe rollback de lote no UI [src/components/PlaygroundTerminal.tsx:L315-L329].

**Dados e efeitos colaterais**
- `orders.items` recebe o item reservado; `tables.status` vira `occupied`, `current_order` passa a apontar para o pedido e `linked_to` é zerado apenas na criação/atualização SQL bem-sucedida [supabase/migrations/20261116_playground_mode.sql:L291-L320].
- O item preserva `childName`, `operatorId`, `operatorName`, `timestamp`, `shiftStartedAt` e observação textual da criança. A baixa/pagamento posterior pertence ao fluxo ordinário do pedido; o Parquinho não tem evento de pagamento na allowlist [supabase/migrations/20261116_playground_mode.sql:L269-L289], [src/server/playground-core.ts:L324-L326].
- `buildId` é transportado pelo cliente/formulário, mas não é usado para decidir preço, operador ou idempotência no handler/SQL observado; não atribuir a ele semântica de versão de cobrança.

**Dependências, falhas e proteção de tenant**
- Depende de configuração `config.data` do tenant, `config.data` de app para caixa/turno, `tables`, `orders` e credencial aprovada em `parquinho_operators` [supabase/migrations/20261116_playground_mode.sql:L231-L245].
- `withTenantCommand` é fornecido pelo servidor principal e deve ser preservado em alterações que mudem a ordem/mesa; remover essa fronteira pode reintroduzir sobrescrita concorrente de snapshots [server.ts:L1710-L1718].
- Todos os selects/updates SQL do lançamento filtram `tenant_id`; o ID enviado pelo navegador não define outro tenant, pois o tenant é derivado/revalidado na conexão dedicada [supabase/migrations/20261116_playground_mode.sql:L213-L228], [src/server/playground.ts:L293-L302].

**Extensões e testes/cenários de aceitação**
Cenários existentes: preço zero, preço ausente, nome obrigatório/opcional, produto/operador enviados pelo cliente sendo ignorados, retry idempotente, falha sem falso sucesso e lançamento de dois operadores na mesma conta [server-tests/test-playground-handlers.cjs:L170-L205], [server-tests/test-playground-handlers.cjs:L207-L230]. O script SQL também cobre preço alterado após o primeiro lançamento, conflito de request ID, mesa vinculada, preservação da conta normal e rejeição por caixa/config [scripts/test-playground-migration.mjs:L63-L126].

Aceitação recomendada antes de alterar: duas crianças no mesmo pedido com operadores diferentes; dois sockets concorrentes na mesma mesa; timeout após gravação e retry; timeout antes de gravação; troca de preço entre primeiro envio e retry; pedido aguardando baixa; mesa unificada; caixa fechado; lançamento em tenant diferente; queda durante lote com confirmação parcial. Executar apenas com fixtures descartáveis e nunca em banco real.

<a id="ficha-play-04"></a>

#### PLAY-04 — Projeção autorizada, mesa e pedido normal

**Finalidade de negócio**
Dar ao operador uma visão mínima e útil: todas as mesas disponíveis, ocupação por Parquinho e entradas do módulo, sem expor alimentos, pedidos completos, pagamentos, dados de outros tenants ou dados de operador não autorizados.

**Símbolos e fluxo**
- `buildData` consulta entradas persistidas por tenant e passa o snapshot de estado a `projectPlaygroundData` [src/server/playground.ts:L249-L253].
- `projectPlaygroundData` primeiro mapeia linhas persistidas, depois complementa com itens de `orders` que ainda não estejam no ledger, deduplica por ID, filtra por produto canônico e projeta mesas [src/server/playground-core.ts:L273-L321].
- Login/resume/request-data retornam `data`; depois do lançamento, `emitDataToOperators` transmite `parquinho_data` na sala dedicada [src/server/playground.ts:L255-L270], [src/server/playground.ts:L392-L424].

**Projeção de entradas e status**
- Linha persistida vira `PlaygroundEntry` por `entryFromRow`, mapeando `order_id`, `order_item_id`, mesa, produto, criança, operador, timestamps, preços, status e motivo de remoção [src/server/playground-core.ts:L251-L271].
- Item legado/snapshot vira entrada por `entryFromOrderItem` somente se `isPlaygroundItem(item, tenantId)` reconhecer origem `parquinho` e produto canônico; o ID é `parquinhoEntryId` ou fallback explícito [src/server/playground-core.ts:L211-L249].
- `effectivePlaygroundEntryStatus` prioriza removido, cancelamento do pedido, finalização/pagamento do pedido, item pago e por fim ativo [src/server/playground-core.ts:L214-L221].
- A entrada persistida vence a cópia do snapshot quando o mesmo ID existe; isso evita que uma ordem antiga sobrescreva o ledger mais completo [src/server/playground-core.ts:L287-L297].

**Projeção de mesas**
- Para cada `state.tables`, o servidor procura `currentOrder`; considera pedido aberto qualquer status não finalizado/pago/cancelado e coleta somente entradas `active` ou `paid` desse pedido [src/server/playground-core.ts:L300-L309].
- `occupied` na visão do operador significa “há Parquinho ativo/pago em pedido aberto”, não simplesmente `tables.status === 'occupied'`. Mesa com comida sem Parquinho não fica ocupada na projeção; isso é intencional no contrato observado [src/server/playground-core.ts:L300-L309].
- No popup, o terminal mostra somente entradas com status `active`; entradas pagas/finalizadas continuam na projeção/relatório, mas não aparecem na lista “agora” [src/components/PlaygroundTerminal.tsx:L257-L260], [src/components/PlaygroundTerminal.tsx:L471-L487].
- A projeção contém `tables`, mas o caminho de lançamento SQL consulta `public.tables` e não `comandas`; não há no escopo examinado um lançamento dedicado em comanda. Não generalizar o suporte de mesa para comanda sem alterar o contrato SQL e a projeção.

**Proteção de dados e efeitos**
- `PlaygroundData` não tem `orders`, `menu`, `paymentLog` ou outros campos completos; o teste de handler verifica ausência de pedido completo, alimento comum e `password_hash` [server-tests/test-playground-handlers.cjs:L135-L145].
- Após o lançamento, o operador não recebe `update_orders`/`update_tables` pelo socket dedicado; esses eventos são enviados à sala comum do tenant, enquanto o operador recebe a projeção filtrada [src/server/playground.ts:L483-L490], [server.ts:L1721-L1733].
- O PDV comum exibe criança e operador no item do pedido, mantendo a conta integrada [src/components/Dashboard.tsx:L795-L804], [src/components/WaiterTerminal.tsx:L1484-L1498].
- A camada de cozinha reconhece item `source='parquinho'`, `isParquinho` ou `menuItemId` prefixado e o classifica como `outros`; o código não cria uma nova fila dedicada do KDS [src/lib/kitchenStatus.ts:L21-L30]. Isso é dependência imediata, não parte da autorização do operador.

**Falhas e recovery**
- Se a leitura de `parquinho_entries` falhar, `buildData`/ACK falha; não há fallback permissivo para abrir o terminal com dados de outro escopo [src/server/playground.ts:L136-L145], [src/server/playground.ts:L249-L253].
- Caso o ledger ainda não exista para item antigo, a projeção pode reconstruir do snapshot do pedido; caso haja ledger, ele tem precedência. Essa compatibilidade deve ser preservada em migrações de histórico [src/server/playground-core.ts:L287-L299].
- Broadcasts são feitos somente após resultado do atomic add; alterar a ordem pode mostrar projeção não persistida ao operador [src/server/playground.ts:L483-L490].

**Extensões e testes/cenários de aceitação**
Os testes cobrem projeção de dois operadores, exclusão de alimento comum, ocupação com entrada ativa/paga, pedido somente de comida, pedidos históricos, item removido/cancelado e finalização [server-tests/test-playground-handlers.cjs:L95-L155], [server-tests/test-playground-handlers.cjs:L232-L272].

Aceitação recomendada: reidratação com ledger e snapshot divergentes; atualização de pagamento/baixa pelo fluxo comum; pedido excluído; item removido do array; mesa ligada; mesa com pedido comum sem Parquinho; reconexão durante broadcast; tentativa de publicar `parquinho_data` com tenant diferente.

<a id="ficha-play-05"></a>

#### PLAY-05 — Relatório por turno

**Finalidade de negócio**
Permitir ao ADM consultar lançamentos do Parquinho por turno de atendimento, inclusive atravessando meia-noite, com contagem, quantidade, valor, criança, mesa, operador e situação do ledger.

**Entrada UI/rota e atores**
- `PlaygroundReport` é montado na aba de relatórios com `visible={activeTab === 'reports'}` e `defaultShiftStartedAt={shiftStartedAt}` [src/components/Dashboard.tsx:L6017-L6020].
- O card só carrega ao ser aberto/expandido e não faz consulta automática enquanto fechado [src/components/PlaygroundReport.tsx:L36-L44], [src/components/PlaygroundReport.tsx:L69-L73].
- O evento é ADM-only no servidor; operador autenticado recebe falha [src/server/playground.ts:L535-L550].

**Fluxo ponta a ponta**
1. Abrir o card inicializa turno default; clicar “Carregar turno” converte `datetime-local` para ISO e emite `parquinho_get_report` [src/components/PlaygroundReport.tsx:L16-L28], [src/components/PlaygroundReport.tsx:L50-L67], [src/components/PlaygroundReport.tsx:L97-L110].
2. O servidor exige `isAdmin`, deriva tenant da sessão administrativa, normaliza `shiftStartedAt` e lista `parquinho_entries` com igualdade exata de turno [src/server/playground.ts:L535-L547], [src/server/playground.ts:L136-L145].
3. O mesmo tenant é consultado novamente sem filtro para obter turnos distintos; o ACK retorna `entries`, `shiftStartedAt` e `shifts` [src/server/playground.ts:L541-L547].
4. O componente calcula total por `totalPrice`, ativos por `status === 'active'`, quantidade por `quantity` e renderiza a tabela [src/components/PlaygroundReport.tsx:L75-L80], [src/components/PlaygroundReport.tsx:L127-L156].

**Dados, regras e status**
- `shiftStartedAt` é capturado na criação a partir de `config:<tenant>:app.shiftStartedAt`, ou fallback do parâmetro/horário do servidor na função SQL [supabase/migrations/20261116_playground_mode.sql:L231-L245], [supabase/migrations/20261116_playground_mode.sql:L266-L267].
- A consulta usa o turno capturado, não a data civil de `created_at`; por isso uma entrada depois da meia-noite pode continuar no turno anterior [src/server/playground.ts:L541-L547].
- Situações são `active`, `paid`, `finalized`, `removed`, `cancelled`; os rótulos estão em `playgroundEntryStatusLabel` [src/lib/playgroundClient.ts:L218-L225].
- A tabela mostra `tableId`, `createdAt`, `operatorName`, `childName`, `quantity`, `totalPrice` e status [src/components/PlaygroundReport.tsx:L137-L156]. Não há exportação, impressão ou endpoint HTTP de relatório observado.

**Falhas, recuperação e tenant**
- Erro do ACK deixa mensagem no card e não marca relatório como carregado [src/components/PlaygroundReport.tsx:L50-L67], [src/components/PlaygroundReport.tsx:L120-L125].
- Data inválida de turno é omitida do payload; o servidor recorre ao turno corrente do estado. Alterações futuras devem manter o uso de ISO e a igualdade de timezone [src/components/PlaygroundReport.tsx:L24-L28], [src/server/playground.ts:L61-L66].
- O relatório jamais aceita tenant fornecido pelo operador; usa `deps.getTenantId()` após `isAdmin()` [src/server/playground.ts:L535-L543].

**Extensões e testes/cenários de aceitação**
O teste de handlers verifica que o operador não acessa relatório e que o ADM consulta exatamente um turno atravessando meia-noite, excluindo entradas de outro turno [server-tests/test-playground-handlers.cjs:L301-L325]. O teste SQL verifica persistência do turno após mudança de data de criação [scripts/test-playground-migration.mjs:L135-L140].

Aceitação recomendada: ausência de turno usa o turno atual; turno inexistente retorna vazio; status removido/cancelado permanece visível; preço histórico não muda após reprecificação; tenant ADM A não lê entradas do tenant B; lista de turnos não vaza entradas de outro tenant; relatório vazio não mostra total espúrio.

<a id="ficha-play-06"></a>

#### PLAY-06 — Produto reservado e configuração comercial

**Finalidade de negócio**
Expor ao ADM somente três decisões do módulo — ativo/inativo, preço por criança e nome obrigatório — e materializar exatamente um produto gerenciado `Parquinho` em `Outros`, sem confundir o produto legado “PLAY KIDS” ou itens criados pelo estabelecimento.

**Entrada UI e fluxo de configuração**
- `PlaygroundAdminCard` recebe `tenantId`, `pizzariaConfig`, `isCashRegisterOpen` e `updatePizzeriaConfig`, mas persiste o patch por `emitPlaygroundAck(socket, 'update_pizzaria_config', patch)` [src/components/PlaygroundAdminCard.tsx:L12-L24], [src/components/PlaygroundAdminCard.tsx:L37-L49].
- Toggle envia somente `{ parquinhoEnabled }`; salvar preço parseia vírgula/ponto e envia `{ parquinhoPrice }`; checkbox envia `{ parquinhoChildNameRequired }` [src/components/PlaygroundAdminCard.tsx:L52-L60], [src/components/PlaygroundAdminCard.tsx:L75-L135].
- O servidor exige admin via `requireAdmin`, rejeita tenant declarado divergente, combina o patch com a configuração anterior, normaliza campos do Parquinho, persiste `config` antes de broadcast e reconcilia o catálogo [server.ts:L1871-L1923].
- Falha de persistência restaura configuração e menu em memória e tenta restaurar `config` persistido; não anuncia configuração nova em caso de erro [server.ts:L1924-L1932].
- `FirebaseProvider.updatePizzeriaConfig` também envia o evento com tenant/scope e só considera sucesso quando ACK é positivo [src/components/FirebaseProvider.tsx:L780-L799]. O card dedicado usa o patch para não sobrescrever configurações concorrentes [scripts/test-playground-ui.ts:L66-L70].

**Regras de preço e defaults**
- O default do provider é módulo desligado, nome obrigatório e preço `null` [src/components/FirebaseProvider.tsx:L58-L72]. Isso não prova o valor live do tenant.
- `canonicalMoney` converte, rejeita infinito/negativo e arredonda a duas casas; `normalizePlaygroundConfig` sempre calcula `parquinhoProductId = parquinho:<tenant>` no servidor [src/server/playground-core.ts:L63-L75].
- Preço nulo significa “não configurado” e bloqueia lançamento; preço zero é válido tanto no cliente quanto na SQL [src/lib/playgroundClient.ts:L83-L115], [supabase/migrations/20261116_playground_mode.sql:L235-L245].
- Alteração de preço é aplicada ao produto de catálogo para lançamentos novos, mas o item já gravado no pedido/ledger mantém o preço histórico [src/server/playground-core.ts:L195-L209], [server-tests/test-playground-catalog.cjs:L55-L67].
- Desativar bloqueia novos lançamentos e não remove produto, pedidos nem histórico [src/server/playground-core.ts:L195-L209], [src/components/PlaygroundTerminal.tsx:L383-L385].

**Produto canônico e reconciliação**
- `ensurePlaygroundProduct` escolhe categoria existente de tipo `outros` ou nome `Outros`; se não existir, cria uma categoria `Outros` [src/server/playground-core.ts:L140-L149].
- Itens reservados são reconhecidos por `source='parquinho'`, `isParquinho=true` ou IDs `parquinho:*`; cópias reservadas são removidas, mas o item canônico é preservado uma vez na raiz da categoria [src/server/playground-core.ts:L77-L89], [src/server/playground-core.ts:L150-L192].
- O produto gerenciado tem ID `parquinho:<tenant>`, nome `Parquinho`, tipo `outros`, `source='parquinho'`, `isParquinho=true`, `managed=true`, preço canônico, unidade/quantidade de criança 1 e `visible=true` [src/server/playground-core.ts:L174-L191].
- O produto “PLAY KIDS” e itens legados não reservados permanecem independentes; subcategorias não devem reter cópias reservadas [server-tests/test-playground-catalog.cjs:L39-L53].
- Ao carregar tenant, se ativo, o servidor reconcilia o catálogo; ao importar menu/config também chama `synchronizePlaygroundCatalog`. Com módulo inativo, o caminho retorna clone sem alteração [server.ts:L900-L913], [server.ts:L3040-L3066], [src/server/playground-core.ts:L201-L209].

**Bloqueio de alterações manuais**
- O Dashboard não permite adicionar o produto reservado por lançamento comum; informa para usar o aplicativo do operador [src/components/Dashboard.tsx:L3348-L3354], [src/components/Dashboard.tsx:L3496-L3503].
- A UI desabilita arrastar, estoque, visibilidade, edição e exclusão do item gerenciado [src/components/Dashboard.tsx:L5596-L5613], [src/components/Dashboard.tsx:L5620-L5651].
- O servidor define `rejectPlaygroundReserved` e `hasReservedMenuItem`; handlers de produto, categoria, subcategoria, visibilidade, exclusão e estoque rejeitam alterações que atinjam item reservado [server.ts:L1683-L1700], [server.ts:L2587-L2627], [server.ts:L2681-L2704], [server.ts:L2723-L2785], [server.ts:L2805-L2808].
- A proteção por `source/flag` é deliberadamente independente do ID em `isPlaygroundReservedItem`, para que uma cópia importada não vire cobrança normal apenas por trocar o ID no browser [src/server/playground-core.ts:L77-L89].

**Dependências, falhas e pontos de impacto**
- Toda alteração de preço/ativo pode emitir `update_pizzaria_config`, e a ativação ou reprecificação pode emitir `update_menu`; isso impacta Dashboard, garçom, clientes que consomem menu e qualquer cache de catálogo [server.ts:L1912-L1921].
- O servidor salva configuração antes de reconciliação. Se a reconciliação do menu falhar depois da configuração, o bloco de rollback tenta restaurar o config anterior; alteração deve preservar essa ordem [server.ts:L1909-L1932].
- `isPlaygroundReservedItem` é mais amplo que `isPlaygroundItem`: o primeiro protege catálogo por `source`, flag ou IDs prefixados; o segundo exige origem `parquinho` e ID canônico quando recebe tenant [src/server/playground-core.ts:L83-L89], [src/server/playground-core.ts:L211-L212]. Não unificar esses predicados sem revisar compatibilidade de snapshots/importações.
- O caminho de importação mantém a regra de não apagar histórico e não deve reativar qualquer rotina de reset. A variável de deploy não é lida por este domínio.

**Extensões e testes/cenários de aceitação**
Cobertura textual existente: parser de preço, zero válido, `null`, nome, detecção tenant-scoped do item e bloqueio de produto no cliente [scripts/test-playground-ui.ts:L16-L49]. O teste de catálogo verifica deduplicação, preservação de “PLAY KIDS”, item legado de subcategoria, reprecificação e módulo desligado [server-tests/test-playground-catalog.cjs:L34-L75].

Aceitação recomendada: ativar sem categoria `Outros`; ativar com cópia em raiz/subcategoria; importar menu com item reservado falso; desligar sem remover produto/histórico; mudar preço com pedidos antigos; preço zero; preço negativo; dois painéis concorrentes alterando configurações; falha no save de config; falha no save de menu; tentativa de editar o item por evento Socket.IO direto.

<a id="ficha-play-07"></a>

#### PLAY-07 — Ledger, auditoria de baixa/remoção/cancelamento

**Estrutura e finalidade**
`parquinho_entries` é o ledger auditável por lançamento. A migração é aditiva e declara que não há `ON DELETE CASCADE` para preservar auditoria quando pedido/baixa/exclusão ocorrer [supabase/migrations/20261116_playground_mode.sql:L1-L4].

A tabela contém ID, tenant, request ID, pedido/item, mesa, produto/nome, criança, operador, criação, turno, quantidade original, preço original/unitário/total, status, removed_by, reason e `status_changed_at` [supabase/migrations/20261116_playground_mode.sql:L33-L56]. Índices cobrem request, item, turno, pedido e mesa [supabase/migrations/20261116_playground_mode.sql:L58-L67].

**Trigger e transições**
- `parquinho_sync_entry_status` percorre itens `source='parquinho'` que carregam `parquinhoEntryId` [supabase/migrations/20261116_playground_mode.sql:L93-L124].
- `removed=true` vira `removed`; pedido cancelado vira `cancelled`; pedido finalizado/pago vira `finalized`; item pago vira `paid`; caso contrário, `active` [supabase/migrations/20261116_playground_mode.sql:L125-L140].
- Em `DELETE` de pedido, entrada não finalizada/removida/cancelada vira `cancelled`, preservando motivo/ator [supabase/migrations/20261116_playground_mode.sql:L107-L118].
- Em `UPDATE`, item que desaparece do array vira `removed`, com ator/motivo padrão de sistema se ausentes [supabase/migrations/20261116_playground_mode.sql:L143-L161].
- Trigger: `AFTER INSERT OR DELETE OR UPDATE OF items, status ON public.orders` [supabase/migrations/20261116_playground_mode.sql:L166-L169].

**Permissões e tenant**
- RLS é habilitado em operators e entries; `anon`/`authenticated` perdem acesso e somente `service_role` recebe grant/policy [supabase/migrations/20261116_playground_mode.sql:L69-L87].
- A função de cobrança também é revogada para `PUBLIC`, `anon` e `authenticated`, com execução concedida apenas a `service_role` [supabase/migrations/20261116_playground_mode.sql:L332-L335].
- A própria função filtra entrada existente, operador, pedido e mesa por `tenant_id`, e o trigger atualiza entry com `tenant_id` do pedido [supabase/migrations/20261116_playground_mode.sql:L213-L229], [supabase/migrations/20261116_playground_mode.sql:L134-L140].

**Integração e lacunas observáveis**
- O relatório lê o ledger, e a projeção combina ledger com snapshots de pedidos; portanto, qualquer alteração de status no fluxo ordinário deve manter o `source` e `parquinhoEntryId` no item para o trigger encontrar a entrada [src/server/playground-core.ts:L223-L249], [supabase/migrations/20261116_playground_mode.sql:L122-L140].
- O ledger não é um mecanismo de pagamento separado. Não há evento de pagamento do Parquinho nem integração Stone no domínio examinado; pagamento/baixa usa o pedido comum e apenas sincroniza status.
- O código inclui caminho Supabase (`db.from`/RPC) e caminho PostgreSQL (`pgPlayground*`); a disponibilidade real depende da migração e do modo de persistência escolhido [src/server/playground.ts:L108-L173], [src/db-pg.ts:L316-L393].

**Testes/cenários de aceitação**
O script de migração descreve cobertura de alteração para `paid`/`finalized`, remoção, cancelamento, histórico, preservação da conta e restrições de acesso direto [scripts/test-playground-migration.mjs:L127-L160]. Isso é evidência do cenário codificado, não aprovação operacional; não foi executado nesta análise.

Aceitação recomendada: pagamento parcial, finalização, cancelamento do pedido, remoção explícita do item, remoção por snapshot, exclusão do pedido, retry idempotente após mudança de preço e leitura de relatório após cada transição.

<a id="ficha-play-08"></a>

#### PLAY-08 — Isolamento de tenant, capability gate e bloqueios

**Fronteira de conexão**
`server.ts` classifica `isPlaygroundConnection` quando `handshake.query.app === 'parquinho'`; a conexão dedicada não entra na sala `tenant:<tenant>` e é impedida de usar `admin_connect` [server.ts:L1355-L1378]. O servidor registra `registerPlaygroundSocketHandlers` com `isDedicatedConnection`, estado/tenant, persistência, serializador de comando e função de admin [server.ts:L1702-L1719].

O middleware `socket.use` roda antes dos listeners. Para socket dedicado, permite somente a allowlist de operador e os três eventos ADM explicitamente nomeados; evento oculto legado, pedido, pagamento, cozinha, impressão ou inicialização é rejeitado [server.ts:L1721-L1733], [src/server/playground-core.ts:L324-L326]. O fato de o evento ADM passar pela capability gate não concede acesso por si: cada handler também testa `isAdmin()`.

**Proteções em camadas**
1. **Rota/tenant:** terminal recebe tenant da URL; `getDedicatedTenant` compara query e payload e rejeita divergência [src/App.tsx:L555-L559], [src/server/playground.ts:L293-L302].
2. **Sala:** após login/resume, `switchPlaygroundTenant` remove salas `tenant:*`/`playground:*` antigas, entra em `playground:<tenant>` e marca a conexão [src/server/playground.ts:L68-L85].
3. **Sessão:** token é ligado a tenant/operator/socket e validado com expiração e status atual [src/server/playground.ts:L218-L285], [src/server/playground.ts:L399-L424].
4. **Persistência:** queries de operators/entries usam `tenant_id`; SQL bloqueia operador por `(tenant_id,id)` e request por `(tenant_id,request_id)` [src/server/playground.ts:L108-L145], [supabase/migrations/20261116_playground_mode.sql:L213-L229].
5. **Dados projetados:** somente entries com produto canônico do tenant entram na resposta; pedidos/menu completos não entram [src/server/playground-core.ts:L286-L320], [server-tests/test-playground-handlers.cjs:L137-L145].
6. **ADM:** eventos de operadores/relatório usam tenant da sessão admin, não `tenantId` do browser [src/server/playground.ts:L503-L505], [src/server/playground.ts:L517-L519], [src/server/playground.ts:L538-L543].
7. **Banco:** RLS/grants removem leitura direta por `anon` e `authenticated` [supabase/migrations/20261116_playground_mode.sql:L69-L91].

**Dependências e observações de segurança operacional**
- A tabela de operadores contém `password_hash`, mas o contrato público passa por `publicOperator`; não incluir selects/ACKs novos sem revisar a sanitização [src/server/playground-core.ts:L122-L132].
- O caminho Supabase legado usa `select('*')` internamente em handlers, mas a saída pública continua mapeada; não transformar esse retorno interno em resposta direta [src/server/playground.ts:L102-L112], [src/server/playground.ts:L119-L125].
- A conexão dedicada não é autenticação administrativa. Não usar token do Parquinho, UUID do QR ou sessão Socket.IO como prova de owner para qualquer endpoint fiscal/administrativo.
- Não foi observado endpoint REST de Parquinho, envio de e-mail fiscal, emissão fiscal, pagamento ou integração Stone no escopo. Não prometer essas capacidades em uma alteração de UI.

**Testes/cenários de aceitação**
A suíte de handlers verifica allowlist positiva/negativa, token cross-tenant, limpeza de sala e perda de conexão autorizada após inativação [server-tests/test-playground-handlers.cjs:L274-L333]. O teste SQL verifica que roles de browser não leem tabelas privadas nem executam a RPC [scripts/test-playground-migration.mjs:L150-L160]. Não foram executados testes nem validação live.

Aceitação recomendada: socket `app=parquinho` tentando `admin_connect`; emitir `new_order`, `pay_order`, `request_init_data`, evento de impressão ou cozinha; query/body tenant divergente; token de tenant A no tenant B; sessão aprovada tornada inativa entre duas operações; socket antigo reconectado depois de novo socket; tentativa direta via Supabase anon/authenticated.

<a id="ficha-play-09"></a>

#### PLAY-09 — Testes, operação e plano de mudança segura

**Evidência existente (não executada nesta análise)**
- `scripts/test-playground-ui.ts` verifica helpers de preço/nome/item, rota, ausência do socket/provider compartilhado, sessionStorage, pending form, guards do card e referências de integração [scripts/test-playground-ui.ts:L16-L74].
- `server-tests/test-playground-handlers.cjs` contém cenários in-memory de projeção, cadastro/aprovação, validação, idempotência, falha de RPC, ocupação, sessão, relatório, allowlist e catálogo [server-tests/test-playground-handlers.cjs:L360-L375].
- `server-tests/test-playground-catalog.cjs` cobre produto reservado/deduplicação/repreço/desativação [server-tests/test-playground-catalog.cjs:L34-L75].
- `scripts/test-playground-migration.mjs` usa PGlite em memória e explicita não usar `DATABASE_URL`/segredos; exercita a migração, RPC, RLS, ledger e auditoria [scripts/test-playground-migration.mjs:L1-L8], [scripts/test-playground-migration.mjs:L150-L162].
- `package.json` não expõe script npm dedicado a esses testes; os arquivos devem ser tratados como scripts explícitos, não como prova de `npm test` [package.json:L1-L18].

**Não verificado / dependente de implantação**
- Execução da migração `20261116_playground_mode.sql` no Supabase live não é observável no snapshot; a documentação de implantação diz que a confirmação live continua pendente [docs/modo-parquinho-kds-implantacao.md:L3-L8].
- Configuração real de tenant, preço, caixa, turno, quantidade de mesas, modo PostgreSQL/Supabase e réplica Easypanel não foi consultada.
- Login real de operador, reconexão real, concorrência real, pagamento/baixa real, impressão, emissão fiscal e hardware não foram executados; não declarar aprovação operacional.
- O snapshot contém comentários/documentação de validação local, mas eles não substituem ACK/runtime/DB observados nesta análise [docs/modo-parquinho-kds-implantacao.md:L41-L49].

**Plano seguro para alterações**
1. **Preservar contratos:** antes de mudar qualquer tela, localizar todos os consumidores dos símbolos/eventos acima. Não trocar `requestId`, `parquinhoEntryId`, `source`, `parquinho:<tenant>` ou status sem atualizar SQL, projeção, trigger e relatório.
2. **Alterar primeiro tipos/normalizadores:** atualizar `playgroundTypes.ts`, `normalizePlaygroundConfig`, `canonicalMoney`, `isValidEntryStatus` e helpers; manter preço do pedido histórico imutável.
3. **Alterar persistência em conjunto:** qualquer campo novo de operator/entry exige migração aditiva, grant/RLS, adaptadores `db-pg.ts` e caminho `db.from`/RPC; não executar em banco real nesta fase.
4. **Preservar ordem de confirmação:** config: persistir → reconciliar catálogo → atualizar estado → broadcast → ACK; lançamento: validar/lock → gravar order+ledger+mesa → atualizar estado → broadcasts → ACK.
5. **Preservar isolamento:** nenhum socket dedicado deve entrar em `tenant:<tenant>` nem receber `init_data`/pedido completo; manter allowlist e `requireApprovedSession`.
6. **Preservar recuperação:** não limpar `sessionStorage` pending antes do ACK positivo; não reenviar automaticamente após timeout; manter retry com o mesmo request ID para a operação unitária.
7. **Validar em banco descartável:** usar apenas fixtures fictícias e isoladas; cobrir mudança de preço, reexecução, falha de persistência, trigger de pedido, RLS e dois tenants. Não rodar `scripts/test-playground-migration.mjs` contra banco live.
8. **Validar integração vizinha sem expandir escopo:** confirmar apenas a presença de criança/operador no Dashboard/Waiter, status no relatório e classificação KDS; não alterar pagamentos, fiscal, Stone, e-mail fiscal ou impressão como efeito colateral.
9. **Deploy:** após merge autorizado, o caminho habitual é Easypanel; não inferir publicação a partir de merge. Confirmar build/health e migração separadamente, sem reset e mantendo `PDV_TEST_RESET_ON_DEPLOY=false`.

### 17.14 OPS — Deploy, testes, segurança e operação de suporte

<a id="ficha-ops-01"></a>

#### OPS-01 — Build, artefatos, health, versão e PWA cache

**Finalidade de negócio**
Produzir, em um mesmo build, o servidor Node/Socket.IO e o frontend Vite/PWA com um identificador opaco de compilação, informar a versão ao suporte e evitar que abas antigas atualizem silenciosamente durante uma operação. **Implementado no código.**

**Atores/permissões**
Build executado pelo pipeline/operador de imagem; runtime público pode consultar health/version. Não há autenticação em `GET /api/health` e `GET /api/version`; essa publicidade é intencional no código e deve ser tratada como metadado operacional, não como autorização.

**Entradas, rotas e símbolos**

- `npm run build` executa `build:server` e depois `vite build`; `npm run build:server` compila `server.ts` para `server.js`; `npm start` somente executa `server.js` pré-existente [package.json:L6-L14].
- `scripts/build-info.mjs`: `prepareBuildInfo`, `validateBuildInfo`, `loadBuildInfo`; grava `.build-info.json` com `buildId` UUID, `version` derivada de `package.json` + SHA curto e `builtAtISO` [scripts/build-info.mjs:L87-L119].
- `scripts/build-server.mjs`: injeta `__BUILD_ID__`, `__BUILD_VERSION__`, `__BUILD_TS__` no bundle do servidor [scripts/build-server.mjs:L9-L36].
- `vite.config.ts`: injeta as mesmas constantes no frontend, gera PWA com `registerType: 'prompt'`, `skipWaiting: false`, `clientsClaim: true`, fallback SPA negando `/api` e `/socket.io` [vite.config.ts:L20-L47].
- `GET /api/health` responde `{status:"ok"}` [server.ts:L4388-L4390].
- `GET /api/version` envia `Cache-Control: no-store` e `{...appVersion, pr: LATEST_PR}` [server.ts:L4714-L4717].
- Socket.IO publica `server_version`, `app_version` no connect e responde `request_app_version` com `app_version` [server.ts:L1346-L1353].
- `src/version.ts` contém `LATEST_PR = 353`, valor numérico de compatibilidade legada [src/version.ts:L1-L1].

**Fluxo**
1. O build lê versão e Git SHA, gera UUID/timestamp, grava `.build-info.json` e compila `server.ts` para `server.js`.
2. Vite lê o mesmo metadata e incorpora os valores no bundle frontend.
3. Ao conectar Socket.IO, o cliente recebe `server_version` legado e `app_version` estruturado; se perdeu o primeiro evento, emite `request_app_version` e recebe novamente.
4. O suporte pode consultar `/api/version` sem cache; o healthcheck da imagem tenta uma rota diferente, descrita em OPS-02.
5. `UpdateBanner` compara `buildId` exato, sem ordenação semântica; a atualização efetiva passa por `src/lib/appUpdate.ts`, que aguarda instalação/ativação do Service Worker e só chama o reload do callback manual [src/lib/appUpdate.ts:L7-L11, L69-L84].

**Dados/estado e invariantes**

- `buildId` é opaco: igualdade exata significa mesmo build; qualquer string não vazia diferente significa build diferente.
- `LATEST_PR` somente mantém compatibilidade com servidores antigos; não deve governar a versão nova.
- `index.html`, `sw.js` e `workbox-*` recebem `no-cache/no-store`; assets hash recebem `max-age=31536000, immutable` [server.ts:L7882-L7908].
- O build deve ser servidor + frontend da mesma compilação; publicar um lado sem o outro produz `app_version`/bundle incompatíveis. **Regra operacional documentada, não verificada em execução.**

**Falhas, recuperação e lacunas**

- Se `package.json` não tiver versão, metadata inválido ou JSON corrompido, o build/loader lança erro [scripts/build-info.mjs:L15-L28, L60-L79, L99-L118].
- `npm start` não recompila; iniciar uma imagem/artefato antigo não aplica a remoção do reset automático. **Dependente de implantação.**
- O Dockerfile usa `HEALTHCHECK ... http://localhost:3001/health`, mas o servidor implementa apenas `/api/health` neste snapshot [Dockerfile:L18-L20; server.ts:L4388-L4390]. Isso pode marcar o container como unhealthy mesmo com o servidor respondendo. **Lacuna observável; não verificada em execução.**
- `UpdateBanner` tem um caminho de limpeza pré-update real, documentado em OPS-09; o teste `scripts/test-app-update.cjs` cobre o helper/PWA, mas não impede essa ação de negócio.

**Extensões e aceitação recomendada**

- Extensão: uma única fonte de `buildId` no pipeline; endpoint/healthcheck devem compartilhar a mesma rota ou o healthcheck deve apontar para `/api/health`.
- Aceitação: build novo altera `buildId` nos dois bundles; `/api/version` é `no-store`; healthcheck recebe 2xx; uma aba com operação em andamento não recarrega sem clique; build igual não mostra update.
- Testes existentes: `scripts/test-app-update.cjs` valida comparação, instalação, ativação e falhas sem reload [scripts/test-app-update.cjs:L85-L113, L115-L221]; `scripts/test-update-notification-browser.cjs` usa HTTP/Socket.IO loopback, React/DOM e oito cenários sem banco [scripts/test-update-notification-browser.cjs:L4-L15, L366-L464]; `scripts/test-pwa-activation-browser.cjs` usa Chromium/Service Workers reais, mas fixture isolada [scripts/test-pwa-activation-browser.cjs:L4-L21]. Não foram executados.

<a id="ficha-ops-02"></a>

#### OPS-02 — Topologias Docker, Easypanel e VPS

**Finalidade e atores**
Oferecer duas implantações alternativas: uma aplicação única atrás de Caddy (descrita como produção/VPS e compatível com o modelo Easypanel) e uma stack VPS de cinco clientes com PostgreSQL isolado e Nginx. O operador de deploy administra imagem, variáveis, proxy, volumes, certificados e réplicas. **Configuração documentada; existência/estado live não verificados.**

**Topologia A — `docker-compose.prod.yml`/Caddy**

- Serviço `fechaconta` constrói o Dockerfile raiz, usa `restart: unless-stopped`, injeta `NODE_ENV`, `GEMINI_API_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `ALLOWED_ORIGINS`, `GOOGLE_APPLICATION_CREDENTIALS`, expõe internamente `3000` e monta `service-account.json` read-only e volume `order_counter` [docker-compose.prod.yml:L6-L36].
- Caddy publica 80/443/HTTP3 e faz `reverse_proxy fechaconta:3000` [docker-compose.prod.yml:L38-L61; Caddyfile:L4-L9].
- `server.ts` fixa `const PORT = 3001` e escuta `0.0.0.0` [server.ts:L145-L145, L7915-L7917]. Logo, há uma divergência objetiva: Compose/Caddy encaminham para 3000, enquanto o runtime escuta 3001. **Não verificado em execução; deve bloquear uma publicação até confirmar qual contrato será corrigido.**
- O Dockerfile recompila no estágio builder (`npm ci`, `npm run build`), copia `server.js`, `dist`, dependências e agente; declara `PDV_TEST_RESET_ON_DEPLOY=false` [Dockerfile:L1-L17].

**Topologia B — `docker/docker-compose.yml`/Nginx/VPS**

- Define `nginx`, cinco pares `postgres-N` + `pdv-N`, volumes `pg-data-1..5`, rede `pdv-net` e `watchtower` [docker/docker-compose.yml:L8-L39, L40-L73, L210-L221].
- Cada app usa `DATABASE_URL` para seu PostgreSQL, `SUPABASE_URL`/`SUPABASE_ANON_KEY` opcionais, `ALLOWED_ORIGINS` por domínio e `NODE_ENV=production`; o servidor escolhe PostgreSQL quando `DATABASE_URL` existe [docker/docker-compose.yml:L59-L72; server.ts:L147-L175].
- PostgreSQL tem `pg_isready` healthcheck e o app depende de `service_healthy` [docker/docker-compose.yml:L41-L57, L70-L72].
- Nginx termina HTTP→HTTPS, usa certificados montados, preserva Upgrade/Connection para Socket.IO, encaminha cada domínio para `pdv-app-N:3001` e usa `proxy_read_timeout 86400` [docker/nginx.conf:L10-L42].
- `watchtower` monta `/var/run/docker.sock`, consulta a cada 300 s e limpa imagens antigas [docker/docker-compose.yml:L210-L221]. Isso é atualização automática dependente de imagem/registro; conflita operacionalmente com o guia que prescreve `git pull` + build manual. **Não assumir que esteja habilitado em ambiente habitual.**

**Runbook documentado e divergências**

- `DEPLOY.md` documenta cinco instâncias, banco por cliente, clone, `.env`, build/up, DNS, Certbot, logs, restart, atualização, backup e provisionamento [DEPLOY.md:L1-L9, L27-L67, L96-L161].
- O guia usa nomes `pdv-cliente-N`/`postgres-cliente-N`, mas Compose cria `pdv-app-N`/`pdv-db-N` [DEPLOY.md:L98-L106, L141-L151; docker/docker-compose.yml:L41-L44, L59-L62].
- O guia anuncia backups em `/opt/pdv-backups/YYYY-MM-DD/` por 7 dias, enquanto `docker/backup.sh` grava em `/opt/pdv/backups/YYYY-MM-DD/` e remove diretórios com mais de 30 dias [DEPLOY.md:L130-L152; docker/backup.sh:L5-L23].
- O guia diz que a imagem é `sis-pdv:latest`; Compose usa `${PDV_IMAGE:-sis-pdv-flow:latest}` [DEPLOY.md:L46-L53; docker/docker-compose.yml:L59-L60].
- O `provision.sh` apenas acrescenta `DB_PASSWORD_N`/`DOMAIN_N` ao `.env` e instrui edição manual do Compose/Nginx/certificado; não cria serviços de forma automática [docker/provision.sh:L6-L41].

**Dados/estado, falhas e aceitação**

- Volumes PostgreSQL/Caddy são o mecanismo de persistência da topologia Docker; a preservação depende de não remover volumes e de backups externos. **Dependente de configuração.**
- `restart: unless-stopped` não é estratégia de zero-downtime nem coordenação distribuída.
- Runbook de Easypanel em `docs/estabilidade-pdv-teste.md` exige uma réplica e Zero Downtime desativado; o snapshot não prova a configuração do serviço [docs/estabilidade-pdv-teste.md:L3-L14].
- Aceitação antes de merge/deploy: escolher uma topologia; corrigir porta/health; alinhar nomes/path do runbook; confirmar réplica=1, zero-downtime desabilitado e `PDV_TEST_RESET_ON_DEPLOY=false`; confirmar que todos os volumes e certificados são os esperados.
- A alteração costuma impactar: `server.ts`/Socket.IO, agente de impressão, PWA cache, backups, banco e todos os clientes simultâneos.

<a id="ficha-ops-03"></a>

#### OPS-03 — Startup, carga, persistência single-writer e shutdown

**Finalidade e atores**
Carregar o estado do tenant do PostgreSQL local ou Supabase, manter cópia em memória, serializar alterações e drenar writes no shutdown. Administrador/garçom/cliente autenticado dependem da barreira de carga; o processo de deploy depende do `SIGTERM` gracioso. **Implementado no código, com diferenças entre os modos de banco.**

**Entrada e fluxo de boot**

1. `startServer()` cria Express/HTTP/Socket.IO, inicia telemetria e conta requests `/api`; escolhe PostgreSQL quando `DATABASE_URL` existe, ou Supabase service-role quando não existe [server.ts:L119-L175].
2. No modo Supabase, chama `agendarBackupDiario(db)` no startup; no PostgreSQL, inicializa pool [server.ts:L147-L175].
3. `loadFromSupabase()` carrega `default` no modo Supabase; PostgreSQL usa `pgLoad('default')` [server.ts:L619-L749].
4. O servidor só começa a escutar depois de `startupReady = loadFromSupabase().then(() => seedBebidasSubcategories('default'))` e `await startupReady` [server.ts:L7911-L7917].
5. Admin Socket.IO autentica o token com `db.auth.getUser`, deriva `tenantId = user.id`, troca a sala, aguarda `loadTenantIfNeeded`, marca `authContext.ready=true` e envia `init_data` [server.ts:L1366-L1422]. Garçom recebe fluxo separado e comandos aguardam prontidão.

**Estado e persistência**

- `TenantState` contém `orders`, `tables`, `comandas`, `waiters`, `menu`, `stock`, `stockLog`, pizza, caixa, configs, sockets e `loaded` [server.ts:L191-L215].
- Supabase lê explicitamente `tenant_id` em waiters/orders/tables/comandas/menu/stock/pizzas/configs e aguarda writes antes/depois dos SELECTs; se a revisão mudar, repete a leitura [server.ts:L751-L784].
- Snapshot vazio de menu é autoritativo e não dispara seed/cópia automática [server.ts:L795-L810]. Pedidos são carregados integralmente, incluindo históricos e Teste de Fogo [server.ts:L812-L828].
- Reparo de mesa/comanda ocupada sem pedido ativo libera apenas o vínculo inconsistente, mantendo pedidos; usa `commitCriticalOrderState` [server.ts:L940-L965]. Esse é um reparo de integridade, não limpeza de histórico.
- PostgreSQL usa `pgLoad` por tenant, queries parametrizadas e mapeamentos das tabelas `orders`, `tables`, `comandas`, `waiters`, `menu`, `stock`, `config`, `pizza_flavors`, `pizza_crusts` [src/db-pg.ts:L228-L266].

**Single-writer e barreiras**

- `clonePersistenceData`, `_tenantWriteTails`, `_tenantWriteRevisions`, `waitForTenantWrites`, `saveToSupabase` e `enqueueWrite` copiam snapshots, serializam por `tenant:collection:id`, drenam debounce e evitam leitura antiga atropelando lançamento novo [server.ts:L356-L486].
- `withTenantCommand` serializa comandos por tenant e atualiza a projeção Parquinho depois da durabilidade [server.ts:L488-L516].
- `commitCriticalOrderState` amarra pedido/mesa/comanda à mesma cauda e emite `orderWrites` após commit [server.ts:L518-L543].
- O teste isolado de persistência cobre mutação após enqueue, debounce antes de reload, erro observável e IDs iguais em tenants distintos [server-tests/test-persistence-races.cjs:L80-L140].

**Backup local e contador**

- O contador diário usa `/tmp/sistema-pdv-flow-order-counter.json`; no PostgreSQL ele também persiste `dailyCounter`/`lastOrderDate` em `config` [server.ts:L1122-L1160].
- No modo PostgreSQL, `data/local-state.json` é um backup de processo com debounce de 800 ms; restaura orders/tables/comandas/waiters/menu/stock/log/caixa/config, mas só substitui arrays quando têm elementos [server.ts:L1185-L1240]. Não é substituto de dump PostgreSQL: não tem retenção, criptografia, checksum, tenant múltiplo ou restore transacional. **Inferência operacional a partir do código.**
- O Compose de produção monta `order_counter` em `/tmp`; a stack VPS não declara volume equivalente para o app. **Dependente da topologia escolhida.**

**Shutdown e recuperação**

- `SIGTERM`/`SIGINT` fecham HTTP, drenam timers/payloads e esperam writes em voo por até 8 s antes de sair [server.ts:L7919-L7952].
- Falha de write no shutdown é logada; o processo continua após o limite. O deploy deve evitar sobreposição de réplicas porque filas e estado são por processo [docs/estabilidade-pdv-teste.md:L8-L14].
- Aceitação: iniciar com fixture de banco vazio/não vazio, confirmar snapshot por tenant, falha de leitura mantém estado visível e `loaded=false`, writes pendentes são drenados, nenhum comando cruza tenant, e `SIGTERM` não abandona payload dentro do limite.

<a id="ficha-ops-04"></a>

#### OPS-04 — Backup, restore, exportação e migração

**DOM-04A — Backup Supabase Storage**

**Finalidade/atores:** backup do servidor usando service-role; admin pode listar, baixar e disparar manualmente. **Implementado no código, condicionado a `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` e bucket Storage.**

**Dados/efeitos:** o snapshot contém todos os registros das tabelas críticas e pode conter PII/fiscal; não deve ser exposto no browser além da URL assinada temporária. A rota de download retorna URL assinada, não o conteúdo diretamente.

**DOM-04B — Backup PostgreSQL VPS**

- `docker/backup.sh` cria `/opt/pdv/backups/YYYY-MM-DD`, percorre `pdv-db-1..5`, executa `pg_dump -U pdv pdv | gzip`, grava `clienteN.sql.gz` e remove diretórios com mais de 30 dias [docker/backup.sh:L1-L23].
- `DEPLOY.md` orienta cron diário às 03h e restauração via `gunzip | docker exec -i ... psql`; o path e os nomes de container do documento divergem do script/Compose [DEPLOY.md:L130-L152].
- O script não usa `set -o pipefail`; um `pg_dump` falho pode deixar gzip com saída e o script registrar uma linha de backup. **Lacuna observável, não verificada em execução.**
- Aceitação: `pg_dump` falho deve resultar em status não-zero/alerta; cada arquivo deve ter checksum, tamanho, contagem e teste de restore em banco descartável; cron deve escrever log em path real.

**DOM-04C — Exportação e migração Supabase→PostgreSQL**

- `docker/export-supabase-backup.js` exige os nomes `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY`, faz `.select('*')` sem paginação em uma lista fixa de tabelas e sempre grava JSON local; em erro de tabela grava lista vazia e continua [docker/export-supabase-backup.js:L20-L42, L44-L77]. Isso pode produzir backup parcial apresentado como arquivo completo. **Código implementado, segurança/escala dependentes de operação.**
- `docker/migrate-from-supabase.js` busca tabelas sem paginação e usa helper genérico `INSERT INTO ${table} (id,data)`, incompatível com o `docker/init.sql` que define colunas explícitas (`orders`, `tables`, etc.) [docker/migrate-from-supabase.js:L42-L55; docker/init.sql:L4-L80]. Também usa default local se `DATABASE_URL` faltar [docker/migrate-from-supabase.js:L23-L34]. Classificar como **legado/inativo/não verificado**; não usar para uma migração de preservação sem revisão.
- A migração deve preservar tenant IDs e chaves compostas; o script legado não demonstra isso. Qualquer alteração nesse fluxo impacta auth, pedidos, catálogo, caixa e relatórios.

<a id="ficha-ops-05"></a>

#### OPS-05 — Seed, correções e resets manuais

**DOM-05A — Seed/correção via Dashboard**

**Atores:** administrador autenticado; o frontend usa `fetchWithAdminAuth` para a allowlist privada [src/components/Dashboard.tsx:L1089-L1090]. As ações aparecem nos botões de configurações com avisos de sobrescrita/cancelamento [src/components/Dashboard.tsx:L8216-L8228].

**`/api/fix-tables`**

- Clique `handleFixTables` envia `POST /api/fix-tables` com `tenantId`; mostra toast com pedidos cancelados e mesas liberadas [src/components/Dashboard.tsx:L1781-L1789].
- Servidor exige `tenantId` e `requireAdminHttp`, percorre todos os pedidos ativos, marca-os `finalizada` + `forceReleased`, libera mesas/comandas e faz writes/broadcasts [server.ts:L6965-L7018].
- A rota usa `saveToSupabase(...).catch(() => {})` sem aguardar, portanto resposta `{ok:true}` pode ocorrer antes da durabilidade e falha pode ser silenciosa. **Lacuna de confiabilidade; não verificada.**
- Regra: uso emergencial explícito, nunca durante deploy automático; preservar histórico significa marcar/finalizar, não deletar, mas retirar pedido ativo dos relatórios pode ser efeito de negócio.

**`/api/seed-menu`**

- Clique envia `POST /api/seed-menu`; servidor exige owner do tenant e faz upsert de `MENU_CATEGORIES`, substitui `st.menu` e emite `update_menu` sem recarregar caixa [src/components/Dashboard.tsx:L1792-L1801; server.ts:L6866-L6892].
- Sobrescreve categorias/produtos customizados. O próprio botão avisa que substitui o cardápio atual [src/components/Dashboard.tsx:L8222-L8222].
- Erros retornados pelo SDK Supabase não são conferidos individualmente antes de responder sucesso. **Lacuna observável.**

**`/api/seed`**

- Clique abre modal, chama `POST /api/seed`, depois emite `reset_system` e, sem aguardar ACK, emite `bulk_import` com menu padrão; a UI marca concluído [src/components/Dashboard.tsx:L1803-L1833].
- O endpoint apaga `orders`, `stock`, `pizza_flavors`, `pizza_crusts` do tenant, upserta 40 mesas/50 comandas/menu/pizzas/config e depois reseta memória de **todos** os tenants carregados em `tenants.forEach`, emitindo snapshots vazios para cada sala [server.ts:L6767-L6833]. Essa última abrangência é um efeito colateral de isolamento operacional que precisa ser corrigido/confirmado antes de permitir uso em multi-tenant.
- A rota não verifica cada objeto `{data,error}` do SDK; um erro parcial pode não impedir sequência/retorno de sucesso. **Lacuna observável.**
- Não deve ser usado em contas reais sob a política de preservação. O botão ainda o descreve como configuração inicial/reset de teste [src/components/Dashboard.tsx:L8228-L8228].

**`reset_system`**

- Socket protegido por administrador autenticado e tenant; limpa orders em memória, zera log de estoque, libera mesas/comandas e fecha caixa [server.ts:L4089-L4144].
- No Supabase, não apaga pedidos: atualiza ativos para `finalizada`, libera vínculos, zera stockLog e salva config [server.ts:L4122-L4131]. No modo PostgreSQL, o bloco de persistência direto está condicionado a `if (db)`, portanto a mesma garantia durável não está demonstrada para `USE_POSTGRES=true`. **Diferença de modo; não verificada.**
- Emite `update_orders`, `update_stock_log`, `update_tables`, `update_comandas`, `update_cash_register`; não oferece ACK estruturado para a UI que o dispara.

**`bulk_import`**

- Socket `bulk_import` exige admin, substitui menu/config/estoque, sincroniza sabores/bordas, limpa/regrava catálogo e emite `import_complete`; PostgreSQL aguarda partes críticas, e falha restaura menu/config anteriores em memória [server.ts:L2989-L3082].
- Usado imediatamente após `/api/seed` pelo Dashboard; alteração impacta catálogo, estoque, Parquinho e consumidores do `update_menu`.

**DOM-05B — Seed legado Firestore**

`src/lib/seed.ts` exporta `seedDatabase`, limpa `orders`, `waiters`, `stock`, `pizzaFlavors`, `pizzaCrusts` e regrava defaults de mesas/comandas/menu/config [src/lib/seed.ts:L19-L116]. O Dashboard ainda importa o helper, mas o fluxo atual chama API/Socket em vez de `seedDatabase` [src/components/Dashboard.tsx:L1803-L1818]. Classificar o helper como **legado/inativo**, sem usar como referência de segurança; as regras Firestore atuais são permissivas [firestore.rules:L1-L8] e não representam o runtime Supabase/Socket.IO.

**DOM-05C — Seed automático de bebidas**

`seedBebidasSubcategories('default')` é chamado após startup; só adiciona subcategorias/produtos quando encontra categoria de bebidas sem subcategorias, grava menu e emite `update_menu` [server.ts:L996-L1120, L7911-L7914]. É uma mutação automática de catálogo no boot, embora a política tenha removido cópia automática de catálogos; deve permanecer idempotente e limitada ao caso explicitamente permitido ou ser transformada em migração/admin action. Não é reset de pedidos, mas pode impactar cadastro e consumidores de catálogo.

**Aceitação recomendada**

- Confirmar que deploy/restart nunca chama `/api/seed`, `reset_system`, `force_release_all_tables`, `/api/fix-tables` ou `bulk_import`.
- Para cada ação manual: tenant divergente→403; token ausente→401; erro de persistência→não anunciar sucesso; IDs/pedidos históricos permanecem; somente tenant alvo recebe broadcast; UI aguarda ACK.
- Testar menus customizados, pedidos ativos, pagamentos parciais, registros de caixa e Parquinho antes/depois em banco descartável.

<a id="ficha-ops-06"></a>

#### OPS-06 — Testes isolados, AST, WASM e fixtures

**Implementação**
Não há script `test` no `package.json`; há `lint: tsc --noEmit`, build e muitos executáveis independentes [package.json:L6-L15]. **Implementado como coleção de testes; não há runner central.**

**Testes mais relevantes ao domínio**

- `server-tests/test-table-reset.cjs`: extrai por AST a carga real de `server.ts`, usa fixtures locais, cobre matriz de env/build/marcador, preserva pedidos/itens/pagamentos/entregas, falha de leitura e reparo não destrutivo; garante helper/reset automático removido e `false` nos Dockerfiles/env examples [server-tests/test-table-reset.cjs:L4-L7, L160-L242]. É o guard principal da política de preservação.
- `server-tests/test-persistence-races.cjs`: mocks Supabase, sem app/rede/banco real; cobre single-writer, debounce antes de reload, erro e isolamento [server-tests/test-persistence-races.cjs:L4-L10, L80-L140].
- `server-tests/test-server-race-flows.cjs`: extrai handlers reais; cobre dois launches/aditamentos concorrentes, carga antes de `init_data`, tenant escopado e metadados de build [server-tests/test-server-race-flows.cjs:L4-L7, L160-L239].
- `server-tests/test-admin-http-auth.cjs`: fake `getUser`; cobre token válido/forjado/ausente/opaco, tenant estrangeiro e Auth indisponível, além da presença das rotas privadas/públicas [server-tests/test-admin-http-auth.cjs:L16-L21, L30-L80].
- `scripts/test-admin-http-client.cjs`: contrato de transportes, Bearer só em same-origin private allowlist e download sem URL token [scripts/test-admin-http-client.cjs:L12-L23, L25-L55].
- `scripts/test-auth-proxy-scope.cjs`: fake fetch/storage; cobre refresh concorrente com troca de conta, logout e rotação de token sem ressuscitar sessão [scripts/test-auth-proxy-scope.cjs:L3-L5, L14-L46].
- `scripts/test-client-connection-guards.cjs` e `scripts/test-provider-auth-recovery.cjs`: readiness, limpeza de listeners, sala tenant, perda de autorização, resync, reconexão, troca de tenant e ausência de replay de mutação [scripts/test-client-connection-guards.cjs:L4-L10, L15-L27, L85-L100; scripts/test-provider-auth-recovery.cjs:L126-L162].
- `scripts/test-order-command-client.cjs`: bloqueia envio sem prontidão, timeout sem retry, escopo tenant/socket/lifecycle e rejeição antes de efeitos fiscais/impressão [scripts/test-order-command-client.cjs:L1-L4, L103-L202].
- `scripts/test-tenant-scoped-primary-keys.mjs` + `scripts/test-tenant-scoped-primary-keys.sql`: PostgreSQL-WASM descartável, nunca `DATABASE_URL`/Supabase; cobre rollback por índice/FK, coexistência de IDs por tenant, preservação e idempotência [scripts/test-tenant-scoped-primary-keys.mjs:L3-L11, L41-L69, L97-L116].
- Atualização/PWA: `scripts/test-app-update.cjs`, `test-update-notification-browser.cjs`, `test-pwa-activation-browser.cjs`; usam helper/fixture/Chromium e não o servidor/banco de produção [scripts/README-update-tests.md:L5-L13, L15-L35].

**Fixtures e limites**

- Fixtures são sintéticas e ficam em `server-tests/fixtures`; não representam conta real [server-tests/fixtures/cash-register-report.fixture.json:L1-L37; docs/cash-register-report-sample.md:L1-L3]. Não reproduzir valores pessoais no relatório.
- Testes AST podem validar contratos sem detectar wiring de container, porta, TLS, bucket, cron, RLS já aplicado ou comportamento de SDK real.
- Não há teste identificado para o healthcheck `/health` versus rota `/api/health`, porta 3000/3001, `docker compose` real, Watchtower, cron de backup, restore, migração `migrate-from-supabase.js`, segundo upload de backup ou divergência de topologia.
- `docs/estabilidade-pdv-teste.md` lista testes isolados e proíbe banco real; também informa diagnósticos TypeScript preexistentes e que não é auditoria completa [docs/estabilidade-pdv-teste.md:L46-L65].

**Lacunas/aceitação de testes**

Adicionar testes estáticos/isolados para: (a) healthcheck e porta a partir dos arquivos Compose/Dockerfile; (b) `backup.sh` com `pipefail` e retenção real simulada; (c) backup Supabase parcial/erro de upload; (d) seed restrito a tenant e sem reset de memória de outros tenants; (e) ACK aguardado para reset/fix; (f) update banner sem qualquer chamada de limpeza sob `PDV_TEST_RESET_ON_DEPLOY=false`; (g) CORS efetivamente rejeitando origem não permitida quando `NODE_ENV=production`; (h) RLS/estrutura pós-migração em PostgreSQL descartável.

<a id="ficha-ops-07"></a>

#### OPS-07 — Segurança HTTP/Socket, tenant, CORS, RLS e segredos

**DOM-07A — Autenticação HTTP administrativa**

- `src/server/admin-auth.ts` extrai Bearer preferencialmente e aceita `body.token`/`query.token`/`params.token` somente como transporte legado; sempre chama `getUser` real [src/server/admin-auth.ts:L62-L77, L100-L132]. Não decodifica JWT, não aceita profile/role/tenant enviado pelo cliente, nem token de Parquinho/Socket como admin [src/server/admin-auth.ts:L93-L99].
- Com `tenantIds`, compara literalmente com `user.id`; divergência retorna `403 TENANT_FORBIDDEN`; ausência de tenant quando exigido retorna `400`; Auth indisponível retorna `503` [src/server/admin-auth.ts:L104-L145].
- `requireAdminHttp` liga o helper ao `db.auth.getUser`; no modo PostgreSQL sem cliente Supabase, rotas privadas falham fechado [server.ts:L4364-L4387].
- `PRIVATE_ADMIN_API` cobre perfil, fiscal, backup, seed, agent-config, correções e create-waiter same-origin [src/lib/admin-http.ts:L1-L4]. `adminFetch` coloca Bearer no header e `downloadAdminFile` usa Blob/Object URL, nunca URL/query com token [src/lib/admin-http.ts:L62-L105].
- Rotas públicas preservadas: `/api/health`, `/api/version`, downloads do agente, rotas públicas de cliente/mesa/sessão; rotas fiscais e operacionais administrativas ficam atrás do guard [server-tests/test-admin-http-auth.cjs:L60-L80; docs/playground-http-security.md:L15-L28].

**DOM-07B — Socket.IO e tenant**

- Admin: `admin_connect` valida JWT com Supabase Auth, deriva tenant do UID e só marca `ready` após carga [server.ts:L1366-L1422].
- `switchSocketTenant` remove salas tenant antigas, incrementa geração e entra em `tenant:<id>`; `onTenantCommand` rejeita tenant declarado diferente, exige admin/garçom aprovado, fixa geração e serializa [src/server/socket-tenant.ts:L10-L27; server.ts:L1552-L1643].
- `request_init_data` exige tenant identificado, admin pronto ou garçom aprovado e verifica geração antes de emitir `init_data` [server.ts:L1768-L1824].
- Conexão dedicada do Parquinho é capability-limited; middleware rejeita eventos fora da allowlist [server.ts:L1721-L1733].
- Eventos operacionais exatos deste domínio: `admin_connect`, `request_init_data`, `init_data`, `auth_error`, `server_version`, `app_version`, `request_app_version`, `disconnect`, `reset_system`, `force_release_all_tables`, `bulk_import`, `update_orders`, `update_tables`, `update_comandas`, `update_cash_register`, `update_stock_log`, `error_message`, `printer_agent_register`, `claim_printer_agent`, `printer_agent_pairing_needed`, `printer_agent_pairing_available`, `printer_agent_accepted`, `printer_agent_paired`, `printer_agent_config_update`, `printer_agent_status`, `request_agent_status`, `scan_printers_request`, `scan_printers_result`, `printer_agent_result`, `print_escpos`, `do_print`, `relay_print_job`, `print_result`, `register_print_socket`, `kitchen_print_order`, `get_active_caixas`, `active_caixas`, `get_audit_log`, `audit_log_response`, `get_cash_register_reports`, `cash_register_reports_response` [server.ts:L1346-L1550, L1735-L1750, L2280-L2317, L3953-L4006, L4147-L4267].

**DOM-07C — CORS, RLS e legados**

- `ALLOWED_ORIGINS` é lido e dividido, mas o callback Socket.IO aceita qualquer origin no ramo final, inclusive em produção [server.ts:L123-L135]. Isso torna a configuração declarada inefetiva. **Lacuna de configuração/segurança observável, não verificarada em execução; confirmar intenção antes de alterar por risco de agente local.**
- Migração `20261201_enable_rls_all_tables.sql` habilita RLS em tabelas públicas e cria policies `service_only` para service-role; a migração `20261201_payment_tables_enable_rls.sql` faz o mesmo para `payment_integrations`/`payment_attempts` [supabase/migrations/20261201_enable_rls_all_tables.sql:L1-L49; supabase/migrations/20261201_payment_tables_enable_rls.sql:L1-L15]. Aplicação real não foi verificada.
- `firestore.rules` ativa permite qualquer leitura/escrita autenticada e o `DRAFT_firestore.rules` contém regras mais restritivas, porém ambos são legados em relação ao runtime Supabase/Socket.IO; não usar como prova da segurança atual [firestore.rules:L1-L8; DRAFT_firestore.rules:L1-L99].
- `security_spec.md` enumera invariantes Firestore e “Dirty Dozen”, mas não é enforcement do runtime atual; tratar como referência histórica/aceitação, não como recurso implementado [security_spec.md:L1-L37].

**Segredos e variáveis**

Somente nomes observados: `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `ALLOWED_ORIGINS`, `NODE_ENV`, `AGENT_SECRET`, `ADMIN_DEV_USER`, `ADMIN_DEV_PASS`, `RESEND_API_KEY`, `RESEND_FROM`, `GEMINI_API_KEY`, `GOOGLE_APPLICATION_CREDENTIALS`, `FIREBASE_CONFIG`, `PDV_TEST_RESET_ON_DEPLOY`, `PDV_IMAGE`, `DB_PASSWORD_1`…`DB_PASSWORD_5`, `DOMAIN_1`…`DOMAIN_5`, `DISABLE_HMR`. O serviço não deve enviar service-role, `AGENT_SECRET`, `RESEND_API_KEY`, `ADMIN_DEV_PASS` ou credenciais de banco ao browser. O snapshot contém fallbacks literais de configuração de Auth em `server.ts`; os valores não são reproduzidos aqui [server.ts:L4527-L4528, L4668-L4669].

<a id="ficha-ops-08"></a>

#### OPS-08 — Telemetria e Dev Admin de suporte

**Finalidade/atores**
Diagnóstico do processo por operador dev com credenciais configuradas. `startDevTelemetry()` amostra CPU host/processo, RSS, contagem HTTP e Socket.IO a cada 15 s, retendo uma hora; `timer.unref()` evita manter o processo vivo [src/server/dev-telemetry.ts:L13-L57]. `server.ts` conta requests `/api` e todos os eventos Socket via `socket.onAny(telemetry.event)` [server.ts:L138-L143, L1346-L1348].

**Endpoints e fluxo**

- `POST /api/dev/login`: compara `ADMIN_DEV_USER`/`ADMIN_DEV_PASS`, cria UUID de sessão em memória e expira em 24 h [server.ts:L7649-L7673].
- `GET /api/dev/tenants`: exige `x-dev-token`, lista usuários Auth e metadados de conta/online [server.ts:L7686-L7705].
- `GET /api/dev/tenants/:id/orders|notes|cashiers|waiters`: exige token e retorna limites de rows; orders/notes/cashiers usam filtros/limits, waiters pode usar memória [server.ts:L7707-L7774].
- `POST /api/dev/confirm-user`, `GET /api/dev/pending-activations`, `GET /api/dev/server`: operações de suporte e telemetria [server.ts:L7776-L7830].
- `POST /api/dev/send-admin-email` depende de `RESEND_API_KEY`/`RESEND_FROM`; não é e-mail fiscal adiado e não deve ser confundido com integração fiscal [server.ts:L7832-L7878].

**Regras e falhas**

- Sem `ADMIN_DEV_PASS`, login dev falha; tokens não persistem após restart e não há revogação individual além de expiração/limpeza do Set. **Implementado/configuração dependente.**
- Exposição de tenants, e-mail/metadados e status é deliberada para suporte; o endpoint deve ficar atrás de rede/admin adicional no ambiente live. O código não mostra rate limit, auditoria dedicada ou paginação de listagem de users além de páginas de 500.
- Aceitação: credenciais ausentes/erradas, token ausente/expirado, restart invalidando sessão, limites de leitura, ausência de dados de um tenant, telemetria sem segredo e nenhuma mensagem fiscal real.

<a id="ficha-ops-09"></a>

#### OPS-09 — Atualização manual do aplicativo e preservação durante update

**Fluxo implementado**

1. `UpdateBanner` escuta `app_version`, `server_version`, `connect`, `focus`; solicita `request_app_version` e verifica Service Worker [src/components/UpdateBanner.tsx:L31-L58].
2. Fora do Dashboard, faz atualização silenciosa; no Dashboard mostra “Atualização disponível”, “Mais tarde” e “Atualizar agora” [src/components/UpdateBanner.tsx:L60-L89, L160-L174].
3. `updateAppManually` chama `registration.update()`, aguarda `installing`/`waiting`, manda `SKIP_WAITING` ao worker capturado, observa estado `activated` e só então chama reload; erro não recarrega [src/lib/appUpdate.ts:L13-L27, L30-L66, L69-L84].
4. O banner também usa `sessionStorage` por build para adiar a mesma versão.

**Efeito destrutivo ainda presente**

Ao confirmar “Atualizar agora”, o banner primeiro emite `force_release_all_tables`, espera no máximo 5 s e prossegue mesmo sem ACK [src/components/UpdateBanner.tsx:L96-L110]. O handler real é `onTenantCommand("force_release_all_tables")`: cancela todos os pedidos ativos marcando `finalizada`/`forceReleased`, libera mesas/comandas, persiste de forma não aguardada quando `db` existe, emite updates e retorna ACK [server.ts:L3953-L4006].

**Aceitação recomendada**

- “Mais tarde” não muta estado nem recarrega.
- “Atualizar agora” não executa limpeza automática; se houver comando administrativo separado, exige confirmação e ACK persistido, com indicação clara de impacto.
- Reconexão/ativação em outra aba não recarrega a aba em operação.
- O teste browser deve incluir pedido ativo, pagamento parcial e histórico para garantir que update não cancele/oculte dados.

<a id="ficha-ops-10"></a>

#### OPS-10 — Migrações de schema e gates de implantação

**Tenant IDs e chaves**

- `20261029_add_tenant_id.sql` adiciona `tenant_id TEXT NOT NULL DEFAULT 'default'` e índices às tabelas principais [supabase/migrations/20261029_add_tenant_id.sql:L1-L24]. O default preserva valores existentes, mas a atribuição correta de dados pré-existentes deve ser confirmada antes de uma migração real.
- `20261116_tenant_scoped_primary_keys.sql` limita-se a `orders`, `tables`, `comandas`, trava tabelas com `ACCESS EXCLUSIVE` por 5 s, valida relação/colunas/NULL/duplicata/FK/índice global, altera a PK dentro de transação, não usa `CASCADE`, confere contagem e faz `NOTIFY pgrst` após commit [supabase/migrations/20261116_tenant_scoped_primary_keys.sql:L1-L16, L102-L135, L137-L186, L188-L240].
- O runbook exige baixa janela de escrita, verificação final das três PKs e nunca executar o SQL fixture em banco compartilhado [docs/migration-tenant-scoped-primary-keys.md:L14-L41, L56-L86].
- Runtime usa `onConflict: 'tenant_id,id'` nas escritas Supabase e PostgreSQL, portanto publicar o código antes da forma de schema compatível pode falhar [docs/migration-tenant-scoped-primary-keys.md:L43-L54].

**RLS**

RLS service-only para tabelas públicas e pagamentos é uma dependência de configuração/migração, não comprovada no snapshot como aplicada no projeto live [supabase/migrations/20261201_enable_rls_all_tables.sql:L20-L49]. Como o backend usa service-role, a aplicação depende de todos os filtros `tenant_id` e guards HTTP/Socket; RLS service-only sozinho não fornece isolamento entre tenants no backend.

**Gates e aceitação pré-deploy**

1. Selecionar uma topologia e corrigir porta/health/proxy.
2. Garantir build novo recompilado (`npm run build` dentro da imagem), não apenas restart de bundle antigo.
3. Manter `PDV_TEST_RESET_ON_DEPLOY=false` na imagem e ambiente; a ausência do caminho automático protege a nova versão, mas rollback para bundle antigo não deve ser permitido sem essa variável.
4. Confirmar backup verificável e janela de baixa escrita; não executar migração/fixture em banco real como teste.
5. Confirmar uma réplica e zero-downtime desativado no Easypanel habitual; não inferir que README/PR significa deploy live.
6. Publicar servidor/frontend juntos; consultar `/api/version` e conferir `buildId` no cliente.
7. Fazer smoke check não destrutivo: health, version, login/Auth, snapshot do tenant, pedido fixture/fluxo de leitura, Socket.IO, impressão se autorizada em ambiente de teste; não emitir nota/pagamento nem enviar e-mail fiscal.
8. Depois do deploy, observar logs `[pg]`, `[supabase]`, `[backup]`, `[shutdown]`, `[persist]`, `[audit]`, health e telemetria; qualquer falha de carga deve bloquear comandos, não limpar estado.

### 17.15 X — Compartilhado e transversal

<a id="ficha-x-01"></a>

#### X-01 — Bootstrap, rotas e shell de aplicação

**Finalidade de negócio**
Montar uma única SPA em português brasileiro, resolver a sessão administrativa, escolher a superfície operacional correta e impedir que uma tela autenticada seja exibida antes das barreiras básicas de sessão/tenant. O bootstrap é `src/main.tsx`: importa React/ReactDOM, `App`, `index.css`, chama `applyDisplayScale()` e monta `<StrictMode><App /></StrictMode>` em `#root` [src/main.tsx:L1-L18]. O `StrictMode` pode repetir efeitos em desenvolvimento; qualquer novo listener, handshake ou escrita introduzido no shell deve permanecer idempotente.

**Atores, permissões e entrada UI/rota**

- Visitante sem sessão: `/` → `LandingPage`; `/login` → `LoginPage`.
- Owner autenticado: `/portal` → `UserPanel`; `/app/*` → trava de sessão e, após desbloqueio, `FirebaseProvider` administrativo + `AppContent`; `/financeiro` → `FinanceiroDashboard` [src/App.tsx:L631-L678]. A condição de owner e expiração do trial são verificadas no próprio roteamento (`isTrialExpired`, 30 dias para plano `free`) [src/App.tsx:L45-L51;L640-L647].
- Garçom: `/waiter`, com `?tenant=` opcional; a rota separa reconexão/transição de papel e monta o provider em `isWaiterMode=true` [src/App.tsx:L316-L369]. A identificação real é feita por `waiter_identify_tenant` e `waiter_login` com credenciais locais salvas apenas como caminho de auto-login; a permissão server-side continua sendo aprovação do garçom.
- Operador Parquinho: `/parquinho?tenant=...`, deliberadamente fora do `FirebaseProvider`, para receber somente a projeção dedicada do terminal [src/App.tsx:L553-L559]. A rota não é, por si só, uma concessão de acesso.
- Superfícies públicas/auxiliares: `/presenca/:token`, `/chamar/:tenantId/:tableId`, `/mesa/:tenantId/:mesaId`, `/danfe/nfce/:chaveAcesso`, `/danfe/nfe/:chaveAcesso`, `/admin`, `/kds-scan` e `/dev/infinitetap/teste` [src/App.tsx:L674-L688]. Os parâmetros de URL são identificadores de entrada; não devem ser tratados como autenticação ou autorização pelo código novo.

**Fluxo e estado**

1. `App` começa com `ownerUser=null`, `authLoading=true` e `dashboardLocked` derivado de `sessionStorage['pdv_session_unlocked']` [src/App.tsx:L561-L568].
2. `getSession()` é apenas ponto de partida rápido; `onAuthStateChange` incrementa uma revisão e atualiza o owner. Um resultado tardio da sessão é ignorado se uma mudança de Auth já ocorreu [src/App.tsx:L570-L585].
3. Enquanto carrega, o shell apresenta o estado visual `Carregando...`; sem owner, as rotas protegidas redirecionam para `/login` [src/App.tsx:L620-L629;L637-L671].
4. `/app/*` usa `DashboardLockScreen`; após nova autenticação, grava a flag de sessão e monta `FirebaseProvider tenantId={ownerUser.id}` [src/App.tsx:L650-L667].
5. `AppContent` recebe do provider as coleções `tables`, `comandas`, `orders`, `waiters`, `stock`, `stockLog`, `menu`, `pizzariaConfig` e estados de caixa, injeta-os no Dashboard/KDS/POS e assina eventos transversais de configuração, impressora, sabores, bordas, tamanhos, aprovação e notificação [src/App.tsx:L53-L61;L173-L238].
6. A rota de garçom persiste `waiter_tenant_id`, tenta auto-login quando há credencial local, só renderiza `WaiterTerminal` com `currentWaiter.status === 'approved'`, e passa `canMutate` como `canSubmitOrder` [src/App.tsx:L393-L455;L405-L410;L516-L548]. No nativo, sem tenant, exibe `NativeQRScanner` [src/App.tsx:L371-L390].

**Dados, efeitos colaterais e proteção de tenant**

- Estado local: `ownerUser`, `dashboardLocked`, `dashboardTab`, configurações de impressão e caches de terminal em `localStorage`/`sessionStorage`.
- Eventos Socket.IO observados diretamente pelo shell: `init_data`, `update_printer_config`, `update_pizza_flavors`, `update_pizza_crusts`, `update_pizza_sizes`, `waiter_approved`, `admin_notification` na tela ADM; `init_data`, `update_establishment_profile`, `update_printer_config`, os três eventos de pizza e `waiter_approved` no garçom; `update_establishment_profile` e o CustomEvent de mesmo propósito no App [src/App.tsx:L173-L238;L478-L514;L586-L603].
- Branding no App só aplica evento de perfil quando `payload.tenantId` coincide com `ownerUser.id` [src/App.tsx:L586-L594]. O fluxo de garçom também rejeita `init_data` e perfil cujo tenant não coincide com o tenant efetivo [src/App.tsx:L478-L492]. A proteção canônica de snapshots/mutações é do provider e do servidor, não da rota visual.
- Dependência de configuração: Auth Supabase, Socket.IO, `?tenant=`, Capacitor e `localStorage`. O socket singleton toma o tenant inicial da query, mas o próprio arquivo declara que isso é papel esperado, não autorização [src/lib/socket.ts:L3-L13;L59-L66].

**Falhas/recuperação**

- Sessão tardia após logout ou troca de conta é descartada por `disposed`/`revision` [src/App.tsx:L570-L585].
- Falha de recuperação de perfil preserva a tela visível e deixa o editor reportar a falha [src/App.tsx:L607-L618].
- Falha de autenticação do garçom deixa o formulário de `SelfOnboarding`; timeout de auto-login é de 8 s [src/App.tsx:L415-L455;L538-L548].
- **Ponto de extensão de alto impacto:** adicionar um provider, listener ou rota aqui altera as fronteiras de conta; sempre incluir limpeza de listeners e rejeitar payload atrasado de tenant anterior.

**Testes existentes e aceitação recomendada**

Os scripts `scripts/test-client-connection-guards.cjs` e `scripts/test-provider-auth-recovery.cjs` verificam estaticamente/isoladamente guardas de conexão, limpeza de listeners, papel, reconexão e fronteiras de tenant; `scripts/test-auth-role.cjs` verifica a transição de papel [scripts/test-client-connection-guards.cjs:L1-L4;L39-L83; scripts/test-provider-auth-recovery.cjs:L129-L272]. Não foram executados nesta análise. Aceitação recomendada: (a) trocar tenant durante uma resposta atrasada sem exibir dados do tenant anterior; (b) desmontar/remontar StrictMode sem duplicar listeners; (c) abrir cada rota protegida sem sessão; (d) garantir que `/parquinho` nunca receba snapshot completo por estar fora do provider.

<a id="ficha-x-02"></a>

#### X-02 — Landing, marca e ativos visuais públicos

**Finalidade de negócio**
Apresentar a marca FechaConta e o caminho de entrada/assinatura sem executar operações de PDV. A `LandingPage` usa cinco fotografias WebP importadas de `src/assets/landing`, `FechaContaBrand`, conteúdo de recursos/planos e links para `/login` ou `/portal` conforme `ownerUser` [src/pages/LandingPage.tsx:L1-L18;L106-L147]. O conteúdo de marketing não é evidência de que cada integração anunciada esteja operacional.

**UI, atores e fluxo**

- Visitante/owner: `LandingPage` em `/`; `access` é `/portal` se `ownerUser` existe, senão `/login` [src/pages/LandingPage.tsx:L124-L147]. Navegação usa âncoras `#recursos`, `#planos`, `#conteudo`, link “Entrar/Meu painel” e CTA “Começar grátis/Acessar meu painel”.
- `RestaurantGallery` alterna cinco imagens a cada 9,5 s somente quando a aba está visível e `prefers-reduced-motion` não está ativo; ao mudar o media query ou visibilidade, o intervalo é recriado/limpo [src/pages/LandingPage.tsx:L40-L69].
- `OrderPreview` é uma demonstração local de três estágios (`Salão`, `Cozinha`, `Caixa`); os botões só trocam estado React `selected`, sem Socket/API [src/pages/LandingPage.tsx:L20-L33;L73-L103].
- `IntersectionObserver` adiciona `in-view` em listas e planos para animações; ausência de suporte não bloqueia a página [src/pages/LandingPage.tsx:L106-L123].

**Marca e ativos**

- `FechaContaBrand` é um componente reutilizado em Landing e Login, com ícone `Calculator`, texto `FechaConta` e sufixo `.app` [src/components/FechaContaBrand.tsx:L1-L11]. O CSS usa `--brand-lime` com fallback, tipografia Arial 800, ícone 25×28 e redução em telas menores [src/components/FechaContaBrand.css:L1-L21].
- Ativos locais: `salao.webp`, `atendimento.webp`, `pizzaiolo.webp`, `cozinha.webp`, `chef.webp` e `barlow-condensed-800.woff2`; a lista/alt text fica em `LandingPage.tsx:L12-L18`. A licença Barlow está em `src/assets/landing/Barlow-OFL.txt`.
- Ícones instaláveis públicos: `public/icon-fechaconta.svg`, `public/icon-kds.svg`, `public/icon-waiter.svg`; os manifests atuais usam `icon-fechaconta.svg` para todas as variantes, não os ícones específicos de KDS/garçom [public/manifest-dashboard.webmanifest:L12-L24; public/manifest-waiter.webmanifest:L12-L24; public/manifest-kds.webmanifest:L12-L24].

**Regras/invariantes e lacunas**

- A página deve continuar navegável por teclado: skip link, `focus-visible`, `aria-label`, `aria-live` e `aria-pressed` estão implementados [src/pages/LandingPage.tsx:L126-L135;L81-L101; src/pages/LandingPage.css:L27-L32].
- Movimento deve respeitar `prefers-reduced-motion`; há regras tanto no componente como no CSS [src/pages/LandingPage.tsx:L43-L55; src/pages/LandingPage.css:L60-L76;L178-L180].
- O conteúdo de planos anuncia preço/recursos, mas não aciona cobrança: os links apenas levam a `/login?plan=...` [src/pages/LandingPage.tsx:L35-L38;L182-L205]. Não inferir assinatura, integração fiscal ou modo Parquinho a partir do texto promocional.
- **Não verificado em execução:** responsividade, leitura de alt text, instalação, carregamento dos WebP e comportamento real do `IntersectionObserver`.

**Impactos e aceitação**
Alterar `FechaContaBrand` impacta Login, Landing e qualquer futura página que reutilize o componente. Alterar tokens `--lime`, tipografia ou `.fc-landing` deve ser conferido junto ao escopo visual em `index.css` [src/index.css:L111-L165]. Cenários: visitante/owner em `/`; CTA preserva destino correto; movimento reduzido não cria intervalo/animação; imagens não expõem dados do estabelecimento.

<a id="ficha-x-03"></a>

#### X-03 — Contratos TypeScript de dados compartilhados

**Finalidade**
`src/types.ts` é o contrato estático consumido por App, provider, Dashboard, WaiterTerminal, KDS, PaymentModal e helpers de cozinha. Não é validação runtime: vários handlers server-side ainda usam `any`, e qualquer alteração precisa ser refletida nos mapeadores/persistência e nos consumidores.

**Símbolos e dados**

- `PizzaItem` [src/types.ts:L1-L33] representa a unidade de lançamento: `id`, `menuItemId`, `name`, `type`, `source`, `childName`, `operatorId/operatorName`, `parquinhoEntryId`, `unitPrice`, `flavors`, `size`, `crust`, `extras`, `observations`, `price`, `quantity`, `removed/removedBy/removalReason`, `paid`, `waiterName`, `ingredients`, `timestamp`, `discount`, `discountType`, `deliveredAt/deliveredBy`, `kitchenStatus`, `guestName` e `adicionais`. As opções `source='parquinho'`, `childName` e `parquinhoEntryId` cruzam o domínio Playground; `kitchenStatus`/entrega cruzam KDS; `paid`, `removed` e `price` cruzam caixa/pagamento. Alterar a união de `type` ou o significado de `price` costuma quebrar catálogo, impressão, baixa e relatórios.
- `DeliveryRecord` [src/types.ts:L35-L44] preserva item, horários, duração, mesa/comanda e garçom. Deve permanecer compatível com `deliveryLog` persistido no pedido.
- `PizzeriaConfig` [src/types.ts:L46-L77] reúne estados de salão/tempo (`enabled`, `yellowMinutes`, `orangeMinutes`, `redMinutes`, `inactivityMinutes`), KDS/garçom/caixa, mesas/comandas, logo/nome, Parquinho, `kdsScanToken`, Infinite Tap, Pix e modo alertas. Campos opcionais são deliberados; `parquinhoPrice` admite `null`, e logo/nome têm fonte canônica de perfil conforme X-07.
- `Order` [src/types.ts:L79-L95] tem `id` string/number, `tableId` numérico, itens, status (`pending`, `preparing`, `ready`, `aguardando_baixa`, `finalizada`), timestamp, waiter, comanda, desconto, pagamentos parciais, `paymentLog`, `deliveryLog` e guests. O tipo não documenta status server-side adicionais como `paid`; não ampliar a união sem verificar handlers/mapeadores.
- `Table` [src/types.ts:L97-L102] usa status `free`, `occupied`, `bill_requested`, `aguardando_baixa`, `linked`, `currentOrder` e `linkedTo`. O servidor também gera/aceita objetos compatíveis com `expectedCurrentOrder` em commits de corrida; esse campo não está declarado no tipo, portanto é extensão runtime que merece tipagem antes de ser consumida no novo código.
- `Waiter` [src/types.ts:L104-L113] contém `id`, `socketId`, `name`, campos cadastrais opcionais e status `pending`, `approved`, `inactive`. O servidor também usa `rejected` em `src/server/waiter-auth.ts`; não expor senha. O comentário de `id` como socket ID é histórico e não deve ser usado como garantia de identidade.
- `StockItem` [src/types.ts:L115-L121] contém identificador, nome, quantidade, unidade e mínimo; `MenuItem` [src/types.ts:L123-L144] adiciona origem Parquinho, estoque, visibilidade, mídia, disponibilidade, sabores e campos fiscais (`ncm`, `cfop`, `csosn`, `cst`, `unidade`, `origem`, `pisCofinsCst`).
- `MenuSubcategory` e `MenuCategory` [src/types.ts:L146-L165] preservam ordem/visibilidade, rastreamento de tempo, opcionais de milho/cebola, itens e subcategorias. O formato real é hierárquico; qualquer alteração deve manter drag/drop, lançamento do garçom, KDS, menu público e persistência.

**Fluxo e persistência imediata**

O mapeamento backend atual converte `tables`, `orders` e `stock` entre nomes TypeScript e colunas Supabase em `rowToTable`, `rowToOrder`, `rowToStock`, `tableToRow`, `orderToRow` e `stockToRow` [server.ts:L332-L338]. Os destinos observáveis incluem coleções/tabelas `orders`, `tables`, `comandas`, `stock`, `menu` e `config`, mas a alteração de um tipo não deve presumir que todas as colunas tenham o mesmo shape; o código usa arrays JSON para itens, pagamentos e logs.

**Invariantes e testes**

- Campos de histórico (`removed`, `paid`, `paymentLog`, `deliveryLog`, `timestamp`) não devem ser eliminados ao “simplificar” o modelo.
- `PizzeriaConfig` é aplicado por evento de configuração e cache; o provider e o servidor devem aceitar ausência de opcionais sem substituir configuração persistida por defaults.
- O tipo não impõe tenant; isolamento deve ocorrer no provider/socket/servidor, não via campo fornecido pelo navegador.
- `scripts/test-kds-ui.ts`, `scripts/test-pizza-kitchen-print.cjs`, `server-tests/test-kds-handlers.cjs` e as suítes de pedido/tenant documentam consumidores. Não foram executados. Aceitação recomendada: compilar consumidores depois de cada mudança, verificar que o snapshot vazio é válido, preservar logs e rejeitar payload de outro tenant antes de converter para o tipo.

<a id="ficha-x-04"></a>

#### X-04 — Defaults de catálogo, pizza e sementes

**Finalidade e símbolos**
`src/constants.ts` exporta `MENU_CATEGORIES` (Pizzas, Lanches, Bebidas e seus itens/subcategorias), `PIZZA_FLAVORS` e `PIZZA_CRUSTS` [src/constants.ts:L1-L168;L170-L210]. São dados de produto embutidos, não o cadastro canônico de cada estabelecimento.

**Fluxos ativos observáveis**

- `server.ts` importa os três símbolos [server.ts:L16-L19]. Em `defaultTenantState`, somente `tenantId === 'default'` recebe cópias dos defaults de menu/sabores/bordas; tenants autenticados iniciam `menu`, `pizzaFlavors` e `pizzaCrusts` vazios até leitura própria [server.ts:L231-L246]. Isso é uma barreira transversal de isolamento: não adicionar fallback para `MENU_CATEGORIES` após uma leitura vazia de tenant autenticado.
- Durante carga PostgreSQL/Supabase, o servidor usa `MENU_CATEGORIES` somente para construir `typeMap` [server.ts:L630-L634]; o comentário do caminho de leitura declara que resultado vazio autoritativo não deve disparar seed/cópia/escrita [server.ts:L804-L809].
- As APIs administrativas `/api/seed` e `/api/seed-menu` usam os defaults explicitamente, com `tenantId` recebido e `requireAdminHttp` no servidor; `/api/seed-menu` faz upsert por chave composta do tenant e emite `update_menu` [server.ts:L6767-L6834;L6866-L6888]. São operações destrutivas/semidestrutivas de catálogo e não devem ser chamadas em deploy automático.
- `Dashboard` importa os defaults, mas o fluxo atual de seed visível chama `/api/seed-menu`, `/api/seed`, `reset_system` e `bulk_import` [src/components/Dashboard.tsx:L16-L19;L1792-L1822]. A operação pode preservar ou destruir dados conforme o handler; não confundir esse botão manual com atualização da aplicação.

**Legado/inativo e riscos de alteração**

`src/lib/seed.ts` implementa um seed Firestore que limpa `orders`, `waiters`, `stock`, `pizzaFlavors` e `pizzaCrusts`, recria 40 mesas/50 comandas e grava os três defaults [src/lib/seed.ts:L19-L42;L44-L104]. O arquivo ainda é importado pelo Dashboard, porém não há chamada `seedDatabase` encontrada na busca estática; trate-o como **legado/inativo alcançável por import**, não como caminho de persistência canônico. Ele não é compatível com a política vigente de preservação se ativado sem revisão.

**Extensões e aceitação**

- Ordenação/renomeação de sabores afeta WaiterTerminal e qualquer persistência que use `flavor.name` como ID.
- Alterar IDs, preços ou estrutura dos objetos embutidos pode modificar seed explícito e fallback do tenant legado; não modifica por si só pedidos históricos, que carregam snapshots de itens.
- Aceitação: tenant autenticado com menu vazio permanece vazio; seed explícito exige permissão e confirmação adequadas; a atualização preserva cadastro/pedidos; produto Parquinho reservado não é substituído por defaults. `server-tests/test-menu-drag.cjs`, `server-tests/test-playground-catalog.cjs` e os testes de isolamento cobrem partes relacionadas, mas não foram executados.

<a id="ficha-x-05"></a>

#### X-05 — CSS global, viewport e escala de display

**Finalidade**
Manter o PDV sem scroll no documento, com scroll apenas nos painéis internos, e preservar totais/ações em monitores de alta densidade. `index.css` bloqueia `overflow` em `html, body`, fixa altura 100% e redefine utilitários `h-screen`, `min-h-screen` e `max-h-[90/92/95vh]` para usar `--app-viewport-height` [src/index.css:L3-L28]. O `@media print` oculta tudo salvo `#printable-report`, ajusta posicionamento, força cores e remove `.no-print` [src/index.css:L30-L84].

**Fluxo de viewport**

1. `main.tsx` chama `applyDisplayScale()` antes do mount [src/main.tsx:L5-L12].
2. `getDisplayScale(screenWidth, devicePixelRatio)` calcula largura física e escolhe escala 1.5 para >=3840, 1.25 para >=2560, 1.1 para >=1920, senão 1 [src/lib/displayScale.ts:L1-L7].
3. `applyDisplayScale` usa escala 1 em altura menor que 600; caso contrário aplica `documentElement.style.zoom`, define `--app-display-scale`, `--app-viewport-height=innerHeight/scale` e `--app-viewport-width=innerWidth/scale`, atualizando em `resize` e devolvendo cleanup [src/lib/displayScale.ts:L9-L22].
4. Landing/Admin também usam `--app-viewport-height`, mas a landing libera `overflow:auto` no próprio container [src/pages/LandingPage.css:L8-L24; src/pages/AdminPage.css:L1-L11].

**Branding de tema global**

Dentro de `@scope (#root) to (.fc-landing, #printable-report)`, o CSS define tokens `--pdv-ink`, `--pdv-graphite`, `--pdv-raised`, `--pdv-lime`, `--pdv-forest`, `--pdv-paper`, `--pdv-panel`, `--pdv-canvas`, `--pdv-line`, `--pdv-input-line` e remapeia classes legadas de Tailwind/cores para a paleta operacional [src/index.css:L111-L165]. Não listar essas classes como módulos de negócio; elas são uma camada de compatibilidade visual que pode alterar Dashboard, modais e relatórios de uma vez.

**Animações/utilidades globais**

`fade-in-up`, `toast-countdown` (anel de toast), `bounce-once`, `.animate-fade-in-up` e `.animate-bounce-once` são efeitos compartilhados [src/index.css:L86-L109]. O anel de toast não prova regra de negócio nem timer de atualização; mudanças devem respeitar componentes que controlam o estado.

**Efeitos, falhas e testes**

- `zoom` afeta coordenadas, modais e impressão visual; qualquer novo `position: fixed`, `100vh` ou portal deve ser conferido sob escala >1.
- `--keyboard-height` é gerido pelo `PaymentModal` com `visualViewport`; não está no arquivo global, mas é dependência imediata para modal em mobile [src/components/PaymentModal.tsx:L86-L98].
- O teste isolado `scripts/test-dashboard-layout-browser.cjs` inclui `displayScale.ts` e verifica viewport, zoom, scroll interno, totais e botão de pagar [scripts/test-dashboard-layout-browser.cjs:L357-L359;L581-L595]. Não foi executado. Aceitação recomendada: 1920/2560/3840 físicos, altura <600, resize, teclado mobile, impressão com e sem `#printable-report`, e movimento reduzido.

<a id="ficha-x-06"></a>

#### X-06 — Ponte de estado, readiness e cache por tenant

**Finalidade**
`FirebaseProvider` é o contexto transversal que entrega dados ao Dashboard/garçom/KDS e controla quando comandos podem ser enviados. Apesar do nome histórico, o caminho atual combina Supabase Auth, Socket.IO e cache local; o provider não deve ser confundido com uma garantia de persistência Firestore.

**Estado e contratos**

O contexto expõe `loading`, `isAdmin`, `tenantId`, `canMutate`, `ready`, `syncError`, `refreshSnapshot`, `currentWaiter`, caixas, `updatePizzeriaConfig`, `clockOffset`, `optimisticAddItemToOrder` e o conjunto `tables/comandas/orders/waiters/stock/stockLog/menu/isCashRegisterOpen/pizzariaConfig/shiftStartedAt` [src/components/FirebaseProvider.tsx:L17-L48]. O estado inicial usa cache somente para ADM, nunca para garçom, e configura Parquinho/KDS/Pix/alertas com defaults explícitos [src/components/FirebaseProvider.tsx:L58-L72;L128-L160].

**Fluxo do clique/evento até estado**

- Cache: `readTenantCache` é usado com `normalizedTenantId`; mudança de tenant zera refs de lifecycle, readiness, estado visível para o cache do tenant novo e listeners anteriores [src/components/FirebaseProvider.tsx:L205-L255].
- Readiness: `canMutate()` exige socket conectado, `readyRef`, `navigator.onLine`, mesmo `socket.id` e mesmo tenant efetivo [src/components/FirebaseProvider.tsx:L183-L185]. `updateTableStatusLocal` e `optimisticAddItemToOrder` só alteram a tela se essa guarda passar [src/components/FirebaseProvider.tsx:L187-L203].
- Handshake ADM: tenta proxy refresh, SDK, sessão cacheada e localStorage; bloqueia token grande/logo inline, emite `admin_connect`, e só depois aguarda `init_data` [src/components/FirebaseProvider.tsx:L431-L552]. O código usa nomes de variáveis de configuração, não valores embutidos no contrato deste relatório.
- Handshake/garçom: `init_data` só habilita snapshot quando o waiter é aprovado e o objeto público teve senha removida [src/components/FirebaseProvider.tsx:L329-L379].
- Snapshot: `isInitDataAccepted` exige tenant, readiness não-negativo e época compatível; arrays de atualização antes do snapshot autorizado são ignorados, mas estado/cache visível não é apagado em reconexão [src/components/FirebaseProvider.tsx:L349-L414].
- Configuração: `updatePizzeriaConfig` usa `sendOrderCommand` com evento `update_pizzaria_config`, tenant e escopo de socket/lifecycle; o provider aguarda persistência/ACK e não reaplica branding obsoleto [src/components/FirebaseProvider.tsx:L780-L799]. Caixa usa `toggle_cash_register`, com guarda antes de abrir [src/components/FirebaseProvider.tsx:L801-L812].

**Eventos Socket.IO exatos deste módulo**

**Cliente → servidor:** `admin_connect`, `request_init_data` (payload inclui `tenantId` e `initEpoch`), `update_pizzaria_config`, `toggle_cash_register`, `print_escpos` (relé de `relay_print_job`) [src/components/FirebaseProvider.tsx:L292-L295;L417-L428;L543-L558;L780-L812].

**Falhas/recuperação e invariantes**

- Timeout de handshake em 18 s deixa `ready=false`, preserva tela/cache e exibe `Tempo limite ao sincronizar` [src/components/FirebaseProvider.tsx:L441-L456].
- `disconnect`/reconnect revoga readiness; `auth_error` revoga uma sessão já pronta, impede mutações e tenta nova autenticação no ADM sem replay de comando [src/components/FirebaseProvider.tsx:L614-L685]. Após mais de duas tentativas, exige nova sincronização.
- `normalizeTenantId`, chaves `pdv_init_cache_<tenant>` e `isInitDataAccepted` rejeitam tenant vazio, cache de outra conta, snapshot estrangeiro, snapshot sem tenant para provider escopado e época atrasada [src/lib/firebaseSync.ts:L10-L25;L39-L53;L76-L104;L106-L138]. O transformador `transformMenuForDisplay` altera somente o nome de categoria `Éxodo`/bebidas para `Bebidas`, sem mudar shape do servidor [src/lib/firebaseSync.ts:L141-L147].
- Cache é apenas aceleração visual; o socket autorizado é a fonte autoritativa. Não liberar novo comando baseado apenas em cache.

**Testes e pontos de extensão**

`scripts/test-firebase-sync.ts` cobre cache por tenant, snapshots vazios/estrangeiros/atrasados e epoch; `scripts/test-provider-auth-recovery.cjs` cobre readiness, auth_error, token inseguro, timeout, reconexão, troca de tenant e ausência de replay; `scripts/test-client-connection-guards.cjs` cobre `canMutate` e listeners. Esses scripts não foram executados. Qualquer alteração em `FirebaseProvider`, `firebaseSync` ou `socket.ts` impacta quase todos os domínios operacionais; deve ser feita com fixtures de dois tenants e sem escrita real.

<a id="ficha-x-07"></a>

#### X-07 — Perfil do estabelecimento, branding confirmado e logo

**Finalidade de negócio**
Manter nome, contatos, CNPJ e logo consistentes entre UserPanel, Dashboard, impressão, visão pública e sessões renovadas, sem deixar Base64 legado dentro do Auth/JWT. A fonte server-side é o perfil autenticado; config/printer são espelhos de projeção, não autoridade de tenant.

**Contratos e UI**

`src/lib/establishment-profile.ts` define `ProfileFields`, `EstablishmentProfile`, `BrandingPatch`, erro HTTP e os endpoints same-origin `/api/establishment/profile` [src/lib/establishment-profile.ts:L4-L60]. `getEstablishmentProfile` faz GET autenticado; `saveEstablishmentProfile` faz POST, rejeita upload+remoção simultâneos e usa a renovação por grant para remoção explícita [src/lib/establishment-profile.ts:L73-L135]. `brandingFromMetadata` copia somente campos explicitamente presentes e converte logo inline/longa em string vazia para não ressuscitar legado [src/lib/establishment-profile.ts:L137-L161].

**Fluxo completo**

1. Owner abre `/portal`; metadata existente alimenta uma prévia inicial e GET confirma o perfil.
2. Upload é convertido/validado pela UI e enviado como `logoDataUrl`; remoção explícita segue `removeEstablishmentLogoViaProxy`.
3. `server.ts` exige admin HTTP same-origin em GET/POST, deriva `authorization.userId`, aplica allowlist e só responde depois de `updateUserById` + nova leitura confirmarem metadata [server.ts:L4497-L4524].
4. O helper server valida PNG/JPEG/WebP raster, até 600 KB, dimensões até 4096 e 16 milhões de pixels; o bucket é configurado, o objeto é endereçado por tenant + SHA-256 e `upsert:false` [src/server/establishment-profile.ts:L1-L7;L196-L224;L226-L255;L300-L319]. SVG novo é rejeitado no servidor.
5. O servidor publica `update_establishment_profile` somente com projeção pública allowlisted (`establishment_name`, `address`, `phone_whatsapp`, `establishment_email`, `cnpj`, `logo_url`) e pode emitir `update_pizzaria_config` quando o espelho muda [server.ts:L4465-L4481]. O GET não publica evento, evitando loop [server.ts:L4497-L4506].
6. Signin/refresh passam por `migrateGrantBeforeResponse`; se houver logo legada ou grant grande, o servidor migra/rotaciona e só retorna sessão limpa após confirmar mesmo usuário e tamanho permitido [server.ts:L4570-L4605]. O refresh permite remoção explícita apenas após grant real e nunca por tenant fornecido pelo cliente [server.ts:L4611-L4646].

**Proteções, falhas e efeitos**

- `admin-http.ts` permite Bearer somente para allowlist same-origin, incluindo perfil; token nunca é colocado em URL [src/lib/admin-http.ts:L1-L4;L20-L24;L62-L85].
- `brandingFromUser`/`publicLogoReference` rejeitam referência que não pertença ao tenant/caminho canônico ou que não seja URL legível; falha de logo legado não bloqueia projeção dos campos textuais, mas mantém logo fora da projeção até grant de recuperação [src/server/establishment-profile.ts:L264-L288; server.ts:L271-L314].
- Lock por `userId` serializa mutações de perfil; falhas de Storage/Auth/confirmação preservam metadata anterior ou deixam erro explícito [src/server/establishment-profile.ts:L446-L490]. Objetos antigos não são apagados na troca/remoção.
- `update_establishment_profile` atravessa App, garçom, provider/branding, impressão e visão pública. Nunca transmitir metadata Auth inteira nem campos privados ao broadcast.
- Dependências de configuração: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` e Storage/Auth Supabase; somente os nomes são relevantes aqui.

**Testes e aceitação**

`server-tests/test-establishment-profile.cjs`, `server-tests/test-establishment-integration.cjs`, `server-tests/test-logo-refresh-handler.cjs` e `scripts/test-establishment-profile-client.cjs` declaram cobertura de validação raster, bucket, hash, tenants distintos, falhas sem falso sucesso, concorrência, grant limpo e payload allowlisted [server-tests/test-establishment-profile.cjs:L116-L279; scripts/test-establishment-profile-client.cjs:L14-L156]. Não foram executados. Aceitação: editar nome/contato sem tocar plano/senha/email; trocar/remover logo com F5 e dois tenants; falhar upload sem alterar metadata; evento atrasado de tenant A não alterar tenant B; referência curta não carregar Base64.

<a id="ficha-x-08"></a>

#### X-08 — Versão, build e atualização manual

**Build e identificação**

`src/version.ts` mantém `LATEST_PR = 353`, usado como compatibilidade numérica legada [src/version.ts:L1]. `build-info.mjs` lê `package.json`, tenta SHA curto do Git, gera `buildId` UUID, `version` baseada no pacote/SHA e `builtAtISO`, valida e grava `.build-info.json` [scripts/build-info.mjs:L15-L29;L31-L41;L60-L97]. `scripts/build-server.mjs` injeta `__BUILD_ID__`, `__BUILD_VERSION__`, `__BUILD_TS__` no bundle do servidor [scripts/build-server.mjs:L9-L35]; `vite.config.ts` injeta os mesmos no frontend e configura PWA [vite.config.ts:L9-L47].

**Fluxo de atualização**

- `UpdateBanner` consulta `request_app_version` no mount, no foco e a cada `connect`, compara `app_version.buildId` com `__BUILD_ID__` e usa `server_version > LATEST_PR` apenas como fallback [src/components/UpdateBanner.tsx:L31-L58].
- Fora de `/app/dashboard`, uma diferença chama `updateAppManually` silenciosamente; no Dashboard, o banner mostra “Atualização disponível”, “Mais tarde” e “Atualizar agora” [src/components/UpdateBanner.tsx:L60-L89;L117-L179].
- `appUpdate.ts` aguarda `registration.update()`, instalação, captura `registration.waiting`, envia `SKIP_WAITING`, observa estado `activated`/`redundant` por até 8 s e só então executa o callback explícito de reload; erro não recarrega [src/lib/appUpdate.ts:L13-L27;L30-L67;L69-L84].
- A configuração Vite PWA é `registerType:'prompt'`, `injectRegister:null`, `skipWaiting:false`, `clientsClaim:true`; API e Socket.IO ficam fora do `navigateFallback` [vite.config.ts:L20-L37].

**Invariante crítica de preservação**

A política do snapshot determina que deploy/restart/login/F5/reconexão não removam pedidos, pagamentos, histórico ou Parquinho e que `PDV_TEST_RESET_ON_DEPLOY=false` permaneça desabilitado [TODO.md:L88-L95; plan.md:L75-L81]. Dockerfile e `.env.example` declararam esse nome com valor falso e a suíte estática procura a remoção da rotina automática [Dockerfile:L8-L21; .env.example:L22-L24; server-tests/test-table-reset.cjs:L229-L241].

**Falhas, testes e aceitação**

- O banner usa `sessionStorage` por build para “Mais tarde”; outra aba sinaliza `onNeedReload` sem recarregar a operação em curso [src/components/UpdateBanner.tsx:L12-L29;L60-L72].
- `scripts/test-app-update.cjs` verifica comparação, espera de instalação/ativação, erros sem reload, protocolo Socket.IO e configuração Vite; `scripts/test-update-notification-browser.cjs` usa fixture local React/DOM/Socket.IO; `scripts/test-pwa-activation-browser.cjs` exercita service worker real isolado. `scripts/README-update-tests.md` registra que não usam produção/Easypanel [scripts/test-app-update.cjs:L224-L271; scripts/README-update-tests.md:L31-L56]. Não foram executados.
- Aceitação obrigatória antes de alterar: (a) atualização não fecha pedido nem libera mesa; (b) botão manual não emite `force_release_all_tables`; (c) mesma build não mostra aviso; (d) build diferente exige clique no Dashboard; (e) ativação externa não recarrega aba operacional; (f) falha de download/ativação mantém tela e dados.

<a id="ficha-x-09"></a>

#### X-09 — PWA, manifests e mobile nativo

**Hook e manifests**

`usePWA(app)` detecta standalone/fullscreen, injeta o manifest conforme `waiter`, `kds` ou `dashboard`, ajusta meta `theme-color`, captura `beforeinstallprompt` e expõe `canInstall`, `isInstalled` e `install` [src/hooks/usePWA.ts:L1-L55]. Consumers: Dashboard usa `usePWA('dashboard')` [src/components/Dashboard.tsx:L1401-L1407], WaiterTerminal usa `usePWA('waiter')` [src/components/WaiterTerminal.tsx:L34-L40], KitchenDisplay usa `usePWA('kds')` [src/components/KitchenDisplay.tsx:L306-L314].

**Invariantes e lacunas**

- A instalação não substitui autenticação; manifest e `start_url` não devem conceder tenant/papel.
- `appinstalled` é registrado sem guardar referência para remoção do listener; o cleanup atual remove apenas `beforeinstallprompt` [src/hooks/usePWA.ts:L36-L45]. É uma lacuna de lifecycle a considerar sob StrictMode, não classificada automaticamente como vulnerabilidade.
- O PWA usa ícone FechaConta para as três variantes mesmo com ícones KDS/garçom disponíveis. Alterar isso é branding/manifest, não regra de acesso.
- Não foi verificada instalação real, orientação, Capacitor, deep link, `beforeinstallprompt` ou comportamento após atualização.

**Testes**

`test-app-update`, `test-update-notification-browser` e `test-pwa-activation-browser` cobrem atualização em fixtures; `test-pwa-activation-browser` declara explicitamente que não carrega App, banco, Vite de produção ou Easypanel [scripts/test-pwa-activation-browser.cjs:L760-L883]. Aceitação: instalar cada variante, abrir `start_url` sem tenant, garantir que garçom peça QR/login, alternar manifest sem acumular links no `<head>`, e atualizar sem perder estado operacional.

<a id="ficha-x-10"></a>

#### X-10 — Utilitários e ponte Firestore legada

**`src/lib/utils.ts`**

- `sanitizeForFirestore(obj)` recursa objetos/arrays, converte `undefined` em `null` e remove propriedades `undefined` de objetos [src/lib/utils.ts:L4-L21].
- `cn(...inputs)` combina `clsx` e `twMerge` [src/lib/utils.ts:L23-L25]. É utilitário visual, não módulo de negócio; não indexar cada componente que o reutilizar.

**Alcance real do sanitizador**

`src/lib/firebaseService.ts` importa `sanitizeForFirestore` em `updateDocument` e `createDocument`, que usam Firestore `updateDoc`, `setDoc`/`addDoc` com timestamps; `saveOrder`, `updateTableStatus` e `toggleCashRegister` são wrappers [src/lib/firebaseService.ts:L1-L18;L20-L94]. Embora o caminho canônico do servidor use Socket.IO/Supabase, o helper ainda é importado dinamicamente pelo Dashboard em aprovação/recusa/inativação de garçom após emitir os eventos Socket.IO [src/components/Dashboard.tsx:L3690-L3713;L5333-L5341]. Assim, classificar todo o Firestore como inativo seria incorreto: é uma ponte legada ainda alcançável e com efeitos secundários.

**Falhas e testes**

Os helpers Firestore capturam erro e delegam a `handleFirestoreError`, mas vários wrappers não retornam um ACK próprio para a UI; o Dashboard pode exibir sucesso do Socket.IO antes da confirmação do update Firestore [src/lib/firebaseService.ts:L33-L45;L47-L71; src/components/Dashboard.tsx:L3690-L3713]. Isso é uma lacuna de consistência observável, não uma afirmação de incidente. Cenários de aceitação: Firestore indisponível não pode mascarar mudança Socket.IO como persistência confirmada; operação principal deve continuar no backend canônico; `undefined`/`null` deve manter shape esperado.

<a id="ficha-x-11"></a>

#### X-11 — Documentação histórica e precedência

**PRD.md**

`PRD.md` é de maio de 2026 e descreve arquitetura antiga: Firebase Auth/Firestore opcional, estado em memória, single-tenant e modelos/status que não coincidem integralmente com `src/types.ts` atual [PRD.md:L1-L24;L61-L141]. Também lista eventos antigos como `authenticate`, `get_initial_state`, `initial_state`, `error`, `reset_system` e contratos que não são a lista atual do provider [PRD.md:L291-L329]. A tabela de limitações afirma perda de dados em restart, single-tenant e ausência de NF-e/integração fiscal [PRD.md:L411-L424]. Tratar este conteúdo como contexto histórico, não como inventário atual.

**TODO.md e plan.md**

`TODO.md` e `plan.md` registram decisões posteriores do Modo Parquinho/KDS, preservação e branding. A regra explícita vigente é preservar cadastros, pedidos, pagamentos e históricos; `PDV_TEST_RESET_ON_DEPLOY` fica desabilitado e aprovações históricas de limpeza não são permissões futuras [TODO.md:L1-L5;L88-L95]. Ambos ainda registram publicação/validação real pendentes, e-mail fiscal adiado e ausência de confirmação live; não transformar caixas `[x]` em verificação desta análise [TODO.md:L97-L112].

**Regra para agentes futuros**

1. Fonte de comportamento: código atual e handlers/mapeadores reais.
2. Fonte de política vigente: restrições do pedido e seção de preservação de `TODO.md`/`plan.md`.
3. PRD antigo só serve para contexto e nomes históricos; qualquer evento/endpoint/tabela dele deve ser confirmado no snapshot antes de ser usado.
4. Deploy habitual é Easypanel após merge; este domínio não encontrou evidência de configuração live. Não afirmar publicação, alteração externa de variável, teste de hardware ou integração Stone.
5. Não habilitar e-mail fiscal adiado; não inferir envio real a partir de documentação. Variáveis de configuração devem ser referenciadas apenas pelos nomes: `PDV_TEST_RESET_ON_DEPLOY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `FIREBASE_CONFIG`, `GEMINI_API_KEY`, `AGENT_SECRET`, `NODE_ENV`, `DISABLE_HMR`, `ADMIN_DEV_USER`, `ADMIN_DEV_PASS`.

## Referências técnicas

A referência de código de todas as fichas é [o commit analisado](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/tree/9d394026eb9e7b4d4638cf9b1df2fb4d50440ebe). As localizações detalhadas, evidências e especificações completas por ID estão em `MAPA-MODULOS.json`. Não foi realizada verificação de produção.

## Revisão 11/12/2026 — PAY-09: Pagamento Stone Connect

**Referência:** [PR #661](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/pull/661), `feat/stone-connect-webhook-20261211`, base `5b2dccfa`. IDs afetados: PAY-09, PAY-07, DASH-09, FISC-03 e SYNC-06.

Pagamento Stone em Configurações → Operação usa somente stoneConnectEnabled, padrão false. POST /api/webhooks/stone é público, registrado antes de express.json, com limite de 256 KiB e auditoria bruta em tabela restrita ao service_role. Somente após inserção durável há ACK; JSON inválido recebe 400 após registro, armazenamento indisponível recebe 503. O inbox deduplica o ID externo, detecta conteúdo divergente e mantém status/erro/timestamps. O worker usa claims duráveis e leases. Correlaciona STONE_CONNECT por conta e cobrança/pedido/referência previamente registrados, nunca por tenant declarado no webhook. POST /api/payments/stone/attempts exige Supabase Auth, resolve tenant no servidor, confere vínculo da Account configurado por ambiente e calcula o saldo da venda. Paid/Refunded preservam paymentLog e o histórico; baixa por commitCriticalOrderState/expectedCurrentOrder, com broadcast somente após commit. Efeitos fiscais e fechamento têm guardas duráveis: não há retry cego de resultado ambíguo. A NFC-e reutiliza issueNfceForOrder e a rota HTTP mantém requireAdminHttp; índice parcial impede duas reservas ativas do mesmo pedido/modelo65. Fechamento segue PATCH https://api.pagar.me/core/v5/orders/{id}/closed, status paid, autenticação Basic server-side. Assinatura do webhook não foi publicada nas fontes Stone consultadas: verifyStoneWebhook retorna unconfigured; eventos permanecem em quarentena e não geram pagamentos, baixa ou notas. STONE_SECRET_KEY não habilita a autenticação do webhook. Implementação real do processamento está coberta por verificador injetado nos testes; homologação e mecanismo oficial permanecem pendentes. Stone exige Supabase nesta entrega; modo DATABASE_URL falha fechado na integração, sem mudar vendas PostgreSQL existentes. PDV_TEST_RESET_ON_DEPLOY continua desabilitado; envio fiscal por e-mail segue adiado.

Migração, variáveis, testes executados, comandos e pendências estão em [STONE-IMPLANTACAO.md](./STONE-IMPLANTACAO.md). Contratos e fontes oficiais estão em [STONE-CONTRATO-OFICIAL.md](./STONE-CONTRATO-OFICIAL.md). O mapa anterior e as implementações AbacatePay, fiscais e de impressão permanecem preservados.

## Revisão 11/12/2026 — PAY-09: credenciais do webhook Stone

**Referência:** [PR #662](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/pull/662), `fix/stone-webhook-auth-20261211`, commit funcional `17ce852`, base `afcfd4aba3c9347499703cae0939fd1bbc54aec1` (PR #661 já mesclado). IDs afetados: PAY-09 e SYNC-06. Esta revisão substitui a pendência de implementação do verificador da revisão anterior; configuração e homologação permanecem necessárias.

`verifyStoneWebhook` agora confere HTTP Basic com `STONE_WEBHOOK_USERNAME` e `STONE_WEBHOOK_PASSWORD` exclusivamente no servidor. Exige um único Authorization, limita tamanho, valida Base64 e compara hashes de tamanho fixo em tempo constante. Senhas não são aparadas, gravadas no inbox, expostas ao frontend ou usadas como Secret Key. Configuração incompleta retorna `unconfigured`; header ausente, errado ou malformado retorna `invalid`. Esses eventos continuam auditados em quarentena, com HTTP 200 para schema válido, sem efeito financeiro/fiscal. O transporte das credenciais do Dashboard não está especificado nas fontes públicas; Basic é a capacidade preparada no receptor e exige confirmação em homologação, não uma assinatura Stone comprovada.

`ingressFromParse` separa a identidade não autenticada em `unverified:<sha256>` para impedir que um POST forjado reserve o ID confiável. Mantém o ID original no corpo/evento normalizado restrito. Não promove nem reprocessa auditorias antigas. Os pagamentos, reservas de NFC-e, vínculo Account/tenant, fechamento, migração e opção `stoneConnectEnabled` permanecem como no PR #661. Não há nova migração, limpeza ou mudança no pagamento manual.

Aceitação local: credenciais corretas/erradas/ausentes, headers duplicados/malformados, limites, UTF-8, dois-pontos na senha, leitura de ambiente, HTTP Paid/Refunded com o verificador real, quarentena e identidade não autenticada sem bloquear evento legítimo. Configuração no Easypanel, entrega real da Loja de teste e homologação Stone não foram executadas. O runbook descreve a sequência: manter inativo, configurar ambiente, confirmar transporte sem ativar o PDV, vincular cobrança, homologar e só então operar.


## Revisão 12/12/2026 — PAY-09: envio da venda ao POS e vínculo automático

**Referência:** [PR #663](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/pull/663), commit funcional `453c8f6`, `feat/stone-pos-sale-link-20261212`, base `fcee13310ec802b12106950118cb35f965582068` (PR #662). IDs afetados: PAY-09, PAY-01, PAY-07, DASH-09 e SYNC-06; fiscal preservado pela reutilização do worker existente. Esta revisão substitui a limitação anterior de apenas registrar referências externas manualmente.

O modal de pagamento administrativo recebe um painel Stone opcional, sem substituir dinheiro, PIX ou InfiniteTap. Configurações → Operação → Pagamento Stone permite salvar o serial do POS e o modo listado/direto por estabelecimento. `stoneConnectEnabled` continua false por padrão. `STONE_SERVICE_REFERER_NAME` é configuração server-side adicional, obtida no Partner Hub; Account/chave e credenciais do webhook continuam exclusivamente no backend. O modo listado é o padrão, compatível com a tela “Escolha a Comanda”. Nesta versão, cada envio representa um pagamento integral pelo saldo atual; dividir ou alterar o valor no POS não produz baixa automática indevida e exige reconciliação.

Novas rotas privadas: `GET /api/payments/stone/options`, `POST /api/payments/stone/orders` e `GET /api/payments/stone/orders/:orderId`. Todas usam `requireAdminHttp` e tenant derivado da identidade Supabase verificada. O POST recebe somente orderId/requestId/paymentMethod; rejeita tenant, saldo, Account, terminal e chave arbitrários. Confere caixa aberto, integração habilitada e configuração do próprio tenant. Reutiliza `getStoneOrderBalanceCents`, com descontos e pagamentos persistidos, e drena escritas antes de preparar o envio. Dados sensíveis de configuração não aparecem nas respostas.

A migração aditiva `20261212_stone_pos_orders.sql` cria a reserva durável de criação `stone_pos_requests` e RPCs service_role-only. O backend registra a tentativa `STONE_CONNECT` antes da rede e deduplica requisições/conflitos e envios ativos para a venda. O POST externo usa o contrato POS `customer/items/closed:false/poi_payment_settings`, Basic com SK e header ServiceRefererName. O terminal é roteado por `devices_serial_number`; no modo direto envia `payment_setup` em crédito/débito à vista. Sem objeto payments de checkout online, referência code/metadata inventada ou header de idempotência externo não documentado. Chaves públicas e `sk_test_` não liberam envio ao POS físico.

O ID `or_...` retornado é salvo na tentativa ligada à venda. A criação não retorna nem exige charge ID e não dá baixa nem emite nota. O webhook verificado correlaciona Account/order, registra `ch_...` e reutiliza pagamento, atualização da venda, NFC-e única e fechamento já existentes. Se o webhook anteceder a gravação da resposta, deferral limitado e requeue restrito aos eventos verificados com Account/order correspondentes recuperam a correlação; auditorias inválidas/conflitantes não são promovidas. O estado financeiro não é rebaixado por resposta tardia da criação.

Timeout, 5xx, resposta inválida e falha de persistência pós-envio preservam barreira de resultado desconhecido, sem novo POST automático. O cliente mantém requestId para recuperar uma resposta perdida, lê a tentativa após remontar o painel e consulta apenas o backend local, de forma finita; não faz polling transacional da API Stone. Não chama o callback de pagamento manual ao enviar ou receber PAID. Resultado desconhecido deve ser conciliado operacionalmente antes de outra cobrança.

Escopo preservado: pedidos/históricos de todos os tenants, `PDV_TEST_RESET_ON_DEPLOY=false`, topologia single-writer, pagamentos manuais, estorno sem reabertura/cancelamento fiscal automático e e-mail fiscal adiado. Nenhuma configuração real, pedido remoto, cobrança, estorno ou nota foi executada para validar esta revisão. Resultados de testes/migração e pendências de configuração/homologação constam no runbook.

## Revisão 16/12/2026 — PAY-10: API do terminal Stone POS (garçom e entregador)

**Referência:** [PR #673](https://github.com/urbano70/SIS-PDV-FLOW-dev-supabase/pull/673), branch `claude/stone-pos-terminal-api`, commit funcional `67f5d81`, base `6208c39` (main). IDs afetados: PAY-10 (novo), PAY-07 (novo provider e índices) e CUST-08 (registro efêmero do `call_waiter` para polling). ORD-05, ORD-07, ORD-08, CUST-03, CUST-07 e PRINT-06 são reutilizados sem mudança de comportamento. Ficha completa em `PAY-10` (seção 17).

Antes: as rotas `/api/stone-terminals/*` ativavam o terminal, autenticavam o garçom e listavam o salão; o POST de tentativa de pagamento chamava `store.createPaymentAttempt`, que não existia (erro TS2339 e falha em execução). O entregador era inferido de campos inexistentes no cadastro de garçons.

Agora: login com perfil escolhido (garçom ou entregador) e PIN único por cadastro; cardápio, detalhe de mesa/comanda, lançamento de itens com preço do servidor e idempotência por `requestId`; pagamento total ou parcial por valor via Deeplink com resultado idempotente; perfil entregador sobre `delivery_riders`/`delivery_orders` do fechaconta-delivery; alertas por polling. Os handlers de socket do app garçom não foram alterados.

Validação local: `node server-tests/test-stone-terminal-routes.cjs` aprovado (login por perfil, PIN ambíguo, salão, cardápio, lançamento idempotente, pizza 422, item indisponível, caixa fechado, pagamento parcial, recusa, abandono, quitação para `aguardando_baixa`, entregador e alertas); `node server-tests/test-stone-terminal-payments-sql.mjs` aprovado (7 cenários em PGlite descartável, migração aplicada duas vezes). Regressões `test-order-command`, `test-stone-api`, `test-stone-core`, `test-stone-http`, `test-stone-order`, `test-stone-pos`, `test-stone-pos-flow` e `test-stone-pos-store-sql` aprovadas. `test-waiter-auth.cjs` falha igualmente na base (`writeAudit is not defined`, legado). TypeScript: baseline 33, atual 32, zero novos (o removido é o TS2339 do terminal), saída 2 por erros legados. `npm run build` aprovado (servidor + Vite). Os testes SQL usam `@electric-sql/pglite`, que não está no `package.json`; foi instalado localmente com `--no-save` só para executá-los.

Migração pendente (aplicar somente após aprovação do merge): `supabase/migrations/20261216_stone_terminal_pos_payments.sql` (índices parciais `STONE_POS_APP`; aditiva, sem alterar linhas). Nenhum pagamento real, impressão física ou homologação foi executado.

## Revisão 16/12/2026 — PAY-10 v2: itens adiados da v1 do terminal Stone POS

**Referência:** branch `claude/stone-pos-roadmap-v2`, base `83b633f` (main). IDs afetados: PAY-10 (rotas novas), ORD-05/ORD-07/ORD-08 e CUST-08 reutilizados por espelhamento, sem mudança de comportamento nos handlers de socket. Ficha completa em `PAY-10` (seção 17).

Antes: o terminal recusava pizza com 422, não tinha convidados, cancelamento, confirmação de entrega, divisão por itens, alertas de preparo/inatividade nem confirmação de entrega pelo entregador; bebidas só aceitavam observação livre.

Agora: pizza multissabor com borda e preço do servidor; bebidas com copos/gelo/limão e "junto com pedido" e opções "Sem milho/ervilha/cebola" montadas no servidor como no web; convidados por conta e por item; cancelar item com `waiterCanCancelItem`, idempotente e com auto-liberação; confirmar entrega do item respeitando o KDS; pagamento por itens ou por convidado (tipo `items`, com pagador); alertas `item_exceeded` e `table_idle` com OK compartilhado com o app web; entregador vê todas as entregas ativas e confirma a entrega pela RPC do delivery.

Validação local: `node server-tests/test-stone-terminal-v2.cjs` aprovado (10 cenários); `test-stone-terminal-routes.cjs` aprovado (o cenário de pizza agora espera 400 `STONE_PIZZA_FLAVORS_INVALID` sem sabores); `test-stone-terminal-payments-sql.mjs` aprovado (8 cenários, inclui itens e pagador em `request_params`); regressões `test-stone-api`, `test-stone-core`, `test-stone-http`, `test-stone-order`, `test-stone-pos`, `test-stone-pos-flow` e `test-stone-pos-store-sql` aprovadas. `test-persistence-races`, `test-server-race-flows`, `test-table-reset` e `test-waiter-auth` falham igualmente na base. TypeScript: baseline 32, atual 32, zero novos. `npm run build` aprovado.

Sem migração nova. Nenhuma operação real.

## Módulo SLUG-01 — Subdomínios por Estabelecimento

### Visão geral

Cada estabelecimento cadastrado recebe automaticamente um subdomínio no formato `<slug>.fechaconta.app`. O slug é gerado a partir do `establishment_name` salvo no perfil (ex: "Bella Massa Pizzaria" → `bellamassa`). A infraestrutura DNS usa um único registro `A *.fechaconta.app → <IP do VPS>`, e o Traefik/EasyPanel cuida do SSL wildcard via Let's Encrypt.

### Tabela `tenant_slugs`

| Coluna | Tipo | Descrição |
|---|---|---|
| `slug` | TEXT PK | Subdomínio normalizado (só a-z, 0-9, começa com letra, max 40 chars) |
| `tenant_id` | TEXT UNIQUE | UUID do usuário Supabase Auth do estabelecimento |
| `created_at` | TIMESTAMPTZ | — |
| `updated_at` | TIMESTAMPTZ | — |

RLS: leitura pública (`SELECT`), escrita só pelo `service_role`.

**Migration:** `migrations/tenant_slugs.sql` — aplicar após merge no Supabase SQL Editor.

### Geração do slug

- Disparada quando `POST /api/establishment/profile` salva com sucesso e `establishment_name` está preenchido.
- Função `ensureTenantSlug(tenantId, name)` em `server.ts`: idempotente, não sobrescreve slug existente.
- Lógica em `src/lib/tenant-slug.ts`: remove acentos, filtra não-alfanumérico, trunca em 40 chars; em caso de colisão tenta `bellamassa2`, `bellamassa3`, etc.

### Endpoints novos

| Método | Rota | Auth | Descrição |
|---|---|---|---|
| GET | `/api/slug/:slug` | público | Resolve slug → `{ tenantId }` |
| GET | `/api/admin/my-slug` | JWT tenant | Retorna `{ slug, domain }` do tenant autenticado |

### Frontend

- **`src/main.tsx`**: antes de renderizar qualquer componente detecta se `window.location.hostname` é `<slug>.fechaconta.app`. Se sim, renderiza `EstabelecimentoPage` em vez do `App` normal.
- **`src/pages/EstabelecimentoPage.tsx`**: página pública completa com logo, nome, cardápio acordeão, sem nenhuma funcionalidade de back-office. Chama `/api/slug/:slug` → `/api/tenant-info/:tenantId` + `/api/menu/:tenantId`.
- Variável de ambiente opcional: `VITE_APP_DOMAIN` (default: `fechaconta.app`).

### CORS

O `server.ts` aceita origens do tipo `*.fechaconta.app` (via `APP_DOMAIN` env var) além das origens de desenvolvimento já configuradas.

### Configuração necessária no VPS (EasyPanel / Traefik)

1. Criar registro DNS `A` wildcard: `*.fechaconta.app → <IP do VPS>`.
2. No EasyPanel, configurar o serviço para aceitar `*.fechaconta.app` e habilitar SSL wildcard via Let's Encrypt DNS Challenge.
3. Variável de ambiente `APP_DOMAIN=fechaconta.app` (já é o default).

### Regressões

Nenhuma — a detecção de subdomínio só ocorre quando `hostname.endsWith('.fechaconta.app')`; em localhost ou no domínio raiz o `App` normal é renderizado.

## Revisão 30/12/2026 — FISC-03/04/05: valor fiscal editável

**Referência:** branch `fix/fiscal-editable-value-20261230`, base `b214401` (main, incluindo SLUG-01 recebido durante a implementação).

**Entregue:** campo de valor preenchido e editável nos modais NFC-e/NF-e; envio do valor para emissão normal e contingências; validação comum em `src/lib/fiscal/amount.ts`; rateio proporcional em centavos, preservando quantidades e classificação fiscal. O valor escolhido compõe o total fiscal, pagamento fiscal, hash, intenção persistida, XML e DANFE por snapshot. Reabrir outro pedido não reaproveita a edição anterior. O diálogo pós-pagamento mantém a configuração existente, rejeita entradas inválidas e transporta a edição válida ao modal NF-e. Não são alterados pedidos, pagamentos efetivos, vendas, históricos, autenticação, isolamento por tenant ou a integração Stone automática.

**Validação local:** `node scripts/test-fiscal-editable-value.mjs` aprovado: 79 cenários de backend, cinco modalidades, valores menores/maiores/inalterados, inválidos antes de efeitos, descontos, consolidado, duplicata, autorização, isolamento, Stone automático, XML e execução dos callbacks/inputs reais da UI, incluindo reabertura e transferência pós-pagamento. `npm run build` aprovado. TypeScript: main atual 52 diagnósticos e branch 52, zero novos, saída 2 por erros preexistentes. A dependência local compartilhada é a mesma nas duas worktrees.

**Regressões:** autorização/data fiscal, limites XML, exportação XML, Stone core/HTTP/order e UI POS aprovados. `test-stone-api.cjs` (expectativa de configuração), `test-stone-pos.cjs` (Account ambígua) e `test-table-reset.cjs` (fixture sem `getDefaultPrinterFormat`) falham igualmente na main `b214401`; não foram corrigidos fora do escopo.

**Implantação e limites:** sem migração, novas variáveis ou alteração no Easypanel. `PDV_TEST_RESET_ON_DEPLOY` permanece desabilitado; envio fiscal por e-mail continua adiado. Nenhum banco real, nota real, pagamento, estorno, certificado ou hardware foi utilizado. PR/merge são a entrega autorizada; deploy é automático, sem acionamento ou monitoramento manual.

## Correção 30/12/2026 — FISC-03/04: campo editável em todos os diálogos manuais

**Referência:** branch `fix/fiscal-value-all-dialogs-20261230`, base `b42842e`, depois do PR #739 integrado.

**Diagnóstico e correção:** NFC-e e NF-e do histórico já possuíam o campo após o PR #739, mas o diálogo `Pagamento Confirmado` ainda dependia de `permitirEdicaoValorNfce`. Essa condição foi removida da renderização, do envio para NFC-e e do transporte para NF-e. Agora os três campos abrem preenchidos e editáveis, sem configuração adicional, com indicação de que a edição afeta somente a nota. O controle antigo na aba Fiscal foi substituído por informação “Sempre ativo”, sem apagar configurações persistidas. A digitação no input não é mais interceptada pelos atalhos Enter/setas dos botões. Valor inválido bloqueia a emissão NFC-e e continua editável no modal NF-e. Backend, pagamentos efetivos, pedidos, histórico, notas existentes, Stone automático e contingências não foram alterados.

**Validação local:** suíte fiscal anterior com 79 cenários dos handlers reais e testes de XML/UI preservada; adicionadas 24 combinações de configuração ausente/desligada/ligada com valor original/editado/inválido, renderização do HTML do card real, propagação para NFC-e/NF-e e navegação por teclado. Regressões de limites XML, exportação e data de autorização aprovadas. Conferir no build os três IDs `nfce-fiscal-value`, `nfe-fiscal-value` e `nfce-post-fiscal-value`, não apenas o código-fonte.

**Preservação:** sem migração, novas variáveis, escrita em produção, emissão real, pagamento ou ação no Easypanel. Reset de deploy continua desabilitado; e-mail fiscal adiado. Merge dispara o fluxo automático habitual, mas não comprova por si só a publicação do bundle novo.

**Diagnóstico público em 30/12/2026, 23:15–23:18 UTC (somente GET):** `/` referencia `/assets/index-Ew01qqmZ.js`; os JS do precache de `/sw.js` não contêm `nfce-fiscal-value` nem `nfe-fiscal-value`. `/api/version` retorna buildId `fc5e2040-cbcb-44e0-a96a-58f3435f0fbe`, builtAt `30/12/26, 12:51`; `pr:353` é um marcador legado fixo e não identifica o PR publicado. Uma compilação isolada de `b42842e` contém ambos os campos, confirmando que a origem pública ainda serve um artefato anterior/incompatível com o PR #739, não somente cache do cliente. A razão operacional (imagem antiga, pipeline ou build anterior ao merge) não pode ser distinguida sem acessar o deploy. Não houve acesso ao Easypanel nem tentativa de reiniciar/publicar manualmente. O próximo deploy precisa reconstruir a main integrada; se o site continuar antigo após o merge, conferir o commit/imagem no histórico do Easypanel.

**Resultado final desta correção:** build aprovado e os três IDs dos campos presentes no bundle gerado; TypeScript baseline52/atual52, zero novos, saída2 legado. Os 79 cenários anteriores, 24 combinações pós-pagamento/HTML e os testes de teclado e XML foram aprovados. Publicação e sessão autenticada reais não foram confirmadas.

## Revisão 30/12/2026 — ORD-06/07: convidado ao lado da forma de pagamento

**Referência:** branch `fix/history-payment-guests-20261230`, base `178b38c` (PR #740 integrado).

**Entregue:** seção Pagamentos do Histórico de Hoje — Mesa/Comanda exibe `Débito — dade`, `PIX — vovo` etc. a partir do `payer` registrado naquele pagamento. O nome deixa de ser repetido abaixo; nomes longos permitem quebra de linha. Método, valor, horário, parcial, caixa, garçom e dados do terminal Stone permanecem. Nome vazio/ausente não gera separador nem rótulo. Não há associação pelo valor, posição dos itens ou lista atual de convidados, nem preenchimento retroativo de registros antigos sem `payer`.

**Correção do vínculo explícito em novos pagamentos:** o filtro de convidado do `PaymentModal` selecionava seus itens, mas não transportava o nome para `payerName` no pagamento manual. `resolvePaymentPayer` agora prioriza o nome digitado e, na ausência dele, usa o filtro explicitamente selecionado somente quando há itens positivos e todos pertencem ao convidado. `Todos`, seleção mista/desconhecida e divisão apenas por valor não assumem o convidado de um filtro anterior. Intenção idempotente, callback e metadado `payerName` do painel Stone recebem o mesmo nome resolvido. O painel Stone preserva `amountCents`/`selectedItems`, mas deixa de priorizar um filtro antigo sobre nome digitado ou de associá-lo a divisão apenas por valor. Contrato `payerName` → `paymentLog[].payer` já existia no servidor e não foi alterado. Nenhum valor, estado financeiro, baixa, integração Stone ou histórico existente é modificado pela melhoria.

**Validação local:** `node scripts/test-history-payment-guests.mjs` aprovado: 18 renderizações reais do callback do cartão, dois convidados, repetição, legado sem nome, parcial/integral, Stone crédito/débito/PIX/desconhecido, caixa/garçom/terminal, escape de caracteres, nome longo e ausência de mutação. Mais 14 seleções de pagador, seis casos da expressão real do metadado Stone (incluindo filtro anterior + parcial sem itens e nome digitado prioritário) e execução real de `paymentIntent`/`submitPayment`, preservando itens, valores, método, requestId no retry e bloqueio de duplo clique. `test-order-command-client.cjs` e `test-stone-pos-ui.cjs` aprovados. Regressão fiscal: 79 cenários de backend + 24 combinações pós-pagamento/HTML/teclado aprovados. `npm run build` aprovado; TypeScript na main fresca e na branch: 52 diagnósticos idênticos (normalizados por posição), zero novos, saída 2 por legado.

**Limites da regressão legada:** `test-order-release-flow.cjs` apresenta quatro falhas idênticas na main intacta `178b38c` e nesta branch: seleção de item já pago; fixture de `add_item` duplicado sem `isStonePaymentInProgress`; falha de persistência em `add_item`; wrapper de ACK de sucesso. São preexistentes e não foram corrigidas fora do escopo. Não declarar toda a suíte ou lint limpos.

**Preservação e publicação:** sem migração, novas variáveis, escrita no banco real, pagamento/estorno/nota real ou ação manual no Easypanel. `PDV_TEST_RESET_ON_DEPLOY` permanece desabilitado; e-mail fiscal segue adiado. PR e merge autorizados; publicação automática e conferência na sessão real são etapas distintas, não confirmadas pelos testes locais.

## Revisão 30/12/2026 — DASH-09/PAY-01/PAY-02: exibir formas de pagamento

**Referência:** branch `feat/payment-method-visibility-20261230`, base `7fffe69` (PR #741 integrado).

**Diagnóstico:** `PizzeriaConfig.paymentDisplayMode` e suas props no Dashboard/WaiterTerminal já existiam, assim como uma lista condicional para teclado. Entretanto, a grade visual ignorava a preferência e mapeava quatro modalidades fixas; o teclado também mantinha quatro posições. O seletor foi substituído pelo switch acessível **Exibir formas de pagamento**, sem criar uma segunda flag ou mudar o contrato persistido. Configuração ausente/`all` mantém o comportamento padrão; `cash_stone` salvo anteriormente é respeitado.

**Entregue:** renderização e teclado usam `PAYMENT_METHODS`. Ligado: Crédito/Débito/PIX/Dinheiro, além de integrações opcionais conforme suas flags. Desligado: somente Dinheiro e painel/botão Stone se já habilitado, ocultando também PIX InfinitePay/InfiniteTap. O painel Stone mantém payload, valor, seleção de convidados e permissões. A preferência comum vem de `pizzariaConfig`, persistida pelo fluxo existente de ACK/broadcast por estabelecimento e consumida por ambos os pais; não são criadas preferências locais distintas por dispositivo.

**Troca com modal aberto:** zera e desmarca apenas rascunhos locais de Crédito/Débito/PIX, preservando Dinheiro; totais e confirmação excluem ocultos imediatamente. Reinicia seleção de teclado, usa o tamanho real da lista e protege índice antigo. Guardas impedem acionar forma oculta ou iniciar PIX/InfiniteTap após a troca. Não cancela pagamentos já enviados a terceiros: seus listeners continuam ativos para reconhecer confirmações. É preferência de apresentação, não nova restrição de autorização no servidor nem cancelamento de cobrança.

**Validação local:** `scripts/test-payment-method-visibility.mjs` aprovado, 24 renderizações do componente real com hooks/serviços simulados (modo ausente/all/cash_stone × Stone/PIX/Tap ligados/desligados), props reais de Dashboard/garçom, switch e payload de atualização, preservação de outras configurações, limpeza de rascunhos, totais, confirmação e teclado. `test-history-payment-guests.mjs`, `test-stone-pos-ui.cjs`, `test-order-command-client.cjs` e `test-provider-auth-recovery.cjs` aprovados; regressão fiscal com 79 cenários + 24 combinações pós-pagamento aprovada. Revisão focal independente sem achados materiais. `npm run build` aprovado; TypeScript baseline fresca e branch com os mesmos 52 diagnósticos, zero novos, saída2 legado — não declarar lint limpo.

**Preservação/limites:** sem alterações de servidor, schema, variáveis ou APIs; sem banco real, cobrança, nota ou terminal físico nos testes. Pedidos, pagamentos, históricos e dados existentes preservados. Reset de deploy desabilitado; e-mail fiscal adiado. PR/merge autorizados, deploy automático habitual sem ação ou monitoramento do Easypanel. Publicação e validação na sessão real não foram confirmadas.

## Revisão 30/12/2026 — PAY-01/PAY-02/PAY-09: proporções do modal de pagamento

**Referência:** branch `fix/payment-modal-layout-20261230`, base `56430ad` (PR #742 integrado).

**Entregue:** ajuste exclusivamente visual do PaymentModal compartilhado e do StonePaymentPanel. Etapa de métodos limitada a 672px em desktop, sem reduzir a seleção de itens (896px); cabeçalho, bordas, ícones e margens menores. Modalidades passam a linhas compactas, inclusive Dinheiro quando é a única forma. Valor mantém destaque sem fonte desproporcional. Campo Pagador e Finalizar ficam alinhados em telas maiores e empilhados no celular; mensagem de erro ocupa linha própria. Botões Stone deixam de esticar por toda a largura desktop e usam largura total em celular. Área de toque mínima de 44px e fechamento com nome acessível; rolagem e limites de altura preservados.

**Preservação funcional:** nenhuma alteração em callbacks, condições/disabled, payloads, valores, estados, endpoints, requestId, polling ou regras financeiras. Mantidas exibição all/cash_stone, permissões de garçom, seleção de convidados, Dinheiro/troco e ações de consultar/cancelar/repetir/estorno orientado da Stone. A apresentação é comum ao Dashboard e app do garçom.

**Validação:** regressões de visibilidade (24 renderizações), convidados, UI Stone, cliente de comandos e fiscal (79 cenários + 24 combinações) aprovadas. `scripts/test-payment-modal-layout.mjs` acrescenta 6 cenários do modal (restrito, todas, dinheiro selecionado, parcial, erro/estado desconhecido e retorno a convidados) e 7 estados Stone, renderizando JSX real com hooks/serviços simulados. CSS obtido do build real; Chromium local com emulação de viewport gerou e mediu 18 capturas em 1366×900, 390×844 e 320×568: sem overflow horizontal, botões de Dinheiro/Enviar/Finalizar dentro das proporções verificadas e rodapé acessível. Inspeção visual de desktop e celular realizada. Captura comum de janela foi substituída por emulação de viewport devido ao mínimo de500px do Chromium; não confundir essa limitação do teste com defeito do modal.

**Qualidade/limites:** revisão focal independente sem achados materiais; build aprovado; TypeScript baseline fresca e branch com os mesmos52 diagnósticos, zero novos, saída2 legado. Sem teste autenticado na sessão do usuário, banco real, transação, nota ou terminal físico. Sem migração/variáveis novas; dados preservados, reset de deploy desabilitado e e-mail fiscal adiado. PR/merge seguem o fluxo habitual; não acionar nem monitorar Easypanel manualmente e não afirmar publicação confirmada pelo merge.

## Revisão 30/12/2026 — PAY-01/PAY-02: Dinheiro compacto e ação redundante

**Referência:** branch `fix/compact-cash-button-20261230`, base `c8283bd` (PR #743 integrado).

**Dinheiro compacto e rodapé contextual (revisão de 30/12/2026).** Em `cash_stone`, o cartão Dinheiro inativo usa largura do conteúdo, sem padding externo duplicado, alvo de toque de 44px e ícone de 28px; selecionado, limita-se a 256px para valor/troco. A grade não estica o cartão. O botão Finalizar Pagamento não aparece nesse modo: Confirmar no submodal Dinheiro já abre a confirmação final existente e Stone permanece confirmada pela integração. Preservar o retorno para itens/convidados após liquidação Stone. Quando o valor de Dinheiro é editado e deixa diferença no saldo, exibir Confirmar valor ajustado usando o handler existente, sem perder pagamento parcial. No modo `all`/ausente, manter Finalizar para modalidades manuais. Nenhum handler financeiro, valor, requestId, callback, disabled ou contrato de servidor foi alterado.

**Evidências:** teste real de layout com 7 cenários do modal e 7 estados Stone; confirmação Dinheiro integral/parcial e confirmação final preservadas. 21 capturas e medições locais em1366/390/320px aprovadas: cartão Dinheiro inativo de aproximadamente117×46px, selecionado até256px, sem overflow horizontal. Modo restrito não contém Finalizar Pagamento; modalidades manuais, valor ajustado e retorno aos convidados continuam acessíveis. Visibilidade24, convidados18/14/6, Stone UI e cliente de comandos aprovados. Revisão focal independente sem achados materiais. Build aprovado; TypeScript baseline fresca52/atual52, zero novos, saída2 legado (lint não limpo).

**Preservação e limites:** nenhuma migração, acesso/escrita em banco real, cobrança/estorno/nota, hardware ou ação no Easypanel. Dados preservados; reset de deploy desabilitado e e-mail fiscal adiado. PR/merge pelo fluxo habitual; publicação automática e sessão real não confirmadas.

## Revisão 30/12/2026 — PAY-01/PAY-02/PAY-09: colunas Stone e Dinheiro

Referência: `fix/payment-stone-cash-columns-20261230`, base `7f0c42d` (PR #744).

**Stone à esquerda e Dinheiro à direita (30/12/2026).** Em `cash_stone` com Stone habilitada, painel Stone inteiro na coluna esquerda e Dinheiro compacto na direita, alinhados pelo topo na mesma linha a partir de640px. Coluna direita160px, com valor/troco adaptados quando selecionado. Em celular estreito, Stone vem acima de Dinheiro para preservar avisos e campos legíveis. `all`/ausente e Stone desligada preservam a disposição anterior, sem coluna vazia. Props, callbacks, disabled, valores, confirmação, convidados, polling e backend não mudam.

Validação: 7 cenários do modal, 7 estados Stone e 28 capturas/medições em1366/640/390/320px aprovados; geometria confirma as colunas e o alinhamento vertical, sem overflow. Visibilidade24, convidados18/14/6, Stone UI e comandos aprovados. Revisão focal sem achados materiais; build aprovado; TypeScript52/52, zero novos, saída2 legado. A limpeza temporária do capturador retornou ENOTEMPTY após todas as capturas; registros salvos foram conferidos independentemente. Não houve falha de layout.

Sem migração, banco, operação financeira, nota ou hardware real. Dados preservados, reset desabilitado e e-mail fiscal adiado. PR/merge pelo fluxo habitual; publicação automática e sessão real não confirmadas, sem ação no Easypanel.

## Revisão 30/12/2026 — PAY-01/PAY-02: centralizar Dinheiro

Referência: `fix/payment-cash-centered-20261230`, base `55ab4f2` (PR #745).

**Dinheiro centralizado (30/12/2026).** No modo Dinheiro/Stone, o cartão Dinheiro fica centralizado horizontal e verticalmente na área direita; painel Stone permanece à esquerda. Mantidos tamanho compacto, valor/troco, adaptação mobile e modos completo/Stone desligada. Alteração de uma linha de classes, sem modificar eventos, valores, confirmações ou dados.

7 cenários do modal e 7 estados Stone; 28 capturas/medições em1366/640/390/320px confirmam centralização, proporções e ausência de overflow. Visibilidade24 e confirmação Dinheiro integral/parcial aprovadas; build aprovado. TypeScript baseline52/atual52, zero novos, saída2 legado; lint não limpo.

Sem migração, banco ou operação financeira real; dados preservados, reset desabilitado e e-mail fiscal adiado. Publicação automática e sessão real não confirmadas; sem intervenção no Easypanel.

## Revisão 30/12/2026 — FIN-03/FIN-04/PRINT-10/DASH-07: detalhamento STONE

Referência: branch `feat/cash-report-stone-breakdown-20261230`, base `51e36f5` (PR #746 integrado).

**Entrega.** A seção CARTÕES passa a STONE, com crédito por bandeira, débito por bandeira, PIX e total bruto. Apenas pagamentos com provider `STONE_CONNECT` ou `STONE_POS_APP` são atribuídos à Stone; suporta `brand` da raiz e `stone.brand` do terminal. Bandeira/modalidade ausentes ficam explícitas. Novos campos são incluídos no JSON do snapshot existente, sem migração; históricos sem detalhamento mostram N/D, sem regravação ou backfill. As somas financeiras gerais e os filtros de pedidos/turno/caixa não mudam. Estornos não são deduzidos da seção bruta e isso é informado no impresso; não há alteração no processamento de pagamentos ou estornos.

**Validação real.** Cinco suítes locais aprovadas: `test-cash-register-report.cjs`, `test-cash-register-stone-report.cjs` (16 cenários novos), `test-cash-register-state.cjs`, `test-stone-order.cjs` e `test-stone-terminal-payment-state.cjs`. Cobertura: modalidades/bandeiras dos dois providers, exclusão de manuais, centavos, identidade por operação sem colapsar a cobrança, valores/status inválidos, estornos brutos, ausência de bandeira, turno/caixa/finalização/liberação, fallback de pagamentos, duas chamadas isoladas com IDs iguais, snapshot JSON/legado, zero versus N/D, HTML seguro, texto e ESC/POS 48/32 colunas e bytes de corte. A revisão focal corrigiu a quebra da mensagem N/D de movimentações que já tinha33 caracteres no50mm e protegeu os novos acumuladores contra chaves herdadas de objetos. Build aprovado. TypeScript baseline52/atual52, zero novos, saída2 legado; lint não limpo.

**Exemplo e limites.** Prévia completa gerada pelo helper real com dados fictícios, inspecionada visualmente: recebidoR$400,00, StoneR$360,00 (créditoR$220,00, débitoR$100,00, PIXR$40,00) e dinheiroR$40,00. Sem acesso ao banco, operação financeira/fiscal real, terminal ou impressora física. Sem migrações/variáveis novas; dados preservados, reset desabilitado e e-mail fiscal adiado. PR/merge pelo fluxo habitual; deploy automático e sessão real não confirmados, sem ação no Easypanel. Alinhamento, acentos e corte na Bematech física permanecem pendentes.

## Revisão 30/12/2026 — FIN-03/FIN-04/PRINT-10/DASH-07: meios de pagamento com Stone

Referência: branch `fix/cash-report-payment-stone-totals-20261230`, base `626c8cc` (PR #747 integrado).

**Entrega.** MEIOS DE PAGAMENTO consolida PIX manual + Stone e Cartão manual + crédito/débito Stone de todas as bandeiras. Os registros Stone já canônicos já eram incluídos; a alteração resolve também modalidade em metadados/aliases e compartilha uma seleção única de recebimentos confirmados e distintos entre os totais gerais e o detalhamento STONE. Nunca soma os agregados `stone*Totals` novamente. Pagamentos Stone inválidos, pendentes, falhos, cancelados, entradas de estorno e duplicidades identificadas não inflacionam `totalPaid`/métodos. Recebimentos originais marcados posteriormente com `refunded` continuam brutos, conforme a regra impressa. Dinheiro e demais métodos manuais, itens, descontos, filtros de turno/caixa e o fluxo real de pagamento não foram alterados. Histórico mantém os valores salvos, sem recomputar ou regravar snapshots.

**Validação.** Seis suítes locais aprovadas: relatório base, detalhamento Stone (16 cenários), consolidação (8 cenários novos), estado do caixa, `stone-order` e estado de pagamento do terminal. Cobrem soma manual/Connect/terminal, crédito+débito, aliases, não duplicar pagamentos já canônicos, identidades de operação versus mesma cobrança, estados inválidos/estornos, modalidade desconhecida, valor digitado, total pago/dinheiro/Stone, snapshots e impressão 80/50mm. Build aprovado; TypeScript baseline52/atual52, zero novos, saída2 legado (lint não limpo). Prévia fictícia gerada pelo helper e inspecionada: CartãoR$350,00 (manualR$30,00 + StoneR$320,00), PIXR$50,00 (manualR$10,00 + StoneR$40,00), dinheiroR$40,00, recebidoR$440,00 e detalhamento StoneR$360,00.

**Preservação/limites.** Sem migração, variável nova, banco, transação financeira/fiscal real ou hardware. Dados preservados e reset de deploy desabilitado; e-mail fiscal segue adiado. PR/merge pelo fluxo habitual. Publicação automática, sessão real e impressão física não verificadas; nenhuma ação no Easypanel.

## Revisão 02/01/2027 — AUTH-03/08/10/13: acesso Delivery por estabelecimento

Referência: branch `feat/delivery-module-access-20270102`, base `6b46a16` (PR #748 integrado); complemento no repositório `urbano70/fechaconta-delivery`, branch `feat/fechaconta-module-access-20270102`, base `95da2d5`.

**Entrega.** ADM dev concede Módulo Delivery por empresa; portal mostra o botão de mesmo estilo abaixo do PDV e abre outra aba no gestor correto por ticket descartável. Permissão versionada privada revoga acessos anteriores. Delivery autentica toda operação administrativa, deriva tenant da sessão e não libera demo em falhas. Boas-vindas motivadoras persistem por empresa apenas após CTA confirmado. Não substitui ou implementa novos fluxos de pedidos, pagamentos, caixa, estoque ou fiscal.

**Validação.**13 cenários locais backend/nova aba PDV, parser/allowlist/UI,5 cenários de interoperabilidade dos helpers reais (incluindo duas empresas, consumo concorrente, replay, revogação, expiração, onboarding e logout) e170 testes Delivery em22 arquivos aprovados. Estes incluem10 cenários de guard/handler reais,7 de cliente de sessão e8 de persistência. Auth/profile/branding do PDV aprovados. Builds aprovados; Delivery TypeScript aprovado; PDV baseline52/atual52, zero novos, saída2 legado, portanto lint não limpo. Os testes legados `test-admin-http-client` e `test-table-reset` falham também na main intacta, por expectativa textual antiga de Bearer e fixture AST sem `getDefaultPrinterFormat`, respectivamente; não são regressões desta entrega.

**Persistência/limites.** Usa namespaces privados de `public.config` existentes, sem migração ou novo segredo obrigatório. Nenhuma permissão real foi ativada, nenhum dado de cliente usado em testes e nenhuma transação financeira/fiscal ou limpeza executada. Reset permanece desabilitado e e-mail fiscal adiado. PR/merge pelo fluxo habitual, Delivery protegido antes do PDV; deploy automático e sessão real não verificados, sem ação manual no Easypanel/Vercel. Detalhes em `docs/DELIVERY-IMPLANTACAO.md` e PRD do Delivery.
