# Guia do agente desenvolvedor — FechaConta PDV

## Para que serve

Use este guia junto com [`PRD-TECNICO-FECHACONTA.md`](./PRD-TECNICO-FECHACONTA.md) e [`MAPA-MODULOS.json`](./MAPA-MODULOS.json) para planejar mudanças no snapshot `urbano70/SIS-PDV-FLOW-dev-supabase`, commit `9d394026eb9e7b4d4638cf9b1df2fb4d50440ebe`, coletado em 02/12/2026. O PRD é a descrição AS-IS consolidada; o JSON é o índice mecanizável de 15 módulos e subseções globalmente únicas.

Esta entrega é análise/documentação, não autorização para alterar a aplicação. Em uma futura implementação solicitada, leitura de código e testes locais/isolados integram o trabalho; PR/merge seguem a autorização vigente. Operações reais em banco, pagamentos, fiscal, e-mail, periféricos ou deploy exigem autorização pertinente. Não presumir configuração live de Supabase/Easypanel.

## Como localizar uma área

1. Comece por um ID estável, por exemplo `ORD-07`, `PAY-03`, `PWA-06`, `AUTH-09` ou `PLAY-03`.
2. No JSON, filtre `modules[].subsections[].id` ou o prefixo de `modules[].id`. Leia `ui_entrypoints`, `code_locations`, `symbols`, `api_or_events`, `data_entities`, `dependencies`, `tests` e `change_guardrails`.
3. No PRD, procure pelo mesmo ID. O catálogo explica o contrato funcional; as seções de fluxos, estado/ACK/commit e protocolo de mudança explicam os efeitos transversais.
4. Leia o código atual dos arquivos e símbolos relacionados antes de implementar. Compare o commit documentado com a main atual; use as linhas como pistas que podem se deslocar. O código atual prevalece sobre a documentação; não refaça a auditoria inteira quando bastar rastrear o fluxo afetado.
5. Não trate a presença de um teste como aprovação. O snapshot não teve build, lint, testes ou execução live nesta análise.

Os IDs de subseção são globalmente únicos no JSON. Os `DOM-*` dos relatórios originais são referências locais de origem; para manutenção, prefira os IDs globais `AUTH-*`, `ORD-*`, `SYNC-*` etc.

## Rastreio obrigatório: UI → auth/tenant → estado → API/evento → persistência → consumidores

Para cada mudança, preencha mentalmente — ou registre no PR — a cadeia abaixo:

- **UI/entrada:** rota, página, componente, botão, atalho ou socket dedicado. Identifique se é Dashboard, garçom, cliente, KDS, Parquinho, financeiro, PWA ou admin dev.
- **Auth/tenant:** quem executa; como o servidor confirma papel; de onde vem o tenant; qual sala Socket.IO, `tenantGeneration`, `canMutate`, `requireAdminHttp` ou sessão Parquinho está envolvida. Query/body não é autorização.
- **Estado:** quais campos de `TenantState`, provider/cache, `orders`, `tables`, `comandas`, `config`, `items`, `paymentLog`, `deliveryLog` ou ledger mudam; qual estado deve permanecer imutável.
- **API/evento:** nome exato do HTTP ou Socket.IO, payload, callback/ACK, timeout, evento de retorno e consumidores. Não invente endpoint ou evento parecido.
- **Persistência:** mapper, fila, RPC, transação, DDL/migration, RLS e modo Supabase/PG. Pergunte se o ACK ocorre antes ou depois da durabilidade.
- **Consumidores:** Dashboard, WaiterTerminal, KDS, impressão, fiscal, relatórios, sessão pública, Parquinho, PWA e outros listeners. Um `update_*` pode atravessar muitos domínios.
- **Falha/recovery:** timeout, reconnect, retry, concorrência, erro de banco, impressão sem papel, rejeição SEFAZ ou callback externo duplicado. Prescreva reconciliação, não retry cego.
- **Dados preservados:** cadastros, pedidos, itens, pagamentos, entregas, notas e históricos. Nunca use seed/reset/fix como recuperação de deploy.

## Antes de escrever código

Declare se a solicitação é: (a) correção compatível; (b) alteração de contrato; (c) mudança dependente de configuração/migração; (d) legado/inativo; ou (e) comportamento ainda não verificável. Liste os IDs afetados, arquivos/símbolos, eventos/rotas, entidades e consumidores. Explique impacto no tenant, ACK, commit, histórico, build/PWA e hardware/integrações.

Para pedido, mesa, comanda, pagamento ou baixa, preserve `commitCriticalOrderState`, `order_state_commit`/transação PG, `requestId`, `expected_current_order`, `paymentLog` e `deliveryLog`. Para menu, preserve IDs tenant-scoped, snapshot/rollback e o princípio de que catálogo vazio lido com sucesso é autoritativo. Para KDS, persista antes de broadcast. Para fiscal, pague/registre antes de efeitos, preserve intenção/XML e não exponha certificado. Para atualização, não chame `force_release_all_tables`; o código atual faz isso e é incompatível com a política de preservação. `PDV_TEST_RESET_ON_DEPLOY` deve continuar desabilitado.

Se a alteração exigir migration/RPC/RLS, documente ordem de aplicação, compatibilidade com Supabase e PostgreSQL e rollback. Se depender de Easypanel, agent, SEFAZ, Storage, Resend, InfinitePay, Capacitor, Bluetooth ou browser, marque como configuração não verificada; não diga “integrado” apenas porque há código ou uma flag.

## Validação focal e entrega

