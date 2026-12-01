// Modelos de mensagem da Central (message_templates). Variáveis permitidas entre {{ }}.
// Validar ao salvar (variável desconhecida = erro) e renderizar na montagem da fila.
export const TEMPLATE_VARS = {
  primeiro_nome: (c) => (c?.name ?? '').trim().split(/\s+/)[0] ?? '',
  nome: (c) => (c?.name ?? '').trim(),
  cidade: (c) => (c?.city ?? '').trim(),
};

const VAR_RE = /\{\{\s*([a-z_]+)\s*\}\}/g;

export function templateVariables(body) {
  return [...String(body ?? '').matchAll(VAR_RE)].map((m) => m[1]);
}

/** Erros de um texto de modelo (lista vazia = ok). */
export function validateTemplate(body) {
  const errors = [];
  const text = String(body ?? '');
  if (!text.trim()) errors.push('O texto do modelo não pode ficar vazio');
  if (text.length > 4000) errors.push('O texto pode ter no máximo 4000 caracteres');
  const unknown = [...new Set(templateVariables(text).filter((v) => !(v in TEMPLATE_VARS)))];
  if (unknown.length) {
    errors.push(`Variável desconhecida: ${unknown.map((v) => `{{${v}}}`).join(', ')}. Use: ${Object.keys(TEMPLATE_VARS).map((v) => `{{${v}}}`).join(', ')}`);
  }
  // {{ sem fechar, ou com caracteres inválidos
  const leftovers = text.replace(VAR_RE, '').match(/\{\{|\}\}/g);
  if (leftovers) errors.push('Há chaves {{ }} mal formadas no texto');
  return errors;
}

/** Texto final para um cliente. Valor ausente vira vazio, sem deixar espaço duplo. */
export function renderTemplate(body, client) {
  return String(body)
    .replace(VAR_RE, (_, v) => (TEMPLATE_VARS[v] ? TEMPLATE_VARS[v](client) : ''))
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ +([,.!?])/g, '$1')
    .trim();
}
