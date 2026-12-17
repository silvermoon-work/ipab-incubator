import {
  createContext,
  createElement,
  useContext,
  useMemo,
  type ReactElement,
  type ReactNode,
} from "react";

export type UmlLocale = "en" | "zh-CN";

const EN_MESSAGES = {
  "citation.regionHint": "Shift-drag to cite a diagram region",
  // Brand & Mode
  "brand.title": "UML Studio",
  "mode.viewer": "View",
  "mode.viewerCid": "View · {cid}",
  "mode.editorShort": "r{rev}",
  "mode.editorTitle": "Editor · rev {rev}",
  "mode.unsaved": "Unsaved",

  // Toolbar & Panes
  "pane.showLeft": "Show outline",
  "pane.hideLeft": "Hide outline",
  "pane.showRight": "Show inspector",
  "pane.hideRight": "Hide inspector",
  "nav.views": "Views",
  "nav.navigator": "Navigator",
  "nav.explorer": "Explorer",
  "nav.outline": "Outline",
  "nav.viewsCount": "Views ({count})",
  "nav.statesCount": "States ({count})",
  "nav.transitionsCount": "Transitions ({count})",
  "nav.participantsCount": "Participants ({count})",
  "nav.messagesCount": "Messages ({count})",
  "nav.fragmentsCount": "Fragments ({count})",
  "nav.invariantsCount": "Invariants ({count})",
  "nav.entitiesCount": "Entities ({count})",
  "nav.eventsCount": "Events ({count})",

  // Actions
  "action.autoLayout": "Auto-layout",
  "action.exportSvg": "Export SVG",
  "action.exportMermaid": "Export Mermaid",
  "action.importMermaid": "Import Mermaid",
  "action.save": "Save",
  "action.saving": "Saving…",
  "action.close": "Close",
  "action.dismiss": "Dismiss",
  "action.cancel": "Cancel",
  "action.apply": "Apply",
  "action.delete": "Delete",
  "action.copy": "Copy",
  "action.copied": "Copied",
  "action.import": "Import",
  "action.importing": "Importing…",
  "action.switchLocale": "Switch to 中文",
  "action.localeBadge": "中",

  // Close guard
  "closeGuard.title": "Unsaved changes",
  "closeGuard.message": "Unsaved changes will be lost.",
  "closeGuard.saveAndClose": "Save & close",
  "closeGuard.discard": "Discard",

  // Status & Errors
  "status.exportedSvg": "SVG exported ({width}×{height}, {count})",
  "status.saved": "Saved r{rev} ({cid}…)",
  "status.unchanged": "No changes",
  "status.conflict": "Conflict on {uri}",
  "status.saveFailed": "Save failed",
  "status.closeFailed": "Close failed",
  "status.operatorFailed": "{operator} failed",
  "status.importFailed": "Import failed",

  // Canvas — Empty & State
  "canvas.noViews": "No views",
  "state.notFound": 'State machine "{id}" not found',
  "state.statsShort": "{states}S · {transitions}T",
  "state.statsTitle": "{states} states, {transitions} transitions",
  "state.addState": "State",
  "state.addStateTitle": "Add state",
  "state.alignLeft": "Align left",
  "state.alignTop": "Align top",
  "state.distributeH": "Distribute horizontally",
  "state.crossLinksTitle": "{count} links",

  // Canvas — Sequence
  "seq.ariaLabel": "Sequence: {title}",
  "seq.statsShort": "{participants}P · {messages}M",
  "seq.statsTitle": "{participants} participants, {messages} messages",
  "seq.addMessage": "Message",
  "seq.addMessageTitle": "Add message",
  "seq.moveLeft": "Move left",
  "seq.moveRight": "Move right",
  "seq.moveUp": "Move up",
  "seq.moveDown": "Move down",
  "seq.zoomOut": "Zoom out",
  "seq.zoomIn": "Zoom in",
  "seq.zoomReset": "Reset zoom",

  // Inspector
  "inspector.title": "Inspector",
  "inspector.empty": "Select an element to inspect.",
  "inspector.id": "ID",
  "inspector.details": "Details",
  "inspector.properties": "Properties",
  "inspector.editFormAria": "Edit properties",
  "inspector.name": "Name",
  "inspector.kind": "Kind",
  "inspector.entry": "Entry",
  "inspector.do": "Do",
  "inspector.exit": "Exit",
  "inspector.trigger": "Trigger",
  "inspector.guard": "Guard",
  "inspector.action": "Action",
  "inspector.alias": "Alias",
  "inspector.label": "Label",
  "inspector.transition": "Transition",
  "inspector.stateRef": "State",
  "inspector.text": "Text",
  "inspector.none": "None",
  "inspector.entityMeta": "entity: {id}",
  "inspector.linksCount": "Links ({count})",
  "inspector.noLinks": "No links",
  "inspector.jumpState": "State",
  "inspector.jumpStateTitle": "Open state view",
  "inspector.jumpSequence": "Sequence",
  "inspector.jumpSequenceTitle": "Open sequence view",

  // Mermaid Dialog
  "mermaid.title": "Mermaid",
  "mermaid.tabExport": "Export",
  "mermaid.tabImport": "Import",
  "mermaid.sourceAria": "Mermaid source",
  "mermaid.titleLabel": "Title",
  "mermaid.titlePlaceholder": "Optional",
  "mermaid.sourceLabel": "Source",
} as const;

