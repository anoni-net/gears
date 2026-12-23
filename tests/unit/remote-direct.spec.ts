import { expect, test } from "@playwright/test";
import { startRelay } from "../../server/relay.ts";
import { coturnIce, filterIce } from "../../server/turn.ts";
import { MAX_CANDIDATES, MAX_SIGNALS, Signals, connectDirect, parseSignal } from "../../src/tools/remote/direct.ts";
import { NO_ICE, parseServerControl } from "../../src/tools/remote/relay.ts";
import { RelayLink } from "../../src/tools/remote/relay-client.ts";
import { wire } from "../helpers/channel-pair.ts";

test("Cloudflare 回傳的伺服器只留 TURN，拿掉 STUN 與 port 53", () => {
  const servers = filterIce([
    { urls: ["stun:stun.cloudflare.com:3478", "stun:stun.cloudflare.com:53"] },
    {
      urls: ["turn:turn.cloudflare.com:3478?transport=udp", "turn:turn.cloudflare.com:53?transport=udp", "turns:turn.cloudflare.com:443?transport=tcp", "turn:turn.cloudflare.com:53"],
      username: "u",
      credential: "c",
    },
    { urls: "turn:no-credential.example:3478" },
  ]);
  expect(servers).toEqual([{ urls: ["turn:turn.cloudflare.com:3478?transport=udp", "turns:turn.cloudflare.com:443?transport=tcp"], username: "u", credential: "c" }]);
  expect(filterIce(undefined)).toEqual([]);
});

test("coturn 的帳密：到期時間加上隨機字串，用共用密鑰算 HMAC-SHA1", async () => {
  const ice = await coturnIce("s3cret", ["turn:turn.example:3478?transport=udp", "stun:turn.example:3478", "turns:turn.example:443?transport=tcp"], 3600, () => 1_700_000_000_000, () => "gears")();
  expect(ice.policy).toBe("relay");
  expect(ice.servers).toHaveLength(1);
  const [server] = ice.servers;
  expect(server!.urls).toEqual(["turn:turn.example:3478?transport=udp", "turns:turn.example:443?transport=tcp"]);
  expect(server!.username).toBe("1700003600:gears");
  // coturn 的 TURN REST API：base64(HMAC-SHA1(密鑰, username))，用 openssl 算出的對照值
  expect(server!.credential).toBe("PMix7hcNbZsDwehFMrYLo39QAIs=");
  expect(await coturnIce("s3cret", ["stun:only.example"], 60)()).toEqual(NO_ICE);
  // 每一組的 username 都不同，coturn 的 user-quota 才不會算在一起
  const make = coturnIce("s3cret", ["turn:turn.example:3478"], 60);
  const names = await Promise.all(Array.from({ length: 5 }, async () => (await make()).servers[0]!.username));
  expect(new Set(names).size).toBe(5);
});

test("ice 控制訊息：只收 turn: 與 turns:，policy 要認得", () => {
  const ok = { t: "ice", policy: "relay", servers: [{ urls: ["turns:turn.example:443?transport=tcp"], username: "u", credential: "c" }] };
  expect(parseServerControl(JSON.stringify(ok))).toEqual(ok);
  expect(parseServerControl(JSON.stringify({ t: "ice", policy: "off", servers: [] }))).toEqual({ t: "ice", policy: "off", servers: [] });
  for (const bad of [
    { ...ok, policy: "any" },
    { ...ok, servers: [{ urls: ["stun:stun.example:3478"] }] },
    { ...ok, servers: [{ urls: ["https://evil.example/"] }] },
    { ...ok, servers: "x" },
  ])
    expect(() => parseServerControl(JSON.stringify(bad)), JSON.stringify(bad)).toThrow("bad-message");
});

