import { EditorState, type Text, type Transaction, type TransactionSpec } from "@codemirror/state";
import type { Extension } from "@codemirror/state";

export interface CalloutInputRuleDependencies {
  calloutTypes: readonly { type: string }[];
  calloutAliases: Readonly<Record<string, string>>;
  toggleType: string;
  isBlankLine(text: string): boolean;
  isQuoteLine(text: string): boolean;
  cachedFences(doc: Text): unknown[];
  fenceAt(fences: unknown[], lineNo: number): unknown | null;
}

export interface InputRuleHost {
  settings: { inputRules: boolean; toggleBlocks: boolean };
}

/** Markdown shorthands for Callouts, toggles, tasks, and quoted lines. */
export function createCalloutInputRules(deps: CalloutInputRuleDependencies) {
  const shorthand: Record<string, string> = {
    toggle: deps.toggleType,
    fold: deps.toggleType,
    折叠: deps.toggleType,
    笔记: "note",
    摘要: "abstract",
    信息: "info",
    待办: "todo",
    提示: "tip",
    成功: "success",
    问题: "question",
    注意: "warning",
    警告: "warning",
    失败: "failure",
    危险: "danger",
    缺陷: "bug",
    例子: "example",
    引用: "quote",
  };
  const calloutPattern = /^(\s*)((?:[>》][ \t]*)(?:>[ \t]*)*)[!！](\p{L}*)([+-]?)$/u;
  const todoPattern = /^(\s*(?:>[ \t]*)*(?:[-*+][ \t]+)?)(?:\[([ xX]?)\]|【([ xX]?)】)$/;
  const zhQuotePattern = /^([ \t]*)》$/;

  function inputRuleExpansion(
    before: string,
    options: { toggles: boolean; above?: string }
  ): { from: number; insert: string } | null {
    const callout = before.match(calloutPattern);
    if (callout) {
      const [, indent, markers, word, fold] = callout;
      const key = word.toLowerCase();
      const type = !key
        ? "note"
        : shorthand[key] ?? deps.calloutAliases[key] ??
          (deps.calloutTypes.some((entry) => entry.type === key) ? key : null);
      if (!type || (type === deps.toggleType && !options.toggles)) return null;
      const marker = fold || (type === deps.toggleType ? "+" : "");
      const depth = (markers.match(/[>》]/g) ?? []).length;
      const above = options.above;
      const seam = depth === 1 && !indent && above != null &&
        !deps.isBlankLine(above) && !deps.isQuoteLine(above) ? "\n" : "";
      return { from: 0, insert: `${seam}${indent}${"> ".repeat(depth)}[!${type}]${marker} ` };
    }
    const todo = before.match(todoPattern);
    if (todo) {
      const [, prefix, ascii, wide] = todo;
      const state = ascii ?? wide ?? "";
      const bullet = /(?:[-*+][ \t]+)$/.test(prefix) ? "" : "- ";
      return { from: 0, insert: `${prefix}${bullet}[${state.trim() ? "x" : " "}] ` };
    }
    const quote = before.match(zhQuotePattern);
    return quote ? { from: 0, insert: `${quote[1]}> ` } : null;
  }

  function quoteTypingSeam(tr: Transaction): Transaction | readonly TransactionSpec[] {
    if (!tr.docChanged || !tr.isUserEvent("input.type")) return tr;
    const before = tr.startState.doc;
    const selection = tr.startState.selection;
    if (selection.ranges.length !== 1 || !selection.main.empty) return tr;
    const row = before.lineAt(selection.main.head);
    if (row.number < 2 || !deps.isBlankLine(row.text)) return tr;
    let typedOnRow = false;
    tr.changes.iterChanges((from, to, _fromB, _toB, insert) => {
      if (from === selection.main.head && to <= row.to && insert.length > 0) typedOnRow = true;
    });
    if (!typedOnRow) return tr;
    const above = before.line(row.number - 1);
    if (!deps.isQuoteLine(above.text) || deps.fenceAt(deps.cachedFences(before), row.number)) return tr;
    const start = tr.changes.mapPos(row.from, -1);
    const typed = tr.newDoc.lineAt(start).text;
    if (deps.isBlankLine(typed) || deps.isQuoteLine(typed)) return tr;
    return [tr, { changes: { from: start, insert: "\n" }, sequential: true }];
  }

  function makeInputRuleFilter(host: InputRuleHost): Extension {
    return EditorState.transactionFilter.of((tr) => {
      if (!host.settings.inputRules || !tr.docChanged || !tr.isUserEvent("input.type")) return tr;
      if (tr.isUserEvent("input.type.compose")) return tr;
      let inserts = 0;
      let at = -1;
      let typedSpace = true;
      tr.changes.iterChanges((fromA, toA, _fromB, _toB, ins) => {
        inserts++;
        if (fromA !== toA || ins.toString() !== " ") typedSpace = false;
        at = fromA;
      });
      if (!typedSpace || inserts !== 1) return tr;
      const selection = tr.startState.selection;
      if (selection.ranges.length !== 1 || !selection.main.empty || selection.main.head !== at) return tr;
      const doc = tr.startState.doc;
      const line = doc.lineAt(at);
      if (at !== line.to || deps.fenceAt(deps.cachedFences(doc), line.number)) return tr;
      const rule = inputRuleExpansion(line.text, {
        toggles: host.settings.toggleBlocks,
        above: line.number > 1 ? doc.line(line.number - 1).text : undefined,
      });
      if (!rule) return tr;
      return [{
        changes: { from: line.from + rule.from, to: line.to, insert: rule.insert },
        selection: { anchor: line.from + rule.from + rule.insert.length },
        scrollIntoView: true,
        userEvent: "input.inputrule",
      }];
    });
  }

  return { inputRuleExpansion, quoteTypingSeam, makeInputRuleFilter };
}
