import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { isPhoto } from "../../core/bytes.ts";
import { CONTENT_FINDINGS } from "../../core/tool.ts";
import type { TrayFile } from "../../core/tray.ts";
import { LOCALES, getLocale, list, t, tDynamic } from "../../i18n/index.ts";
import { navigate, onRouteClick, routeUrl, switchLocale } from "../../router.ts";
import { COMMUNITY_URL, IS_ONION } from "../../site.ts";
import { tray } from "../../state.ts";
import { editorTools, fileTools } from "../../tools/index.ts";
import { COMMIT, COMMIT_URL, VERSION } from "../../version.ts";
import { browserDeclines, optedOut, setOptedOut } from "../analytics.ts";
import { useBatch } from "../BatchActions.tsx";
import { StopButton } from "../StopButton.tsx";
import { callout } from "../callout.ts";
import { DeskIntro } from "../DeskIntro.tsx";
import { fileIcon } from "../file-icon.ts";
import { useObjectUrl } from "../hooks.ts";
import { Icon } from "../Icon.tsx";
import type { IconName } from "../icon-paths.ts";
import { ShellSlots, type SlotName, setShellEnabled } from "../shell-slots.tsx";
import { PAGE_META, TOOL_GROUPS, TOOL_META, USER_PAGES } from "../tool-meta.ts";
import { TrayRemove } from "../TrayRemove.tsx";
import { TAGS, TAG_ORDER } from "../tool-tags.ts";
import { Menu, type MenuItem } from "./Menu.tsx";
import "./shell.css";

// 視窗式外殼（第 0 階段的試做，網址帶 ?shell=app 打開）。照 macOS 的 Finder 與預覽程式：
// 左邊是側邊欄（暫存區與工具），右邊是工具列、分頁、中間的畫面、檢閱器與狀態列。
// 整個視窗不捲動，各區自己捲。只在寬螢幕使用（SHELL_WIDE），窄螢幕照原本的版面

export interface ShellProps {
  route: string;
  files: TrayFile[];
  selected: number | null;
  busy: boolean;
  failed: string[];
  fileOpen: boolean;
  titled: boolean;
  view: ComponentChildren;
  banner: ComponentChildren;
  offlineReady: boolean;
  keep: boolean; // 檢查收到的檔案，不放一次清除的選項（BatchActions 的 keep）
  onPick(): void;
  onOpenTool(id: string): void;
}

interface Tab {
  key: number;
  route: string;
  file: number | null;
}

const PAGES_EXTRA = ["privacy", "licenses"] as const;
const SIDEBAR_WIDTH = 236;
// 動態的長度（shell.css 的分頁、側邊欄與檢閱器同一個數字）。系統設定減少動態效果時直接換，不等動畫
const MOTION_MS = 200;
const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const INSPECTOR_WIDTH = 320;
// 欄寬以設計稿的 px 記錄（根字級 13px 時的寬度），畫面上換成 rem，跟文字一起依根字級放大（shell.css 開頭的說明）。
// 拖曳時把滑鼠移動的距離換回設計稿的 px
const DESIGN_PX = 13;
const toRem = (v: number) => `${v / DESIGN_PX}rem`;
const designScale = () => parseFloat(getComputedStyle(document.documentElement).fontSize) / DESIGN_PX || 1;

function routeTitle(route: string): string {
  if (!route) return t("shell.start");
  if (TOOL_META[route]) return tDynamic(`tool.${route}`);
  if (route in PAGE_META) {
    const meta = PAGE_META[route as keyof typeof PAGE_META];
    return tDynamic(meta.label ?? `${route}.title`);
  }
  if (route === "privacy") return t("app.footer.privacy");
  if (route === "licenses") return t("app.footer.licenses");
  return tDynamic(`meta.${route}.title`);
}

