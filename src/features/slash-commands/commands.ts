import type { App, Editor, TFile } from "obsidian";
import { slashMatchTier } from "./search";
import { templateSlashEntries } from "./templates";

export type SlashColor = "gray" | "red" | "orange" | "yellow" | "green" | "cyan" | "blue" | "purple" | "pink";
export type MomentLike = () => { add(n: number, unit: "day"): { format(f: string): string } };

type SlashCommandFactory = {
  translate: (key: string) => string;
  defaultDateFormat: string;
  defaultTimeFormat: string;
  calloutTypes: readonly { type: string; label: string; icon: string }[];
  colors: readonly SlashColor[];
  colorLabelKeys: Readonly<Record<SlashColor, string>>;
  strongTier: number;
  buildToggleTemplate: () => string;
  buildColumnsTemplate: (columns: number) => string;
  buildTableTemplate: (rows?: number, columns?: number) => string;
  tocEntry: Pick<SlashCommand, "id" | "name" | "icon" | "keywords"> & Partial<Omit<SlashCommand, "id" | "name" | "icon" | "keywords">>;
  formatDate: (format: string, dayOffset?: number) => string;
};

export interface SlashCommandCatalog {
  commands: SlashCommand[];
  calloutCommands: SlashCommand[];
  colorCommands: SlashCommand[];
}

export interface SlashCommand {
  id: string;
  searchId?: string;
  name: string;
  icon: string;
  keywords: string;
  /** One-line description under the name, Notion-style. */
  desc?: string;
  /** Syntax hint shown faintly on the right of the menu row. */
  hint?: string;
  /** Pinyin (full and initials) of the Chinese name, so it can be typed
   *  without switching input methods: "bg" finds 表格. */
  pinyin?: string;
  /** Prefix applied to the current line (mutually exclusive with insert). */
  linePrefix?: string;
  /** Block text inserted at the cursor; "‸" marks the final cursor spot. */
  insert?: string;
  /** Text computed at the moment of insertion (today's date), taking the
   *  place of `insert`. */
  resolve?: (formats: SlashDateFormats) => string;
  /** Block-level insert: moves to its own fresh line when triggered mid-line. */
  block?: boolean;
  /** Won't render directly under a text line (tables, dividers): keep a
   *  blank line above. */
  needsBlank?: boolean;
  /** A paragraph line directly above swallows this block as a lazy
   *  continuation (quotes, Callouts, toggles), so a blank line has to
   *  come first — except under a list marker, where the item's own
   *  indentation already makes the block its child. */
  blankAbove?: boolean;
  /** Quote-style block that would absorb the following line as lazy
   *  continuation: keep a blank line below. */
  sealBelow?: boolean;
  /** The section the unfiltered menu lists it under (built-ins all say). */
  group?: SlashGroup;
  /** Listed only for a query that matches it (and among recents). */
  queryOnly?: boolean;
  /** Never offered in a visual column editor's completion: it acts on the
   *  note itself (a TOC reads the note's headings, a template writes into
   *  the active editor). */
  mainOnly?: boolean;
  /** Entries selectSuggestion runs itself instead of inserting text. */
  kind?: "toc" | "template" | "text-color" | "bg-color";
  /** The palette colour a text-color / bg-color entry gives the block. */
  color?: SlashColor;
  /** A template row's file (null: the core picker), from slash-templates. */
  templateFile?: TFile | null;
  /** A query must match at this tier or above to list the entry. */
  minTier?: number;
}

/** The sections of the unfiltered slash menu, in the order it lists them. */
export type SlashGroup = "basic" | "list" | "container" | "media" | "advanced" | "date";
export const SLASH_GROUP_ORDER: readonly SlashGroup[] = ["basic", "list", "container", "media", "advanced", "date"];
/** The date and time formats the slash date entries write with. */
export interface SlashDateFormats { dateFormat: string; timeFormat: string }
export const DEFAULT_SLASH_FORMATS: SlashDateFormats = { dateFormat: "YYYY-MM-DD", timeFormat: "HH:mm" };


