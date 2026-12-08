// 劇本（.vns）的語言功能：入口。實作在 script/ 底下
//   usage 用法解析 → data 專案資料 → match 對參數 → check 檢查／chips 方塊／completions 補齊／rewrite 改寫／preview 預覽／cardFields 指令卡欄位
export { colorCss } from './script/usage';
export { setScriptData, onScriptDataChange, usedParams, definedParams } from './script/data';
export { displayNameFixes, paramValueSpots } from './script/rewrite';
export { checkScript, missingHint } from './script/check';
export type { ScriptProblem } from './script/check';
export { colorSpots, scriptChips, chipClass, argSpans } from './script/chips';
export type { ScriptChip, ChipTarget, ArgSpan } from './script/chips';
export { pickMarkSection, markCompletions, markSectionOf, completionsAt, wordAfter, paramHint } from './script/completions';
export type { ScriptCompletion, ParamHint } from './script/completions';
export { PREVIEW_KINDS, parsePreviewRules, previewRuleText, previewEffects } from './script/preview';
export type { PreviewKind, PreviewRule, SpritePos, PreviewEffect } from './script/preview';
export {
  FIXED_COMMAND_FIELDS,
  cardOptionNames,
  cardParamNames,
  commandSpecialFields,
  bracketParts,
  paramNameChoices,
  paramTypeChoices,
  bracketSuggest,
  cardRefNames,
  sourcelessParams,
  assetPathSuggest,
  refFieldStatus,
  migrateFormatField,
} from './script/cardFields';
export type { BracketPart } from './script/cardFields';
