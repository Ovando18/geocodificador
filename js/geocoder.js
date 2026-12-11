/* =========================================================================
 * geocoder.js — transforma um endereço em latitude/longitude.
 *
 * Nesta 1ª versão usamos só o Nominatim (OpenStreetMap), que é gratuito.
 * Regras do Nominatim que respeitamos:
 *   - no máximo 1 requisição por segundo (fila abaixo);
 *   - identificar o app. No navegador NÃO é permitido trocar o User-Agent,
 *     então o navegador envia o "Referer" (endereço do site) automaticamente,
 *     que é a identificação aceita pelo Nominatim para apps web.
 *     (Na versão com Netlify Function poderemos mandar um User-Agent próprio.)
 * ========================================================================= */

const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';
const INTERVALO_MS = 1100; // 1,1 s entre chamadas: margem de segurança sobre 1 req/s

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- Fila de 1 req/s ------------------------------------------------------
// Guardamos o horário reservado para a próxima chamada. Cada chamada
// "reserva" sua vez e espera até lá. Assim, mesmo que duas buscas sejam
// disparadas juntas, elas saem espaçadas.
let proximaVaga = 0;
async function aguardarVez() {
  const agora = Date.now();
  const minhaVez = Math.max(agora, proximaVaga);
  proximaVaga = minhaVez + INTERVALO_MS;
  if (minhaVez > agora) await esperar(minhaVez - agora);
}

/** Uma chamada ao Nominatim, com até 3 tentativas se o servidor reclamar (429/5xx). */
async function chamarNominatim(params) {
  const url = new URL(NOMINATIM_URL);
  const base = { format: 'jsonv2', addressdetails: 1, limit: 5, countrycodes: 'br', 'accept-language': 'pt-BR' };
  for (const [k, v] of Object.entries({ ...base, ...params })) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, v);
  }

  for (let tentativa = 1; tentativa <= 3; tentativa++) {
    await aguardarVez();
    let resp;
    try {
      resp = await fetch(url, { headers: { Accept: 'application/json' } });
    } catch (e) {
      if (tentativa === 3) throw new Error('Falha de rede ao consultar o Nominatim');
      await esperar(2000 * tentativa);
      continue;
    }
    if (resp.ok) return resp.json();
    if (resp.status === 429 || resp.status >= 500) {
      await esperar(5000 * tentativa); // servidor pediu calma: espera mais
      continue;
    }
    throw new Error(`Nominatim respondeu ${resp.status}`);
  }
  throw new Error('Nominatim indisponível (muitas tentativas)');
}

// ---- Precisão -----------------------------------------------------------------
const PRECISAO = {
  EXATA: 'Exata (número do imóvel)',
  INTERPOLADA: 'Interpolada',
  RUA: 'Rua (sem número)',
  BAIRRO: 'Bairro',
  CIDADE: 'Cidade',
  NAO: 'Não encontrado',
};

/**
 * Olha o que o Nominatim DEVOLVEU (não o que pedimos) para dizer a precisão.
 * Isso é o que garante a fidelidade: se pedimos "Rua X, 123" mas ele achou
 * só a rua, dizemos "Rua (sem número)", nunca "Exata".
 * Retorna null quando o resultado não serve (ex.: um comércio qualquer).
 */
function classificarPrecisao(r, numeroPedido) {
  const tipo = r.addresstype || '';
  const a = r.address || {};

  if (a.house_number && numeroPedido) {
    const achado = String(a.house_number).replace(/\s/g, '').toUpperCase();
    if (achado === numeroPedido || achado.replace(/\D/g, '') === numeroPedido.replace(/\D/g, '')) {
      // Endereço interpolado: o OSM não tem aquele número; o Nominatim estima a
      // posição ao longo de um trecho numerado da rua (vem como "way" place/house).
      if (r.category === 'place' && r.type === 'house' && r.osm_type === 'way') return PRECISAO.INTERPOLADA;
      return PRECISAO.EXATA;
    }
  }
  if (tipo === 'road' || r.category === 'highway') return PRECISAO.RUA;
  if (['suburb', 'neighbourhood', 'quarter', 'city_district', 'borough', 'residential', 'hamlet', 'isolated_dwelling'].includes(tipo)) return PRECISAO.BAIRRO;
  if (['city', 'town', 'village', 'municipality'].includes(tipo)) return PRECISAO.CIDADE;
  return null;
}

/** O resultado está mesmo na cidade/UF pedida? (evita "Centro" de outra cidade) */
function mesmaLocalidade(r, end) {
  const a = r.address || {};
  if (end.uf && a['ISO3166-2-lvl4'] && a['ISO3166-2-lvl4'] !== `BR-${end.uf}`) return false;
  if (!end.cidade) return true;
  const alvo = semAcento(end.cidade);
  return ['city', 'town', 'village', 'municipality', 'city_district', 'county']
    .some((k) => a[k] && semAcento(a[k]) === alvo);
}

/**
 * Geocodifica UM endereço (já normalizado) com busca progressiva:
 *   1) rua + número   2) só a rua   3) bairro + cidade   4) só a cidade
 * Para no primeiro degrau que der um resultado confiável.
 */
async function geocodificar(end) {
  const local = { city: end.cidade, state: end.estado, postalcode: undefined };
  const degraus = [];
  if (end.rua && end.numero) degraus.push({ nome: '1-rua+número', params: { street: `${end.numero} ${end.rua}`, ...local } });
  if (end.rua) degraus.push({ nome: '2-só rua', params: { street: end.rua, ...local } });
  if (end.bairro && end.cidade) degraus.push({ nome: '3-bairro+cidade', params: { q: `${end.bairro}, ${end.cidade}, ${end.estado}, Brasil` } });
  if (end.cidade) degraus.push({ nome: '4-só cidade', params: { ...local } });

  const tentativas = [];
  for (const d of degraus) {
    const resultados = await chamarNominatim(d.params);
    let escolhido = null;
    for (const r of resultados) {
      if (!mesmaLocalidade(r, end)) continue;
      const precisao = classificarPrecisao(r, end.numero);
      if (!precisao) continue;
      // No degrau 3 queremos o bairro; se só veio a cidade, deixa o degrau 4 resolver.
      if (d.nome.startsWith('3') && precisao === PRECISAO.CIDADE) continue;
      escolhido = { r, precisao };
      break;
    }
    if (!escolhido) { tentativas.push(`${d.nome} ✗`); continue; }

    tentativas.push(`${d.nome} ✓`);
    const { r, precisao } = escolhido;
    return {
      latitude: Number(Number(r.lat).toFixed(6)),  // 6 casas ≈ 10 cm: mais que isso é ruído
      longitude: Number(Number(r.lon).toFixed(6)),
      precisao,
      provedor: 'Nominatim',
      endereco_retornado: r.display_name,
      status: precisao === PRECISAO.EXATA ? 'OK' : 'Aproximado',
      busca_usada: tentativas.join(' → '),
    };
  }

  return {
    latitude: null,
    longitude: null,
    precisao: PRECISAO.NAO,
    provedor: 'Nominatim',
    endereco_retornado: '',
    status: 'Não encontrado',
    busca_usada: tentativas.join(' → ') || 'endereço sem rua/cidade',
  };
}