export function formatSlashDateWith(format: string, dayOffset = 0, moment?: MomentLike): string {
  if (typeof moment === "function") {
    return moment().add(dayOffset, "day").format(format);
  }
  const d = new Date(Date.now() + dayOffset * 86_400_000);
  const pad = (n: number) => String(n).padStart(2, "0");
  const tokens: Record<string, string> = {
    YYYY: String(d.getFullYear()),
    MM: pad(d.getMonth() + 1),
    DD: pad(d.getDate()),
    HH: pad(d.getHours()),
    mm: pad(d.getMinutes()),
    ss: pad(d.getSeconds()),
  };
  return format.replace(/YYYY|MM|DD|HH|mm|ss/g, (token) => tokens[token] ?? token);
}


export function createSlashCommandCatalog(deps: SlashCommandFactory): SlashCommandCatalog {
  const translate = deps.translate;
  const dateEntry = (
    formats: SlashDateFormats,
    which: "date" | "time" | "datetime",
    dayOffset = 0
  ): string => {
    const dateFormat = formats.dateFormat || deps.defaultDateFormat;
    const timeFormat = formats.timeFormat || deps.defaultTimeFormat;
    const format = which === "date" ? dateFormat : which === "time" ? timeFormat : `${dateFormat} ${timeFormat}`;
    return deps.formatDate(format, dayOffset) + "‸";
  };

const commands: SlashCommand[] = [
  { id: "text", group: "basic", name: translate("Text"), desc: translate("Plain paragraph"), icon: "type", keywords: "paragraph plain 正文 文本", pinyin: "zhengwen zw wenben wb", linePrefix: "" },
  { id: "h1", group: "basic", name: translate("Heading 1"), desc: translate("Big section heading"), icon: "heading-1", keywords: "h1 title 标题 一级标题", pinyin: "yijibiaoti yjbt biaoti bt1", hint: "#", linePrefix: "# " },
  { id: "h2", group: "basic", name: translate("Heading 2"), desc: translate("Medium section heading"), icon: "heading-2", keywords: "h2 subtitle 标题 二级标题", pinyin: "erjibiaoti ejbt biaoti bt2", hint: "##", linePrefix: "## " },
  { id: "h3", group: "basic", name: translate("Heading 3"), desc: translate("Small section heading"), icon: "heading-3", keywords: "h3 标题 三级标题", pinyin: "sanjibiaoti sjbt biaoti bt3", hint: "###", linePrefix: "### " },
  ...[4, 5, 6].map((level): SlashCommand => ({
    id: `h${level}`, group: "basic", name: translate(`Heading ${level}`), icon: `heading-${level}`,
    keywords: `h${level} heading ${level} 标题`,
    pinyin: ["sijibiaoti sijbt bt4", "wujibiaoti wjbt bt5", "liujibiaoti ljbt bt6"][level - 4]!,
    hint: "#".repeat(level), linePrefix: "#".repeat(level) + " "
  })),
  { id: "bullet", group: "list", name: translate("Bulleted list"), desc: translate("Plain list with bullets"), icon: "list", keywords: "ul unordered 列表 无序列表", pinyin: "wuxuliebiao wxlb", hint: "-", linePrefix: "- " },
  { id: "number", group: "list", name: translate("Numbered list"), desc: translate("List with numbering"), icon: "list-ordered", keywords: "ol ordered 列表 有序列表 编号", pinyin: "youxuliebiao yxlb", hint: "1.", linePrefix: "1. " },
  { id: "todo", group: "list", name: translate("To-do list"), desc: translate("Tasks with checkboxes"), icon: "check-square", keywords: "task checkbox 待办 任务 复选框", pinyin: "daibanliebiao dblb daiban db", hint: "- [ ]", linePrefix: "- [ ] " },
  { id: "quote", group: "basic", name: translate("Quote"), desc: translate("Quoted text with a bar"), icon: "quote", keywords: "blockquote 引用", pinyin: "yinyong yy", hint: ">", linePrefix: "> " },
  { id: "callout", group: "container", name: translate("Callout"), desc: translate("Colored info box"), icon: "megaphone", keywords: "note info admonition 标注", pinyin: "biaozhu bz", hint: "> [!note]", insert: "> [!note] ‸\n> ", block: true, blankAbove: true, sealBelow: true },
  { id: "toggle", group: "container", name: translate("Toggle"), desc: translate("Foldable block behind a triangle"), icon: "chevron-right", keywords: "fold collapse toggle 折叠 折叠块 收起 展开", pinyin: "zhediekuai zdk zhedie zd", hint: "▸", insert: deps.buildToggleTemplate(), block: true, blankAbove: true, sealBelow: true },
  { id: "tabs", group: "container", name: translate("Tabs"), desc: translate("Tabbed content"), icon: "panel-top", keywords: "tabs tab 选项卡 标签页", pinyin: "xuanxiangka xxk", hint: "```multitabs", insert: "```multitabs\ntab: Tab1\n‸\ntab: Tab2\n\n```", block: true, needsBlank: true },
  { id: "cols2", group: "advanced", name: translate("2 columns"), desc: translate("Blocks side by side"), icon: "columns-2", keywords: "two columns cols layout 分栏 两栏 栏 布局 并排", pinyin: "lianglan ll fenlan fl", hint: "[!nf-cols]", insert: deps.buildColumnsTemplate(2), block: true, sealBelow: true },
  { id: "cols3", group: "advanced", name: translate("3 columns"), desc: translate("Blocks side by side"), icon: "columns-3", keywords: "three columns cols layout 分栏 三栏 栏 布局 并排", pinyin: "sanlan sl fenlan fl", hint: "[!nf-cols]", insert: deps.buildColumnsTemplate(3), block: true, sealBelow: true },
  { id: "code", group: "basic", name: translate("Code block"), desc: translate("Fenced code with highlighting"), icon: "code-2", keywords: "fence snippet 代码 代码块", pinyin: "daimakuai dmk daima dm", hint: "```", insert: "```‸\n\n```", block: true },
  { id: "table", group: "media", name: translate("Table"), desc: translate("Pick rows and columns"), icon: "table", keywords: "grid 表格", pinyin: "biaoge bg", hint: "⊞", insert: deps.buildTableTemplate(3, 3), block: true, needsBlank: true },
  { id: "inline-math", group: "advanced", name: translate("Inline equation"), desc: translate("LaTeX inside the text"), icon: "sigma", keywords: "inline equation latex math 行内公式 公式", pinyin: "hangneigongshi hngs", hint: "$ $", insert: "$‸$" },
  { id: "math", group: "advanced", name: translate("Equation block"), desc: translate("LaTeX on its own lines"), icon: "sigma", keywords: "equation latex tex math 公式 数学 方程", pinyin: "gongshikuai gsk gongshi gs", hint: "$$", insert: "$$\n‸\n$$", block: true, needsBlank: true },
  { id: "mermaid", group: "advanced", name: translate("Mermaid"), icon: "git-branch", keywords: "mermaid diagram flowchart chart 流程图 图表", pinyin: "liuchengtu lct tubiao tb", hint: "```mermaid", insert: "```mermaid\nflowchart TD\n  ‸\n```", block: true },
  { id: "divider", group: "basic", name: translate("Divider"), desc: translate("Horizontal rule"), icon: "minus", keywords: "hr rule separator 分割线 分隔线", pinyin: "fengexian fgx", hint: "***", insert: "***", block: true },
  { id: "image", group: "media", name: translate("Image / embed"), desc: translate("Embed an image or file"), icon: "image", keywords: "picture attach embed 图片 附件 嵌入", pinyin: "tupian tp qianru qr", hint: "![[ ]]", insert: "![[‸]]" },
  { id: "html-embed", group: "media", name: translate("HTML Embed"), desc: translate("Embed an interactive webpage"), icon: "globe", keywords: "html embed website web page 网页 网站 嵌入", pinyin: "wangye wy wangzhan wz", hint: "```html-embed", insert: "```html-embed\nhttps://‸\n```", block: true, needsBlank: true },
  { id: "video", group: "media", name: translate("Video"), desc: translate("YouTube link"), icon: "video", keywords: "youtube video movie 视频", pinyin: "shipin sp", hint: "![]( )", insert: "![](‸)" },
  { id: "wikilink", minTier: deps.strongTier, group: "basic", name: translate("Internal link"), desc: translate("Link to another note"), icon: "link-2", keywords: "link internal note wiki 链接 内链 双链", pinyin: "neibulianjie nblj lianjie lj", hint: "[[ ]]", insert: "[[‸]]" },
  { id: "date", group: "date", name: translate("Date"), desc: translate("Today's date"), icon: "calendar", keywords: "today date 日期 今天", pinyin: "riqi rq jintian jt", hint: translate("today"), resolve: (formats) => dateEntry(formats, "date") },
  { id: "time", group: "date", name: translate("Time"), desc: translate("The current time"), icon: "clock", keywords: "time now clock 时间 现在", pinyin: "shijian sj", hint: translate("now"), resolve: (formats) => dateEntry(formats, "time") },
  { id: "datetime", searchId: "now", group: "date", name: translate("Date and time"), desc: translate("Today's date with the time"), icon: "calendar-clock", keywords: "datetime timestamp now 日期 时间 日期时间", pinyin: "riqiheshijian rqhsj riqishijian rqsj", resolve: (formats) => dateEntry(formats, "datetime") },
  { id: "tomorrow", group: "date", name: translate("Tomorrow"), desc: translate("Tomorrow's date"), icon: "calendar-plus", keywords: "tomorrow date 明天 日期", pinyin: "mingtian mt", resolve: (formats) => dateEntry(formats, "date", 1) },
  { id: "yesterday", group: "date", name: translate("Yesterday"), desc: translate("Yesterday's date"), icon: "calendar-minus", keywords: "yesterday date 昨天 日期", pinyin: "zuotian zt", resolve: (formats) => dateEntry(formats, "date", -1) },
  // A table of contents from the note's own headings (src/features/toc.ts).
  { ...deps.tocEntry, kind: "toc", mainOnly: true },
];

/** More words each Callout type answers to, in both languages. */
const CALLOUT_SLASH_ALIASES: Record<string, string> = {
  note: "笔记 biji bj", abstract: "summary tldr 摘要 zhaiyao zy", info: "信息 xinxi xx", todo: "待办 daiban db",
  tip: "hint important 提示 tishi ts", success: "check done 成功 chenggong cg", question: "help faq 问题 wenti wt",
  warning: "caution attention 警告 注意 jinggao jg", failure: "fail missing 失败 shibai sb",
  danger: "error 危险 weixian wx", bug: "漏洞 loudong ld", example: "示例 例子 shili sl", quote: "cite 引用 yinyong yy",
};

/**
 * One entry per Callout type ("/warning", "/提示"), written as that type.
 * Query-only, so the unfiltered menu keeps the one generic Callout; listed
 * after SLASH_COMMANDS, so "/callout" and "/标注" still lead with it (the
 * ids tie at the id-prefix tier and the list order breaks the tie).
 */
const calloutCommands: SlashCommand[] = deps.calloutTypes.map((entry) => ({
  id: `callout-${entry.type}`,
  name: translate("Callout · {type}").replace("{type}", () => translate(entry.label)),
  desc: translate("Colored info box"),
  icon: entry.icon,
  group: "container",
  queryOnly: true,
  keywords: `${entry.type} callout 标注 ${CALLOUT_SLASH_ALIASES[entry.type] ?? ""}`.trim(),
  pinyin: "biaozhu bz",
  hint: `> [!${entry.type}]`,
  insert: `> [!${entry.type}] ‸\n> `,
  block: true,
  blankAbove: true,
  sealBelow: true,
}));

/** Chinese names and pinyin of the palette colours, for the colour
 *  entries' search. */
const ZH_COLOR: Record<SlashColor, string> = {
  gray: "灰色", red: "红色", orange: "橙色", yellow: "黄色", green: "绿色",
  cyan: "青色", blue: "蓝色", purple: "紫色", pink: "粉色",
};
const PY_COLOR: Record<SlashColor, string> = {
  gray: "huise hs", red: "hongse hs", orange: "chengse cs", yellow: "huangse hs", green: "lvse ls",
  cyan: "qingse qs", blue: "lanse ls", purple: "zise zs", pink: "fense fs",
};

/**
 * "/red", "/红色", "/hongse" colour the caret's block's text; "/red
 * background", "/红色背景", "/bg red" its background. Query-only and for
 * the note's own editor. The text entry is named colour first ("Red ·
 * Text color"), so a bare colour name ranks it with — and, listed first,
 * ahead of — "Red background".
 */
const colorCommands: SlashCommand[] = deps.colors.flatMap((c): SlashCommand[] => [
  {
    id: `color-${c}`,
    name: `${translate(deps.colorLabelKeys[c])} · ${translate("Text color")}`,
    icon: "baseline",
    group: "basic",
    queryOnly: true,
    mainOnly: true,
    kind: "text-color",
    color: c,
    keywords: `${c} color text ${ZH_COLOR[c]} ${ZH_COLOR[c][0]} 颜色 文字颜色`,
    pinyin: PY_COLOR[c],
  },
  {
    // Not "bg-…": an id prefix outranks everything, and "/bg" is the
    // pinyin initials of 表格 (Table), which must keep leading it.
    id: `background-${c}`,
    name: translate("{color} background").replace("{color}", () => translate(deps.colorLabelKeys[c])),
    icon: "paint-bucket",
    group: "basic",
    queryOnly: true,
    mainOnly: true,
    kind: "bg-color",
    color: c,
    keywords: `${c} background bg ${c} ${ZH_COLOR[c]}背景 ${ZH_COLOR[c][0]}背景 背景`,
    pinyin: `${PY_COLOR[c].split(" ")[0]}beijing`,
  },
]);

  return { commands, calloutCommands, colorCommands };
}