// 圖示色塊，照 macOS 系統設定側邊欄的做法：工具依桌面的分組塗上分類色（交出去之前綠、安全地傳送玫瑰紅、
// 檢查收到的藍），頁面與開始用中性灰。色塊只代表「屬於哪一組」，檔案的狀態另外用列尾的圖示與數字表示，
// 不靠顏色區分（AGENTS.md「Logo、圖示與配色」的外殼一節）
function Tile({ route, size = "sm" }: { route: string; size?: "xs" | "sm" | "lg" }) {
  const cat = TOOL_META[route]?.cat ?? "neutral";
  return (
    <span class={`sh-tile ${size} ${cat}`} aria-hidden="true">
      <Icon name={routeIcon(route)} />
    </span>
  );
}

// 工具列標題下方的副標：工具寫它在哪一組
function routeGroup(route: string): string | null {
  const group = TOOL_GROUPS.find((g) => (g.tools as readonly string[]).includes(route));
  return group ? tDynamic(`desk.group.${group.id}`) : null;
}

function routeIcon(route: string): IconName {
  if (!route) return "home-outline";
  if (TOOL_META[route]) return TOOL_META[route]!.icon;
  if (route in PAGE_META) return PAGE_META[route as keyof typeof PAGE_META].icon;
  return "help-circle-outline";
}

// 把外殼自己建立的節點掛進版位的佔位元素。節點在第一次畫面之前就建立好，工具的內容不必先排在原處再搬走
function useMount(node: HTMLElement) {
  return (el: HTMLElement | null) => {
    if (el && node.parentElement !== el) el.appendChild(node);
  };
}

// 可以拖曳的分隔線，鍵盤用左右方向鍵調整（WAI-ARIA 的 window splitter）。拖曳以外另有不必拖曳的做法
// （WCAG 2.2 的 2.5.7）：點一下在預設寬度與最寬之間切換
function Splitter({ value, min, max, initial, grow, label, onChange }: { value: number; min: number; max: number; initial: number; grow: 1 | -1; label: string; onChange(v: number): void }) {
  const start = useRef<{ x: number; v: number; moved: boolean; scale: number } | null>(null);
  const clamp = (v: number) => Math.round(Math.min(max, Math.max(min, v)));
  return (
    <div
      class="sh-splitter"
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      onPointerDown={(e) => {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        start.current = { x: e.clientX, v: value, moved: false, scale: designScale() };
        document.documentElement.classList.add("sh-resizing");
      }}
      onPointerMove={(e) => {
        const s = start.current;
        if (!s) return;
        if (Math.abs(e.clientX - s.x) > 3) s.moved = true;
        if (s.moved) onChange(clamp(s.v + ((e.clientX - s.x) / s.scale) * grow));
      }}
      onPointerUp={() => {
        if (start.current && !start.current.moved) onChange(value >= max ? initial : max);
        start.current = null;
        document.documentElement.classList.remove("sh-resizing");
      }}
      onPointerCancel={() => {
        start.current = null;
        document.documentElement.classList.remove("sh-resizing");
      }}
      onKeyDown={(e) => {
        const step = e.key === "ArrowRight" ? 16 : e.key === "ArrowLeft" ? -16 : 0;
        if (e.key === "Enter") {
          e.preventDefault();
          return onChange(value >= max ? initial : max);
        }
        if (!step) return;
        e.preventDefault();
        onChange(clamp(value + step * grow));
      }}
    />
  );
}

