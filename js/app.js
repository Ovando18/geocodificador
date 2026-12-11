/* =========================================================================
 * app.js — a "cola" da tela: lê a planilha, mapeia colunas, roda o lote,
 * desenha mapa e tabela e exporta o resultado.
 * ========================================================================= */

// ---- Estado da aplicação --------------------------------------------------
const estado = {
  nomeArquivo: '',
  cabecalho: [],   // nomes das colunas originais
  linhas: [],      // [{ orig: [...valores], res: null | {...resultado} }]
  mapeamento: {},  // { rua: índiceDaColuna, numero: ..., ... }
  rodando: false,
  pausado: false,
  tempos: [],      // duração (ms) de cada endereço, para estimar o tempo restante
};

const CAMPOS = [
  { id: 'rua', rotulo: 'Rua', padroes: [/^(rua|logradouro|endereco|end|street|address)/] },
  { id: 'numero', rotulo: 'Número', padroes: [/^(n|no|nº|n°|num|numero|nro)\.?$/, /numero/] },
  { id: 'bairro', rotulo: 'Bairro', padroes: [/bairro|distrito|neighbo/] },
  { id: 'cidade', rotulo: 'Cidade', padroes: [/cidade|municipio|city/] },
  { id: 'uf', rotulo: 'UF', padroes: [/^(uf|estado|state|sigla.?uf)$/] },
  { id: 'cep', rotulo: 'CEP (opcional)', padroes: [/cep|postal/] },
];

// Colunas que o painel acrescenta ao final da planilha
const COLUNAS_NOVAS = ['latitude', 'longitude', 'precisao', 'provedor', 'endereco_retornado', 'status', 'busca_usada'];

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt6 = (n) => (n === null || n === undefined || n === '' ? '' : Number(n).toFixed(6));

function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('visivel');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('visivel'), 2200);
}

// ---- 1. Leitura da planilha ---------------------------------------------------
$('arquivo').addEventListener('change', (e) => e.target.files[0] && lerArquivo(e.target.files[0]));
const drop = $('drop');
drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('sobre'); });
drop.addEventListener('dragleave', () => drop.classList.remove('sobre'));
drop.addEventListener('drop', (e) => {
  e.preventDefault(); drop.classList.remove('sobre');
  if (e.dataTransfer.files[0]) lerArquivo(e.dataTransfer.files[0]);
});

/**
 * CSV salvo pelo Excel brasileiro costuma vir em Windows-1252 (não UTF-8).
 * Tentamos UTF-8 primeiro; se houver bytes inválidos, usamos Windows-1252.
 * Assim "São Paulo" não vira "S�o Paulo".
 */
function decodificarTexto(buffer) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buffer); }
  catch { return new TextDecoder('windows-1252').decode(buffer); }
}

async function lerArquivo(arquivo) {
  if (estado.rodando) { toast('Pause o processamento antes de trocar de arquivo.'); return; }
  try {
    const buffer = await arquivo.arrayBuffer();
    const ehCsv = /\.csv$/i.test(arquivo.name);
    const wb = ehCsv
      ? XLSX.read(decodificarTexto(buffer).replace(/^﻿/, ''), { type: 'string', raw: true })
      : XLSX.read(buffer, { type: 'array' });
    const ws = wb.Sheets[wb.SheetNames[0]];
    // header:1 => matriz de linhas; raw:false => texto como aparece (preserva CEP com zero à esquerda)
    const matriz = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: false, blankrows: false });
    if (matriz.length < 2) throw new Error('A planilha não tem linhas de dados.');

    estado.nomeArquivo = arquivo.name.replace(/\.[^.]+$/, '');
    estado.cabecalho = matriz[0].map((c, i) => String(c).trim() || `Coluna ${i + 1}`);
    estado.linhas = matriz.slice(1)
      .filter((l) => l.some((v) => String(v).trim() !== ''))
      .map((l) => ({ orig: estado.cabecalho.map((_, i) => l[i] ?? ''), res: null }));
    estado.tempos = [];

    $('infoArquivo').textContent = `${arquivo.name} — ${estado.linhas.length} endereços, ${estado.cabecalho.length} colunas` + (wb.SheetNames.length > 1 ? ` (usando a 1ª aba: "${wb.SheetNames[0]}")` : '');
    montarMapeamento();
    limparMapa();
    renderTabela();
    $('cardProgresso').classList.add('oculto');
    $('cardTabela').classList.remove('oculto');
  } catch (err) {
    console.error(err);
    $('infoArquivo').textContent = '⚠️ Não consegui ler o arquivo: ' + err.message;
  }
}

