// 劇本（.vns）以外的文字檔（.txt、.md…）：程式碼編輯器（Monaco），純文字
import { useLatest } from '../hooks';
import { useEffect, useRef } from 'react';
import Editor, { OnMount } from '@monaco-editor/react';
import { DEFAULT_FONT_FAMILY, getSettings, textPx, updateSettings, useSettings } from '../settings';
import { SAVE_ALL_EVENT } from '../model';
import { attachModel } from '../changeMarks';
import ChangeBar from './ChangeBar';
import { ensureScriptFont } from '../fonts';

interface Props {
  fileId: string;
  initialText: string;
  onChange: (text: string) => void;
  onCursor: (pos: { line: number; column: number }) => void;
  active: boolean; // 這個編輯器是不是目前作用中的面板；只有作用中的才回報游標位置給狀態列
}

const THEMES = { dark: 'vs-dark', light: 'vs', hc: 'hc-black' } as const;

export default function ScriptEditor(props: Props) {
  const editorRef = useRef<Parameters<OnMount>[0] | null>(null);
  const monacoRef = useRef<Parameters<OnMount>[1] | null>(null);
  const modelRef = useRef<ReturnType<Parameters<OnMount>[0]['getModel']>>(null);
  const activeRef = useLatest(props.active);
  const onCursorRef = useLatest(props.onCursor);
  const settings = useSettings();
  const report = () => {
    const pos = editorRef.current?.getPosition();
    if (pos) onCursorRef.current({ line: pos.lineNumber, column: pos.column });
  };
  useEffect(() => {
    if (props.active) report();
  }, [props.active]);
  // 網路字型載完後，Monaco 要重新量字寬，游標才不會跑位
  useEffect(() => {
    void ensureScriptFont(settings.scriptFontFamily).then(() => monacoRef.current?.editor.remeasureFonts());
  }, [settings.scriptFontFamily]);
  useEffect(
    () => () => {
      const model = modelRef.current;
      const monaco = monacoRef.current;
      if (!model || !monaco) return;
      setTimeout(() => {
        if (!model.isDisposed() && !monaco.editor.getEditors().some((e) => e.getModel() === model)) model.dispose();
      }, 0);
    },
    [],
  );
  return (
    <div className="script-editor">
      <div className="script-editor-main">
        <ChangeBar markKey={props.fileId} />
        <Editor
          path={props.fileId}
          defaultValue={props.initialText}
          theme={THEMES[settings.theme]}
          language="plaintext"
          keepCurrentModel
          onChange={(v) => props.onChange(v ?? '')}
          onMount={(editor, monaco) => {
            editorRef.current = editor;
            monacoRef.current = monaco;
            modelRef.current = editor.getModel();
            if (modelRef.current) attachModel(props.fileId, modelRef.current); // 畫上「外部修改」的標記
            editor.addCommand(monaco.KeyMod.chord(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyK, monaco.KeyCode.KeyS), () =>
              window.dispatchEvent(new Event(SAVE_ALL_EVENT)),
            );
            editor.onDidChangeCursorPosition(() => activeRef.current && report());
            if (activeRef.current) report();
            editor.getDomNode()?.addEventListener(
              'wheel',
              (e) => {
                if (!e.ctrlKey) return;
                e.preventDefault();
                e.stopPropagation();
                const { scriptFontSize } = getSettings();
                updateSettings({ scriptFontSize: scriptFontSize + (e.deltaY < 0 ? 1 : -1) });
              },
              { capture: true, passive: false },
            );
          }}
          options={{
            fontFamily: settings.scriptFontFamily.trim() ? `${settings.scriptFontFamily}, ${DEFAULT_FONT_FAMILY}` : DEFAULT_FONT_FAMILY,
            fontSize: textPx(settings, 'scriptFontSize'), // 除掉 UI 大小：畫面放大時文字不跟著變
            lineHeight: Math.round(textPx(settings, 'scriptFontSize') * 1.75), // 行距跟著字的大小等比例
            wordWrap: settings.wordWrap ? 'on' : 'off',
            minimap: { enabled: settings.minimap, scale: settings.minimapScale },
            lineNumbersMinChars: 3,
            glyphMargin: false,
            lineDecorationsWidth: 6,
            wordBasedSuggestions: 'off',
            quickSuggestions: false, // 純文字沒有補齊
            automaticLayout: true, // 容器大小改變時跟著重新排版（不然縮放後會變很窄、小地圖消失）
            scrollBeyondLastLine: false, // 捲到最後一行貼齊底部就停，不要多捲一整個畫面
          }}
        />
      </div>
    </div>
  );
}