Mantenha a validação estreita e segura: testes unitários/AST/harnesses existentes, fixtures descartáveis e cenários de dois tenants. Não execute seed, reset, emissão fiscal, pagamento, e-mail, impressão física ou banco real para “validar” uma mudança sem autorização específica. Preserve o baseline conhecido; como nenhum teste foi executado nesta consolidação, não escreva “build verde”, “lint limpo” ou “testes aprovados”. Registre comandos planejados e resultados reais separadamente.

Só faça PR/merge quando autorizado. Para pedido de apenas PR e merge, confirme o merge e encerre: o Easypanel faz o deploy automático. Valide dependências de migração/configuração quando afetadas pela mudança, sem impor uma auditoria de infraestrutura a toda correção. Verificação ou intervenção de deploy só quando solicitada; porta, healthcheck, réplica e variáveis live não foram comprovados neste levantamento.

## Modelo copiável de pedido

```text
Módulo/subseção (ID):
Fluxo afetado:
Situação atual observada (arquivo/símbolo/linha/evento):
Situação desejada:
É correção compatível ou mudança de contrato?:
Atores e tenant envolvidos:
Estado/entidades que podem mudar:
Rotas/eventos/ACK esperados:
Persistência/migration/RLS/RPC necessária:
Consumidores e dependências cruzadas:
Dados que devem permanecer intactos:
Configuração externa necessária (somente nomes):
Cenários focais de aceite/regressão:
Autorização para editar/testar/PR/merge/deploy (sim/não):
```

## Três exemplos alinhados aos IDs reais

### Exemplo 1 — Pedido e pagamento

```text
Módulo/subseção (ID): ORD-07 + PAY-01
Fluxo afetado: pagamento parcial no Dashboard
Situação atual observada: PaymentModal chama pay_items; paymentLog usa requestId; Dashboard aguarda comando crítico, enquanto o terminal waiter tem caminho de ACK diferente.
Situação desejada: impedir duplicidade e manter pedido, itens e histórico em retry/reconexão.
Plano antes do código: localizar PaymentModal → runOrderCommand → onTenantCommand → pay_items → commitOrderState/RPC → broadcasts/fiscal/impressão; não adicionar retry automático sem reconciliação.
Aceite: requestId repetido não cria segundo pagamento; parcial mantém conta; falha antes do commit não dispara fiscal/impressão; tenant divergente falha fechado.
```

### Exemplo 2 — Atualização sem limpeza

```text
Módulo/subseção (ID): PWA-06 + SYNC-06
Fluxo afetado: Atualizar agora no UpdateBanner
Situação atual observada: o botão emite force_release_all_tables antes de updateAppManually; o servidor finaliza pedidos abertos e libera mesas/comandas.
Situação desejada: atualizar server/frontend/service worker sem alterar pedidos ativos, pagamentos, mesas ou históricos.
Plano antes do código: separar detecção/ativação de versão da operação de negócio; remover a chamada destrutiva ou obter decisão explícita de produto; manter buildId, prompt, `SKIP_WAITING` e reload somente após ativação real.
Aceite: Mais tarde não muta nada; Atualizar agora não emite force_release_all_tables; timeout de worker mantém a tela; F5/reconexão/deploy não fazem reset; PDV_TEST_RESET_ON_DEPLOY continua desabilitado.
```

### Exemplo 3 — Parquinho e pedido normal

```text
Módulo/subseção (ID): PLAY-03 + PLAY-04
Fluxo afetado: lançar duas crianças na mesma mesa
Situação atual observada: terminal dedicado envia requestId/mesa/criança; RPC playground_add_entry resolve preço, produto e operador, grava ledger/item/pedido e retorna ACK; lote é sequencial sem rollback.
Situação desejada: manter idempotência e deixar claro o resultado parcial em timeout.
Plano antes do código: rastrear PlaygroundTerminal → createPlaygroundSocket → requireApprovedSession → atomicAddEntry → playground_add_entry → orders/tables/parquinho_entries → parquinho_data/update_orders; não aceitar preço/operador do cliente.
Aceite: retry do mesmo requestId não duplica; dois operadores concorrentes não duplicam item; falha no segundo lançamento não desfaz o primeiro ACK; operador não recebe pedido completo; tenant A não lê B.
```

## Regras finais de preservação

Não reintroduza reset automático, seed de catálogo vazio, fallback `default` para autorização, broadcast antes de commit crítico, fallback silencioso para snapshot antigo, e-mail fiscal adiado ou afirmação de Stone. Se a alteração for incompatível com algum contrato deste guia, pare e avise o usuário antes de implementá-la. Documentação, JSON e código devem continuar distinguindo implementação real, dependência de configuração, legado, inferência e não verificado em execução.

## Atualizar a documentação em cada implementação

Antes do código, identificar IDs afetados e comparar o commit do PRD com a main. No mesmo PR da mudança, atualizar `docs/PRD-TECNICO-FECHACONTA.md` e `docs/MAPA-MODULOS.json` para refletir o comportamento entregue; atualizar o guia apenas se a regra de desenvolvimento mudar. Se os arquivos ainda estiverem só compartilhados neste projeto, incorporá-los no próximo PR autorizado sem substituir o `PRD.md` legado.

Conservar IDs existentes; criar IDs novos para novas funções e marcar funções descontinuadas. Registrar data, PR/referência de código, IDs, resumo, testes reais, migrações e configurações pendentes no histórico do PRD e em `metadata.revision_history` do JSON. Se não houve impacto no contrato, justificar `sem impacto documental` no PR.

Após merge, sincronizar as cópias compartilhadas do projeto e verificar JSON/IDs/referências. Não confundir merge com deploy confirmado. A atualização depende do agente seguir esta regra; não existe monitor automático de mudanças externas instalado.
