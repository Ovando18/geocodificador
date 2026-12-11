# Geocodificador de Endereços — Brasil

Painel web (HTML + JavaScript puro, sem build) que recebe uma planilha de
endereços e devolve latitude/longitude de cada um, em mapa e em planilha.

**Versão atual: etapa 1** — só Nominatim (OpenStreetMap), gratuito, 1 endereço por segundo.

## Usar no computador
Abra `index.html` no navegador (duplo clique). Precisa de internet
(mapa, bibliotecas e Nominatim vêm da web). Teste com `exemplo_enderecos.csv`.

> Dica: se o navegador bloquear algo abrindo direto do arquivo, rode um
> servidor local na pasta: `npx serve .` ou `python3 -m http.server`.

## Publicar no Netlify
1. Entre em app.netlify.com → **Add new site → Deploy manually**.
2. Arraste a pasta `geocodificador` inteira. Pronto.
   (Ou conecte um repositório Git; o `netlify.toml` já diz para publicar a raiz.)

## Chave do Google (etapa 2 — ainda não implementado)
A chave ficará na variável de ambiente `GOOGLE_MAPS_API_KEY`
(Netlify → Site configuration → Environment variables), lida por
`netlify/functions/geocode.js`. Ela nunca vai para o navegador.

## Arquivos
| Arquivo | Para quê |
|---|---|
| `index.html` | Estrutura da tela |
| `css/style.css` | Visual (mapa à direita no desktop, empilhado no celular) |
| `js/normalizar.js` | Limpa o endereço: abreviações, S/N, UF |
| `js/geocoder.js` | Consulta o Nominatim (1 req/s), busca progressiva, precisão |
| `js/app.js` | Planilha, mapeamento de colunas, lote, mapa, tabela, exportação |
