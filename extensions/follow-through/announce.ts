// "Thinks but does not act": tells when a reply ends by announcing an action instead of
// doing it ("Now I'll run the tests."). Pure: no Pi imports.

const ANNOUNCE =
  /^(?:(?:ok|okay|alright|great|now|next|then|first|agora|em seguida|primeiro|certo|ótimo)[,:]? )*(?:i(?:'ll| will| am going to|'m going to)|let me|let's|vou|irei|vamos|deixe-me|deixa eu)\b/i;
const ACTION =
  /\b(run|execute|check|read|open|look|inspect|edit|update|fix|create|write|add|install|test|search|apply|implement|rodar|executar|verificar|ler|abrir|olhar|editar|atualizar|corrigir|criar|escrever|adicionar|instalar|testar|procurar|buscar|aplicar|implementar|conferir)\b/i;

/**
 * True when the last sentence of the reply says what the model is about to do. A reply
 * that is a plan (a list of steps) or that ends with a question is not an announcement.
 */
export function announcesAction(text: string): boolean {
  const prose = text.replace(/```[\s\S]*?(```|$)/g, "\n").trim();
  if (prose === "") return false;
  const lines = prose.split("\n").filter((line) => line.trim() !== "");
  if (lines.filter((line) => /^\s*(?:[-*•]|\d+[.)])\s+\S/.test(line)).length >= 3) return false;
  const last = (lines.at(-1) ?? "").trim();
  const sentence = (last.split(/(?<=[.!?…:])\s+/).at(-1) ?? "").replace(/^[-*•>\s]+/, "");
  if (sentence.endsWith("?") || sentence.length > 200) return false;
  return ANNOUNCE.test(sentence) && ACTION.test(sentence);
}
