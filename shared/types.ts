export const PERIODS = ['q1', 'half', 'q3', 'final'] as const;
export type Period = (typeof PERIODS)[number];
export type Kind = 'standard' | 'reverse';
export type GameStatus = 'scheduled' | 'live' | 'halftime' | 'final';
export type BoardStatus = 'open' | 'locked' | 'archived';
/** What people see: the stored status combined with the game's progress. */
export type DisplayStatus = 'soon' | 'open' | 'full' | 'locked' | 'live' | 'final' | 'archived';
export type NumberMode = 'single' | 'quarter';
export type PayoutType = 'fixed' | 'percent';

export const PERIOD_LABEL: Record<Period, string> = {
  q1: '1st quarter', half: 'Halftime', q3: '3rd quarter', final: 'Final',
};

export interface Score { home: number; away: number }
export interface Cell { row: number; col: number }
/** home = digits across the top (columns); away = digits down the side (rows). */
export interface Axes { home: number[]; away: number[] }
export type Numbers = Partial<Record<Period | 'all', Axes>>;

export interface Team {
  id: number; name: string; abbr: string; logoUrl: string | null; color: string; altColor: string;
}
export interface Game {
  id: number; name: string; kickoffAt: string | null; home: Team; away: Team;
  status: GameStatus; period: number; clock: string | null; homeScore: number; awayScore: number;
  scoreSource: 'manual' | 'espn'; espnEventId: string | null; espnLeague: string | null;
  lastSyncedAt: string | null; syncError: string | null;
  checkpoints: Partial<Record<Period, Score>>;
}
/** value is cents for fixed payouts and basis points (1% = 100) for percentage payouts. */
export interface Payout { period: Period; kind: Kind; value: number }
export interface Winner extends Cell {
  period: Period; kind: Kind; homeScore: number; awayScore: number;
  participantId: number | null; name: string | null; amountCents: number;
}
export interface BoardSummary {
  id: number; slug: string; name: string; priceCents: number; status: DisplayStatus;
  storedStatus: BoardStatus; visible: boolean; claimed: number; paid: number; game: Game;
  /** Claims are refused before this moment. Null means no wait. */
  opensAt: string | null;
}
export interface BoardParticipant { id: number; name: string; initials: string }
export interface BoardDetail extends BoardSummary {
  numberMode: NumberMode; payoutType: PayoutType; reverseEnabled: boolean; notes: string;
  claimable: boolean; closedReason: string | null;
  squares: (Cell & { participantId: number; paid: boolean })[];
  participants: BoardParticipant[];
  numbers: Numbers | null;
  payouts: Payout[];
  winners: Winner[];
  leading: (Cell & { period: Period; name: string | null }) | null;
  paymentNote: string;
  /** Venmo username to pay, or null when there is nothing to pay: switched off, free, fully paid, or the game has started. */
  venmo: string | null;
  /** Number to text about paying cash, like +15551234567, or null when not offered. */
  cashPhone: string | null;
}
export interface AdminParticipant extends BoardParticipant {
  squares: number; paidSquares: number;
}
export interface AdminBoard { board: BoardDetail; people: AdminParticipant[] }
export interface Owing { boardId: number; board: string; id: number; name: string; cents: number }
export interface Overview {
  boards: BoardSummary[]; games: Game[]; teams: Team[]; owing: Owing[];
  settings: { siteName: string; paymentNote: string; venmoEnabled: boolean; venmoUsername: string; cashPhone: string };
}