export type UmlMessageKey = keyof typeof EN_MESSAGES;

const ZH_CN_MESSAGES: Record<UmlMessageKey, string> = {
  "citation.regionHint": "按住 Shift 拖动以标注图表区域",
  // Brand & Mode
  "brand.title": "UML Studio",
  "mode.viewer": "只读",
  "mode.viewerCid": "只读 · {cid}",
  "mode.editorShort": "r{rev}",
  "mode.editorTitle": "编辑 · 版本 {rev}",
  "mode.unsaved": "未保存",

  // Toolbar & Panes
  "pane.showLeft": "展开大纲",
  "pane.hideLeft": "折叠大纲",
  "pane.showRight": "展开属性",
  "pane.hideRight": "折叠属性",
  "nav.views": "视图",
  "nav.navigator": "导航",
  "nav.explorer": "导航",
  "nav.outline": "大纲",
  "nav.viewsCount": "视图 ({count})",
  "nav.statesCount": "状态 ({count})",
  "nav.transitionsCount": "转换 ({count})",
  "nav.participantsCount": "参与者 ({count})",
  "nav.messagesCount": "消息 ({count})",
  "nav.fragmentsCount": "片段 ({count})",
  "nav.invariantsCount": "不变式 ({count})",
  "nav.entitiesCount": "实体 ({count})",
  "nav.eventsCount": "事件 ({count})",

  // Actions
  "action.autoLayout": "自动排版",
  "action.exportSvg": "导出 SVG",
  "action.exportMermaid": "导出 Mermaid",
  "action.importMermaid": "导入 Mermaid",
  "action.save": "保存",
  "action.saving": "保存中…",
  "action.close": "关闭",
  "action.dismiss": "关闭提示",
  "action.cancel": "取消",
  "action.apply": "应用",
  "action.delete": "删除",
  "action.copy": "复制",
  "action.copied": "已复制",
  "action.import": "导入",
  "action.importing": "导入中…",
  "action.switchLocale": "Switch to English",
  "action.localeBadge": "EN",

  // Close guard
  "closeGuard.title": "未保存的更改",
  "closeGuard.message": "关闭后未保存的更改将丢失。",
  "closeGuard.saveAndClose": "保存并关闭",
  "closeGuard.discard": "放弃更改",

  // Status & Errors
  "status.exportedSvg": "已导出 SVG（{width}×{height}，{count} 项）",
  "status.saved": "已保存 r{rev}（{cid}…）",
  "status.unchanged": "无更改",
  "status.conflict": "保存冲突：{uri}",
  "status.saveFailed": "保存失败",
  "status.closeFailed": "关闭失败",
  "status.operatorFailed": "{operator} 失败",
  "status.importFailed": "导入失败",

  // Canvas — Empty & State
  "canvas.noViews": "暂无视图",
  "state.notFound": "未找到状态机 “{id}”",
  "state.statsShort": "{states} 状态 · {transitions} 转换",
  "state.statsTitle": "{states} 个状态，{transitions} 条转换",
  "state.addState": "状态",
  "state.addStateTitle": "新增状态",
  "state.alignLeft": "左对齐",
  "state.alignTop": "顶对齐",
  "state.distributeH": "水平分布",
  "state.crossLinksTitle": "{count} 处关联",

  // Canvas — Sequence
  "seq.ariaLabel": "时序图：{title}",
  "seq.statsShort": "{participants} 参与者 · {messages} 消息",
  "seq.statsTitle": "{participants} 个参与者，{messages} 条消息",
  "seq.addMessage": "消息",
  "seq.addMessageTitle": "新增消息",
  "seq.moveLeft": "左移",
  "seq.moveRight": "右移",
  "seq.moveUp": "上移",
  "seq.moveDown": "下移",
  "seq.zoomOut": "缩小",
  "seq.zoomIn": "放大",
  "seq.zoomReset": "重置缩放",

  // Inspector
  "inspector.title": "属性",
  "inspector.empty": "选中画布元素以查看属性。",
  "inspector.id": "标识",
  "inspector.details": "语义",
  "inspector.properties": "属性",
  "inspector.editFormAria": "编辑属性",
  "inspector.name": "名称",
  "inspector.kind": "类型",
  "inspector.entry": "进入动作",
  "inspector.do": "持续活动",
  "inspector.exit": "退出动作",
  "inspector.trigger": "触发",
  "inspector.guard": "条件",
  "inspector.action": "动作",
  "inspector.alias": "别名",
  "inspector.label": "标签",
  "inspector.transition": "触发转换",
  "inspector.stateRef": "关联状态",
  "inspector.text": "内容",
  "inspector.none": "无",
  "inspector.entityMeta": "实体：{id}",
  "inspector.linksCount": "关联 ({count})",
  "inspector.noLinks": "无关联",
  "inspector.jumpState": "状态图",
  "inspector.jumpStateTitle": "跳转到状态图",
  "inspector.jumpSequence": "时序图",
  "inspector.jumpSequenceTitle": "跳转到时序图",

  // Mermaid Dialog
  "mermaid.title": "Mermaid",
  "mermaid.tabExport": "导出",
  "mermaid.tabImport": "导入",
  "mermaid.sourceAria": "Mermaid 源码",
  "mermaid.titleLabel": "标题",
  "mermaid.titlePlaceholder": "可选",
  "mermaid.sourceLabel": "源码",
};