export type SlashTableSize = { rows: number; cols: number };

/** Split a trailing "4x6" (columns × rows; also "×" and "*") off a slash
 * query; sizes clamp to the table picker's 1..10 range. */
export function parseSlashTableSize(query: string): { query: string; size: SlashTableSize | null } {
  const match = query.match(/(\d{1,2})[x×*](\d{1,2})$/i);
  if (!match) return { query, size: null };
  const clamp = (value: number) => Math.max(1, Math.min(10, value));
  const rest = query.slice(0, -match[0].length);
  return {
    query: rest || "table",
    size: { cols: clamp(Number(match[1])), rows: clamp(Number(match[2])) },
  };
}

/** Keep a newly created quote separate from adjacent quotes. */
export function slashQuoteSeams(
  lineText: string,
  above: string | null,
  below: string | null
): { before: string; after: string } {
  const quoted = (text: string | null) => /^\s*>/.test(text ?? "");
  if (quoted(lineText)) return { before: "", after: "" };
  return { before: quoted(above) ? "\n" : "", after: quoted(below) ? "\n" : "" };
}

/** The one pattern both slash menus open on: "/" at a line start, after
 *  whitespace or ">", or after CJK text (whose prose has no spaces), the
 *  fullwidth "／" too. The query may hold ONE inner space ("/red
 *  background", "/bg red"); it never starts with one, and a second space
 *  ends it. Ranges: CJK punctuation and kana, ideographs, fullwidth forms. */
