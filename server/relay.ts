// 遠端傳送的轉送服務（anoni-net/gears#104）：開房間、配對、斷線重連，配對之後把兩端的二進位訊息
// 原樣轉給對方。協定見 src/tools/remote/relay.ts。
//
// - 不保存檔案：訊息只在轉給對方的途中經過記憶體，對方不在時直接丟掉，不寫進磁碟
// - 不記錄 IP 與房間：開房的次數與同時開著的房間數只在記憶體裡計算，時間到、房間關閉就清掉。
//   log 只寫啟動與程式的錯誤
// - 只聽本機，由 nginx 反向代理，clearnet 與 onion 兩個入口接到同一個程序。nginx 用 X-Relay-Client
//   標頭帶來計算開房次數用的鍵：clearnet 是讀者的 IP，onion 一律是 onion
// - 內容由兩端另外加密，這裡看不到

import { type IncomingMessage, type Server, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { type RawData, type WebSocket, WebSocketServer } from "ws";
import { type Ice, type IceSupport, MAX_FRAME, NO_ICE, type RelayErrorCode, type ServerControl, isAskIce, parseClientControl, randomId } from "../src/tools/remote/relay.ts";

export interface RelayOptions {
  host: string;
  port: number;
  waitMs: number; // 開房之後等對方加入
  graceMs: number; // 一端斷線之後保留房間，等它接回來
  maxAgeMs: number; // 配對之後房間最長開多久
  idleMs: number; // 配對之後兩端都沒有送東西，超過這個時間就關閉
  helloMs: number; // 連上之後要在這段時間內送出第一則控制訊息
  pingMs: number; // 偵測已經斷掉、卻沒有送出關閉的連線（手機切到背景常這樣）
  maxRooms: number;
  roomBytes: number; // 每個房間轉送的上限，兩個方向合計
  openWindowMs: number;
  opensPerClient: number; // 同一個鍵在 openWindowMs 內最多開幾個房間
  opensOnion: number; // onion 的讀者共用一個鍵，上限另外設
  roomsPerClient: number; // 同一個鍵同時最多開著幾個房間，onion 另外算在 roomsOnion
  bufferBytes: number; // 所有房間合計，還沒送到對方的資料超過這個量時，每個房間的緩衝縮小
  // 從 onion 開的房間同時最多幾個。onion 共用一個鍵，不另外限制的話，一個人就能把 maxRooms 佔滿，
  // clearnet 的讀者也開不了房
  roomsOnion: number;
  // 有沒有 TURN 可以用，配對時告訴兩端。沒有設定時是 off，兩端只用這裡轉送
  turn: Ice["policy"];
  // 一組新的 TURN 伺服器與短效帳密（server/turn.ts），開始視訊的一端來要才申請
  ice: () => Promise<Ice>;
  asksPerRoom: number; // 一個房間最多要幾次帳密，兩端合計
}

export const DEFAULTS: RelayOptions = {
  host: "127.0.0.1",
  port: 8790,
  waitMs: 30 * 60_000,
  graceMs: 5 * 60_000,
  maxAgeMs: 6 * 3600_000,
  idleMs: 3600_000,
  helloMs: 10_000,
  pingMs: 20_000,
  maxRooms: 200,
  // 面對面傳送的接收上限是 1 GB，加上加密、框與續傳重送的部分
  roomBytes: 3 * 1024 ** 3,
  openWindowMs: 10 * 60_000,
  opensPerClient: 20,
  opensOnion: 300,
  // 工作坊與學校常常共用一個 IP，要留給同時傳送的幾組人
  roomsPerClient: 10,
  bufferBytes: 128 * 1024 * 1024,
  roomsOnion: 100,
  turn: "off",
  ice: async () => NO_ICE,
  // 房間最長 6 小時，通話中兩端每 20 分鐘各要一次（call.ts 的 RENEW）是 36 次，其餘留給重新撥打
  asksPerRoom: 60,
};

// 對方的緩衝超過這個量就暫停讀送出端，降下來再繼續。作業系統的 socket 另外有自己的緩衝，
// 這裡只要夠接上下一段，留多了只是占記憶體（容器的上限是 512 MB，200 個房間各有兩個方向）
const HIGH_WATER = 512 * 1024;
const LOW_WATER = 128 * 1024;

// 幾輪 ping 沒有回應就當成斷線。剛轉過資料的連線多等幾輪：ping 排在資料後面，中間還有作業系統、
// nginx 與 Cloudflare 的緩衝，收得慢的一端（例如經由 Tor）要先收完才回得了 pong
const MISSES = 1;
const MISSES_BUSY = 6;

interface Side {
  ws: WebSocket | null;
  token: string;
  told?: boolean; // 已經告訴這一端有沒有 TURN
  // 這一端的頁面怎麼取得 TURN 的帳密（relay.ts 的 IceSupport），不認得 ice 控制訊息的沒有
  ice?: IceSupport;
  away?: NodeJS.Timeout;
}

interface Room {
  id: string;
  sides: [Side, Side | null];
  bytes: number;
  epoch: number;
  asks: number; // 要過幾次 TURN 的帳密
  held: boolean; // 占著開房那個鍵的名額
  key: string; // 開房的鍵，關閉時把名額還回去
  last: number; // 最後一次有訊息經過的時間
  timer: NodeJS.Timeout;
  closed: boolean;
}

interface Seat {
  room: Room;
  index: 0 | 1;
}

export interface Relay {
  url: string;
  server: Server;
  rooms(): number;
  buffered(): number; // 還沒送到對方的位元組，所有房間合計
  close(): Promise<void>;
}

// 計算開房次數用的鍵。IPv6 的讀者通常拿到一整段 /64，換位址不必換網路，所以只取前 64 位元。
// IPv4 與對應到 IPv4 的位址（::ffff:a.b.c.d）維持原樣
export function clientKey(address: string): string {
  if (!address.includes(":") || address.includes(".")) return address;
  const [head = "", tail] = address.toLowerCase().split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  if (groups.length !== 8 || !groups.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return address;
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

export async function startRelay(overrides: Partial<RelayOptions> = {}): Promise<Relay> {
  const o = { ...DEFAULTS, ...overrides };
  const rooms = new Map<string, Room>();
  const seats = new Map<WebSocket, Seat>();
  // 每條連線幾輪 ping 沒有回應，轉給它多少資料，以及確定它收到的有多少：ping 帶著當時的 sent，
  // 對方的 pong 會原樣帶回來，代表排在那次 ping 前面的都收完了
  const health = new WeakMap<WebSocket, { missed: number; sent: number; seen: number }>();
  const opens = new Map<string, { count: number; reset: number }>();
  const open = new Map<string, number>(); // 每個鍵同時開著的房間數
  let buffered = 0;

  const server = createServer((_, res) => {
    res.writeHead(426, { "content-type": "text/plain" }).end("WebSocket only\n");
  });
  // 不壓縮：內容是加密過的，壓不下來
  const wss = new WebSocketServer({ server, maxPayload: MAX_FRAME, perMessageDeflate: false });

  const control = (ws: WebSocket | null, m: ServerControl) => {
    if (ws && ws.readyState === ws.OPEN) ws.send(JSON.stringify(m));
  };
  const refuse = (ws: WebSocket, code: RelayErrorCode) => {
    control(ws, { t: "error", code });
    ws.close(1008);
  };
  const peerOf = (seat: Seat) => seat.room.sides[seat.index === 0 ? 1 : 0];

  // 占用或還回開房那個鍵的名額
  function hold(room: Room, held: boolean) {
    if (room.held === held) return;
    room.held = held;
    const n = (open.get(room.key) ?? 0) + (held ? 1 : -1);
    if (n > 0) open.set(room.key, n);
    else open.delete(room.key);
  }

  // 告訴這一端有沒有 TURN。更早的頁面不會自己要，直接發一組帳密
  function tellIce(room: Room, side: Side) {
    if (!side.ws) return;
    side.told = true;
    if (side.ice === "ask") control(side.ws, { t: "ice", policy: o.turn, servers: [] });
    else if (side.ice) void credentials(room).then((ice) => control(side.ws, { t: "ice", ...ice }));
  }

  async function credentials(room: Room): Promise<Ice> {
    if (o.turn === "off" || room.closed || ++room.asks > o.asksPerRoom) return NO_ICE;
    try {
      return await o.ice();
    } catch (error) {
      console.error("TURN 的帳密申請失敗", error instanceof Error ? error.message : "");
      return NO_ICE;
    }
  }

  function closeRoom(room: Room, notify: ServerControl | null) {
    if (room.closed) return;
    room.closed = true;
    rooms.delete(room.id);
    hold(room, false);
    clearTimeout(room.timer);
    for (const side of room.sides) {
      if (!side) continue;
      clearTimeout(side.away);
      const ws = side.ws;
      side.ws = null;
      if (!ws) continue;
      seats.delete(ws);
      if (notify) control(ws, notify);
      // 暫停讀取的連線讀不到對方回的關閉訊息，會拖到逾時才斷
      if (ws.isPaused) ws.resume();
      ws.close(1000);
    }
  }

  function seat(ws: WebSocket, room: Room, index: 0 | 1) {
    const side = room.sides[index]!;
    clearTimeout(side.away);
    side.away = undefined;
    side.ws = ws;
    seats.set(ws, { room, index });
    hold(room, true);
  }

  function allowOpen(key: string): boolean {
    const now = Date.now();
    let entry = opens.get(key);
    if (!entry || entry.reset <= now) {
      entry = { count: 0, reset: now + o.openWindowMs };
      opens.set(key, entry);
    }
    entry.count++;
    return entry.count <= (key === "onion" ? o.opensOnion : o.opensPerClient);
  }

  function hello(ws: WebSocket, text: string, key: string) {
    let m;
    try {
      m = parseClientControl(text);
    } catch (error) {
      return refuse(ws, (error as Error).message === "version" ? "version" : "bad-message");
    }
    if (m.t === "open") {
      if (!allowOpen(key)) return refuse(ws, "rate-limited");
      const mine = open.get(key) ?? 0;
      if (rooms.size >= o.maxRooms || (key === "onion" && mine >= o.roomsOnion)) return refuse(ws, "busy");
      if (key !== "onion" && mine >= o.roomsPerClient) return refuse(ws, "rate-limited");
      const room: Room = {
        id: randomId(),
        sides: [{ ws: null, token: randomId(), ice: m.ice }, null],
        bytes: 0,
        epoch: 0,
        asks: 0,
        held: false,
        key,
        last: Date.now(),
        timer: setTimeout(() => closeRoom(room, { t: "gone" }), o.waitMs),
        closed: false,
      };
      rooms.set(room.id, room);
      seat(ws, room, 0);
      return control(ws, { t: "room", room: room.id, token: room.sides[0].token });
    }
    const room = rooms.get(m.room);
    if (!room) return refuse(ws, "no-room");
    if (m.t === "join") {
      if (room.sides[1]) return refuse(ws, "room-full");
      room.sides[1] = { ws: null, token: randomId(), ice: m.ice };
      clearTimeout(room.timer);
      room.timer = setTimeout(() => closeRoom(room, { t: "gone" }), o.maxAgeMs);
      room.last = Date.now();
      seat(ws, room, 1);
      control(ws, { t: "paired", token: room.sides[1].token });
      control(room.sides[0].ws, { t: "paired" });
      if (!room.sides[0].ws) control(ws, { t: "away" });
      for (const side of room.sides) if (side) tellIce(room, side);
      return;
    }
    const index = room.sides.findIndex((s) => s?.token === m.token);
    if (index < 0) return refuse(ws, "no-room");
    const side = room.sides[index]!;
    side.ice = m.ice;
    const old = side.ws;
    if (old) {
      // 伺服器還沒發現舊的連線斷了，讀者已經接回來
      seats.delete(old);
      old.terminate();
    }
    seat(ws, room, index as 0 | 1);
    const peer = room.sides[index === 0 ? 1 : 0];
    const epoch = ++room.epoch;
    control(ws, { t: "resumed", paired: !!peer, epoch });
    // 配對時不在的一端接回來時才知道有沒有 TURN。更早的頁面在配對時拿過了，不再發
    if (peer && (side.ice === "ask" || !side.told)) tellIce(room, side);
    // 對方一律收到 back，就算它沒發現這一端斷過：接回來的一端會重新握手，對方也要跟著換
    if (peer?.ws) control(peer.ws, { t: "back", epoch });
    else if (peer) control(ws, { t: "away" });
  }

  function forward(from: WebSocket, seated: Seat, data: Buffer) {
    const { room } = seated;
    const to = peerOf(seated)?.ws;
    // 對方不在時丟掉，不替它留著。續傳由上層補回來
    if (!to) return;
    room.bytes += data.length;
    if (room.bytes > o.roomBytes) {
      for (const side of room.sides) control(side?.ws ?? null, { t: "error", code: "quota" });
      return closeRoom(room, null);
    }
    room.last = Date.now();
    health.get(to)!.sent += data.length;
    buffered += data.length;
    // 送出去（或連線斷了送不出去）時呼叫，兩種情況都把量扣回來
    to.send(data, { binary: true }, (error) => {
      buffered -= data.length;
      // 資料有送出去就代表連線還在
      const state = health.get(to);
      if (!error && state) state.missed = 0;
      if (from.isPaused && (error || to.readyState !== to.OPEN || to.bufferedAmount <= LOW_WATER)) from.resume();
    });
    // 合計太多時每個房間只留 LOW_WATER。收得快的房間照樣傳得動，不讀資料的占不了更多
    if (!from.isPaused && to.bufferedAmount > (buffered > o.bufferBytes ? LOW_WATER : HIGH_WATER)) from.pause();
  }

  wss.on("connection", (ws: WebSocket, req: IncomingMessage) => {
    const header = req.headers["x-relay-client"];
    const key = clientKey((Array.isArray(header) ? header[0] : header) || req.socket.remoteAddress || "");
    const state = { missed: 0, sent: 0, seen: 0 };
    health.set(ws, state);
    ws.on("pong", (data) => {
      state.missed = 0;
      state.seen = Number(data.toString()) || 0;
    });
    ws.on("error", () => {});
    const helloTimer = setTimeout(() => {
      if (!seats.has(ws)) refuse(ws, "bad-message");
    }, o.helloMs);

    ws.on("message", (data: RawData, isBinary: boolean) => {
      const seated = seats.get(ws);
      if (!seated) {
        if (isBinary) return refuse(ws, "bad-message");
        clearTimeout(helloTimer);
        return hello(ws, data.toString(), key);
      }
      const mine = seated.room.sides[seated.index]!;
      if (!isBinary && peerOf(seated) && mine.ice === "ask" && isAskIce(data.toString())) {
        state.missed = 0;
        void credentials(seated.room).then((ice) => control(mine.ws, { t: "ice", asked: true, ...ice }));
        return;
      }
      // 其他時候配對之後只收二進位
      if (!isBinary || !peerOf(seated)) {
        seats.delete(ws);
        seated.room.sides[seated.index]!.ws = null;
        refuse(ws, "bad-message");
        return closeRoom(seated.room, { t: "gone" });
      }
      state.missed = 0;
      forward(ws, seated, data as Buffer);
    });

    ws.on("close", (code: number) => {
      clearTimeout(helloTimer);
      const seated = seats.get(ws);
      if (!seated) return;
      seats.delete(ws);
      const { room, index } = seated;
      const side = room.sides[index]!;
      if (side.ws !== ws) return;
      side.ws = null;
      // 1000 是讀者按了結束或傳完，房間跟著關閉。其他的先當成暫時離開
      if (code === 1000) return closeRoom(room, { t: "gone" });
      control(peerOf(seated)?.ws ?? null, { t: "away" });
      // 兩端都不在的房間留著等人接回來，但不占名額：直接關掉分頁的很多，多人共用一個 IP 時會不夠用。
      // 開房的頻率另有上限，這種房間累積不了多少。onion 共用一個鍵、開房的上限寬，照樣算
      if (room.key !== "onion" && !room.sides.some((x) => x?.ws)) hold(room, false);
      side.away = setTimeout(() => closeRoom(room, { t: "gone" }), o.graceMs);
    });
  });

  const ping = setInterval(() => {
    for (const ws of wss.clients) {
      const state = health.get(ws)!;
      // 暫停讀取時收不到它回的 pong，不算。它自己也有資料送不出去時照樣算
      if (ws.isPaused && ws.bufferedAmount === 0) continue;
      if (state.missed >= (state.sent > state.seen ? MISSES_BUSY : MISSES)) {
        ws.terminate();
        continue;
      }
      state.missed++;
      ws.ping(String(state.sent));
    }
    const now = Date.now();
    for (const [key, entry] of opens) if (entry.reset <= now) opens.delete(key);
    for (const room of [...rooms.values()]) if (room.sides[1] && now - room.last > o.idleMs) closeRoom(room, { t: "gone" });
  }, o.pingMs);

  await new Promise<void>((resolve) => server.listen(o.port, o.host, resolve));
  const { port } = server.address() as AddressInfo;

  return {
    url: `ws://${o.host}:${port}/`,
    server,
    rooms: () => rooms.size,
    buffered: () => buffered,
    async close() {
      clearInterval(ping);
      for (const room of [...rooms.values()]) closeRoom(room, null);
      for (const ws of wss.clients) ws.terminate();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