// ---- 2. Mapeamento de colunas -----------------------------------------------------
function detectarColuna(campo, usados) {
  const nomes = estado.cabecalho.map((c) => semAcento(c).replace(/[_\-]+/g, ' '));
  for (const padrao of campo.padroes) {
    const i = nomes.findIndex((n, idx) => !usados.has(idx) && padrao.test(n));
    if (i >= 0) return i;
  }
  return -1;
}

function montarMapeamento() {
  const usados = new Set();
  const grade = $('mapeamento');
  grade.innerHTML = '';
  for (const campo of CAMPOS) {
    const idx = detectarColuna(campo, usados);
    if (idx >= 0) usados.add(idx);
    estado.mapeamento[campo.id] = idx;

    const label = document.createElement('label');
    label.textContent = campo.rotulo;
    label.htmlFor = 'map_' + campo.id;
    const sel = document.createElement('select');
    sel.id = 'map_' + campo.id;
    sel.innerHTML = `<option value="-1">— não usar —</option>` +
      estado.cabecalho.map((c, i) => `<option value="${i}">${esc(c)}  (ex.: ${esc(String(estado.linhas[0]?.orig[i] ?? '').slice(0, 30))})</option>`).join('');
    sel.value = idx;
    sel.addEventListener('change', () => { estado.mapeamento[campo.id] = Number(sel.value); renderTabela(); });
    grade.append(label, sel);
  }
  $('cardMapa').classList.remove('oculto');
  atualizarEstimativa();
}

/** Monta o endereço cru de uma linha a partir do mapeamento. */
function enderecoDaLinha(linha) {
  const pega = (campo) => (estado.mapeamento[campo] >= 0 ? linha.orig[estado.mapeamento[campo]] : '');
  return { rua: pega('rua'), numero: pega('numero'), bairro: pega('bairro'), cidade: pega('cidade'), uf: pega('uf'), cep: pega('cep') };
}

function textoEndereco(e) {
  return [[e.rua, e.numero].filter(Boolean).join(', '), e.bairro, [e.cidade, e.uf].filter(Boolean).join('/')].filter((x) => String(x).trim()).join(' — ');
}

function formatarDuracao(seg) {
  seg = Math.round(seg);
  if (seg < 60) return `${seg} s`;
  const h = Math.floor(seg / 3600), m = Math.round((seg % 3600) / 60);
  return h ? `${h} h ${m} min` : `${m} min`;
}

function atualizarEstimativa() {
  const pend = estado.linhas.filter((l) => !l.res).length;
  // Na média cada endereço gasta 1 a 3 consultas (degraus); 1,1 s por consulta.
  $('estimativa').textContent = pend ? `Estimativa: ${formatarDuracao(pend * 1.1)} a ${formatarDuracao(pend * 3.3)} (limite de 1 consulta/s do Nominatim)` : '';
}

// ---- 3. Processamento em lote ---------------------------------------------------
$('btnIniciar').addEventListener('click', () => {
  if (estado.mapeamento.cidade < 0 && estado.mapeamento.rua < 0) { toast('Escolha ao menos a coluna de Rua ou de Cidade.'); return; }
  if (estado.mapeamento.cidade < 0) toast('Sem coluna de Cidade a precisão cai muito.');
  $('cardProgresso').classList.remove('oculto');
  processarLote();
});

$('btnPausar').addEventListener('click', () => {
  if (estado.rodando) {
    estado.pausado = true;
    $('btnPausar').textContent = 'Pausando…';
  } else {
    processarLote();
  }
});

async function processarLote() {
  if (estado.rodando) return;
  estado.rodando = true;
  estado.pausado = false;
  // Linhas que deram erro de rede voltam para a fila
  estado.linhas.forEach((l, i) => { if (l.res?.status === 'Erro') { l.res = null; atualizarLinhaTabela(i); } });
  $('btnPausar').textContent = 'Pausar';
  $('btnIniciar').disabled = true;
  document.querySelectorAll('#mapeamento select').forEach((s) => (s.disabled = true));

  for (let i = 0; i < estado.linhas.length; i++) {
    if (estado.pausado) break;
    const linha = estado.linhas[i];
    if (linha.res) continue; // já processada

    const inicio = Date.now();
    try {
      const end = normalizarEndereco(enderecoDaLinha(linha));
      linha.res = await geocodificar(end);
    } catch (err) {
      // Erro de rede NÃO é "não encontrado": marcamos como erro para reprocessar.
      console.error(err);
      linha.res = { latitude: null, longitude: null, precisao: '', provedor: 'Nominatim', endereco_retornado: '', status: 'Erro', busca_usada: err.message };
    }
    estado.tempos.push(Date.now() - inicio);

    desenharMarcador(i);
    atualizarLinhaTabela(i);
    atualizarProgresso();
  }

  estado.rodando = false;
  const faltam = estado.linhas.filter((l) => !l.res || l.res.status === 'Erro').length;
  $('btnPausar').textContent = faltam ? 'Continuar' : 'Concluído';
  $('btnPausar').disabled = !faltam;
  $('btnIniciar').disabled = false;
  document.querySelectorAll('#mapeamento select').forEach((s) => (s.disabled = false));
  atualizarProgresso();
  if (!faltam) { toast('Geocodificação concluída!'); enquadrarMapa(); }
}

