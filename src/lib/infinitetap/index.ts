export type {
  InfiniteTapPaymentMethod,
  InfiniteTapRequestParams,
  InfiniteTapCallbackData,
  InfiniteTapStatus,
  InfiniteTapConfig,
} from './types';

export {
  buildInfiniteTapUrl,
  parseInfiniteTapCallback,
  isInfiniteTapAvailable,
  openInfiniteTap,
  toBRL,
  fromBRL,
} from './service';