function FileRow({ file, current, onOpen }: { file: TrayFile; current: boolean; onOpen(id: number, newTab: boolean): void }) {
  const version = file.versions.at(-1)!;
  const image = isPhoto(version.format);
  const url = useObjectUrl(image ? version.blob : undefined);
  const [broken, setBroken] = useState(false);
  const canInspect = fileTools.some((tool) => (version.large ? tool.acceptsLarge?.(version.format) : tool.accepts(version.format)));
  const found = version.findings.filter((f) => !CONTENT_FINDINGS.includes(f.code)).length;
  const status =
    version.format === "age" ? t("tray.encrypted") : !canInspect ? t("tray.unsupported") : found ? t(version.unchecked ? "tray.foundPartial" : "tray.found", { n: found }) : version.unchecked ? t("tray.unchecked") : t("tray.clean");
  return (
    <li class="sh-row">
      <button
        type="button"
        class="sh-row-main"
        aria-current={current ? "true" : undefined}
        title={`${file.name}\n${status}`}
        onClick={(e) => onOpen(file.id, e.metaKey || e.ctrlKey)}
      >
        {url && !broken ? (
          <img class="sh-thumb" src={url} alt="" onError={() => setBroken(true)} />
        ) : (
          <Icon name={fileIcon(version.format, image)} class="sh-row-icon" />
        )}
        <span class="sh-row-label">{file.name}</span>
        <span class="sh-visually-hidden">{status}</span>
        {/* 列尾的狀態：找到的資訊是警示橘的數字，處理過是勾，加密是鎖。形狀與數字本身就有意思，不只靠顏色 */}
        {version.format === "age" ? (
          <Icon name="lock-outline" class="sh-state locked" />
        ) : found ? (
          <span class="sh-count" aria-hidden="true">
            {found}
          </span>
        ) : version.tool ? (
          <Icon name="check-circle-outline" class="sh-state done" />
        ) : null}
      </button>
      <TrayRemove file={file} class="sh-row-remove">
        <Icon name="close" />
      </TrayRemove>
    </li>
  );
}

function SidebarSection({ id, label, children, action }: { id: string; label: string; children: ComponentChildren; action?: ComponentChildren }) {
  const [open, setOpen] = useState(true);
  return (
    <section class="sh-section" aria-labelledby={`sh-sec-${id}`}>
      <div class="sh-section-head">
        <button type="button" id={`sh-sec-${id}`} class="sh-section-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          {label}
          <Icon name="chevron-down" class={open ? "sh-chevron" : "sh-chevron closed"} />
        </button>
        {action}
      </div>
      {/* 收合時內容留著、高度收到 0（shell.css 的 sh-section-body），收起來的部分 inert，鍵盤與讀螢幕軟體都略過 */}
      <div class={open ? "sh-section-body" : "sh-section-body closed"} inert={!open}>
        <div>{children}</div>
      </div>
    </section>
  );
}