function atualizarProgresso() {
  const total = estado.linhas.length;
  const feitos = estado.linhas.filter((l) => l.res);
  const cont = (st) => feitos.filter((l) => l.res.status === st).length;
  $('cProc').textContent = feitos.length;
  $('cTotal').textContent = total;
  $('cOk').textContent = cont('OK');
  $('cAprox').textContent = cont('Aproximado');
  $('cNao').textContent = cont('Não encontrado') + cont('Erro');
  $('barraInterna').style.width = (total ? (feitos.length / total) * 100 : 0) + '%';

  const faltam = total - feitos.length;
  const recentes = estado.tempos.slice(-20);
  const media = recentes.length ? recentes.reduce((a, b) => a + b, 0) / recentes.length / 1000 : 2;
  $('cEta').textContent = faltam && estado.rodando ? `⏱ faltam ~${formatarDuracao(faltam * media)}` : '';

  $('btnXlsx').disabled = $('btnCsv').disabled = !feitos.length;
}

// ---- 4. Mapa -------------------------------------------------------------------
const mapa = L.map('mapa').setView([-15.8, -47.9], 4); // Brasil inteiro
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution: '&copy; colaboradores do <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
}).addTo(mapa);

const marcadores = new Map(); // índice da linha -> marcador

function corDaLinha(res) {
  if (res.status === 'Ajustado manualmente') return 'var(--manual)';
  if (res.status === 'OK') return 'var(--verde)';
  return 'var(--amarelo)';
}

function desenharMarcador(i) {
  const linha = estado.linhas[i];
  const res = linha.res;
  if (marcadores.has(i)) { marcadores.get(i).remove(); marcadores.delete(i); }
  if (!res || res.latitude === null) return; // não encontrado: sem ponto (nunca inventamos coordenada)

  const icone = L.divIcon({ className: 'marcador', html: `<span style="background:${corDaLinha(res)}"></span>`, iconSize: [18, 18], iconAnchor: [9, 9] });
  const m = L.marker([res.latitude, res.longitude], { icon: icone, draggable: true, title: `#${i + 1}` });
  m.bindPopup(() => conteudoPopup(i));
  m.on('click', () => selecionarLinha(i, false));

  // Arrastar o marcador = correção manual
  m.on('dragend', () => {
    const { lat, lng } = m.getLatLng();
    res.latitude = Number(lat.toFixed(6));
    res.longitude = Number(lng.toFixed(6));
    res.status = 'Ajustado manualmente';
    desenharMarcador(i);
    atualizarLinhaTabela(i);
    atualizarProgresso();
    toast(`Linha ${i + 1} ajustada: ${fmt6(res.latitude)}, ${fmt6(res.longitude)}`);
  });
  m.addTo(mapa);
  marcadores.set(i, m);
}

function conteudoPopup(i) {
  const l = estado.linhas[i];
  const r = l.res;
  return `<div class="popup">
    <b>#${i + 1} · ${esc(r.status)}</b> — ${esc(r.precisao)}<br>
    <small>Original:</small><br>${esc(textoEndereco(enderecoDaLinha(l)))}<br>
    <small>Encontrado (${esc(r.provedor)}):</small><br>${esc(r.endereco_retornado || '—')}<br>
    <small>${fmt6(r.latitude)}, ${fmt6(r.longitude)} · arraste o ponto para corrigir</small>
  </div>`;
}

function limparMapa() {
  marcadores.forEach((m) => m.remove());
  marcadores.clear();
}

function enquadrarMapa() {
  const pontos = [...marcadores.values()].map((m) => m.getLatLng());
  if (pontos.length) mapa.fitBounds(L.latLngBounds(pontos).pad(0.1), { maxZoom: 16 });
}

// ---- 5. Tabela ----------------------------------------------------------------
function seloStatus(res) {
  if (!res) return '<span class="selo pend">Pendente</span>';
  const classe = { OK: 'ok', Aproximado: 'aprox', 'Não encontrado': 'nao', Erro: 'nao', 'Ajustado manualmente': 'manual' }[res.status] || 'pend';
  return `<span class="selo ${classe}">${esc(res.status)}</span>`;
}

