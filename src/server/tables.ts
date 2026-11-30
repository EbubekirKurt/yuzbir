// Masalar: oturma, bot, oyun başlatma, süre sayacı ve otomatik oynama.
import { randomUUID } from 'node:crypto';
import { Game, type GameSnapshot } from '../shared/game';
import type { BotLevel, ChatMessage, GameAction, LobbyTable, Settings, TablePeek, TableView } from '../shared/types';
import { ustaTurn } from '../shared/usta';
import { deleteTableSnapshot, saveGame, saveTableSnapshot } from './db';
import { sendOrQueue } from './discord';

export interface Seat {
  playerId: string | null; // bot ise null
  name: string;
  isBot: boolean;
  /** Eski kayıtlarda yok: Çaylak sayılır. */
  botLevel?: BotLevel;
  connected: boolean;
  avatar: string | null;
}

const BOT_DELAY_MS = 1100;
/** Usta bot biraz "düşünür" */
const USTA_DELAY_MS = 1600;
const FIRST_BOT_MOVE_MS = 6000;
const DISCONNECTED_TURN_MS = 10_000;
const NEXT_HAND_MS = 12_000;
/** Sunucu yeniden başladıktan sonra oyunculara yeniden bağlanmaları için tanınan süre. */
const RESTORE_GRACE_MS = 120_000;
const SAVE_DEBOUNCE_MS = 800;

export interface TableSnapshot {
  id: string;
  name: string;
  settings: Settings;
  hostId: string;
  seats: (Seat | null)[];
  startedAt: string | null;
  resultSaved: boolean;
  game: GameSnapshot | null;
  chat?: ChatMessage[];
}

export class Table {
  id = randomUUID().slice(0, 6);
  name: string;
  settings: Settings;
  hostId: string;
  seats: (Seat | null)[] = [null, null, null, null];
  game: Game | null = null;

  private turnTimer: NodeJS.Timeout | null = null;
  private nextHandTimer: NodeJS.Timeout | null = null;
  private turnKey = '';
  deadline: number | null = null;
  nextHandAt: number | null = null;
  emptySince: number | null = null;
  startedAt: Date | null = null;
  private persistedGame: Game | null = null;
  private restoredAt: number | null = null;
  private saveTimer: NodeJS.Timeout | null = null;
  chat: ChatMessage[] = [];
  private chatId = 0;
  private lastTalk = new Map<string, number>();

  /** Masa sohbeti: en fazla 120 karakter, kişi başı saniyede bir mesaj, son 50 mesaj tutulur. */
  addChat(playerId: string, raw: unknown): ChatMessage | string {
    const seat = this.seatOf(playerId);
    if (seat < 0) return 'Bu masada oturmuyorsun.';
    const text = String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (!text) return 'Boş mesaj gönderilemez.';
    if (this.tooFast(playerId, 900)) return 'Biraz yavaş: çok hızlı mesaj gönderiyorsun.';
    const msg = { id: ++this.chatId, seat, name: this.seats[seat]!.name, text, at: Date.now() };
    this.chat.push(msg);
    if (this.chat.length > 50) this.chat.shift();
    return msg;
  }

  /** Aynı oyuncudan çok sık gelen tepki/mesajları engeller. */
  tooFast(playerId: string, ms: number) {
    const now = Date.now();
    if (now - (this.lastTalk.get(playerId) ?? 0) < ms) return true;
    this.lastTalk.set(playerId, now);
    return false;
  }

  constructor(
    name: string,
    settings: Settings,
    hostId: string,
    private onChange: (t: Table) => void,
  ) {
    this.name = name;
    this.settings = settings;
    this.hostId = hostId;
  }

  // ---------- kalıcılık ----------

  snapshot(): TableSnapshot {
    return {
      id: this.id,
      name: this.name,
      settings: this.settings,
      hostId: this.hostId,
      seats: this.seats,
      startedAt: this.startedAt?.toISOString() ?? null,
      resultSaved: !!this.game && this.persistedGame === this.game,
      game: this.game?.snapshot() ?? null,
      chat: this.chat,
    };
  }

