import type { TeamEvidence, TeamLayer } from '../../../../packages/team-protocol/src/index';
import { REVIEW_BOARD_FORMAT, reviewLayers } from '../../../../packages/team-protocol/src/review-board.js';
export interface ImportedDesign { id:string; title:string; summary:string; imageDataUrl:string; layers:TeamLayer[]; diff:string; evidence:TeamEvidence[] }
type RecordValue=Record<string,unknown>;
const record=(value:unknown):RecordValue=>value&&typeof value==='object'&&!Array.isArray(value)?value as RecordValue:{};
const text=(value:unknown,limit=2000)=>typeof value==='string'?value.slice(0,limit):'';
const list=(value:unknown)=>Array.isArray(value)?value:[];
const sourceLines = (value: unknown) => typeof value === 'string' && value ? value.split('\n') : [];

function formatEvidenceDiff(patches: unknown): string {
  const limit = 60_000;
  const omitted = '\n… 部分差异超过团队上传限制，完整差异请查看本地候选。';
  let diff = '';
  const items = list(patches);
  for (const raw of items.slice(0, 50)) {
    const patch = record(raw);
    const before = sourceLines(patch.before);
    const after = sourceLines(patch.after);
    let start = 0;
    let beforeEnd = before.length;
    let afterEnd = after.length;
    while (start < beforeEnd && start < afterEnd && before[start] === after[start]) start++;
    if (start === beforeEnd && start === afterEnd) continue;
    while (beforeEnd > start && afterEnd > start && before[beforeEnd - 1] === after[afterEnd - 1]) {
      beforeEnd--;
      afterEnd--;
    }
    const file = text(patch.file, 300);
    const oldCount = beforeEnd - start;
    const newCount = afterEnd - start;
    const header = `${diff ? '\n\n' : ''}--- ${file} (基准)\n+++ ${file} (候选)\n@@ -${oldCount ? start + 1 : start},${oldCount} +${newCount ? start + 1 : start},${newCount} @@`;
    if (diff.length + header.length > limit - omitted.length) return diff + omitted;
    diff += header;
    for (const [lines, end, sign] of [[before, beforeEnd, '-'], [after, afterEnd, '+']] as const) {
      for (let index = start; index < end; index++) {
        if (diff.length + lines[index].length + 3 > limit - omitted.length) return diff + omitted;
        diff += `\n${sign} ${lines[index]}`;
      }
    }
  }
  return items.length > 50 ? diff + omitted : diff;
}

function reviewImage(value:unknown) {
  return typeof value==='string' && value.length<=16*1024*1024 && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value) ? value : '';
}
/** Extract review evidence only. sourceFiles, tooling and provider configuration are never returned. */
export function parseEngineeringEvidence(input:unknown):ImportedDesign[] {
  const bundle=record(input);if(bundle.schemaVersion!==1)throw new Error('不支持的工程格式，请使用 schemaVersion 1 的 R-Design 导出。');
  if(bundle.format===REVIEW_BOARD_FORMAT){
    const board=record(bundle.board);
    const id=text(board.id,128),title=text(board.title,160),imageDataUrl=reviewImage(board.imageDataUrl);
    if(!id||!title.trim()||!imageDataUrl)throw new Error('评审画板缺少有效身份、标题或冻结图片。');
    return [{id,title,summary:text(board.summary,6000),imageDataUrl,layers:reviewLayers(board.layers),diff:'',evidence:[]}];
  }
  const document=bundle.document?record(bundle.document):bundle;
  if(document.schemaVersion!==1)throw new Error('工程文档格式无效。');
  const project=record(document.project);const result:ImportedDesign[]=[];const seen=new Set<string>();
  const add=(raw:unknown,change?:RecordValue)=>{
    const frame=record(raw);const image=reviewImage(frame.image);
    if(!['snapshot','candidate'].includes(String(frame.kind))||!['frozen','stale'].includes(String(frame.status))||!image)return;
    const id=text(frame.id,128);if(!id||seen.has(id))return;
    const width=Number(frame.width),height=Number(frame.height);if(!Number.isInteger(width)||!Number.isInteger(height)||width<=0||height<=0)return;
    seen.add(id);
    const diff=change?formatEvidenceDiff(change.patches):'';
    const evidence=change?list(change.evidence).slice(0,100).flatMap(item=>{const e=record(item);return typeof e.passed==='boolean'?[{name:text(e.name,160),passed:e.passed,detail:text(e.detail,4000)}]:[];}):[];
    result.push({id,title:text(change?.intent,200)||`${text(project.name,100)||'设计'} · 快照 ${result.length+1}`,summary:change?text(change.intent,2000):`导入冻结画面${text(frame.timestamp)?` · ${text(frame.timestamp,100)}`:''}${text(frame.codeRevision)?`\n源码版本 ${text(frame.codeRevision,100)}`:''}`,imageDataUrl:image,layers:reviewLayers(frame.nodes),diff,evidence});
  };
  for(const snapshot of list(project.snapshots))add(snapshot);
  for(const raw of list(document.changes)){const change=record(raw);if(change.candidateFrame)add(change.candidateFrame,change);}
  if(!result.length)throw new Error('工程没有可审阅的冻结截图或候选截图。请先在工作台保存快照或运行候选验证，再导出工程。');
  return result;
}
