// Inputs arrive in send order, with the main image first when present.
export function buildRoleNote(inputs: readonly { number: number; role: 'main' | 'reference' }[]): string {
  const main = inputs[0]?.role === 'main' ? inputs[0] : undefined;
  const references = main ? inputs.slice(1) : inputs;
  const clauses: string[] = [];
  if (main) clauses.push(`第 1 张图是图${main.number}，是要修改的主图`);
  const start = main ? 2 : 1;
  if (references.length === 1) {
    clauses.push(`第 ${start} 张图是图${references[0].number}，是参考图`);
  } else if (references.length > 1) {
    const numbers = references.map(ref => ref.number).join('、图');
    clauses.push(`第 ${start}–${inputs.length} 张图依次是图${numbers}，是参考图`);
  }
  return clauses.length ? clauses.join('；') + '。' : '';
}