test("信令：合格的讀出來，不合格的丟掉", () => {
  expect(parseSignal('{"t":"offer","sdp":"v=0"}')).toEqual({ t: "offer", sdp: "v=0" });
  expect(parseSignal('{"t":"via","rtc":true}')).toEqual({ t: "via", rtc: true, retry: false });
  expect(parseSignal('{"t":"cand","c":null}')).toEqual({ t: "cand", c: null });
  expect(parseSignal('{"t":"cand","c":{"candidate":"candidate:1 1 udp 1 192.0.2.1 9 typ relay","sdpMid":"0","sdpMLineIndex":0}}')).toEqual({
    t: "cand",
    c: { candidate: "candidate:1 1 udp 1 192.0.2.1 9 typ relay", sdpMid: "0", sdpMLineIndex: 0 },
  });
  for (const bad of ["x", '{"t":"via"}', '{"t":"offer"}', '{"t":"hello"}', '{"t":"cand","c":{}}']) expect(parseSignal(bad), bad).toBeNull();
});

test("信令依序交給等著的人，候選另外交出去，逾時是 null", async () => {
  const [a, b] = wire();
  const theirs = new Signals(b);
  const cands: unknown[] = [];
  new Signals(a).send({ t: "cand", c: null });
  a.send(JSON.stringify({ t: "via", rtc: false }));
  a.send(JSON.stringify({ t: "offer", sdp: "v=0" }));
  a.send("不是信令");
  expect(await theirs.next((s) => s.t === "offer", 1000)).toEqual({ t: "offer", sdp: "v=0" });
  expect(await theirs.next((s) => s.t === "via", 1000)).toEqual({ t: "via", rtc: false, retry: false });
  theirs.onCandidate((c) => cands.push(c));
  expect(cands).toEqual([null]);
  expect(await theirs.next((s) => s.t === "answer", 50)).toBeNull();
});

test("沒有人取走的信令與候選有上限，多的丟掉，連線照樣可以用", async () => {
  const [a, b] = wire();
  const theirs = new Signals(b);
  for (let i = 0; i < MAX_SIGNALS * 3; i++) a.send(JSON.stringify({ t: "no" }));
  const cand = { candidate: "candidate:1 1 udp 1 192.0.2.1 9 typ relay", sdpMid: "0", sdpMLineIndex: 0 };
  for (let i = 0; i < MAX_CANDIDATES * 3; i++) a.send(JSON.stringify({ t: "cand", c: cand }));
  await new Promise((r) => setTimeout(r, 20));
  let got = 0;
  theirs.onCandidate(() => got++);
  expect(got).toBe(MAX_CANDIDATES);
  let queued = 0;
  while (await theirs.next((s) => s.t === "no", 10)) queued++;
  expect(queued).toBe(MAX_SIGNALS);
  a.send(JSON.stringify({ t: "via", rtc: false }));
  expect((await theirs.next((s) => s.t === "via", 1000))?.t).toBe("via");
});

test("沒有 WebRTC 或伺服器沒有發 TURN 時不試，兩端都回傳 null", async () => {
  const [a, b] = wire();
  const [x, y] = await Promise.all([connectDirect(new Signals(a), NO_ICE, "opener", 500), connectDirect(new Signals(b), NO_ICE, "joiner", 500)]);
  expect(x).toBeNull();
  expect(y).toBeNull();
});

test("舊版的頁面沒有聲明認得 ice，伺服器不發，第一則就是轉送的內容", async () => {
  const relay = await startRelay({ port: 0, pingMs: 60_000, ice: async () => ({ policy: "relay", servers: [] }) });
  try {
    const open = (hello: object) => {
      const ws = new WebSocket(relay.url);
      ws.binaryType = "arraybuffer";
      const got: unknown[] = [];
      ws.addEventListener("message", (e) => got.push(e.data));
      ws.addEventListener("open", () => ws.send(JSON.stringify(hello)));
      return { ws, got };
    };
    const a = open({ t: "open", v: 1 });
    await expect.poll(() => a.got.length).toBe(1);
    const room = JSON.parse(a.got[0] as string).room;
    const b = open({ t: "join", v: 1, room });
    await expect.poll(() => b.got.length).toBe(1);
    await new Promise((r) => setTimeout(r, 100));
    a.ws.send(Uint8Array.from([7]));
    await expect.poll(() => b.got.length).toBe(2);
    expect(typeof b.got[1]).not.toBe("string");
    expect(a.got.map((m) => (typeof m === "string" ? JSON.parse(m).t : "bin"))).toEqual(["room", "paired"]);
    a.ws.close(1000);
  } finally {
    await relay.close();
  }
});

