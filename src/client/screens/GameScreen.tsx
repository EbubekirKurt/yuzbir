import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { analyzePair, analyzeSet, extendMeld, isIslek } from '../../shared/melds';
import { face, faceName, handValue, isJoker, sameFace, tileName } from '../../shared/tiles';
import { REACTIONS, type Face, type GameAction, type GameView, type TableMeld, type TableView, type Tile } from '../../shared/types';
import { arrangeCift, arrangeSeri, layoutSlots, ROW, slotBlocks, sortTiles } from '../arrange';
import { Avatar } from '../components/Avatar';
import { FitBox } from '../components/FitBox';
import { Logo } from '../components/Stage';
import { TileView } from '../components/TileView';
import { sendAction, socket } from '../socket';
import { announceTurn, notifyEnabled, notifySupported, setNotifyEnabled, sfx } from '../sounds';
import { isLoneGosterge } from '../../shared/game';
import { ranking, ScoreModal } from './ScoreModal';

const AVATAR_BG = ['#FFB23F', '#9FD3FF', '#FFB3C7', '#BFD7FF'];

type XY = { x: number; y: number };
interface Coords {
  stageW: number;
  deck: XY;
  seat: XY[]; // 0 ben, 1 sağ, 2 üst, 3 sol
  pile: XY[];
  slot: (i: number) => XY;
  bubble: React.CSSProperties[];
}

// Animasyon ve baloncuklar için sahnedeki yaklaşık merkezler.
const DESKTOP: Coords = {
  stageW: 1920,
  deck: { x: 957, y: 307 },
  seat: [
    { x: 841, y: 930 },
    { x: 1527, y: 440 },
    { x: 840, y: 121 },
    { x: 115, y: 440 },
  ],
  pile: [
    { x: 1370, y: 676 },
    { x: 1370, y: 203 },
    { x: 297, y: 203 },
    { x: 297, y: 676 },
  ],
  slot: (i) => ({ x: 330 + 4 + 14 + (i % ROW) * 66 + 31, y: 808 + 4 + 10 + (i < ROW ? 0 : 1) * 108 + 46 }),
  bubble: [
    { left: 40, top: 700 },
    { left: 1440, top: 300 },
    { left: 760, top: 166 },
    { left: 30, top: 300 },
  ],
};

// Telefon (yatay): 1100×500 sahne
export const MOBILE_STAGE = { w: 1100, h: 500 };
const MOBILE: Coords = {
  stageW: MOBILE_STAGE.w,
  deck: { x: 566, y: 150 },
  seat: [
    { x: 480, y: 400 },
    { x: 940, y: 72 },
    { x: 550, y: 72 },
    { x: 158, y: 72 },
  ],
  pile: [
    { x: 1062, y: 262 },
    { x: 1062, y: 136 },
    { x: 38, y: 136 },
    { x: 38, y: 262 },
  ],
  slot: (i) => ({ x: 19 + (i % ROW) * 62 + 29, y: 309 + (i < ROW ? 0 : 1) * 91 + 39 }),
  bubble: [
    { left: 20, top: 250 },
    { left: 820, top: 96 },
    { left: 430, top: 96 },
    { left: 20, top: 96 },
  ],
};

interface Flight {
  id: number;
  tile: Tile | null; // null: kapalı taş
  from: { x: number; y: number };
  to: { x: number; y: number };
}
let flightId = 0;

function initialSlots(hand: Tile[], okey: Face) {
  return layoutSlots({ blocks: [], rest: sortTiles(hand, okey).map((t) => t.id) });
}


