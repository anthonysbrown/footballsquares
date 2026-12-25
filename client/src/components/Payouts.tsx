import { payoutCents } from '../../../shared/logic.ts';
import { PERIOD_LABEL, PERIODS, type BoardDetail } from '../../../shared/types.ts';
import { money } from '../lib.ts';

/** One line per payout: who won it, or what it is worth. */
export function payoutRows(board: BoardDetail) {
  // While squares are still selling, quote percentages against a full board.
  const estimate = board.payoutType === 'percent' && (board.claimable || board.status === 'soon' || (!board.visible && board.status === 'open'));
  const pot = (estimate ? 100 : board.claimed) * board.priceCents;
  const rows = PERIODS.flatMap((period) => (['standard', 'reverse'] as const).flatMap((kind) => {
    const value = board.payouts.find((p) => p.period === period && p.kind === kind)?.value ?? 0;
    if (kind === 'reverse' && (!board.reverseEnabled || !value)) return [];
    const winner = board.winners.find((w) => w.period === period && w.kind === kind);
    return [{ period, kind, winner, label: PERIOD_LABEL[period] + (kind === 'reverse' ? ' reverse' : ''), cents: winner?.amountCents ?? payoutCents(board.payoutType, value, pot) }];
  }));
  return { rows, estimate };
}

export function Payouts({ board }: { board: BoardDetail }) {
  const { rows, estimate } = payoutRows(board);
  const { home, away } = board.game;
  return (
    <section className="card p-4">
      <h2 className="mb-2 text-2xl">{board.winners.length ? 'Winners and payouts' : 'Payouts'}</h2>
      <ul className="divide-y divide-line">
        {rows.map(({ period, kind, winner, label, cents }) => (
          <li key={period + kind} className="flex items-center justify-between gap-3 py-2">
            <div className="min-w-0">
              <div className="text-sm text-muted">{label}{winner && ` · ${away.abbr} ${winner.awayScore}, ${home.abbr} ${winner.homeScore}`}</div>
              {winner && <div className="truncate font-semibold text-flag">{winner.name ?? 'Unclaimed square'}</div>}
            </div>
            <div className="num text-3xl">{money(cents)}</div>
          </li>
        ))}
      </ul>
      {estimate && <p className="mt-2 text-sm text-muted">Amounts assume all 100 squares are sold.</p>}
    </section>
  );
}
