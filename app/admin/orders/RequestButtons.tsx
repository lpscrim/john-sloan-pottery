'use client';
import { useState, useTransition } from 'react';
import { acceptOrder, declineOrder } from './actions';

interface Props {
  paymentIntentId: string;
  total: string;
  soldOnEtsy: boolean;
}

/** Accept (take the payment) or decline (release the card hold) an order request. */
export function RequestButtons({ paymentIntentId, total, soldOnEtsy }: Props) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function run(action: 'accept' | 'decline') {
    const question =
      action === 'accept'
        ? `Accept this order? The customer will be charged ${total}.`
        : 'Decline this order? The customer will not be charged, and the pieces go back on sale on this site.' +
          ' If a piece is also on Etsy, it was marked sold out there when this order came in: relist it on Etsy if you want to sell it there again.';
    if (!window.confirm(question)) return;
    setError(null);
    startTransition(async () => {
      try {
        const result = action === 'accept' ? await acceptOrder(paymentIntentId) : await declineOrder(paymentIntentId);
        if (!result.ok) setError(result.message ?? 'Could not update this order.');
        // Done, but something needs John's attention (the order card disappears, so use an alert)
        else if (result.message) window.alert(result.message);
      } catch {
        setError(`Could not ${action} this order. Please try again.`);
      }
    });
  }

  return (
    <div className="flex items-center gap-3 flex-wrap">
      <button
        onClick={() => run('accept')}
        disabled={isPending || soldOnEtsy}
        title={soldOnEtsy ? 'A piece in this order has sold on Etsy' : undefined}
        className="text-base px-3 py-1.5 rounded border border-foreground bg-foreground text-background hover:bg-transparent hover:text-foreground transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
      >
        {isPending ? '…' : `Accept & charge ${total}`}
      </button>
      <button
        onClick={() => run('decline')}
        disabled={isPending}
        className="text-base px-3 py-1.5 rounded border border-muted hover:border-foreground transition-colors disabled:opacity-50"
      >
        Decline
      </button>
      {error && <span role="alert" className="text-base text-red-500">{error}</span>}
    </div>
  );
}