function htmlLinha(i) {
  const l = estado.linhas[i];
  const r = l.res;
  const temCoord = r && r.latitude !== null;
  const coord = temCoord ? `${fmt6(r.latitude)}, ${fmt6(r.longitude)}` : '';
  const acoes = temCoord
    ? `<button class="mini" data-copiar="${i}" title="Copiar lat, long">📋</button><a class="mini" href="https://www.google.com/maps?q=${fmt6(r.latitude)},${fmt6(r.longitude)}" target="_blank" rel="noopener" title="Abrir no Google Maps">🗺️</a>`
    : '';
  return `<td>${i + 1}</td>
    <td class="endereco">${esc(textoEndereco(enderecoDaLinha(l)))}${r?.endereco_retornado ? `<div class="retornado" title="${esc(r.endereco_retornado)}">↳ ${esc(r.endereco_retornado)}</div>` : ''}</td>
    <td>${seloStatus(r)}</td>
    <td>${esc(r?.precisao || '')}</td>
    <td class="coord">${coord.replace(', ', ',<br>')}</td>
    <td class="acoes-linha">${acoes}</td>`;
}

function renderTabela() {
  const tbody = document.querySelector('#tabela tbody');
  tbody.innerHTML = estado.linhas.map((_, i) => `<tr data-i="${i}">${htmlLinha(i)}</tr>`).join('');
}

function atualizarLinhaTabela(i) {
  const tr = document.querySelector(`#tabela tr[data-i="${i}"]`);
  if (tr) tr.innerHTML = htmlLinha(i);
}

function selecionarLinha(i, moverMapa = true) {
  document.querySelectorAll('#tabela tr.selecionada').forEach((tr) => tr.classList.remove('selecionada'));
  const tr = document.querySelector(`#tabela tr[data-i="${i}"]`);
  if (tr) { tr.classList.add('selecionada'); if (!moverMapa) tr.scrollIntoView({ block: 'nearest' }); }
  const m = marcadores.get(i);
  if (moverMapa && m) { mapa.setView(m.getLatLng(), Math.max(mapa.getZoom(), 16)); m.openPopup(); }
  else if (moverMapa) toast('Esta linha não tem coordenada.');
}

document.querySelector('#tabela tbody').addEventListener('click', (e) => {
  const copiar = e.target.closest('[data-copiar]');
  if (copiar) {
    const r = estado.linhas[copiar.dataset.copiar].res;
    navigator.clipboard.writeText(`${fmt6(r.latitude)}, ${fmt6(r.longitude)}`).then(() => toast('Copiado!'), () => toast('Não consegui copiar.'));
    return;
  }
  if (e.target.closest('a')) return;
  const tr = e.target.closest('tr[data-i]');
  if (tr) selecionarLinha(Number(tr.dataset.i));
});

// ---- 6. Exportação -----------------------------------------------------------------
function linhasExportacao() {
  return estado.linhas.map((l) => {
    const r = l.res || {};
    return [...l.orig, r.latitude ?? null, r.longitude ?? null, r.precisao || 'Pendente', r.provedor || '', r.endereco_retornado || '', r.status || 'Pendente', r.busca_usada || ''];
  });
}

$('btnXlsx').addEventListener('click', () => {
  const cab = [...estado.cabecalho, ...COLUNAS_NOVAS];
  const ws = XLSX.utils.aoa_to_sheet([cab, ...linhasExportacao()]);
  // lat/long como NÚMERO com 6 casas (o Excel mostra com a vírgula do seu idioma,
  // mas o valor guardado é exato e serve para cálculos e para GIS)
  const colLat = estado.cabecalho.length;
  for (let row = 1; row <= estado.linhas.length; row++) {
    for (const c of [colLat, colLat + 1]) {
      const cel = ws[XLSX.utils.encode_cell({ r: row, c })];
      if (cel && cel.t === 'n') cel.z = '0.000000';
    }
  }
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Geocodificado');
  XLSX.writeFile(wb, `${estado.nomeArquivo}_geocodificado.xlsx`);
});

$('btnCsv').addEventListener('click', () => {
  const celula = (v) => {
    const s = String(v ?? '');
    return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const latIdx = estado.cabecalho.length;
  const linhas = linhasExportacao().map((l) => l.map((v, c) => (c === latIdx || c === latIdx + 1 ? fmt6(v) : v)));
  const texto = [[...estado.cabecalho, ...COLUNAS_NOVAS], ...linhas].map((l) => l.map(celula).join(';')).join('\r\n');
  // ﻿ = BOM: avisa ao Excel que o arquivo é UTF-8 (senão os acentos quebram)
  const blob = new Blob(['﻿' + texto], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${estado.nomeArquivo}_geocodificado.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
