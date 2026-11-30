import { useEffect, useState } from 'react';
import type { Me } from '../../shared/types';
import { Avatar } from '../components/Avatar';
import { Logo } from '../components/Stage';
import { api } from '../socket';

export interface LeaderboardData {
  month: string;
  label: string;
  current: string;
  dbReady: boolean;
  rows: { userId: string; name: string; avatarUrl: string | null; games: number; wins: number; points: number; rank: number }[];
}

const MEDAL = ['🥇', '🥈', '🥉'];

function shift(key: string, by: number) {
  const [y, m] = key.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function Leaderboard({ me, onBack }: { me: Me; onBack: () => void }) {
  const [month, setMonth] = useState<string | null>(null);
  const [data, setData] = useState<LeaderboardData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setError(null);
    api
      .leaderboard(month)
      .then((d) => alive && setData(d))
      .catch((err) => alive && setError((err as Error).message));
    return () => {
      alive = false;
    };
  }, [month]);

  const key = data?.month ?? month;
  const atCurrent = !!data && data.month === data.current;
  const mine = data?.rows.find((r) => r.userId === me.id);

  return (
    <>
      <div className="top-left" style={{ position: 'absolute', left: 48, top: 32 }}>
        <Logo />
      </div>
      <button className="btn top-right" style={{ position: 'absolute', right: 48, top: 44 }} onClick={onBack}>
        Lobiye dön
      </button>
      <div className="panel" style={{ left: 360, top: 140, width: 1200, height: 860 }}>
        <div className="panel-head" style={{ justifyContent: 'space-between' }}>
          <h1>Aylık sıralama</h1>
          <div className="month-nav" role="group" aria-label="Ay seç">
            <button className="btn small" aria-label="Önceki ay" disabled={!key} onClick={() => key && setMonth(shift(key, -1))}>
              ‹
            </button>
            <span className="baloo">{data?.label ?? '…'}</span>
            <button className="btn small" aria-label="Sonraki ay" disabled={!key || atCurrent} onClick={() => key && setMonth(shift(key, 1))}>
              ›
            </button>
          </div>
        </div>
        <div style={{ padding: '24px 40px 28px', display: 'flex', flexDirection: 'column', gap: 16, flex: 1, minHeight: 0 }}>
          {error && <div role="alert" style={{ fontWeight: 800, color: 'var(--bad-text)' }}>{error}</div>}
          {data && !data.dbReady && <div className="hint">Veritabanı bağlı değil; sıralama tutulmuyor.</div>}
          {mine && (
            <div className="card" style={{ padding: '12px 18px', boxShadow: 'none', background: 'var(--surface)', fontWeight: 800, fontSize: 17 }}>
              Bu ay {mine.rank}. sıradasın · {mine.points} puan · {mine.games} oyun · {mine.wins} birincilik
            </div>
          )}
          {data && data.rows.length === 0 && (
            <div className="card" style={{ padding: 24, fontWeight: 800, fontSize: 18 }}>
              {atCurrent ? 'Bu ay henüz biten oyun yok. İlk masayı kur, sıralamaya ilk sen gir!' : 'Bu ay oynanmış oyun yok.'}
            </div>
          )}
          {data && data.rows.length > 0 && (
            <div className="grid-table leaderboard" role="table" aria-label={`${data.label} sıralaması`} style={{ overflowY: 'auto', minHeight: 0 }}>
              <div className="grid-row head" role="row">
                <span role="columnheader">Sıra</span>
                <span role="columnheader">Oyuncu</span>
                <span role="columnheader" className="r">Puan</span>
                <span role="columnheader" className="r">Oyun</span>
                <span role="columnheader" className="r">Birincilik</span>
              </div>
              {data.rows.map((r) => (
                <div key={r.userId} role="row" className={`grid-row ${r.userId === me.id ? 'me' : ''} ${r.rank <= 3 ? 'top' : ''}`}>
                  <span role="cell" className="baloo rank">{MEDAL[r.rank - 1] ?? r.rank}</span>
                  <span role="cell" style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                    <Avatar url={r.avatarUrl} name={r.name} size={40} />
                    <b style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name}</b>
                    {r.userId === me.id && <span className="chip white" style={{ height: 24, fontSize: 12 }}>sen</span>}
                  </span>
                  <span role="cell" className="r baloo" style={{ fontSize: 24, fontWeight: 800 }}>{r.points}</span>
                  <span role="cell" className="r">{r.games}</span>
                  <span role="cell" className="r">{r.wins}</span>
                </div>
              ))}
            </div>
          )}
          <p className="hint" style={{ margin: 'auto 0 0', fontSize: 14, lineHeight: 1.5 }}>
            Her biten oyun puan kazandırır. Tekli: 1. 3 puan, 2. 2 puan, 3. 1 puan. Eşli: kazanan takımın iki oyuncusu 3'er puan, berabere 1'er puan.
            Eşitlikte birincilik sayısı fazla olan, o da eşitse daha az oyunda bu puanı toplayan önde. Ay Türkiye saatine göre değişir; botlar sıralamaya girmez.
            Ay bitince şampiyon Discord kanalına duyurulur.
          </p>
        </div>
      </div>
    </>
  );
}
