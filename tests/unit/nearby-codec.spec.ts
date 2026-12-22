import { expect, test } from "@playwright/test";
import { CodecError, MAX_CANDIDATES, buildSdp, isLan, lanOnly, decode, encode, fromText, offerTag, parseSdp, toText, usable } from "../../src/tools/nearby/codec.ts";
import { SDP } from "../helpers/sdp.ts";

for (const [browser, sdp] of Object.entries(SDP)) {
  test(`${browser}：發起與回應的描述縮成封包，解回來完全一樣`, () => {
    for (const [kind, text] of Object.entries(sdp)) {
      const parsed = parseSdp(text, kind === "answer");
      const d = kind === "answer" ? { ...parsed, tag: offerTag("abcd") } : parsed;
      const bytes = encode(d);
      expect(bytes.length, `${kind} ${bytes.length} B`).toBeLessThan(110);
      expect(decode(bytes)).toEqual(d);
      expect(decode(fromText(toText(bytes)))).toEqual(d);
      // Firefox 另外交出 TCP 的候選，只留 UDP
      expect(d.candidates).toHaveLength(1);
      expect(d.candidates[0]!.address).toMatch(/\.local$/);
    }
  });

  test(`${browser}：組回的 SDP 帶著原本的帳密、指紋與候選`, () => {
    const d = parseSdp(sdp.offer, false);
    const rebuilt = buildSdp(d, "123");
    expect(parseSdp(rebuilt, false)).toEqual(d);
    expect(rebuilt).toContain("m=application 9 UDP/DTLS/SCTP webrtc-datachannel");
    expect(rebuilt).toContain(`a=ice-ufrag:${d.ufrag}`);
  });
}

test("候選只交出區網連得到的位址", () => {
  for (const ok of ["3f368813-82f5-4604-97ba-3dee44e5a6b1.local", "192.168.1.20", "10.0.0.5", "fd00:1234::1", "2001:db8::5"]) expect(usable(ok), ok).toBe(true);
  // loopback、link-local、CGNAT 與 Tailscale
  for (const no of ["127.0.0.1", "169.254.3.4", "100.64.0.1", "100.127.255.254", "::1", "fe80::1", "fd7a:115c:a1e0::5", "::ffff:127.0.0.1", "::ffff:c0a8:114", "224.0.0.251", "255.255.255.255", "ff02::fb", "not-an-ip"]) expect(usable(no), no).toBe(false);
  expect(usable("100.128.0.1")).toBe(true);
});

test("區網位址的候選：IPv4 與 IPv6 都編得進去", () => {
  const sdp = SDP.chromium.offer.replace(
    /a=candidate:.*\n/,
    "a=candidate:1 1 udp 2122260223 192.168.1.20 50000 typ host generation 0\na=candidate:2 1 udp 2122260223 100.101.102.103 50001 typ host\na=candidate:3 1 udp 2122194687 fd00:1234::1 50002 typ host\na=candidate:4 1 udp 2122194687 fd7a:115c:a1e0::9 50003 typ host\n",
  );
  const d = parseSdp(sdp, false);
  expect(d.candidates.map((c) => c.address)).toEqual(["192.168.1.20", "fd00:1234::1"]);
  const back = decode(encode(d));
  expect(back.candidates[0]).toEqual({ address: "192.168.1.20", port: 50000 });
  // IPv6 解回來是沒有省略的寫法，瀏覽器一樣接受
  expect(back.candidates[1]).toEqual({ address: "fd00:1234:0:0:0:0:0:1", port: 50002 });
});

test("認得出不是工作台的連線描述", () => {
  expect(() => fromText("https://example.com/menu")).toThrow(CodecError);
  expect(() => decode(fromText(toText(Uint8Array.of(1, 2, 3, 4, 5))))).toThrow(CodecError);
  expect(() => decode(Uint8Array.of(0x47, 0x52, 9, 0))).toThrow(/版本/);
  const bytes = encode(parseSdp(SDP.chromium.offer, false));
  expect(() => decode(bytes.subarray(0, bytes.length - 1))).toThrow(CodecError);
});

test("收到的描述內容不合規格時整份不收", () => {
  const good = parseSdp(SDP.chromium.offer, false);
  const read = (change: Partial<typeof good>) => () => decode(encode({ ...good, ...change }));
  expect(read({})).not.toThrow();
  // 帳密只能是 ICE 規格允許的字元與長度，換行與空白不能混進組回的 SDP
  for (const bad of ["abcd\r\na=x", "ab cd", "abc", "abcd-", ""]) expect(read({ ufrag: bad }), JSON.stringify(bad)).toThrow(/帳密/);
  for (const bad of [`${"a".repeat(24)}\r\na=x`, "a".repeat(21), `${"a".repeat(24)}\0`]) expect(read({ pwd: bad }), JSON.stringify(bad)).toThrow(/帳密/);
  // 候選的數量、位址與 port
  const at = (address: string, port = 50000) => ({ address, port });
  expect(read({ candidates: Array.from({ length: MAX_CANDIDATES }, (_, i) => at(`192.168.1.${i + 1}`)) })).not.toThrow();
  expect(read({ candidates: Array.from({ length: MAX_CANDIDATES + 1 }, (_, i) => at(`192.168.1.${i + 1}`)) })).toThrow(/數量/);
  expect(read({ candidates: [] })).toThrow(/數量/);
  for (const bad of [at("127.0.0.1"), at("::1"), at("169.254.169.254"), at("224.0.0.251", 5353), at("192.168.1.1", 53), at("192.168.1.1", 0)]) {
    expect(read({ candidates: [at("192.168.1.20"), bad] }), JSON.stringify(bad)).toThrow(/位址/);
  }
});

test("從連結打開時只留區網的位址", () => {
  const mdns = "3f368813-82f5-4604-97ba-3dee44e5a6b1.local";
  const lan = [mdns, "10.0.0.5", "172.16.0.1", "172.31.255.1", "192.168.1.20", "fd00:1234:0:0:0:0:0:1", "fc00:0:0:0:0:0:0:1"];
  const open = ["8.8.8.8", "172.15.0.1", "172.32.0.1", "192.167.1.1", "2001:db8:0:0:0:0:0:5", "64:ff9b:0:0:0:0:808:808"];
  for (const a of lan) expect(isLan(a), a).toBe(true);
  for (const a of open) expect(isLan(a), a).toBe(false);
  const d = { ...parseSdp(SDP.chromium.offer, false), candidates: ["8.8.8.8", mdns, "2001:db8:0:0:0:0:0:5", "192.168.1.20"].map((address) => ({ address, port: 50000 })) };
  expect(lanOnly(d).candidates.map((c) => c.address)).toEqual([mdns, "192.168.1.20"]);
  // 其他欄位不變，讀者自己掃碼時照原本的描述
  expect(decode(encode(d)).candidates).toHaveLength(4);
});

test("網址的 # 後面也讀得出來", () => {
  const bytes = encode(parseSdp(SDP.webkit.offer, false));
  expect(decode(fromText(`https://anoni.net/gears/nearby/#${toText(bytes)}`))).toEqual(decode(bytes));
});

test("沒有可用的候選、有媒體軌時不編", () => {
  expect(() => parseSdp(SDP.chromium.offer.replace(/a=candidate:.*\n/, ""), false)).toThrow(/候選/);
  expect(() => parseSdp(`${SDP.chromium.offer}m=audio 9 UDP/TLS/RTP/SAVPF 111\n`, false)).toThrow(/媒體/);
});
