import Icon from './Icon';

// 最下面的狀態列：問題數、專案和檔案、游標位置、存檔狀態（還沒存或存檔失敗時可以點一下全部儲存）
export default function StatusBar(props: {
  left: string;
  right: string;
  problems?: number;
  onProblems?: () => void;
  save?: { label: string; error?: boolean; onSave?: () => void };
}) {
  const { save } = props;
  return (
    <footer className="status-bar">
      {props.problems !== undefined && (
        <button type="button" className="status-problems" data-tip="問題（Ctrl+Shift+M）" onClick={props.onProblems}>
          <Icon icon="error" /> {props.problems}
        </button>
      )}
      <span>{props.left}</span>
      <span className="status-right">
        {props.right}
        {props.right && save && '　｜　'}
        {save &&
          (save.onSave ? (
            <button type="button" className={`status-save${save.error ? ' error' : ''}`} data-tip={save.error ? '再試一次（全部儲存）' : '全部儲存（Ctrl+K S）'} onClick={save.onSave}>
              {save.label}
            </button>
          ) : (
            save.label
          ))}
      </span>
    </footer>
  );
}