const servers = [{ urls: ["turns:turn.example:443?transport=tcp"], username: "u", credential: "c" }];

// 每次給一組不同的帳密，數得出申請了幾次
function turnOf() {
  let asked = 0;
  return { count: () => asked, ice: async () => ({ policy: "relay" as const, servers: [{ ...servers[0]!, username: `u${++asked}` }] }) };
}

test("配對時只說有沒有 TURN，要的時候才給帳密，每次都是新的一組", async () => {
  const turn = turnOf();
  const relay = await startRelay({ port: 0, pingMs: 60_000, turn: "relay", ice: turn.ice });
  try {
    const a = await RelayLink.open(relay.url);
    const b = await RelayLink.join(relay.url, a.room);
    expect(await a.ice).toEqual({ policy: "relay", servers: [] });
    expect(await b.ice).toEqual({ policy: "relay", servers: [] });
    expect(turn.count()).toBe(0);
    expect((await a.askIce()).servers[0]!.username).toBe("u1");
    expect((await b.askIce()).servers[0]!.username).toBe("u2");
    // 同時要好幾次只問一次，給的是同一組
    const [x, y] = await Promise.all([a.askIce(), a.askIce()]);
    expect(x).toEqual(y);
    expect(turn.count()).toBe(3);
    // 要帳密的文字不會轉給對方
    a.send("hi");
    expect(await b.next()).toBe("hi");
    // 接回來之後照樣要得到
    (a as unknown as { ws: WebSocket }).ws.close(4000);
    await expect.poll(() => (a as unknown as { ws: WebSocket | null }).ws).toBeNull();
    expect(await a.askIce()).toEqual(NO_ICE);
    await a.resume();
    expect((await a.askIce()).policy).toBe("relay");
    a.close();
    expect(await a.askIce()).toEqual(NO_ICE);
  } finally {
    await relay.close();
  }
});

test("一個房間能要的次數有上限，沒有設定 TURN 時是 off", async () => {
  const turn = turnOf();
  const relay = await startRelay({ port: 0, pingMs: 60_000, turn: "relay", ice: turn.ice, asksPerRoom: 2 });
  try {
    const a = await RelayLink.open(relay.url);
    const b = await RelayLink.join(relay.url, a.room);
    await a.paired;
    expect((await a.askIce()).policy).toBe("relay");
    expect((await b.askIce()).policy).toBe("relay");
    expect(await a.askIce()).toEqual(NO_ICE);
    expect(turn.count()).toBe(2);
    // 要不到帳密不影響轉送
    a.send("hi");
    expect(await b.next()).toBe("hi");
    a.close();
  } finally {
    await relay.close();
  }
  const plain = await startRelay({ port: 0, pingMs: 60_000 });
  try {
    const a = await RelayLink.open(plain.url);
    await RelayLink.join(plain.url, a.room);
    expect(await a.ice).toEqual(NO_ICE);
    expect(await a.askIce()).toEqual(NO_ICE);
    a.close();
  } finally {
    await plain.close();
  }
});

test("不會自己要帳密的舊頁面，配對時直接發給它，送其他文字照樣斷線", async () => {
  const turn = turnOf();
  const relay = await startRelay({ port: 0, pingMs: 60_000, turn: "relay", ice: turn.ice });
  try {
    const ws = new WebSocket(relay.url);
    const got: { t: string; room?: string; servers?: unknown[] }[] = [];
    ws.addEventListener("message", (e) => got.push(JSON.parse(e.data as string)));
    ws.addEventListener("open", () => ws.send(JSON.stringify({ t: "open", v: 1, ice: true })));
    await expect.poll(() => got.length).toBe(1);
    const b = await RelayLink.join(relay.url, got[0]!.room!);
    await expect.poll(() => got.map((m) => m.t)).toEqual(["room", "paired", "ice"]);
    expect(got[2]!.servers).toHaveLength(1);
    expect(turn.count()).toBe(1);
    ws.send(JSON.stringify({ t: "ice" }));
    await expect(b.next()).rejects.toThrow("gone");
  } finally {
    await relay.close();
  }
});
