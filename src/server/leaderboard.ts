// Aylık sıralama: biten oyunlardan oyuncu başına puan.
// Tekli: birinci 3, ikinci 2, üçüncü 1, dördüncü 0 (eşit toplamlar aynı sırayı paylaşır).
// Eşli: kazanan takımın iki oyuncusu 3'er, beraberlikte 1'er, kaybeden 0.
// İki modda da oyuncu başına ortalama 1,5 puan dağıtılır. Botlar sıralamada yer almaz.

export interface RankedGame {
  settings: { mode: 'tekli' | 'esli' };
  players: { seat: number; name: string; playerId: string | null; isBot: boolean }[];
  totals: number[];
}

export interface LeaderRow {
  userId: string;
  name: string;
  games: number;
  wins: number;
  points: number;
  rank: number;
}

const TEKLI_POINTS = [3, 2, 1, 0];

/** Bir oyunda her koltuğun aldığı sıralama puanı ve birinci olup olmadığı. */
export function gamePoints(g: RankedGame): { points: number; win: boolean }[] {
  const t = g.totals;
  if (g.settings.mode === 'esli') {
    const a = t[0] + t[2];
    const b = t[1] + t[3];
    return [0, 1, 2, 3].map((s) => {
      const mine = s % 2 === 0 ? a : b;
      const theirs = s % 2 === 0 ? b : a;
      return mine === theirs ? { points: 1, win: false } : { points: mine < theirs ? 3 : 0, win: mine < theirs };
    });
  }
  return t.map((v) => {
    const place = t.filter((o) => o < v).length; // daha düşük toplamlı oyuncu sayısı (puanı düşük olan önde)
    return { points: TEKLI_POINTS[place], win: place === 0 };
  });
}

export function buildLeaderboard(games: RankedGame[]): LeaderRow[] {
  const by = new Map<string, LeaderRow>();
  for (const g of games) {
    if (!Array.isArray(g.totals) || g.totals.length !== 4) continue;
    const pts = gamePoints(g);
    for (const p of g.players) {
      if (p.isBot || !p.playerId) continue;
      const row = by.get(p.playerId) ?? { userId: p.playerId, name: p.name, games: 0, wins: 0, points: 0, rank: 0 };
      row.games++;
      row.points += pts[p.seat].points;
      if (pts[p.seat].win) row.wins++;
      row.name = p.name; // en son oyundaki ad (sonra hesaptaki güncel adla değiştirilir)
      by.set(p.playerId, row);
    }
  }
  const rows = [...by.values()].sort(
    (x, y) => y.points - x.points || y.wins - x.wins || x.games - y.games || x.name.localeCompare(y.name, 'tr'),
  );
  rows.forEach((r, i) => {
    const prev = rows[i - 1];
    r.rank = prev && prev.points === r.points && prev.wins === r.wins && prev.games === r.games ? prev.rank : i + 1;
  });
  return rows;
}

// ---------- aylar (Türkiye saati, UTC+3) ----------

const TR_OFFSET_MS = 3 * 60 * 60 * 1000;
const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];

export function monthKeyOf(date: Date): string {
  const d = new Date(date.getTime() + TR_OFFSET_MS);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function isMonthKey(s: unknown): s is string {
  return typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
}

/** Ayın Türkiye saatine göre başlangıç ve bitişi (bitiş hariç). */
export function monthRange(key: string): [Date, Date] {
  const [y, m] = key.split('-').map(Number);
  return [new Date(Date.UTC(y, m - 1, 1) - TR_OFFSET_MS), new Date(Date.UTC(y, m, 1) - TR_OFFSET_MS)];
}

export function shiftMonth(key: string, by: number): string {
  const [y, m] = key.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function monthLabel(key: string): string {
  const [y, m] = key.split('-').map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}
