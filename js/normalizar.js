/* =========================================================================
 * normalizar.js — limpa e padroniza endereços ANTES de consultar o provedor.
 *
 * Por que isso importa: o Nominatim compara texto. "Av. Afonso Pena" e
 * "Avenida Afonso Pena" são iguais para nós, mas nem sempre para ele.
 * Quanto mais "limpo" o endereço, maior a chance de achar o lugar certo.
 * ========================================================================= */

// Sigla -> nome do estado. O Nominatim entende melhor o nome por extenso.
const UFS = {
  AC: 'Acre', AL: 'Alagoas', AP: 'Amapá', AM: 'Amazonas', BA: 'Bahia',
  CE: 'Ceará', DF: 'Distrito Federal', ES: 'Espírito Santo', GO: 'Goiás',
  MA: 'Maranhão', MT: 'Mato Grosso', MS: 'Mato Grosso do Sul',
  MG: 'Minas Gerais', PA: 'Pará', PB: 'Paraíba', PR: 'Paraná',
  PE: 'Pernambuco', PI: 'Piauí', RJ: 'Rio de Janeiro',
  RN: 'Rio Grande do Norte', RS: 'Rio Grande do Sul', RO: 'Rondônia',
  RR: 'Roraima', SC: 'Santa Catarina', SP: 'São Paulo', SE: 'Sergipe',
  TO: 'Tocantins',
};

/** Remove acentos, põe em minúsculas e tira espaços das pontas (para COMPARAR textos). */
function semAcento(s) {
  return String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

/** Troca qualquer sequência de espaços/quebras por um espaço só. */
function limparEspacos(s) {
  return String(s ?? '').replace(/\s+/g, ' ').trim();
}

// Tipos de logradouro: só expandimos no INÍCIO do texto, e exigimos ponto
// ou espaço depois da abreviação (assim "Rua" não vira "Ruaua").
const TIPOS_LOGRADOURO = [
  [/^r(\.\s*|\s+)/i, 'Rua '],
  [/^av(da)?(\.\s*|\s+)/i, 'Avenida '],
  [/^al(\.\s*|\s+)/i, 'Alameda '],
  [/^p(c|ç)a?(\.\s*|\s+)/i, 'Praça '],
  [/^rod(\.\s*|\s+)/i, 'Rodovia '],
  [/^estr?(\.\s*|\s+)/i, 'Estrada '],
  [/^trav?(\.\s*|\s+)|^tv(\.\s*|\s+)/i, 'Travessa '],
  [/^lgo?(\.\s*|\s+)/i, 'Largo '],
  [/^vl(\.\s*|\s+)/i, 'Vila '],
  [/^pq(ue)?(\.\s*|\s+)/i, 'Parque '],
  [/^jd(\.\s*|\s+)|^jrd?(\.\s*|\s+)/i, 'Jardim '],
  [/^conj?(\.\s*|\s+)|^cj(\.\s*|\s+)/i, 'Conjunto '],
  [/^res(\.\s*|\s+)/i, 'Residencial '],
];

// Títulos em nomes de rua (ex.: "Rua Dr. Arthur Jorge").
// Estes podem aparecer em qualquer posição.
const TITULOS = [
  [/\bn\.?\s*sra\.?(?=\s|$)/gi, 'Nossa Senhora'],
  [/\bdr\.?(?=\s)/gi, 'Doutor'],
  [/\bprof\.?(?=\s)/gi, 'Professor'],
  [/\bgov\.?(?=\s)/gi, 'Governador'],
  [/\bpres\.?(?=\s)/gi, 'Presidente'],
  [/\bcel\.?(?=\s)/gi, 'Coronel'],
  [/\bmal\.?(?=\s)/gi, 'Marechal'],
  [/\b(gen|gal)\.?(?=\s)/gi, 'General'],
  [/\beng\.?(?=\s)/gi, 'Engenheiro'],
  [/\bdep\.?(?=\s)/gi, 'Deputado'],
  [/\bbrig\.?(?=\s)/gi, 'Brigadeiro'],
  [/\bsto\.?(?=\s)/gi, 'Santo'],
  [/\bsta\.?(?=\s)/gi, 'Santa'],
  // Estes só com ponto, porque sem ponto podem ser palavras normais:
  [/\bpe\.(?=\s)/gi, 'Padre'],
  [/\bsen\.(?=\s)/gi, 'Senador'],
  [/\bcap\.(?=\s)/gi, 'Capitão'],
  [/\bten\.(?=\s)/gi, 'Tenente'],
  [/\bmin\.(?=\s)/gi, 'Ministro'],
  [/\bdes\.(?=\s)/gi, 'Desembargador'],
  [/\balm\.(?=\s)/gi, 'Almirante'],
];

/** Expande abreviações de tipo de logradouro e de títulos. */
function expandirAbreviacoes(texto) {
  let s = limparEspacos(texto);
  for (const [re, troca] of TIPOS_LOGRADOURO) {
    if (re.test(s)) { s = s.replace(re, troca); break; }
  }
  for (const [re, troca] of TITULOS) s = s.replace(re, troca);
  return limparEspacos(s);
}

/**
 * Número do imóvel: devolve só os dígitos (ex.: "123-A" -> "123A", "45 apto 2" -> "45").
 * "S/N", "SN", "s/nº", "sem número" ou vazio -> "" (sem número).
 */
function normalizarNumero(n) {
  const s = limparEspacos(n);
  if (!s) return '';
  if (/^(s\s*\/?\s*n|sem\s*n)/i.test(s)) return '';
  const m = s.match(/\d+\s*[a-z]?(?![a-z])/i);
  return m ? m[0].replace(/\s+/g, '').toUpperCase() : '';
}

/** UF: aceita "MS", "ms", "Mato Grosso do Sul". Devolve { sigla, nome }. */
function normalizarUF(uf) {
  const s = limparEspacos(uf);
  const sigla = s.toUpperCase();
  if (UFS[sigla]) return { sigla, nome: UFS[sigla] };
  const achada = Object.entries(UFS).find(([, nome]) => semAcento(nome) === semAcento(s));
  return achada ? { sigla: achada[0], nome: achada[1] } : { sigla: '', nome: s };
}

/**
 * Recebe o endereço cru (como veio da planilha) e devolve a versão limpa.
 * Se a rua vier com o número junto ("Rua X, 123") e a coluna número estiver
 * vazia, separamos o número.
 */
function normalizarEndereco(e) {
  let rua = limparEspacos(e.rua);
  let numero = normalizarNumero(e.numero);

  if (!numero) {
    const m = rua.match(/^(.*?),?\s*(?:n[º°o]?\.?\s*)?(\d+[a-z]?)\s*$/i);
    if (m && m[1].length > 3) { rua = m[1].replace(/,\s*$/, ''); numero = m[2].toUpperCase(); }
  }
  rua = rua.replace(/,?\s*s\s*\/\s*n[º°o]?\s*$/i, ''); // remove "S/N" grudado no fim

  const uf = normalizarUF(e.uf);
  return {
    rua: expandirAbreviacoes(rua),
    numero,
    bairro: expandirAbreviacoes(e.bairro),
    cidade: limparEspacos(e.cidade),
    uf: uf.sigla,
    estado: uf.nome,
    cep: String(e.cep ?? '').replace(/\D/g, ''),
  };
}
