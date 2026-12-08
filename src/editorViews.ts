// 跳到某個檔案的某一行：劇本編輯器（Notion 式）自己登記；其他文字檔用程式碼編輯器（Monaco）
import monaco from './monaco';

type ScriptView = { el: () => HTMLElement; reveal: (line: number, column: number, endColumn?: number) => void };
const scriptViews = new Map<string, Set<ScriptView>>();

// 劇本編輯器登記自己（回傳取消登記的函式）
export function registerScriptView(fileId: string, view: ScriptView) {
  const set = scriptViews.get(fileId) ?? scriptViews.set(fileId, new Set()).get(fileId)!;
  set.add(view);
  return () => void set.delete(view);
}

// 分頁可能剛打開、編輯器還沒好：每 50ms 再試一次，最多 30 次
export function revealInEditor(fileId: string, line: number, column: number, endColumn?: number, tries = 30) {
  const view = [...(scriptViews.get(fileId) ?? [])].find((v) => v.el().offsetParent !== null);
  if (view) return view.reveal(line, column, endColumn);
  const editor = monaco.editor.getEditors().find((e) => e.getModel()?.uri.path.replace(/^\//, '') === fileId && e.getContainerDomNode().offsetParent !== null);
  if (!editor) return void (tries > 0 && setTimeout(() => revealInEditor(fileId, line, column, endColumn, tries - 1), 50));
  if (endColumn) editor.setSelection({ startLineNumber: line, startColumn: column, endLineNumber: line, endColumn });
  else editor.setPosition({ lineNumber: line, column });
  editor.revealLineInCenterIfOutsideViewport(line);
  editor.focus();
}