  static restore(s: TableSnapshot, onChange: (t: Table) => void): Table {
    const t = new Table(s.name, s.settings, s.hostId, onChange);
    t.id = s.id;
    // Herkes yeniden bağlanana kadar "bağlantı koptu" görünür.
    t.seats = s.seats.map((seat) => (seat ? { ...seat, connected: !!seat.isBot } : null));
    t.startedAt = s.startedAt ? new Date(s.startedAt) : null;
    t.chat = s.chat ?? [];
    t.chatId = t.chat.reduce((m, c) => Math.max(m, c.id), 0);
    t.game = s.game ? Game.restore(s.game) : null;
    if (t.game && s.resultSaved) t.persistedGame = t.game;
    t.restoredAt = Date.now();
    t.emptySince = Date.now();
    return t;
  }

  /** Durumu kısa bir gecikmeyle veritabanına yazar (art arda hamlelerde tek yazma). */
  persistSoon() {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void saveTableSnapshot(this.id, this.snapshot());
    }, SAVE_DEBOUNCE_MS);
  }

  async persistNow() {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    await saveTableSnapshot(this.id, this.snapshot());
  }

  get status(): 'waiting' | 'playing' {
    return this.game ? 'playing' : 'waiting';
  }

  seatOf(playerId: string): number {
    return this.seats.findIndex((s) => s?.playerId === playerId);
  }

  humanIds(): string[] {
    return this.seats.flatMap((s) => (s && !s.isBot && s.playerId ? [s.playerId] : []));
  }

  sit(playerId: string, name: string, avatar: string | null, seat?: number): string | null {
    const current = this.seatOf(playerId);
    if (current >= 0 && (this.game || seat === undefined || seat === current)) {
      // Yeniden bağlanma ya da aynı koltuk.
      this.seats[current]!.connected = true;
      this.updateProfile(playerId, name, avatar);
      return null;
    }
    if (this.game) return 'Oyun başladı, masaya oturulamaz.';
    const target = seat ?? this.seats.findIndex((s) => s === null);
    if (target < 0 || target > 3) return 'Masa dolu.';
    if (this.seats[target] && this.seats[target]!.playerId !== playerId) return 'Bu koltuk dolu.';
    if (current >= 0) this.seats[current] = null;
    this.seats[target] = { playerId, name, isBot: false, connected: true, avatar };
    return null;
  }

  leave(playerId: string) {
    const s = this.seatOf(playerId);
    if (s < 0) return;
    if (this.game) {
      // Oyun sürerken koltuk boşalmaz; hamleleri otomatik oynanır.
      this.seats[s]!.connected = false;
      this.schedule();
    } else {
      this.seats[s] = null;
      if (this.hostId === playerId) {
        const nextHost = this.humanIds()[0];
        if (nextHost) this.hostId = nextHost;
      }
    }
  }

  /** Profil (ad / fotoğraf) değişince koltuğu ve oyundaki adı günceller. */
  updateProfile(playerId: string, name: string, avatar: string | null) {
    const s = this.seatOf(playerId);
    if (s < 0) return;
    this.seats[s]!.name = name;
    this.seats[s]!.avatar = avatar;
    if (this.game) this.game.names[s] = name;
  }

  setBot(requester: string, seat: number, add: boolean, level: BotLevel = 'caylak'): string | null {
    if (requester !== this.hostId) return 'Sadece masa sahibi bot ekleyebilir.';
    if (this.game) return 'Oyun başladı.';
    if (this.settings.mode === 'esli') return 'Eşli modda bot eklenemez.';
    if (seat < 0 || seat > 3) return 'Geçersiz koltuk.';
    if (add) {
      if (this.seats[seat]) return 'Bu koltuk dolu.';
      const lvl: BotLevel = level === 'usta' ? 'usta' : 'caylak';
      const taken = new Set(this.seats.map((s) => s?.name));
      let n = 1;
      while (taken.has(lvl === 'usta' ? `Usta ${n}` : `Bot ${n}`)) n++;
      this.seats[seat] = { playerId: null, name: lvl === 'usta' ? `Usta ${n}` : `Bot ${n}`, isBot: true, botLevel: lvl, connected: true, avatar: null };
    } else {
      if (!this.seats[seat]?.isBot) return 'Bu koltukta bot yok.';
      this.seats[seat] = null;
    }
    return null;
  }

  start(requester: string): string | null {
    if (requester !== this.hostId) return 'Oyunu sadece masa sahibi başlatabilir.';
    if (this.game) return 'Oyun zaten başladı.';
    if (this.seats.some((s) => s === null)) return 'Başlamak için 4 koltuk da dolu olmalı.';
    const names = this.seats.map((s) => s!.name);
    const bots = this.seats.map((s) => s!.isBot);
    this.game = new Game(this.settings, names, bots, Math.floor(Math.random() * 4));
    this.startedAt = new Date();
    this.game.startHand();
    this.turnKey = '';
    this.schedule();
    return null;
  }

  restart(requester: string): string | null {
    if (requester !== this.hostId) return 'Sadece masa sahibi yeni oyun başlatabilir.';
    if (this.game?.phase !== 'gameOver') return 'Oyun henüz bitmedi.';
    this.game = null;
    this.clearTimers();
    // Bağlantısı kopmuş oyuncuların koltukları boşalır.
    this.seats = this.seats.map((s) => (s && !s.isBot && !s.connected ? null : s));
    return null;
  }

  act(playerId: string, action: GameAction): string | null {
    const g = this.game;
    if (!g) return 'Oyun başlamadı.';
    const seat = this.seatOf(playerId);
    if (seat < 0) return 'Bu masada oturmuyorsun.';
    const res = g.apply(seat, action);
    this.schedule();
    return res.ok ? null : res.error;
  }

  // ---------- zamanlayıcılar ----------

  private clearTimers() {
    if (this.turnTimer) clearTimeout(this.turnTimer);
    if (this.nextHandTimer) clearTimeout(this.nextHandTimer);
    this.turnTimer = null;
    this.nextHandTimer = null;
    this.deadline = null;
    this.nextHandAt = null;
  }

  /** Her durum değişikliğinden sonra çağrılır: sıradaki hamle için zamanlayıcı kurar. */
  schedule() {
    const g = this.game;
    if (!g) return;
    if (g.phase === 'handEnd' || g.phase === 'gameOver') {
      if (this.turnTimer) clearTimeout(this.turnTimer);
      this.turnTimer = null;
      this.deadline = null;
      this.turnKey = '';
      if (g.phase === 'handEnd' && !this.nextHandTimer) {
        this.nextHandAt = Date.now() + NEXT_HAND_MS;
        this.nextHandTimer = setTimeout(() => {
          this.nextHandTimer = null;
          this.nextHandAt = null;
          g.nextHand();
          this.schedule();
          this.onChange(this);
        }, NEXT_HAND_MS);
      }
      // Her oyunun sonucu tek bir kez kaydedilir ve Discord'a gönderilir
      // (oyun bittikten sonraki bağlantı kopması vb. olaylar tekrar tetiklemesin).
      if (g.phase === 'gameOver' && this.persistedGame !== g) {
        this.persistedGame = g;
        void this.persistResult();
      }
      return;
    }
    // Aynı oyuncunun aynı turu içinde süre sıfırlanmaz.
    const key = `${g.handNo}:${g.discardCount}:${g.turn}`;
    if (key === this.turnKey) return;
    this.turnKey = key;
    if (this.turnTimer) clearTimeout(this.turnTimer);
    const seat = this.seats[g.turn]!;
    let ms: number;
    // Botun eldeki ilk hamlesi gecikir: diğer oyuncuların göstergeyi bildirmeye vakti olsun.
    if (seat.isBot) ms = g.discardCount === 0 ? FIRST_BOT_MOVE_MS : seat.botLevel === 'usta' ? USTA_DELAY_MS : BOT_DELAY_MS;
    else if (!seat.connected && !(this.restoredAt && Date.now() - this.restoredAt < RESTORE_GRACE_MS))
      ms = Math.min(DISCONNECTED_TURN_MS, this.settings.turnSeconds * 1000);
    else ms = this.settings.turnSeconds * 1000;
    this.deadline = seat.isBot ? null : Date.now() + ms;
    const turnAtSchedule = key;
    this.turnTimer = setTimeout(() => {
      this.turnTimer = null;
      if (!this.game || this.turnKey !== turnAtSchedule) return;
      const g2 = this.game;
      const s = this.seats[g2.turn];
      if (s?.isBot && s.botLevel === 'usta') {
        const before = `${g2.handNo}:${g2.discardCount}:${g2.turn}`;
        try {
          ustaTurn(g2, g2.turn);
        } catch (err) {
          console.error('[usta] hata:', err);
        }
        // Usta turu bitiremediyse (olmamalı) oyun takılmasın.
        if (`${g2.handNo}:${g2.discardCount}:${g2.turn}` === before) g2.autoPlay(g2.turn);
      } else g2.autoPlay(g2.turn);
      this.turnKey = '';
      this.schedule();
      this.onChange(this);
    }, ms);
  }

  private async persistResult() {
    const g = this.game;
    if (!g) return;
    const finishedAt = new Date();
    const savedId = await saveGame({
      tableId: this.id,
      tableName: this.name,
      settings: this.settings,
      players: this.seats.map((s, seat) => ({
        seat,
        name: s?.name ?? '?',
        playerId: s?.playerId ?? null,
        isBot: !!s?.isBot,
      })),
      history: g.history,
      totals: g.totals(),
      startedAt: this.startedAt,
      finishedAt,
      discordPostedAt: null,
      discordAttempts: 0,
    });
    await sendOrQueue(
      {
        tableName: this.name,
        settings: this.settings,
        players: this.seats.map((s) => ({ name: s?.name ?? '?', isBot: !!s?.isBot })),
        history: g.history,
        totals: g.totals(),
        startedAt: this.startedAt,
        finishedAt,
      },
      savedId,
    );
  }

  /** Masa kapanınca: zamanlayıcıları durdurur ve kaydını siler. */
  dispose() {
    this.clearTimers();
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    void deleteTableSnapshot(this.id);
  }

  // ---------- görünümler ----------

  lobbyInfo(): LobbyTable {
    return {
      id: this.id,
      name: this.name,
      settings: this.settings,
      seated: this.seats.filter(Boolean).length,
      status: this.status,
    };
  }

  peek(): TablePeek {
    return {
      id: this.id,
      name: this.name,
      settings: this.settings,
      status: this.status,
      seats: this.seats.map((s) => (s ? { name: s.name, isBot: s.isBot, avatar: s.avatar } : null)),
    };
  }

  viewFor(playerId: string): TableView {
    const mySeat = this.seatOf(playerId);
    const g = this.game;
    return {
      id: this.id,
      name: this.name,
      settings: this.settings,
      youAreHost: this.hostId === playerId,
      mySeat: mySeat >= 0 ? mySeat : null,
      seats: this.seats.map((s) =>
        s ? { name: s.name, isBot: s.isBot, botLevel: s.isBot ? s.botLevel ?? 'caylak' : undefined, connected: s.connected, isYou: s.playerId === playerId, avatar: s.avatar } : null,
      ),
      status: this.status,
      nextHandIn: this.nextHandAt ? Math.max(0, this.nextHandAt - Date.now()) : null,
      chat: this.chat.slice(-40),
      game:
        g && mySeat >= 0
          ? g.view(mySeat, {
              names: this.seats.map((s) => s!.name),
              bots: this.seats.map((s) => !!s?.isBot),
              connected: this.seats.map((s) => !!s?.connected),
              avatars: this.seats.map((s) => s?.avatar ?? null),
              deadlineIn: this.deadline ? Math.max(0, this.deadline - Date.now()) : null,
            })
          : null,
    };
  }
}

export function sanitizeSettings(raw: Partial<Settings> | undefined): Settings {
  const pick = <T,>(v: unknown, allowed: T[], def: T): T => (allowed.includes(v as T) ? (v as T) : def);
  const mode = pick<Settings['mode']>(raw?.mode, ['tekli', 'esli'], 'tekli');
  return {
    mode,
    katlamali: raw?.katlamali !== false,
    esKatlama: mode === 'esli' && !!raw?.esKatlama,
    hands: Number.isInteger(raw?.hands) && raw!.hands! >= 1 && raw!.hands! <= 33 ? raw!.hands! : 9,
    turnSeconds: pick(raw?.turnSeconds, [30, 45, 60], 45),
    islekUyari: raw?.islekUyari === true, // varsayılan kapalı
  };
}