export const RE_SLASH_TRIGGER =
  /(?:^|[\s>]|[　-ヿ一-鿿＀-￯])[/／]((?:[\w　-ヿ一-鿿＀-￯×*-]+(?: [\w　-ヿ一-鿿＀-￯×*-]*)?)?)$/;

/** Every entry the main slash menu can list: the built-ins, the Callout
 *  types, the colour entries and, given the app, the core Templates rows
 *  (which offer nothing for an editor that is not the active one). */
export function slashEntries(
  host: { app?: App },
  editor: Editor | undefined,
  catalog: SlashCommandCatalog
): SlashCommand[] {
  const entries = [...catalog.commands, ...catalog.calloutCommands, ...catalog.colorCommands];
  if (!host.app) return entries;
  const templates = templateSlashEntries(host.app, editor).map(
    (entry): SlashCommand => ({ ...entry, group: "advanced", kind: "template", mainOnly: true })
  );
  return [...entries, ...templates];
}

/** Order commands by match strength, then by their menu group. */
export function slashMenuLayout(matches: readonly SlashCommand[], query = ""): { commands: SlashCommand[] } {
  const rank = (command: SlashCommand) => {
    const index = SLASH_GROUP_ORDER.indexOf(command.group ?? "advanced");
    return index < 0 ? SLASH_GROUP_ORDER.indexOf("advanced") : index;
  };
  const results = matches.map((command) => ({ command, tier: slashMatchTier(command, query) }));
  results.sort((a, b) => b.tier - a.tier || rank(a.command) - rank(b.command));
  return { commands: results.map(({ command }) => command) };
}