/** Düğme simgeleri: emoji yazı tipine göre kaydığı için çizimle (her yerde ortalı). */
function SmileIcon({ size = 24 }: { size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24">
      <circle cx="12" cy="12" r="10" fill="#FFD23F" stroke="#3B2A1A" strokeWidth="1.6" />
      <circle cx="8.6" cy="10" r="1.4" fill="#3B2A1A" />
      <circle cx="15.4" cy="10" r="1.4" fill="#3B2A1A" />
      <path d="M7.5 14.2c1.2 1.8 2.7 2.6 4.5 2.6s3.3-.8 4.5-2.6" fill="none" stroke="#3B2A1A" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}
function ChatIcon({ size = 22 }: { size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinejoin="round">
      <path d="M4 5h16v11H9l-5 4z" />
    </svg>
  );
}
function TrophyIcon({ size = 22 }: { size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M7 4h10v5a5 5 0 0 1-10 0z" />
      <path d="M7 6H4a3 3 0 0 0 3 4M17 6h3a3 3 0 0 1-3 4" />
      <path d="M12 14v4M8 20h8" />
    </svg>
  );
}

export function GameScreen({ table, mobile = false }: { table: TableView; mobile?: boolean }) {
  const C = mobile ? MOBILE : DESKTOP;
  const coordsRef = useRef(C);
  coordsRef.current = C;
  const g = table.game!;
  const me = g.you;
  const okey = g.okey;
  const tilesById = useMemo(() => new Map(g.hand.map((t) => [t.id, t])), [g.hand]);

  const [slots, setSlots] = useState<(number | null)[]>(() => initialSlots(g.hand, okey));
  const [selected, setSelected] = useState<number | null>(null);
  const [okeyWhite, setOkeyWhite] = useState(false);
  const [dragOver, setDragOver] = useState<number | null>(null);
  const [drag, setDrag] = useState<{ id: number; x: number; y: number } | null>(null);
  const dragRef = useRef<{ id: number; startX: number; startY: number; active: boolean } | null>(null);
  const suppressClick = useRef(false);
  const lastTap = useRef<{ id: number; at: number } | null>(null);
  const [sheet, setSheet] = useState<null | 'log' | 'chat' | 'score'>(null);
  const [scoreOpen, setScoreOpen] = useState(false);
  const [scoreTab, setScoreTab] = useState('genel');
  const [flash, setFlash] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const handNoRef = useRef(g.handNo);
  const modalHandRef = useRef(g.handNo);
  const [flights, setFlights] = useState<Flight[]>([]);
  const [arriving, setArriving] = useState<number | null>(null);
  const prevGameRef = useRef<GameView | null>(null);
  const slotsRef = useRef(slots);
  slotsRef.current = slots;
  const historyRef = useRef(g.history.length);

  // Süre göstergesi için yerel son tarih.
  const deadline = useMemo(() => (g.deadlineIn !== null ? Date.now() + g.deadlineIn : null), [table]);
  const nextHandAt = useMemo(() => (table.nextHandIn !== null ? Date.now() + table.nextHandIn : null), [table]);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, []);

  // Eldeki taşlar değişince ıstakayı güncelle (yerleşim korunur, yeni taş en sağa).
  const handKey = g.hand.map((t) => t.id).sort((a, b) => a - b).join(',');
  useEffect(() => {
    setSlots((prev) => {
      if (handNoRef.current !== g.handNo) {
        handNoRef.current = g.handNo;
        setOkeyWhite(false);
        return initialSlots(g.hand, okey);
      }
      const ids = new Set(g.hand.map((t) => t.id));
      const nextSlots = prev.map((id) => (id !== null && ids.has(id) ? id : null));
      const placed = new Set(nextSlots.filter((x): x is number => x !== null));
      for (const t of g.hand) {
        if (placed.has(t.id)) continue;
        const i = nextSlots.lastIndexOf(null);
        if (i < 0) break;
        nextSlots[i] = t.id;
      }
      return nextSlots;
    });
    setSelected((s) => (s !== null && g.hand.some((t) => t.id === s) ? s : null));
  }, [handKey, g.handNo]);

  // Ses efektleri ve sıra bildirimi
  const soundPrevRef = useRef<GameView | null>(null);
  const [notifyOn, setNotifyOn] = useState(notifyEnabled());

  // ---------- tepkiler ve sohbet ----------
  const [bubbles, setBubbles] = useState<Record<number, { id: number; text: string; emoji: boolean }>>({});
  const [pickerOpen, setPickerOpen] = useState(false);
  const [logTab, setLogTab] = useState<'log' | 'chat'>('log');
  const [chatDraft, setChatDraft] = useState('');
  const lastChatSeen = useRef(table.chat[table.chat.length - 1]?.id ?? 0);
  const lastChatBubbled = useRef(lastChatSeen.current);
  const showBubble = (seat: number, text: string, emoji: boolean) => {
    const id = Date.now() + Math.random();
    setBubbles((b) => ({ ...b, [seat]: { id, text, emoji } }));
    setTimeout(() => setBubbles((b) => (b[seat]?.id === id ? (({ [seat]: _, ...rest }) => rest)(b) : b)), emoji ? 2800 : 4500);
  };
  useEffect(() => {
    const onReact = (e: { seat: number; emoji: string }) => showBubble(e.seat, e.emoji, true);
    socket.on('table:react', onReact);
    return () => {
      socket.off('table:react', onReact);
    };
  }, []);
  useEffect(() => {
    const fresh = table.chat.filter((m) => m.id > lastChatBubbled.current);
    if (!fresh.length) return;
    lastChatBubbled.current = fresh[fresh.length - 1].id;
    for (const m of fresh) showBubble(m.seat, m.text.length > 60 ? `${m.text.slice(0, 57)}…` : m.text, false);
  }, [table.chat]);
  useEffect(() => {
    if (logTab === 'chat') lastChatSeen.current = table.chat[table.chat.length - 1]?.id ?? 0;
  }, [logTab, table.chat]);
  const unread = logTab === 'chat' ? 0 : table.chat.filter((m) => m.id > lastChatSeen.current && m.seat !== table.mySeat).length;
  const sendChat = () => {
    const text = chatDraft.trim();
    if (!text) return;
    socket.emit('table:chat', { text });
    setChatDraft('');
  };
  useEffect(() => {
    const prev = soundPrevRef.current;
    soundPrevRef.current = g;
    if (!prev) return;
    const active = (v: GameView) => v.turn === me && (v.phase === 'draw' || v.phase === 'play');
    if (active(g) && !active(prev)) {
      setTimeout(sfx.turn, 250);
      announceTurn(`${table.name} · El ${g.handNo}`);
    }
    if (g.history.length > prev.history.length) return sfx.handEnd();
    if (prev.handNo !== g.handNo) return;
    const lastId = prev.log[prev.log.length - 1]?.id ?? 0;
    const fresh = g.log.filter((l) => l.id > lastId);
    const onTable = (v: GameView) => v.table.reduce((n, m) => n + m.tiles.length, 0);
    if (g.openings.length > prev.openings.length) sfx.open();
    else if (fresh.some((l) => l.text.includes('okeyi aldı'))) sfx.okey();
    else if (onTable(g) > onTable(prev)) sfx.lay();
    if (g.deckCount < prev.deckCount) sfx.draw();
    g.piles.forEach((p, s) => {
      if (p.count > prev.piles[s].count) sfx.discard();
      else if (p.count < prev.piles[s].count) sfx.draw();
    });
    if (fresh.some((l) => l.warn)) setTimeout(sfx.penalty, 160);
  }, [table]);

  // Taş hareketlerini animasyonla göster: desteden çekme, atma, soldan alma.
  useEffect(() => {
    const prev = prevGameRef.current;
    prevGameRef.current = g;
    if (!prev || prev.handNo !== g.handNo) return;
    const rel = (seat: number) => (seat - me + 4) % 4;
    const add: Flight[] = [];
    if (g.deckCount === prev.deckCount - 1) {
      const drawer = g.turn;
      if (drawer === me) {
        const prevIds = new Set(prev.hand.map((t) => t.id));
        const fresh = g.hand.find((t) => !prevIds.has(t.id)) ?? null;
        // Yeni taş, ıstakadaki en sağdaki boş yere konur.
        const ids = new Set(g.hand.map((t) => t.id));
        const target = slotsRef.current.map((id) => (id !== null && ids.has(id) ? id : null)).lastIndexOf(null);
        add.push({ id: ++flightId, tile: fresh, from: coordsRef.current.deck, to: target >= 0 ? coordsRef.current.slot(target) : coordsRef.current.seat[0] });
        if (fresh) setArriving(fresh.id);
      } else {
        add.push({ id: ++flightId, tile: null, from: coordsRef.current.deck, to: coordsRef.current.seat[rel(drawer)] });
      }
    }
    for (let s = 0; s < 4; s++) {
      const before = prev.piles[s].count;
      const after = g.piles[s].count;
      if (after === before + 1 && g.piles[s].top && prev.pendingLeftId !== g.piles[s].top!.id) {
        add.push({ id: ++flightId, tile: g.piles[s].top, from: coordsRef.current.seat[rel(s)], to: coordsRef.current.pile[rel(s)] });
      } else if (after === before - 1 && prev.piles[s].top) {
        const taker = (s + 1) % 4;
        add.push({ id: ++flightId, tile: prev.piles[s].top, from: coordsRef.current.pile[rel(s)], to: coordsRef.current.seat[rel(taker)] });
      }
    }
    if (!add.length) return;
    setFlights((f) => [...f, ...add]);
    const ids = new Set(add.map((f) => f.id));
    setTimeout(() => {
      setFlights((f) => f.filter((x) => !ids.has(x.id)));
      setArriving(null);
    }, 600);
  }, [table]);

  // El bitince puan tablosunu o elin sekmesiyle aç.
  useEffect(() => {
    if (g.history.length > historyRef.current) {
      historyRef.current = g.history.length;
      setScoreTab(g.phase === 'gameOver' ? 'genel' : String(g.history[g.history.length - 1].handNo));
      setScoreOpen(true);
    }
    if ((g.phase === 'draw' || g.phase === 'play') && modalHandRef.current !== g.handNo) {
      modalHandRef.current = g.handNo;
      setScoreOpen(false);
    }
  }, [g.history.length, g.phase, g.handNo]);

  useEffect(() => {
    if (!flash) return;
    const id = setTimeout(() => setFlash(null), 3500);
    return () => clearTimeout(id);
  }, [flash]);

  const act = (a: GameAction) => sendAction(a);
  const myTurn = g.turn === me && (g.phase === 'draw' || g.phase === 'play');
  const canPlay = myTurn && g.phase === 'play';
  const canDraw = myTurn && g.phase === 'draw';
  const mine = g.players[me];
  const opened = mine.opened;
  const selectedTile = selected !== null ? tilesById.get(selected) : undefined;

  // Istakadaki gruplar ve açılış değerleri
  const blocks = slotBlocks(slots).map((ids) => ids.map((id) => tilesById.get(id)).filter((t): t is Tile => !!t));
  const seriBlocks = blocks.filter((b) => b.length >= 3 && analyzeSet(b, okey));
  const seriTotal = seriBlocks.reduce((s, b) => s + analyzeSet(b, okey)!.value, 0);
  const isGostergePair = (b: Tile[]) =>
    g.gostergeDeclared && g.gostergeTileId !== null && b.length === 2 && b.some((t) => t.id === g.gostergeTileId);
  const pairBlocks = blocks.filter((b) => b.length === 2 && (analyzePair(b, okey) || isGostergePair(b)));
  const gostergeExtra =
    g.gostergeDeclared && g.gostergeTileId !== null && tilesById.has(g.gostergeTileId) &&
    !pairBlocks.some((b) => b.some((t) => t.id === g.gostergeTileId))
      ? 1
      : 0;
  const pairCount = pairBlocks.length + gostergeExtra;
  // Açtıktan sonra indirilebilecek gruplar: seri perler; çiftle açan için çiftler de.
  const layable = opened
    ? opened === 'cift'
      ? // Çiftle açan yeni seri per indiremez, sadece çift indirir.
        blocks.filter((b) => b.length === 2 && (analyzePair(b, okey) || isGostergePair(b)))
      : blocks.filter((b) => b.length >= 3 && analyzeSet(b, okey))
    : [];
  // Elindeki taşların ceza değeri (okey 101; çiftle açtıysan 2 katı).
  const handPoints = g.hand.reduce((s, t) => s + handValue(t, okey), 0) * (opened === 'cift' ? 2 : 1);
  const layableTotal = layable.reduce((s, b) => s + (b.length >= 3 ? analyzeSet(b, okey)!.value : 0), 0);

  const moveTile = (id: number, to: number) => {
    setSlots((prev) => {
      const from = prev.indexOf(id);
      if (from < 0 || from === to) return prev;
      const n = [...prev];
      const occupant = n[to];
      n[to] = id;
      n[from] = occupant ?? null;
      return n;
    });
  };

  const openSeri = () => {
    if (!seriBlocks.length) return setFlash('Istakada geçerli seri per yok. Perleri aralarında boşluk bırakarak diz.');
    const groups = seriBlocks.map((b) => b.map((t) => t.id));
    if (seriTotal < g.thresholds.seri) {
      const okGo = window.confirm(`Seri toplamın ${seriTotal}, en az ${g.thresholds.seri} gerekli. Yine de açarsan hatalı açma sayılır ve 101 ceza yazılır. Devam edilsin mi?`);
      if (!okGo) return;
    }
    act({ type: 'open', kind: 'seri', groups });
  };

  const openCift = () => {
    const groups = pairBlocks.map((b) => b.map((t) => t.id));
    if (gostergeExtra && g.gostergeTileId !== null) groups.push([g.gostergeTileId]);
    if (!groups.length) return setFlash('Istakada çift yok. Çiftleri ikişer ikişer, aralarında boşlukla diz.');
    if (pairCount < g.thresholds.cift) {
      const okGo = window.confirm(`${pairCount} çiftin var, en az ${g.thresholds.cift} gerekli. Yine de açarsan hatalı açma sayılır ve 101 ceza yazılır. Devam edilsin mi?`);
      if (!okGo) return;
    }
    act({ type: 'open', kind: 'cift', groups });
  };

  const layMelds = () => {
    if (selected === null) {
      if (!layable.length) return setFlash('Istakada indirilecek geçerli per yok. Peri aralarında boşluk bırakarak diz.');
      act({ type: 'lay', groups: layable.map((b) => b.map((t) => t.id)) });
      return;
    }
    const block = blocks.find((b) => b.some((t) => t.id === selected));
    if (!block) return setFlash('İndirmek istediğin grubun bir taşını seç.');
    if (opened === 'cift' && block.length > 2)
      return setFlash('Çiftle açtığın için yeni seri per indiremezsin; taşları masadaki serilere işleyebilirsin.');
    if (opened === 'seri' && block.length <= 2 && !g.openings.some((o) => o.kind === 'cift'))
      return setFlash('Çift indirebilmek için önce masada birinin çiftle açmış olması gerekir.');
    const valid = block.length === 2 ? analyzePair(block, okey) || (opened === 'cift' && isGostergePair(block)) : analyzeSet(block, okey);
    if (!valid) return setFlash('Seçili grup geçerli bir per ya da çift değil.');
    act({ type: 'lay', groups: [block.map((t) => t.id)] });
  };

  /** İşlek uyarısı açıksa işlek taş ya da okey atmadan önce onay ister. */
  const confirmDiscard = (tileId: number) => {
    const t = tilesById.get(tileId);
    if (!t || table.settings.islekUyari === false || g.hand.length <= 1) return true; // son taşla bitirme cezasız
    if (isJoker(t, okey)) return window.confirm('Bu taş okey. Okey atarsan 101 ceza yazılır. Yine de atılsın mı?');
    if (isIslek(t, g.table, okey))
      return window.confirm(`${tileName(t)} işlek: masadaki bir pere işlenebilir. Atarsan 101 ceza yazılır. Yine de atılsın mı?`);
    return true;
  };

  const discardTile = (tileId: number) => {
    if (!confirmDiscard(tileId)) return;
    act({ type: 'discard', tileId });
    setSelected(null);
  };

  const discardSelected = () => {
    if (selected === null) return;
    discardTile(selected);
  };

  const arrange = (kind: 'seri' | 'cift') => {
    const arr = kind === 'seri' ? arrangeSeri(g.hand, okey) : arrangeCift(g.hand, okey, g.gostergeDeclared ? g.gostergeTileId : null);
    setSlots(layoutSlots(arr));
  };

  // ---------- masa ----------
  const rel = (seat: number) => (seat - me + 4) % 4;
  const seatAt = (r: number) => (me + r) % 4;
  const leftSeat = seatAt(3);
  const leftTop = g.piles[leftSeat].top;

  const canWorkTable = canPlay && !!opened && !!selectedTile;
  const plusFor = (m: TableMeld, side: 'start' | 'end') => {
    if (!canWorkTable || !selectedTile) return false;
    if (isLoneGosterge(m)) return side === 'end' && m.owner === me;
    const ext = extendMeld(m, selectedTile, okey, side);
    if (!ext || ext.side !== side) return false;
    return (g.extendCount[`${m.id}:${side}`] ?? 0) < 2;
  };
  const swapTarget = (m: TableMeld, idx: number) =>
    canWorkTable && !!selectedTile && !(m.kind === 'group' && m.tiles.length < 4) && isJoker(m.tiles[idx], okey) && !isJoker(selectedTile, okey) && sameFace(face(selectedTile, okey), m.reps[idx]);

  // Otomatik işleme: taş seçili değilken, eldeki taşlarla işlenebilecek yerler kendiliğinden yanar.
  // Okey otomatik önerilmez (bilerek seçilip kullanılmalı).
  const autoMode = canPlay && !!opened && !selectedTile && g.hand.length >= 2;
  const autoCandidate = (m: TableMeld, side: 'start' | 'end'): Tile | null => {
    if (!autoMode || m.kind === 'pair' || (m.kind === 'group' && side === 'start')) return null;
    if ((g.extendCount[`${m.id}:${side}`] ?? 0) >= 2) return null;
    return (
      g.hand.find((t) => {
        if (isJoker(t, okey)) return false;
        const e = extendMeld(m, t, okey, side);
        return !!e && e.side === side;
      }) ?? null
    );
  };
  const autoSwap = (m: TableMeld, idx: number): Tile | null => {
    if (!autoMode || (m.kind === 'group' && m.tiles.length < 4) || !isJoker(m.tiles[idx], okey)) return null;
    return g.hand.find((t) => !isJoker(t, okey) && sameFace(face(t, okey), m.reps[idx])) ?? null;
  };
  const ghost = (m: TableMeld, side: 'start' | 'end') => {
    const c = autoCandidate(m, side);
    if (!c) return null;
    return (
      <TileView
        tile={c}
        okey={okey}
        size="sm"
        ghost
        label={`${tileName(c)} taşını ${side === 'start' ? 'başa' : 'sona'} işle`}
        onClick={() => act({ type: 'extend', tileId: c.id, meldId: m.id, side })}
      />
    );
  };

  const renderMeld = (m: TableMeld) => (
    <div key={m.id} className="meld-row">
      {m.kind === 'run' && plusFor(m, 'start') && (
        <button className="plus" aria-label="Başa işle" onClick={() => act({ type: 'extend', tileId: selected!, meldId: m.id, side: 'start' })}>+</button>
      )}
      {m.kind === 'run' && ghost(m, 'start')}
      {m.tiles.map((t, i) => {
        const swapWith = autoSwap(m, i);
        if (swapWith)
          return (
            <TileView key={t.id} tile={t} okey={okey} white size="sm" target label={`${tileName(swapWith)} ile okeyi al`} onClick={() => act({ type: 'swapOkey', tileId: swapWith.id, meldId: m.id, pos: i })} />
          );
        return swapTarget(m, i) ? (
          <TileView key={t.id} tile={t} okey={okey} white size="sm" target label="Okeyi al" onClick={() => act({ type: 'swapOkey', tileId: selected!, meldId: m.id, pos: i })} />
        ) : (
          <TileView
            key={t.id}
            tile={t}
            okey={okey}
            size="sm"
            white={isJoker(t, okey)}
            label={isJoker(t, okey) ? `okey, ${faceName(m.reps[i])} yerine` : undefined}
          />
        );
      })}
      {m.kind !== 'pair' && ghost(m, 'end')}
      {(m.kind !== 'pair' || isLoneGosterge(m)) && plusFor(m, 'end') && (
        <button className="plus" aria-label="Sona işle" onClick={() => act({ type: 'extend', tileId: selected!, meldId: m.id, side: 'end' })}>+</button>
      )}
    </div>
  );
  const autoSpots = autoMode
    ? g.table.reduce((n, m) => n + (autoCandidate(m, 'start') ? 1 : 0) + (autoCandidate(m, 'end') ? 1 : 0) + m.tiles.filter((_, i) => autoSwap(m, i)).length, 0)
    : 0;

  // Bütün perler masaya açılış sırasıyla alt alta eklenir; alan dolunca sağdaki sütuna geçer.
  const ZONE_ROWS = mobile ? 3 : 7; // masadaki alana 50px'lik kaç sıra sığar
  const seriesMelds = g.table.filter((m) => m.kind !== 'pair');
  const pairMelds = g.table.filter((m) => m.kind === 'pair');

  const timeLeft = deadline ? Math.max(0, Math.ceil((deadline - now) / 1000)) : null;
  const timeFrac = deadline && g.deadlineIn ? Math.max(0, Math.min(1, (deadline - now) / (table.settings.turnSeconds * 1000))) : 0;

  let hint: string;
  if (flash) hint = flash;
  else if (g.phase === 'handEnd') hint = 'El bitti';
  else if (g.phase === 'gameOver') hint = 'Oyun bitti';
  else if (!myTurn) hint = `Sıra ${g.players[g.turn].name}'de`;
  else if (g.phase === 'draw') hint = 'Sıra sende · Desteden çek ya da soldan al';
  else if (g.deckCount === 0) hint = 'Destenin son taşını çektin · Taşını atınca el biter';
  else if (g.pendingLeftId !== null) hint = opened ? 'Soldan aldığın taşı işle ya da perle indir; kullanamıyorsan geri koy' : 'Soldan aldığın taşla aç ya da geri koy';
  else if (autoSpots) hint = `Masada ${autoSpots} yer yanıyor · Tıklayarak elindeki taşı işle`;
  else if (opened && layable.length) hint = `Istakanda ${layable.length} yeni per var · "Perleri indir" ile masaya koy`;
  else hint = opened ? 'İşle, per indir ya da taşını at' : 'Aç ya da bir taş seçip at';

  const pad = mobile ? 6 : 14;
  const pileSpot: Record<number, React.CSSProperties> = {
    0: { right: pad, bottom: mobile ? 6 : 12 },
    1: { right: pad, top: mobile ? 6 : 12 },
    2: { left: pad, top: mobile ? 6 : 12 },
    3: { left: pad, bottom: mobile ? 6 : 12 },
  };

  // ---------- ıstakada sürükleme (fare, dokunmatik ve kalemle aynı çalışır) ----------
  const toStage = (clientX: number, clientY: number) => {
    const el = document.querySelector('.stage') as HTMLElement | null;
    if (!el) return { x: clientX, y: clientY };
    const r = el.getBoundingClientRect();
    if (el.dataset.rotated) {
      // Sahne 90° döndürülmüş: ekran yüksekliği sahnenin genişliği
      const s = r.height / C.stageW || 1;
      return { x: (clientY - r.top) / s, y: (r.right - clientX) / s };
    }
    const scale = r.width / C.stageW || 1;
    return { x: (clientX - r.left) / scale, y: (clientY - r.top) / scale };
  };
  const dropTargetAt = (clientX: number, clientY: number) => {
    const el = document.elementFromPoint(clientX, clientY) as HTMLElement | null;
    const slot = el?.closest('[data-slot]') as HTMLElement | null;
    if (slot) return { slot: Number(slot.dataset.slot) };
    if (el?.closest('[data-discard]')) return { discard: true };
    return null;
  };
  const onTilePointerDown = (id: number) => (e: PointerEvent<HTMLButtonElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    dragRef.current = { id, startX: e.clientX, startY: e.clientY, active: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onTilePointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current;
    if (!d) return;
    if (!d.active) {
      if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < 6) return;
      d.active = true;
    }
    setDrag({ id: d.id, ...toStage(e.clientX, e.clientY) });
    const target = dropTargetAt(e.clientX, e.clientY);
    setDragOver(target && 'slot' in target ? target.slot! : null);
  };
  const endDrag = (e: PointerEvent<HTMLButtonElement>, cancelled: boolean) => {
    const d = dragRef.current;
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (!d?.active) return; // sürükleme olmadı: normal tıklama
    suppressClick.current = true;
    setTimeout(() => (suppressClick.current = false), 0);
    setDrag(null);
    setDragOver(null);
    if (cancelled) return;
    const target = dropTargetAt(e.clientX, e.clientY);
    if (target && 'slot' in target) moveTile(d.id, target.slot!);
    else if (target && 'discard' in target && canPlay) discardTile(d.id);
  };
  const dragTile = drag ? tilesById.get(drag.id) : undefined;

  const opponent = (r: 1 | 2 | 3) => {
    const seat = seatAt(r);
    const p = g.players[seat];
    const isTurn = g.turn === seat && (g.phase === 'draw' || g.phase === 'play');
    const status = !p.connected
      ? 'Bağlantı koptu'
      : p.opened
        ? p.opened === 'seri'
          ? `Seri ${p.openValue} ile açtı`
          : `${p.openValue} çift ile açtı`
        : `Açmadı · ${p.handCount} taş`;
    const style: React.CSSProperties =
      r === 2
        ? { left: 665, top: 84, width: 350, padding: '9px 14px', display: 'flex', alignItems: 'center', gap: 12 }
        : { left: r === 3 ? 30 : 1452, top: 360, width: r === 3 ? 170 : 150, padding: '14px 10px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 };
    return (
      <div className={`opponent ${isTurn ? 'turn' : ''}`} style={style}>
        <Avatar url={p.avatar} name={p.name} size={r === 2 ? 46 : 58} bg={AVATAR_BG[seat]} isBot={p.isBot} dim={!p.connected} />
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: r === 2 ? 'flex-start' : 'center', gap: 4, flex: r === 2 ? 1 : undefined, width: r === 2 ? undefined : '100%' }}>
          <span className="who">{p.name}{table.settings.mode === 'esli' && r === 2 ? ' (eşin)' : ''}</span>
          <span className={`st ${p.opened ? 'open' : ''}`}>{status}</span>
          {p.opened && r !== 2 && (
            <span className="left-badge" aria-label={`Elinde ${p.handCount} taş kaldı`}>
              <b>{p.handCount}</b> taş kaldı
            </span>
          )}
          {isTurn && !p.isBot && deadline && (
            <div className="timebar" aria-hidden="true"><div style={{ width: `${timeFrac * 100}%` }} /></div>
          )}
        </div>
        {p.opened && r === 2 && (
          // Üstteki kartta etiket sağda durur, kart uzayıp masadaki şeride binmesin.
          <span className="left-badge" style={{ flexShrink: 0, alignSelf: 'center' }} aria-label={`Elinde ${p.handCount} taş kaldı`}>
            <b>{p.handCount}</b> taş kaldı
          </span>
        )}
      </div>
    );
  };

  const totalsRank = ranking(g.totals);
  const lastHand = g.history[g.history.length - 1];
  const winnerSeat = totalsRank.indexOf(1);

  const feltEl = (
      <div className="felt">
        <div className="banner">
          <span className="k">Açma sınırı</span>
          <span>Seri {g.thresholds.seri}</span>
          <span aria-hidden="true" style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--chip)' }} />
          <span>Çift {g.thresholds.cift}</span>
        </div>

        <FitBox className="zone-series">
          <div className="meld-grid" style={{ gridTemplateRows: `repeat(${Math.max(1, Math.min(ZONE_ROWS, seriesMelds.length))}, 50px)` }}>
            {seriesMelds.map(renderMeld)}
          </div>
        </FitBox>

        <div className="center-col">
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
            <div className="deck">
              <div className="layer" style={{ left: 8, top: 0 }} />
              <div className="layer" style={{ left: 4, top: 6 }} />
              <button
                className={canDraw ? 'can' : ''}
                aria-label={`Desteden taş çek, ${g.deckCount} taş kaldı`}
                disabled={!canDraw || g.deckCount === 0}
                onClick={() => act({ type: 'draw' })}
              >
                {g.deckCount}
              </button>
            </div>
            <span className="felt-label">Deste</span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
            <TileView tile={g.gosterge} size={mobile ? 'sm' : 'md'} rotate={-6} label={`Gösterge: ${tileName(g.gosterge)}`} />
            <span className="felt-label">Gösterge</span>
          </div>
          <div className="okey-chip">Okey: {faceName(okey)}</div>
        </div>

        <FitBox className="zone-pairs">
          <div className="pair-grid" style={{ gridTemplateRows: `repeat(${Math.max(1, Math.min(ZONE_ROWS, pairMelds.length))}, 50px)` }}>
            {pairMelds.map(renderMeld)}
          </div>
        </FitBox>

        {[0, 1, 2, 3].map((r) => {
          const seat = seatAt(r);
          const pile = g.piles[seat];
          const isLeft = r === 3;
          const canTake = isLeft && canDraw && !!leftTop;
          const isMine = r === 0;
          return (
            <div
              key={r}
              className="pile"
              style={{ ...pileSpot[r], flexDirection: isLeft ? 'row' : 'column', alignItems: isLeft ? 'flex-end' : 'center', gap: isLeft ? 10 : 4 }}
              data-discard={isMine ? '' : undefined}
            >
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
                <div className={isMine && canPlay ? 'drop' : ''}>
                  {pile.top ? (
                    <TileView
                      tile={pile.top}
                      okey={okey}
                      white={isJoker(pile.top, okey)}
                      size={mobile ? 'sm' : 'md'}
                      rotate={[5, -7, 8, -4][r]}
                      target={canTake}
                      onClick={canTake ? () => act({ type: 'takeLeft' }) : isMine && canPlay && selected !== null ? discardSelected : undefined}
                      label={canTake ? `Soldan ${tileName(pile.top)} al` : undefined}
                    />
                  ) : isMine && canPlay && selected !== null ? (
                    <button className="empty" style={{ background: 'transparent', cursor: 'pointer' }} aria-label="Seçili taşı at" onClick={discardSelected} />
                  ) : (
                    <div className="empty" />
                  )}
                </div>
                <span className="cap">{isMine ? 'Senin attığın' : `${g.players[seat].name} attı`}</span>
              </div>
              {canTake && <span className="take-chip" style={{ marginBottom: 28 }}>{opened ? 'Soldan al' : 'Soldan al → aynı tur açmalısın'}</span>}
            </div>
          );
        })}
      </div>
  );
  const rackEl = (
      <div className="rack">
        {[0, 1].map((row) => (
          <div key={row} className="rack-row">
            {slots.slice(row * ROW, (row + 1) * ROW).map((id, k) => {
              const i = row * ROW + k;
              const tile = id !== null ? tilesById.get(id) : undefined;
              return (
                <div
                  key={i}
                  className={`slot ${dragOver === i ? 'over' : ''} ${!tile && selected !== null ? 'empty-click' : ''}`}
                  data-slot={i}
                  onClick={!tile && selected !== null ? () => moveTile(selected, i) : undefined}
                >
                  {tile && (
                    <TileView
                      tile={tile}
                      okey={okey}
                      selected={selected === tile.id}
                      white={okeyWhite && isJoker(tile, okey)}
                      pending={g.pendingLeftId === tile.id}
                      arriving={arriving === tile.id}
                      dim={drag?.id === tile.id}
                      onPointerDown={onTilePointerDown(tile.id)}
                      onPointerMove={onTilePointerMove}
                      onPointerUp={(e) => endDrag(e, false)}
                      onPointerCancel={(e) => endDrag(e, true)}
                      onClick={() => {
                        if (suppressClick.current) return;
                        const nowMs = Date.now();
                        const last = lastTap.current;
                        lastTap.current = { id: tile.id, at: nowMs };
                        // Okeye çift dokunma/tıklama: beyaz yap ya da geri al
                        if (last && last.id === tile.id && nowMs - last.at < 350 && isJoker(tile, okey)) {
                          setOkeyWhite((w) => !w);
                          lastTap.current = null;
                        }
                        setSelected((s) => (s === tile.id ? null : tile.id));
                      }}
                    />
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
  );
  const overlays = (
    <>
      {drag && dragTile && (
        <div className="drag-ghost" style={{ left: drag.x - 29, top: drag.y - 40 }} aria-hidden="true">
          <TileView tile={dragTile} okey={okey} white={okeyWhite && isJoker(dragTile, okey)} />
        </div>
      )}

      {Object.entries(bubbles).map(([seat, b]) => (
        <div
          key={b.id}
          className={`bubble ${b.emoji ? 'emoji' : ''}`}
          style={C.bubble[rel(Number(seat))]}
          role="status"
        >
          {b.emoji ? b.text : (
            <>
              <b>{Number(seat) === me ? 'Sen' : g.players[Number(seat)]?.name}:</b> {b.text}
            </>
          )}
        </div>
      ))}

      {pickerOpen && (
        <div className="react-picker" role="group" aria-label="Tepkiler">
          {REACTIONS.map((e) => (
            <button
              key={e}
              type="button"
              aria-label={`${e} tepkisi gönder`}
              onClick={() => {
                socket.emit('table:react', { emoji: e });
                setPickerOpen(false);
              }}
            >
              {e}
            </button>
          ))}
        </div>
      )}

      {flights.map((f) => (
        <div
          key={f.id}
          className="flight"
          aria-hidden="true"
          style={{
            ['--fx' as string]: `${f.from.x - 23}px`,
            ['--fy' as string]: `${f.from.y - 33}px`,
            ['--tx' as string]: `${f.to.x - 23}px`,
            ['--ty' as string]: `${f.to.y - 33}px`,
          }}
        >
          {f.tile ? <TileView tile={f.tile} okey={okey} size="md" white={isJoker(f.tile, okey) && (C.pile.includes(f.to) || C.pile.includes(f.from))} /> : <div className="tile md back" />}
        </div>
      ))}

      {scoreOpen && (
        <ScoreModal
          game={g}
          settings={table.settings}
          tab={scoreTab}
          onTab={setScoreTab}
          onClose={g.phase === 'gameOver' ? undefined : () => setScoreOpen(false)}
          banner={
            g.phase === 'handEnd' && lastHand ? (
              <div className="card" style={{ padding: '14px 20px', display: 'flex', alignItems: 'center', gap: 16, boxShadow: 'none', background: 'var(--chip)', color: 'var(--on-accent)' }}>
                <span className="baloo" style={{ fontWeight: 800, fontSize: 24 }}>
                  El {lastHand.handNo} bitti: {lastHand.finisher === null ? 'deste bitti' : `${g.players[lastHand.finisher].name} bitirdi`} ({lastHand.finishLabel.toLowerCase()})
                </span>
                {nextHandAt && (
                  <span style={{ marginLeft: 'auto', fontWeight: 800 }}>
                    Sonraki el {Math.max(0, Math.ceil((nextHandAt - now) / 1000))} sn içinde
                  </span>
                )}
              </div>
            ) : g.phase === 'gameOver' ? (
              <div className="card" style={{ padding: '14px 20px', boxShadow: 'none', background: 'var(--good-bg)', color: 'var(--on-accent)' }}>
                <span className="baloo" style={{ fontWeight: 800, fontSize: 26 }}>
                  Oyun bitti! Kazanan: {table.settings.mode === 'esli'
                    ? (g.totals[0] + g.totals[2] === g.totals[1] + g.totals[3]
                      ? 'berabere'
                      : g.totals[0] + g.totals[2] < g.totals[1] + g.totals[3]
                        ? `${g.players[0].name} + ${g.players[2].name}`
                        : `${g.players[1].name} + ${g.players[3].name}`)
                    : totalsRank.filter((x) => x === 1).length > 1
                      ? 'berabere'
                      : g.players[winnerSeat].name}
                </span>
              </div>
            ) : undefined
          }
          footer={
            g.phase === 'gameOver' ? (
              <div style={{ display: 'flex', gap: 12, justifyContent: 'flex-end' }}>
                <button className="btn" onClick={() => socket.emit('table:leave')}>Lobiye dön</button>
                {table.youAreHost && (
                  <button className="btn go" onClick={() => socket.emit('table:restart')}>Yeni oyun</button>
                )}
              </div>
            ) : undefined
          }
        />
      )}
    </>
  );

  // ---------- telefon (yatay) düzeni ----------
  if (mobile) {
    const oppChip = (r: 1 | 2 | 3, left: number) => {
      const seat = seatAt(r);
      const p = g.players[seat];
      const isTurn = g.turn === seat && (g.phase === 'draw' || g.phase === 'play');
      return (
        <div key={r} className={`m-opp ${isTurn ? 'turn' : ''}`} style={{ left }}>
          <Avatar url={p.avatar} name={p.name} size={32} bg={AVATAR_BG[seat]} isBot={p.isBot} dim={!p.connected} />
          <div className="m-opp-text">
            <span className="who">{p.name}{table.settings.mode === 'esli' && r === 2 ? ' (eş)' : ''}</span>
            <span className={`st ${p.opened ? 'open' : ''}`}>
              {!p.connected ? 'Bağlantı koptu' : p.opened ? `${p.opened === 'seri' ? `Seri ${p.openValue}` : `${p.openValue} çift`} · ${p.handCount} taş` : `${p.handCount} taş`}
            </span>
          </div>
          {isTurn && !p.isBot && deadline && <span className="m-opp-secs">{timeLeft}</span>}
        </div>
      );
    };
    const ctx =
      g.pendingLeftId !== null
        ? { label: 'Geri koy', run: () => act({ type: 'cancelLeft' }), disabled: false, cls: '' }
        : g.canDeclareGosterge
          ? { label: 'Gösterge', run: () => act({ type: 'declareGosterge' }), disabled: false, cls: 'go' }
          : { label: 'Çek', run: () => act({ type: 'draw' }), disabled: !canDraw || g.deckCount === 0, cls: canDraw ? 'go' : '' };
    return (
      <div className="m-game">
        <div className="m-top">
          <button className="icon-btn" aria-label="Menü: masa akışı, sohbet, puan" onClick={() => { setLogTab('log'); setSheet('log'); }}>
            <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round"><path d="M4 6h16M4 12h16M4 18h16" /></svg>
          </button>
          <span className="chip white">El {g.handNo}/{g.totalHands}</span>
          {(g.phase === 'draw' || g.phase === 'play') && (
            <span className={`chip turn-chip ${myTurn ? 'mine' : ''}`} role="status">
              <Avatar url={g.players[g.turn].avatar} name={g.players[g.turn].name} size={26} bg={AVATAR_BG[g.turn]} isBot={g.players[g.turn].isBot} />
              <span className="who">{myTurn ? 'Sıra sende' : g.players[g.turn].name}</span>
              {timeLeft !== null && <span className="secs">{timeLeft}</span>}
            </span>
          )}
          <span className="m-hint" role="status">{hint}</span>
          <button className="icon-btn" aria-label="Tepki gönder" aria-expanded={pickerOpen} onClick={() => setPickerOpen((o) => !o)}><SmileIcon /></button>
          <button className="icon-btn" aria-label={`Sohbet${unread ? `, ${unread} okunmamış` : ''}`} style={{ position: 'relative' }} onClick={() => { setLogTab('chat'); setSheet('chat'); }}>
            <ChatIcon />{unread > 0 && <span className="unread m-badge">{unread}</span>}
          </button>
          <button className="icon-btn" aria-label="Puan tablosu" onClick={() => { setScoreTab('genel'); setScoreOpen(true); }}><TrophyIcon /></button>
        </div>

        {oppChip(3, 8)}
        {oppChip(2, 400)}
        {oppChip(1, 792)}

        {feltEl}
        {rackEl}

        <div className="m-actions">
          {!opened ? (
            <div className="m-row">
              <button className="btn stack" disabled={!canPlay} onClick={openSeri}>
                Seri<span className="sub">{seriTotal}/{g.thresholds.seri}</span>
              </button>
              <button className="btn stack" disabled={!canPlay} onClick={openCift}>
                Çift<span className="sub">{pairCount}/{g.thresholds.cift}</span>
              </button>
            </div>
          ) : (
            <button className="btn stack" disabled={!canPlay || (selected === null && layable.length === 0)} onClick={layMelds}>
              İndir<span className="sub">{selected !== null ? 'seçili grup' : `${layable.length} per`}</span>
            </button>
          )}
          <div className="m-row">
            <button className="btn" onClick={() => arrange('seri')} aria-label="Seri diz">S.Diz</button>
            <button className="btn" onClick={() => arrange('cift')} aria-label="Çift diz">Ç.Diz</button>
          </div>
          <button className={`btn ${ctx.cls}`} disabled={ctx.disabled} onClick={ctx.run}>{ctx.label}</button>
          <button className="btn primary" disabled={!canPlay || selected === null} onClick={discardSelected} aria-label={selectedTile ? `At: ${tileName(selectedTile)}` : 'Atmak için taş seç'}>
            At
          </button>
        </div>

        {sheet && (
          <>
            <div className="overlay" onClick={() => setSheet(null)} />
            <div className="m-sheet panel" role="dialog" aria-label="Masa menüsü">
              <div className="m-sheet-head">
                <div className="log-tabs" role="tablist">
                  <button type="button" role="tab" aria-selected={sheet === 'log'} onClick={() => { setLogTab('log'); setSheet('log'); }}>Akış</button>
                  <button type="button" role="tab" aria-selected={sheet === 'chat'} onClick={() => { setLogTab('chat'); setSheet('chat'); }}>
                    Sohbet{unread > 0 && <span className="unread">{unread}</span>}
                  </button>
                  <button type="button" role="tab" aria-selected={sheet === 'score'} onClick={() => { setLogTab('log'); setSheet('score'); }}>Puan</button>
                </div>
                <button className="icon-x" aria-label="Kapat" onClick={() => setSheet(null)}>×</button>
              </div>
              <div className="m-sheet-body">
                {sheet === 'log' && (
                  <div className="log-list">
                    {[...g.log].reverse().map((l) => (
                      <div key={l.id} className={`log-item ${l.warn ? 'warn' : ''}`}>{l.text}</div>
                    ))}
                  </div>
                )}
                {sheet === 'chat' && (
                  <>
                    <div className="log-list">
                      {table.chat.length === 0 && <div className="hint">Henüz mesaj yok.</div>}
                      {[...table.chat].reverse().map((m) => (
                        <div key={m.id} className={`log-item chat ${m.seat === table.mySeat ? 'mine' : ''}`}>
                          <b>{m.seat === table.mySeat ? 'Sen' : m.name}:</b> {m.text}
                        </div>
                      ))}
                    </div>
                    <form className="chat-form" onSubmit={(e) => { e.preventDefault(); sendChat(); }}>
                      <input className="input" value={chatDraft} maxLength={120} placeholder="Mesaj yaz…" aria-label="Sohbet mesajı" onChange={(e) => setChatDraft(e.target.value)} />
                      <button className="btn small primary" type="submit" disabled={!chatDraft.trim()}>Gönder</button>
                    </form>
                  </>
                )}
                {sheet === 'score' && (
                  <div role="table" aria-label="Puan özeti">
                    <div className="mini-row head" role="row">
                      <span role="columnheader">Oyuncu</span>
                      <span role="columnheader">Son el</span>
                      <span role="columnheader">Top.</span>
                    </div>
                    {g.players.map((p) => (
                      <div key={p.seat} className="mini-row" role="row">
                        <span role="rowheader">{p.seat === me ? 'Sen' : p.name}</span>
                        <span role="cell">{lastHand ? lastHand.rows[p.seat].total : '—'}</span>
                        <span role="cell" style={{ fontWeight: 900 }}>{g.totals[p.seat]}</span>
                      </div>
                    ))}
                    <button className="btn small" style={{ marginTop: 10 }} onClick={() => { setSheet(null); setScoreTab('genel'); setScoreOpen(true); }}>Tam tabloyu aç</button>
                  </div>
                )}
              </div>
              <div className="m-sheet-foot">
                <span className="hint">Elinde {g.hand.length} taş · {handPoints} puan</span>
                {notifySupported() && (
                  <button className={`btn small ${notifyOn ? 'primary' : ''}`} onClick={async () => setNotifyOn(await setNotifyEnabled(!notifyOn))}>
                    {notifyOn ? 'Bildirim açık' : 'Bildirim'}
                  </button>
                )}
                <button className="btn small danger" onClick={() => { if (window.confirm('Masadan çıkmak istiyor musun? Hamlelerin otomatik oynanır.')) socket.emit('table:leave'); }}>
                  Masadan çık
                </button>
              </div>
            </div>
          </>
        )}

        {overlays}
      </div>
    );
  }

  return (
    <>
      <div className="topbar">
        <Logo />
        <span className="chip white">El {g.handNo} / {g.totalHands}</span>
        <span className="chip">{table.settings.mode === 'esli' ? 'Eşli' : 'Tekli'}</span>
        <span className="chip">{table.settings.katlamali ? 'Katlamalı' : 'Katlamasız'}</span>
        <span className="chip">{table.settings.turnSeconds} sn</span>
        {(g.phase === 'draw' || g.phase === 'play') && (
          <span className={`chip turn-chip ${myTurn ? 'mine' : ''}`} role="status" aria-live="polite">
            <Avatar url={g.players[g.turn].avatar} name={g.players[g.turn].name} size={30} bg={AVATAR_BG[g.turn]} isBot={g.players[g.turn].isBot} />
            <span className="who">{myTurn ? 'Sıra sende' : `Sıra: ${g.players[g.turn].name}`}</span>
            {timeLeft !== null && <span className="secs">{timeLeft} sn</span>}
          </span>
        )}
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 12 }}>
          {notifySupported() && (
            <button
              className={`btn ${notifyOn ? 'primary' : ''}`}
              aria-pressed={notifyOn}
              title={typeof Notification !== 'undefined' && Notification.permission === 'denied' ? 'Bildirim izni tarayıcı ayarlarından kapatılmış' : 'Başka sekmedeyken sıra sana gelince bildirim gönderir'}
              onClick={async () => setNotifyOn(await setNotifyEnabled(!notifyOn))}
            >
              <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                <path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z" />
                <path d="M10 20a2 2 0 0 0 4 0" />
              </svg>
              {notifyOn ? 'Bildirim açık' : 'Bildirim'}
            </button>
          )}
          <button className="btn danger" onClick={() => { if (window.confirm('Masadan çıkmak istiyor musun? Hamlelerin otomatik oynanır.')) socket.emit('table:leave'); }}>
            Masadan çık
          </button>
        </div>
      </div>

      {feltEl}

      {opponent(2)}
      {opponent(3)}
      {opponent(1)}

      <div className="turn-hint" role="status">{hint}</div>

      <div className={`card me-panel ${myTurn ? 'turn' : ''}`}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div
            className="ring"
            role="img"
            aria-label={myTurn && timeLeft !== null ? `Kalan süre ${timeLeft} saniye` : 'Sıra sende değil'}
            style={{ background: myTurn ? `conic-gradient(#FFB23F 0 ${timeFrac * 100}%, var(--track) ${timeFrac * 100}% 100%)` : 'var(--track)' }}
          >
            <div className="inner">
              {myTurn && timeLeft !== null ? (
                <>
                  <span className="baloo" style={{ fontWeight: 800, fontSize: 26 }}>{timeLeft}</span>
                  <span style={{ fontWeight: 800, fontSize: 11 }}>sn</span>
                </>
              ) : (
                <Avatar url={mine.avatar} name={mine.name} size={62} bg="var(--orange)" />
              )}
            </div>
          </div>
          <button
            type="button"
            className="react-btn"
            aria-label="Tepki gönder"
            aria-expanded={pickerOpen}
            title="Tepki gönder"
            onClick={() => setPickerOpen((o) => !o)}
          >
            <SmileIcon size={26} />
          </button>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
            <span style={{ fontWeight: 900, fontSize: 19, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{mine.name}</span>
            <span className={`st ${opened ? 'open' : ''}`}>
              {opened ? (opened === 'seri' ? `Seri ${mine.openValue} ile açtın` : `${mine.openValue} çift ile açtın`) : 'Henüz açmadın'}
            </span>
          </div>
        </div>
        <div className="stat-list">
          {!opened ? (
            <>
              <div className="stat">
                <span>Seri toplamın</span>
                <b className={seriTotal >= g.thresholds.seri ? 'ok' : ''}>{seriTotal} / {g.thresholds.seri}</b>
              </div>
              <div className="stat">
                <span>Çiftlerin</span>
                <b className={pairCount >= g.thresholds.cift ? 'ok' : ''}>{pairCount} / {g.thresholds.cift}</b>
              </div>
            </>
          ) : (
            <div className="stat">
              <span>İndirilebilir</span>
              <b>{layable.length} per{layableTotal ? ` · ${layableTotal}` : ''}</b>
            </div>
          )}
          <div className="stat">
            <span>Elinde</span>
            <b>{g.hand.length} taş · {handPoints} puan</b>
          </div>
        </div>
        <span className="hint" style={{ fontSize: 13 }}>Okeye çift tıkla, beyaz olsun</span>
      </div>

      {rackEl}

      {/* ---------- sağ panel ---------- */}
      <div className="side-col">
      <div className="card score-mini">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
          <h2>Puan tablosu</h2>
          <button className="icon-btn" aria-label="Puan tablosunu büyüt" onClick={() => { setScoreTab('genel'); setScoreOpen(true); }}>
            <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
              <path d="M15 3h6v6" /><path d="M9 21H3v-6" /><path d="M21 3l-7 7" /><path d="M3 21l7-7" />
            </svg>
          </button>
        </div>
        <div role="table" aria-label="Puan özeti">
          <div className="mini-row head" role="row">
            <span role="columnheader">Oyuncu</span>
            <span role="columnheader">Son el</span>
            <span role="columnheader">Top.</span>
          </div>
          {g.players.map((p) => (
            <div key={p.seat} className="mini-row" role="row">
              <span role="rowheader">{p.seat === me ? 'Sen' : p.name}</span>
              <span role="cell">{lastHand ? lastHand.rows[p.seat].total : '—'}</span>
              <span role="cell" style={{ fontWeight: 900 }}>{g.totals[p.seat]}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="card log-card">
        <div className="log-tabs" role="tablist" aria-label="Masa akışı ve sohbet">
          <button type="button" role="tab" aria-selected={logTab === 'log'} onClick={() => setLogTab('log')}>Masa akışı</button>
          <button type="button" role="tab" aria-selected={logTab === 'chat'} onClick={() => setLogTab('chat')}>
            Sohbet{unread > 0 && <span className="unread" aria-label={`${unread} okunmamış`}>{unread}</span>}
          </button>
        </div>
        {logTab === 'log' ? (
          <div className="log-list">
            {[...g.log].reverse().map((l) => (
              <div key={l.id} className={`log-item ${l.warn ? 'warn' : ''}`}>{l.text}</div>
            ))}
          </div>
        ) : (
          <>
            <div className="log-list" aria-live="polite">
              {table.chat.length === 0 && <div className="hint">Henüz mesaj yok. İlk mesajı sen yaz!</div>}
              {[...table.chat].reverse().map((m) => (
                <div key={m.id} className={`log-item chat ${m.seat === table.mySeat ? 'mine' : ''}`}>
                  <b>{m.seat === table.mySeat ? 'Sen' : m.name}:</b> {m.text}
                </div>
              ))}
            </div>
            <form
              className="chat-form"
              onSubmit={(e) => {
                e.preventDefault();
                sendChat();
              }}
            >
              <input className="input" value={chatDraft} maxLength={120} placeholder="Mesaj yaz…" aria-label="Sohbet mesajı" onChange={(e) => setChatDraft(e.target.value)} />
              <button className="btn small primary" type="submit" disabled={!chatDraft.trim()}>Gönder</button>
            </form>
          </>
        )}
      </div>
      </div>

      <div className="side actions">
        {!opened ? (
          <>
            <button className="btn stack" disabled={!canPlay} onClick={openSeri}>
              Seri Aç<span className="sub">{seriTotal} / {g.thresholds.seri}</span>
            </button>
            <button className="btn stack" disabled={!canPlay} onClick={openCift}>
              Çift Aç<span className="sub">{pairCount} / {g.thresholds.cift} çift</span>
            </button>
          </>
        ) : (
          <button
            className="btn wide"
            disabled={!canPlay || (selected === null && layable.length === 0)}
            onClick={layMelds}
            title="Taş seçiliyse o grubu, seçili değilse ıstakadaki bütün geçerli perleri masaya indirir"
          >
            {selected !== null ? 'Seçili grubu indir' : `Perleri indir${layable.length ? ` (${layable.length})` : ''}`}
          </button>
        )}
        <button className="btn" onClick={() => arrange('seri')}>Seri Diz</button>
        <button className="btn" onClick={() => arrange('cift')}>Çift Diz</button>
        {g.pendingLeftId !== null ? (
          <button className="btn wide" onClick={() => act({ type: 'cancelLeft' })}>Soldan aldığımı geri koy</button>
        ) : g.canDeclareGosterge ? (
          <button className="btn wide go" onClick={() => act({ type: 'declareGosterge' })}>Göstergeyi bildir</button>
        ) : (
          <button className="btn wide" disabled={!canDraw || g.deckCount === 0} onClick={() => act({ type: 'draw' })}>Desteden çek</button>
        )}
        <button className="btn primary wide big" disabled={!canPlay || selected === null} onClick={discardSelected}>
          {selectedTile ? `At: ${tileName(selectedTile)}` : 'Atmak için taş seç'}
        </button>
      </div>

      {overlays}
    </>
  );
}
