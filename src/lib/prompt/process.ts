export function process(prompt: string): string {
  return prompt;
}

export function composeSentPrompt(parts: { main: string; roleNote?: string; annotationNote?: string }): string {
  return [parts.roleNote, parts.main, parts.annotationNote].filter(Boolean).join('\n\n');
}
