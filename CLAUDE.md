# Regras permanentes — FechaConta PDV

## Documentação de referência

Três documentos vivem em `docs/` e devem ser mantidos atualizados a cada PR:

| Arquivo | Finalidade |
|---|---|
| `docs/GUIA-AGENTE-DESENVOLVEDOR.md` | Protocolo de desenvolvimento, rastreio UI→persistência, regras de preservação |
| `docs/MAPA-MODULOS.json` | Índice mecanizável de módulos/subseções com IDs globais (`ORD-*`, `PAY-*`, `AUTH-*`, etc.) |
| `docs/PRD-TECNICO-FECHACONTA.md` | Descrição AS-IS consolidada de todos os contratos funcionais |

## Regra obrigatória antes de qualquer implementação

**Antes de escrever código**, para toda implementação solicitada:

1. Ler `docs/GUIA-AGENTE-DESENVOLVEDOR.md`
2. Consultar `docs/MAPA-MODULOS.json` — filtrar pelos IDs do módulo afetado
3. Ler as seções relevantes de `docs/PRD-TECNICO-FECHACONTA.md`
4. Comparar o commit documentado com o código atual (o código atual prevalece)
5. Identificar IDs afetados e explicar brevemente: plano, dependências e riscos
6. Realizar a implementação preservando todos os dados
7. **No mesmo PR**, atualizar `docs/PRD-TECNICO-FECHACONTA.md` e `docs/MAPA-MODULOS.json` para refletir o comportamento entregue

Não refazer auditoria completa do sistema quando bastar analisar o fluxo afetado.

## Regras de PR e branch

- Branch de desenvolvimento: `claude/confident-gates-pqhfl3`
- Após implementar: fazer commit, push e **criar o PR — mas NÃO fazer merge automaticamente**
- Avisar o usuário que o PR está aberto e aguardar confirmação explícita ("pode mergear") antes de fazer o squash merge para main
- **Migration SQL**: nunca orientar o usuário a rodar uma migration enquanto o PR correspondente não tiver sido aprovado para merge. Só indicar a migration quando o usuário confirmar o merge.
- Antes de tocar código que não seja fiscal e que afete fluxo de pedidos/mesas ou a aplicação, **avisar o usuário primeiro**

## Regras de preservação

- Nunca reintroduzir reset automático, seed de catálogo vazio, `force_release_all_tables`, broadcast antes de commit crítico ou fallback silencioso para snapshot antigo
- `PDV_TEST_RESET_ON_DEPLOY` deve continuar desabilitado
- Para pedido/mesa/pagamento: preservar `commitCriticalOrderState`, `order_state_commit`, `requestId`, `expected_current_order`, `paymentLog` e `deliveryLog`