// 開始畫面：還沒打開檔案時，中間最上面是開啟檔案的一列，下面是三組工具的圖示，像 Finder 的圖示顯示方式
function Start({ onPick, onOpenTool }: { onPick(): void; onOpenTool(id: string): void }) {
  const used = TAG_ORDER.filter((tag) => Object.values(TOOL_META).some((meta) => meta.tags?.includes(tag)));
  return (
    <div class="sh-start">
      <div class="sh-drop">
        <Icon name="folder-open-outline" />
        <div class="sh-drop-text">
          <p class="sh-drop-title">{t("shell.drop.title")}</p>
          <p class="sh-drop-note">{t("shell.drop.note")}</p>
        </div>
        <button type="button" class="primary" onClick={onPick}>
          {t("shell.open")}
        </button>
      </div>
      {TOOL_GROUPS.map((group) => (
        <section key={group.id} class="sh-grid-group" aria-labelledby={`sh-grid-${group.id}`}>
          <h2 id={`sh-grid-${group.id}`}>{tDynamic(`desk.group.${group.id}`)}</h2>
          <p class="sh-grid-desc">{tDynamic(`desk.group.${group.id}.desc`)}</p>
          <ul class="sh-grid">
            {group.tools.map((id) => (
              <li key={id}>
                <a href={routeUrl(id)} title={tDynamic(`tool.${id}.desc`)} onClick={(e) => onRouteClick(e, () => onOpenTool(id))}>
                  <Tile route={id} size="lg" />
                  <span class="sh-grid-name">
                    {tDynamic(`tool.${id}`)}
                    {TOOL_META[id]!.tags?.map((tag) => (
                      <span key={tag} class="sh-tag" role="img" aria-label={tDynamic(`tag.${tag}.${id}`)} title={tDynamic(`tag.${tag}.${id}`)}>
                        <Icon name={TAGS[tag].icon} />
                      </span>
                    ))}
                  </span>
                  <span class="sh-grid-when">{tDynamic(`desk.when.${id}`)}</span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <dl class="sh-legend" aria-label={t("desk.tags.title")}>
        {used.map((tag) => (
          <div key={tag}>
            <dt>
              <span class="sh-tag" aria-hidden="true">
                <Icon name={TAGS[tag].icon} />
              </span>
              {tDynamic(`tag.${tag}`)}
            </dt>
            <dd>{tDynamic(`tag.${tag}.desc`)}</dd>
          </div>
        ))}
      </dl>
      <div class="sh-about">
        <DeskIntro />
      </div>
    </div>
  );
}

export function Shell(props: ShellProps) {
  const { route, files, selected, busy, failed, fileOpen, titled, view, banner, offlineReady, keep, onPick, onOpenTool } = props;
  const batch = useBatch(files, busy);
  const statusBar = useRef<HTMLElement>(null);
  const [nodes] = useState<Record<Exclude<SlotName, "none">, HTMLElement>>(() => ({
    head: document.createElement("div"),
    inspectorTitle: document.createElement("div"),
    inspector: document.createElement("div"),
  }));
  nodes.head.className = "sh-head";
  nodes.inspector.className = "sh-inspector-body";
  const mountHead = useMount(nodes.head);
  const mountTitle = useMount(nodes.inspectorTitle);
  const mountInspector = useMount(nodes.inspector);

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  // 檢閱器裡有編輯畫面（選項與套用的按鈕）時，關掉檢閱器不把它藏起來，改排在中間的下方。
  // 版位的節點一直是同一個，只換掛載的位置，編輯畫面不會重新掛載、輸入到一半的內容留著
  const [editorInside, setEditorInside] = useState(false);
  useEffect(() => {
    const check = () => setEditorInside(!!nodes.inspector.querySelector(".sh-side, .redact-side, .editor"));
    const observer = new MutationObserver(check);
    observer.observe(nodes.inspector, { childList: true, subtree: true });
    check();
    return () => observer.disconnect();
  }, [nodes]);
  const docked = fileOpen && !inspectorOpen && editorInside;
  const [sidebarWidth, setSidebarWidth] = useState(SIDEBAR_WIDTH);
  const [inspectorWidth, setInspectorWidth] = useState(INSPECTOR_WIDTH);

  useEffect(() => {
    document.documentElement.classList.add("shell-mode");
    return () => document.documentElement.classList.remove("shell-mode");
  }, []);

  // 分頁：每個分頁記住一個網址（工具或頁面）與一個檔案。在檔案分頁裡打開另一個檔案時開新的分頁，
  // 已經有分頁的檔案直接切過去；其他情況（從側邊欄點工具、回到開始）換掉目前分頁的內容，跟 Finder 一樣
  const [tabs, setTabs] = useState<Tab[]>(() => [{ key: 1, route, file: selected }]);
  const [active, setActive] = useState(1);
  const nextKey = useRef(2);
  // 關閉中的分頁還要播完收起來的動畫，先留在 tabs 裡，其他地方找分頁時都略過它們
  const [closing, setClosing] = useState<number[]>([]);
  const live = tabs.filter((tab) => !closing.includes(tab.key));
  useEffect(() => {
    const cur = tabs.find((tab) => tab.key === active);
    if (!cur || (cur.route === route && cur.file === selected)) return;
    if (selected !== null && cur.file !== null && cur.file !== selected) {
      const existing = live.find((tab) => tab.file === selected);
      if (existing) {
        setTabs(tabs.map((tab) => (tab.key === existing.key ? { ...tab, route } : tab)));
        setActive(existing.key);
        return;
      }
      const key = nextKey.current++;
      setTabs([...tabs, { key, route, file: selected }]);
      setActive(key);
      return;
    }
    setTabs(tabs.map((tab) => (tab.key === active ? { ...tab, route, file: selected } : tab)));
  }, [route, selected]);
  // 從暫存區移除的檔案，它的分頁一起關掉
  useEffect(() => {
    const ids = new Set(files.map((f) => f.id));
    if (tabs.some((tab) => tab.file !== null && !ids.has(tab.file) && tab.key !== active))
      setTabs(tabs.filter((tab) => tab.file === null || ids.has(tab.file) || tab.key === active));
  }, [files]);

  const show = (tab: Tab) => {
    setActive(tab.key);
    tray.select(tab.file !== null && files.some((f) => f.id === tab.file) ? tab.file : null);
    navigate(tab.route);
  };
  const newTab = () => {
    const key = nextKey.current++;
    setTabs([...tabs, { key, route: "", file: null }]);
    setActive(key);
    tray.select(null);
    navigate("");
  };
  // 關掉分頁時按鈕跟著消失，只剩一個分頁時整列也收起來，焦點要交給還在的地方，不能掉到 body
  const refocus = useRef(false);
  useEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    const tabButton = document.querySelector<HTMLElement>(".sh-tabs:not(.single) .sh-tab.active:not(.closing) .sh-tab-main");
    (tabButton ?? content.current)?.focus({ preventScroll: true });
  });
  const closeTab = (tab: Tab) => {
    refocus.current = !!document.activeElement?.closest(".sh-tabs");
    if (live.length === 1) {
      tray.select(null);
      navigate("");
      return;
    }
    const index = live.indexOf(tab);
    const rest = live.filter((x) => x !== tab);
    if (tab.key === active) show(rest[Math.min(index, rest.length - 1)]!);
    // 收起來的動畫播完才拿掉。不靠 animationend：減少動態效果時動畫不播，事件也不會來
    const remove = () => {
      setTabs((current) => current.filter((x) => x.key !== tab.key));
      setClosing((current) => current.filter((key) => key !== tab.key));
    };
    if (reducedMotion()) return remove();
    setClosing((current) => [...current, tab.key]);
    setTimeout(remove, MOTION_MS);
  };
  const openFile = (id: number, inNewTab: boolean) => {
    const existing = live.find((tab) => tab.file === id);
    if (existing) return show(existing);
    if (inNewTab) {
      const key = nextKey.current++;
      setTabs([...tabs, { key, route: "", file: id }]);
      setActive(key);
      tray.select(id);
      navigate("");
      return;
    }
    tray.select(id);
    // 從空白開始的工具與頁面會蓋過檔案畫面（App 的 selectFile 同一條規則），回到檔案畫面
    if (route && ![...fileTools, ...editorTools].some((tool) => tool.id === route)) navigate("");
  };

  // 換頁時中間捲回頂端。navigate() 只捲整個視窗，外殼裡捲動的是中間這一欄
  const content = useRef<HTMLElement>(null);
  // 換頁時內容淡入，照 macOS 切換視窗內容的做法。Web Animations 不經過 style 屬性，CSP 不擋
  useEffect(() => {
    if (!content.current) return;
    content.current.scrollTop = 0;
    if (!reducedMotion()) content.current.animate([{ opacity: 0.35 }, { opacity: 1 }], { duration: 160, easing: "ease-out" });
  }, [route, selected]);

  // ⌘O／Ctrl+O 開啟檔案。⌘W、⌘T 這類瀏覽器一定會先攔下，不使用
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "o") {
        e.preventDefault();
        onPick();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onPick]);

  const [analyticsOff, setAnalyticsOff] = useState(optedOut);
  const fileMenu: MenuItem[] = [
    { label: t("shell.open"), shortcut: navigator.platform.includes("Mac") ? "⌘O" : "Ctrl+O", onSelect: onPick },
    { label: t("shell.newTab"), onSelect: newTab },
    "separator",
    // 一次處理整個暫存區，原本在暫存區的下方（BatchActions），進度與結果寫在狀態列
    ...(keep
      ? []
      : [{ label: batch.pending ? t("batch.strip", { n: batch.pending }) : t("batch.nothing"), disabled: batch.working || !batch.pending, onSelect: () => void batch.stripAll() }]),
    { label: batch.zipping ? t("batch.zipping") : t("batch.download"), disabled: batch.working || !files.length, onSelect: () => void batch.downloadAll() },
    "separator",
    {
      label: t("app.clear"),
      danger: true,
      disabled: !files.length,
      onSelect: () => {
        if (confirm(t("shell.clearConfirm"))) tray.clear();
      },
    },
  ];
  const helpMenu: MenuItem[] = [
    ...USER_PAGES.map((id) => ({ label: routeTitle(id), icon: PAGE_META[id].icon, onSelect: () => onOpenTool(id) })),
    "separator",
    ...PAGES_EXTRA.map((id) => ({ label: routeTitle(id), onSelect: () => onOpenTool(id) })),
    { label: t("app.footer.community"), href: COMMUNITY_URL },
    { label: t("app.footer.source"), href: "https://github.com/anoni-net/gears" },
    "separator",
    ...(IS_ONION || browserDeclines()
      ? []
      : [
          {
            label: `${t("shell.analytics")}：${t(analyticsOff ? "app.analytics.resume" : "app.analytics.stop")}`,
            onSelect: () => {
              setOptedOut(!analyticsOff);
              setAnalyticsOff(!analyticsOff);
            },
          },
        ]),
    { label: t("shell.leave"), onSelect: () => setShellEnabled(false) },
  ];

  const atHome = !route && !fileOpen;
  const tabTitle = (tab: Tab) => {
    const file = tab.file !== null ? files.find((f) => f.id === tab.file) : undefined;
    return file ? file.name : routeTitle(tab.route);
  };
  const tabIcon = (tab: Tab): IconName => {
    const file = tab.file !== null ? files.find((f) => f.id === tab.file) : undefined;
    if (!file) return routeIcon(tab.route);
    const v = file.versions.at(-1)!;
    return fileIcon(v.format, isPhoto(v.format));
  };
  const Title = titled ? "p" : "h1";

  return (
    <ShellSlots.Provider value={nodes}>
      <div class={sidebarOpen ? "sh-window" : "sh-window no-sidebar"} style={{ "--sh-sidebar": toRem(sidebarWidth), "--sh-inspector": toRem(inspectorWidth) }}>
        {/* 側邊欄一直留著，收起來時欄寬滑到 0（shell.css），收起來的時候 inert */}
        <>
            <aside class="sh-sidebar" aria-label={t("shell.sidebar")} inert={!sidebarOpen}>
              <div class="sh-brand">
                <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" width="18" height="18" />
                <span>{t("app.title")}</span>
                <span class="sh-badge" lang="en">
                  {t("app.badge")}
                </span>
              </div>
              <div class="sh-sidebar-scroll">
                <SidebarSection
                  id="files"
                  label={t("tray.title")}
                  action={
                    <button type="button" class="sh-icon-button small" aria-label={t("shell.open")} title={t("shell.open")} onClick={onPick}>
                      <Icon name="plus" />
                    </button>
                  }
                >
                  {files.length ? (
                    <ul class="sh-list">
                      {files.map((file) => (
                        <FileRow key={file.id} file={file} current={file.id === selected} onOpen={openFile} />
                      ))}
                    </ul>
                  ) : (
                    <p class="sh-empty">{t("shell.files.empty")}</p>
                  )}
                </SidebarSection>
                {TOOL_GROUPS.map((group) => (
                  <SidebarSection key={group.id} id={group.id} label={tDynamic(`desk.group.${group.id}`)}>
                    <ul class="sh-list">
                      {group.tools.map((id) => (
                        <li key={id} class="sh-row">
                          <a
                            class="sh-row-main"
                            href={routeUrl(id)}
                            title={tDynamic(`tool.${id}.desc`)}
                            aria-current={route === id && !fileOpen ? "page" : undefined}
                            onClick={(e) => onRouteClick(e, () => onOpenTool(id))}
                          >
                            <Tile route={id} />
                            <span class="sh-row-label">{tDynamic(`tool.${id}`)}</span>
                            {TOOL_META[id]!.tags?.includes("model") ? (
                              <span class="sh-tag" role="img" aria-label={tDynamic(`tag.model.${id}`)} title={tDynamic(`tag.model.${id}`)}>
                                <Icon name={TAGS.model.icon} />
                              </span>
                            ) : null}
                          </a>
                        </li>
                      ))}
                    </ul>
                  </SidebarSection>
                ))}
              </div>
            </aside>
            {sidebarOpen ? <Splitter value={sidebarWidth} min={180} max={360} initial={SIDEBAR_WIDTH} grow={1} label={t("shell.sidebar")} onChange={setSidebarWidth} /> : <div />}
        </>

        <div class="sh-main">
          <header class="sh-toolbar">
            <div class="sh-toolbar-group">
              <button
                type="button"
                class="sh-icon-button"
                aria-label={t("shell.toggleSidebar")}
                title={t("shell.toggleSidebar")}
                aria-pressed={sidebarOpen}
                onClick={() => setSidebarOpen(!sidebarOpen)}
              >
                <Icon name="dock-left" />
              </button>
              <button type="button" class="sh-icon-button" aria-label={t("shell.back")} title={t("shell.back")} onClick={() => history.back()}>
                <Icon name="chevron-left" />
              </button>
              <button type="button" class="sh-icon-button" aria-label={t("shell.forward")} title={t("shell.forward")} onClick={() => history.forward()}>
                <Icon name="chevron-right" />
              </button>
            </div>
            {fileOpen ? (
              <div class="sh-head-mount" ref={mountHead} />
            ) : (
              <div class="sh-title">
                <Tile route={route} />
                <div class="sh-title-stack">
                  <Title class="sh-title-text">{routeTitle(route)}</Title>
                  {routeGroup(route) ? <p class="sh-subtitle">{routeGroup(route)}</p> : null}
                </div>
              </div>
            )}
            <div class="sh-toolbar-group end">
              <button type="button" class="sh-icon-button" aria-label={t("shell.open")} title={t("shell.open")} onClick={onPick}>
                <Icon name="folder-open-outline" />
              </button>
              <Menu label={t("shell.menu.file")} items={fileMenu} />
              <Menu label={t("shell.menu.help")} icon="help-circle-outline" items={helpMenu} />
              {fileOpen ? (
                <button
                  type="button"
                  class="sh-icon-button"
                  aria-label={t("shell.toggleInspector")}
                  title={t("shell.toggleInspector")}
                  aria-pressed={inspectorOpen}
                  onClick={() => setInspectorOpen(!inspectorOpen)}
                >
                  <Icon name="dock-right" />
                </button>
              ) : null}
            </div>
          </header>

          {/* 只有一個分頁時跟 Finder 一樣不顯示分頁列（高度收到 0、inert），開第二個分頁時滑出來 */}
          <nav class={live.length > 1 ? "sh-tabs" : "sh-tabs single"} aria-label={t("shell.tabs")} inert={live.length <= 1}>
            <ul>
              {tabs.map((tab) => (
                <li key={tab.key} class={`sh-tab${tab.key === active ? " active" : ""}${closing.includes(tab.key) ? " closing" : ""}`}>
                  <button type="button" class="sh-tab-main" aria-current={tab.key === active ? "page" : undefined} onClick={() => show(tab)}>
                    {tab.file !== null && files.some((f) => f.id === tab.file) ? <Icon name={tabIcon(tab)} /> : <Tile route={tab.route} size="xs" />}
                    <span>{tabTitle(tab)}</span>
                  </button>
                  <button type="button" class="sh-tab-close" aria-label={t("shell.closeTab", { name: tabTitle(tab) })} onClick={() => closeTab(tab)}>
                    <Icon name="close" />
                  </button>
                </li>
              ))}
            </ul>
            <button type="button" class="sh-icon-button small" aria-label={t("shell.newTab")} title={t("shell.newTab")} onClick={newTab}>
              <Icon name="plus" />
            </button>
          </nav>

          <div class="sh-banner">
            {banner}
            {/* 一次處理的檔名可能很長，狀態列放不下，寫在這裡 */}
            {batch.result?.failed.length ? (
              <p class={`sh-notice ${callout("danger")}`} role="alert">
                {t("batch.failed", { names: list(batch.result.failed) })}
              </p>
            ) : null}
            {batch.skipped.length ? (
              <p class={`sh-notice ${callout("warn")}`} role="status">
                {t("batch.skipped", { names: list(batch.skipped) })}
              </p>
            ) : null}
          </div>

          <div class="sh-content-row">
            <main ref={content} id="sh-content" tabIndex={-1} class={fileOpen ? "sh-content is-file" : atHome ? "sh-content is-start" : "sh-content"}>
              {atHome ? <Start onPick={onPick} onOpenTool={onOpenTool} /> : <div class="sh-content-inner">{view}</div>}
            </main>
            {/* 檢閱器在檔案畫面一直留著，關掉時寬度滑到 0、inert。裡面有編輯畫面時，版位的節點改掛到下方（docked） */}
            {fileOpen ? (
              <>
                {inspectorOpen ? (
                  <Splitter value={inspectorWidth} min={260} max={480} initial={INSPECTOR_WIDTH} grow={-1} label={t("shell.inspector")} onChange={setInspectorWidth} />
                ) : null}
                <aside class={inspectorOpen ? "sh-inspector" : "sh-inspector closed"} aria-label={t("shell.inspector")} inert={!inspectorOpen}>
                  <div class="sh-inspector-head">
                    <span class="sh-inspector-label">{t("shell.inspector")}</span>
                    <div class="sh-inspector-title" ref={docked ? undefined : mountTitle} />
                  </div>
                  <div class="sh-inspector-mount" ref={docked ? undefined : mountInspector} />
                </aside>
              </>
            ) : null}
          </div>
          {docked ? (
            <section class="sh-dock" aria-label={t("shell.inspector")}>
              <div class="sh-inspector-head">
                <div class="sh-inspector-title" ref={mountTitle} />
              </div>
              <div class="sh-inspector-mount" ref={mountInspector} />
            </section>
          ) : null}

          {/* 一次清除全部按「停止」之後，按鈕消失，焦點移到狀態列，不掉到 body */}
          <footer class="sh-status" ref={statusBar} tabIndex={-1}>
            <span>{files.length ? t("shell.status.files", { n: files.length }) : t("shell.status.empty")}</span>
            {/* 一次清除全部進行中時只寫批次的進度，不另外寫「處理中…」 */}
            {busy && !batch.progress ? <span role="status">{t("common.working")}</span> : null}
            {batch.progress ? <span role="status">{t("batch.progress", { done: batch.progress.done, total: batch.progress.total })}</span> : null}
            <StopButton active={batch.progress !== null} focus={statusBar} batch class="sh-status-stop" />
            {batch.result ? <span role="status">{t(batch.result.stopped ? "batch.stopped" : "batch.done", { n: batch.result.done })}</span> : null}
            {failed.length ? (
              <span class="sh-status-error" role="alert">
                {t("shell.status.failed", { n: failed.length })}
              </span>
            ) : null}
            <span class="sh-spacer" />
            {offlineReady ? <span>{t("shell.status.offline")}</span> : null}
            <span data-testid="version">
              {t("app.version", { version: VERSION })}{" "}
              <a href={COMMIT_URL}>
                <code>{COMMIT}</code>
              </a>
            </span>
            <span class="sh-langs" role="group" aria-label={t("app.language")}>
              <Icon name="translate" />
              {LOCALES.map((l) => (
                <button key={l.id} type="button" lang={l.lang} aria-current={l.id === getLocale() ? "true" : undefined} onClick={() => switchLocale(l.id)}>
                  {l.label}
                </button>
              ))}
            </span>
          </footer>
        </div>
      </div>
    </ShellSlots.Provider>
  );
}
