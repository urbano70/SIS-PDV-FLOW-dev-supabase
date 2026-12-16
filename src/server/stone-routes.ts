import express, { type Express, type Request, type Response } from 'express';

export interface StoneReceipt {
  status?: number;
  invalid?: boolean;
  duplicate?: boolean;
  quarantined?: boolean;
}
export interface StoneWebhookRoutesDeps {
  receive: (raw: Buffer, headers: Record<string, string | string[] | undefined>) => Promise<StoneReceipt>;
}

/** Register BEFORE express.json(): malformed JSON must also reach the inbox. */
export function registerStoneWebhook(app: Express, deps: StoneWebhookRoutesDeps) {
  app.post('/api/webhooks/stone',
    express.raw({ type: () => true, limit: '256kb', inflate: false }),
    async (req: Request, res: Response) => {
      res.setHeader('X-FechaConta-Stone-Webhook', '1');
      try {
        const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        const headers: Record<string, string | string[] | undefined> = { ...req.headers };
        const authorization: string[] = [];
        for (let i = 0; i < req.rawHeaders.length; i += 2) {
          if (req.rawHeaders[i].toLowerCase() === 'authorization') authorization.push(req.rawHeaders[i + 1]);
        }
        // Node may otherwise discard duplicate Authorization fields silently.
        if (authorization.length > 1) headers.authorization = authorization;
        const receipt = await deps.receive(raw, headers);
        return res.status(receipt.status ?? (receipt.invalid ? 400 : 200)).json({
          received: true,
          duplicate: receipt.duplicate === true,
          quarantined: receipt.quarantined === true,
          ...(receipt.invalid ? { error: 'STONE_PAYLOAD_INVALID' } : {}),
        });
      } catch {
        // Never print request bodies, headers, credentials or provider errors.
        return res.status(503).json({ received: false, error: 'STONE_INBOX_UNAVAILABLE' });
      }
    },
    (error: any, _req: Request, res: Response, _next: any) => {
      // Bodies beyond the limit / compressed requests are not accepted or ACKed.
      const status = error?.type === 'entity.too.large' ? 413 : 415;
      return res.status(status).json({ received: false, error: 'STONE_BODY_UNSUPPORTED' });
    },
  );
}