const DICTIONARIES: Record<UmlLocale, Record<UmlMessageKey, string>> = {
  en: EN_MESSAGES,
  "zh-CN": ZH_CN_MESSAGES,
};

export type UmlTranslator = (
  key: UmlMessageKey,
  params?: Record<string, string | number>,
) => string;

export function resolveLocale(
  hostLocale?: unknown,
  navLanguage?: string,
): UmlLocale {
  const raw =
    typeof hostLocale === "string" && hostLocale.trim().length > 0
      ? hostLocale
      : (navLanguage ??
        (typeof navigator !== "undefined" ? navigator.language : ""));
  return raw.trim().toLowerCase().startsWith("zh") ? "zh-CN" : "en";
}

export function createTranslator(locale: UmlLocale): UmlTranslator {
  const dict = DICTIONARIES[locale];
  return (key, params) => {
    const template = dict[key];
    if (!params) return template;
    return template.replace(/\{(\w+)\}/g, (match, name: string) =>
      name in params ? String(params[name]) : match,
    );
  };
}

export interface UmlI18nContextValue {
  locale: UmlLocale;
  t: UmlTranslator;
}

const DEFAULT_I18N: UmlI18nContextValue = {
  locale: "en",
  t: createTranslator("en"),
};

const UmlI18nContext = createContext<UmlI18nContextValue>(DEFAULT_I18N);

export interface UmlI18nProviderProps {
  locale: UmlLocale;
  children: ReactNode;
}

export function UmlI18nProvider(props: UmlI18nProviderProps): ReactElement {
  const { locale, children } = props;
  const value = useMemo<UmlI18nContextValue>(
    () => ({ locale, t: createTranslator(locale) }),
    [locale],
  );
  return createElement(UmlI18nContext.Provider, { value }, children);
}

export function useUmlI18n(): UmlI18nContextValue {
  return useContext(UmlI18nContext);
}
