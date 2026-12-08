// 指令卡的「預覽」欄位：一行一個效果，用下拉選單選效果和參數（存的還是文字：名字 [show] [角色]、立繪 [face] 位置 [pos]）
//   參數可以選好幾個（「或」）：預覽時用第一個有填的
import { Card } from '../model';
import { PREVIEW_KINDS, PreviewKind, PreviewRule, cardOptionNames, cardParamNames, parsePreviewRules, previewRuleText } from '../scriptLanguage';
import Icon from './Icon';

const needsParam = (k: PreviewKind) => !k.endsWith('-off');

export default function PreviewFieldInput({ card, value, onChange }: { card: Card; value: string; onChange: (value: string) => void }) {
  const rules = parsePreviewRules(value);
  const names = cardParamNames(card);
  const options = cardOptionNames(card);
  const save = (next: PreviewRule[]) => onChange(next.map(previewRuleText).join('\n'));
  const setRule = (i: number, r: PreviewRule) => save(rules.map((x, k) => (k === i ? r : x)));
  const add = () => save([...rules, { kind: 'name', params: names.length ? [names[0]] : [] }]);
  // 參數下拉：這張卡的參數；已經寫在欄位、但用法裡沒有的也列出來（標成找不到）
  const paramSelect = (r: PreviewRule, i: number, j: number) => {
    const current = r.params[j] ?? '';
    const list = current && !names.includes(current) ? [...names, current] : names;
    return (
      <select
        key={j}
        value={current}
        title={current && !names.includes(current) ? '用法裡沒有這個參數' : undefined}
        className={current && !names.includes(current) ? 'bad' : undefined}
        onChange={(e) => setRule(i, { ...r, params: (r.params.length ? r.params : ['']).map((p, k) => (k === j ? e.target.value : p)) })}
      >
        {!current && <option value="">（選參數）</option>}
        {list.map((n) => (
          <option key={n} value={n}>{n}</option>
        ))}
      </select>
    );
  };
  return (
    <div className="preview-field">
      {rules.map((r, i) => (
        <div key={i} className="preview-rule">
          <select
            value={r.kind}
            title={PREVIEW_KINDS.find((k) => k.kind === r.kind)?.desc}
            onChange={(e) => {
              const kind = e.target.value as PreviewKind;
              setRule(i, { kind, params: needsParam(kind) ? (r.params.length ? r.params : names.slice(0, 1)) : [], ...(kind === 'sprite' && { who: r.who ?? '', pos: r.pos ?? '' }) });
            }}
          >
            {PREVIEW_KINDS.filter((k) => !k.hidden || k.kind === r.kind).map((k) => (
              <option key={k.kind} value={k.kind} title={k.desc}>{k.label}</option>
            ))}
          </select>
          {needsParam(r.kind) && (
            <span className="preview-rule-params">
              {r.kind === 'sprite' && <span className="preview-rule-or">圖片</span>}
              {(r.params.length ? r.params : ['']).map((_, j) => (
                <span key={j} className="preview-rule-param">
                  {j > 0 && <span className="preview-rule-or">或</span>}
                  {paramSelect(r, i, j)}
                  {j > 0 && (
                    <button type="button" className="icon-btn" title="拿掉這個參數" onClick={() => setRule(i, { ...r, params: r.params.filter((_, k) => k !== j) })}>
                      <Icon icon="close" />
                    </button>
                  )}
                </span>
              ))}
              {names.length > r.params.length && (
                <button
                  type="button"
                  className="text-btn preview-rule-add-or"
                  title="再加一個參數：前面的沒填時用這個"
                  onClick={() => setRule(i, { ...r, params: [...r.params, names.find((n) => !r.params.includes(n)) ?? ''] })}
                >
                  ＋或
                </button>
              )}
            </span>
          )}
          {r.kind === 'sprite' && (
            <span className="preview-rule-param">
              <span className="preview-rule-or">角色</span>
              <select
                value={r.who ?? ''}
                title="分辨是誰的立繪：同一個角色只有一份，再下一次指令就換圖或換位置；「說話」的值要跟這個一樣"
                onChange={(e) => setRule(i, { ...r, who: e.target.value })}
              >
                <option value="">（用圖片分辨）</option>
                {[...names, ...(r.who && !names.includes(r.who) ? [r.who] : [])].map((n) => (
                  <option key={n} value={n}>{n}</option>
                ))}
              </select>
            </span>
          )}
          {r.kind === 'sprite' && (
            <span className="preview-rule-param">
              <span className="preview-rule-or">位置</span>
              <select
                value={r.pos ?? ''}
                title="這個參數在劇本裡填 left／center／right 或 左／中／右；不選或沒寫 = 中間"
                onChange={(e) => setRule(i, { ...r, pos: e.target.value })}
              >
                <option value="">（中間）</option>
                {[...names, ...(r.pos && !names.includes(r.pos) ? [r.pos] : [])].map((n) => (
                  <option key={n} value={n}>{n}</option>
                ))}
              </select>
            </span>
          )}
          {(r.kind === 'bg' || r.kind === 'cg' || r.kind === 'sprite') && (
            <span className="preview-rule-param">
              <span className="preview-rule-or">拿掉</span>
              <select
                value={r.off ?? ''}
                title="劇本裡寫了這個選項或固定字（例如 out、out:fade、@cg out）就拿掉，不換新圖"
                onChange={(e) => setRule(i, { ...r, off: e.target.value || undefined })}
              >
                <option value="">（不拿掉）</option>
                {[...options, ...(r.off && !options.includes(r.off) ? [r.off] : [])].map((n) => (
                  <option key={n} value={n}>{n}</option>
                ))}
              </select>
            </span>
          )}
          <button type="button" className="icon-btn preview-rule-del" title="刪掉這個效果" onClick={() => save(rules.filter((_, k) => k !== i))}>
            <Icon icon="close" />
          </button>
        </div>
      ))}
      <button type="button" className="text-btn" onClick={add}>＋ 新增效果</button>
      {rules.length > 0 && <div className="preview-field-note">可以選好幾個參數：預覽時用第一個有寫的；「拿掉」選的選項或固定字（例如 out）劇本裡有寫就拿掉</div>}
    </div>
  );
}
