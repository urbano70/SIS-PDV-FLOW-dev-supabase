import { useEffect, useRef } from 'react';
import { parseInfiniteTapCallback } from '../lib/infinitetap';
import type { InfiniteTapCallbackData } from '../lib/infinitetap';

type DeepLinkHandler = (data: InfiniteTapCallbackData) => void;

/**
 * Registra um listener para o deep link fechaconta://payment/tap-result.
 *
 * Em ambiente Capacitor (Android/iOS), usa o plugin App para capturar appUrlOpen.
 * No browser/PWA, verifica a query string atual ao montar (cobre o caso de redirect
 * que recarrega a página com os parâmetros de callback).
 *
 * O listener é chamado apenas uma vez por URL — a ref evita disparos duplicados.
 */
export function useDeepLink(onCallback: DeepLinkHandler, enabled: boolean) {
  const handledUrlRef = useRef<string | null>(null);
  const onCallbackRef = useRef(onCallback);
  useEffect(() => { onCallbackRef.current = onCallback; });

  useEffect(() => {
    if (!enabled) return;

    // ── Browser/PWA: verifica query string atual ──────────────────────────────
    const checkCurrentUrl = (search: string) => {
      if (!search || handledUrlRef.current === search) return;
      const result = parseInfiniteTapCallback(search);
      if (result?.orderId) {
        handledUrlRef.current = search;
        onCallbackRef.current(result);
        // Limpa os parâmetros da URL para não disparar novamente em rerender
        window.history.replaceState({}, '', window.location.pathname);
      }
    };

    checkCurrentUrl(window.location.search);

    // ── Capacitor: registra listener appUrlOpen ──────────────────────────────
    let removeListener: (() => void) | null = null;

    const registerCapacitorListener = async () => {
      try {
        const { App } = await import('@capacitor/app');
        const handle = await App.addListener('appUrlOpen', ({ url }) => {
          if (!url || handledUrlRef.current === url) return;
          const result = parseInfiniteTapCallback(url);
          if (result?.orderId) {
            handledUrlRef.current = url;
            onCallbackRef.current(result);
          }
        });
        removeListener = () => { handle.remove(); };
      } catch {
        // Capacitor não disponível (ambiente browser puro) — sem ação
      }
    };

    void registerCapacitorListener();

    return () => {
      removeListener?.();
    };
  }, [enabled]);
}
