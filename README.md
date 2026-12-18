<div align="center">

<h1><img src="docs/branding/insights-yt-logo.png" alt="insights-yt" width="480"></h1>

### Transforme comentários do YouTube em decisões claras.

O insights-yt coleta até 1.000 comentários públicos de um vídeo, agrupa a conversa por **similaridade semântica (embeddings + clustering)** e organiza tudo em um **mapa espacial 2D interativo** — sem planilhas, amostragens manuais ou horas navegando pela seção de comentários.

![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-20+-5FA04E?logo=nodedotjs&logoColor=white)
![OpenAI](https://img.shields.io/badge/OpenAI-Embeddings_%2B_Responses-412991?logo=openai&logoColor=white)
![YouTube](https://img.shields.io/badge/YouTube-Data_API-FF0000?logo=youtube&logoColor=white)

</div>

## Veja o insights-yt em ação

<p align="center">
  <a href="docs/screenshots/yt-signals-map.png">
    <img src="docs/screenshots/yt-signals-map.png" alt="Mapa interativo do insights-yt mostrando clusters, comentários, sentimento e resumo de um vídeo" width="100%">
  </a>
</p>

<p align="center"><sub>Exemplo ilustrativo do mapa interativo com clusters temáticos, sentimento e evidências exploráveis.</sub></p>

## Entenda sua audiência de verdade

Cole o link de um vídeo e receba uma leitura estruturada de até **1.000 comentários relevantes**. O insights-yt transforma uma conversa dispersa em sinais fáceis de explorar:

- **clusters semânticos** formados geometricamente (com contagem real, coesão interna e palavras-chave);
- **sentimento positivo, neutro e negativo** por cluster e consolidado globalmente de forma ponderada pelo volume real de cada tema;
- **comentários representativos** selecionados automaticamente (núcleo do centroide, mais curtidos e diversidade interna) que sustentam cada conclusão;
- **separação explícita de comentários dispersos (*outliers*)**, evitando que ruído, emojis isolados ou comentários fora de assunto distorçam os temas principais;
- **resumo executivo** combinando a descrição do criador com os clusters da audiência, além dos principais sinais;
- **histórico local** para revisitar análises anteriores sem refazer chamadas pagas.

Cada comentário analisado aparece exatamente uma vez — ou em seu cluster temático, ou na camada de dispersos. Isso mantém as contagens fiéis e permite ir da visão agregada à evidência original com um clique.

## Uma interface feita para exploração

O mapa é um **espaço semântico 2D** projetado via UMAP: a distância entre as nuvens de comentários reflete a proximidade real entre os assuntos discutidos pela audiência.

- **Halos suaves** destacam cada região temática e seus centroides rotulados;
- **Arestas sob demanda** aparecem apenas no hover ou seleção de um cluster ou comentário, mantendo a visualização limpa mesmo com 1.000 pontos;
- **Controle de dispersos** permite exibir ou ocultar comentários fora dos temas centrais;
- **Inspeção instantânea**: clique em um cluster para ver sua barra de sentimento e evidências representativas, clique em um comentário individual ou clique no fundo vazio para voltar ao resumo do vídeo.

## Como funciona

```text
Link do vídeo
     ↓
YouTube Data API v3 ── metadados (título + descrição) + até 1.000 comentários públicos
     ↓
Pré-processamento ── limpeza (até 320 chars), deduplicação textual e filtro de baixo sinal
     ↓
OpenAI Embeddings (text-embedding-3-small, 256d)
     ├─▶ Clustering em Node.js (cosseno centrado + Ward O(N²) + sub-clustering + outliers)
     └─▶ Projeção 2D determinística (UMAP 2D com k-NN exato / fallback PCA)
     ↓
Amostragem representativa por cluster (centroide + likes + diversidade)
     ↓
OpenAI Responses API ── rótulos, descrições, breakdown de sentimento, resumo e sinais
     ↓
Validação v3 (Zod) + sentimento global ponderado
     ↓
Mapa semântico 2D + histórico local (v3)
```

Frontend e backend fazem parte da mesma aplicação **100% Node.js / TypeScript** com um único `package.json`:

- no desenvolvimento, Vite serve a interface e a API na porta `5173`;
- em produção, Node serve o build e a API na porta configurada, por padrão `8080`;
- as chaves do YouTube e da OpenAI permanecem exclusivamente no servidor;
- todo o clustering e a projeção 2D rodam em memória no Node.js em ~1 segundo para 1.000 comentários;
- respostas externas são validadas com Zod (`AnalysisResult` v3) antes de chegar ao mapa.

## Tecnologias

- React 19 e TypeScript;
- Node.js com servidor HTTP nativo;
- Vite;
- YouTube Data API v3 (com paginação até 1.000 comentários);
- OpenAI Embeddings API (`text-embedding-3-small`) e Responses API com Structured Outputs;
- Clustering hierárquico Ward por cosseno centrado + sub-clustering local em JavaScript puro;
- `umap-js` para projeção semântica 2D determinística;
- Zod para validação de contratos;
- React Force Graph 2D para a visualização em Canvas;
- Vitest e Testing Library.

## Execute localmente

### Pré-requisitos

- Node.js 20 ou superior;
- uma chave da YouTube Data API v3;
- uma chave da OpenAI API.

### 1. Instale as dependências

```bash
npm install
```

### 2. Configure o ambiente

```bash
cp .env.example .env
```

Preencha pelo menos estas duas variáveis:

```dotenv
YOUTUBE_API_KEY=your_youtube_data_api_key
OPENAI_API_KEY=your_openai_api_key
```

Configurações disponíveis:

| Variável | Padrão | Descrição |
| --- | --- | --- |
| `HTTP_ADDRESS` | `127.0.0.1:8080` | Endereço usado pelo servidor de produção |
| `YOUTUBE_API_KEY` | — | Chave da YouTube Data API v3 |
| `OPENAI_API_KEY` | — | Chave da OpenAI API |
| `OPENAI_MODEL` | `gpt-5.6-luna` | Modelo usado para rotular clusters e gerar a síntese |
| `OPENAI_EMBEDDING_MODEL` | `text-embedding-3-small` | Modelo de embeddings usado para representar os comentários |
| `OPENAI_EMBEDDING_DIMENSIONS` | `256` | Dimensionalidade dos vetores de embedding (16 a 3072) |
| `OPENAI_REASONING_EFFORT` | `low` | Esforço de raciocínio enviado ao modelo de síntese |
| `OPENAI_TIMEOUT` | `2m30s` | Limite de tempo de cada chamada à OpenAI |
| `DEBUG_PAYLOAD_LOGS` | `false` | Exibe payloads completos para depuração local |

Não ative `DEBUG_PAYLOAD_LOGS` em produção: os logs podem conter nomes e textos públicos dos comentários analisados.

### 3. Inicie o desenvolvimento

```bash
npm run dev
```

Acesse [http://127.0.0.1:5173](http://127.0.0.1:5173). Frontend e backend estarão disponíveis nessa mesma porta.

## Execute em produção

```bash
npm run build
npm start
```

A aplicação será disponibilizada em [http://127.0.0.1:8080](http://127.0.0.1:8080), salvo quando `HTTP_ADDRESS`, `HTTP_HOST` ou `PORT` definirem outro endereço.

O processo Node serve simultaneamente:

- o frontend compilado em `dist`;
- `GET /health`;
- `POST /api/v1/videos/{videoId}/comment-analysis`.

## Testes e qualidade

```bash
npm run check
npm run build
npm run build:extension
```

A suíte cobre pré-processamento, embeddings, clustering Ward + sub-clustering (incluindo benchmark de 1.000 comentários em 256d), projeção 2D, amostragem, síntese da OpenAI, cliente do YouTube, contrato Zod v3, mapa semântico, extensão Chrome e o pipeline completo com serviços externos falsos. Os testes automatizados não consomem as chaves do `.env`.

## Extensão para Chrome — primeira versão local

O código da extensão e seu servidor Node ficam neste projeto. Não é necessário Go. O painel mostra resumo da **descrição do vídeo e dos comentários**, sentimento ponderado, principais clusters, contagem de dispersos e principais sinais. A análise completa abre em outra aba da própria extensão, usando o resultado já salvo.

1. Configure o `.env` conforme as instruções acima, execute `npm run build` e mantenha `npm start` em um terminal. O servidor local usa `http://127.0.0.1:8080` por padrão.
2. Em outro terminal, execute `npm run build:extension`.
3. Abra `chrome://extensions`, ative o modo de desenvolvedor e use **Carregar sem compactação** para selecionar a pasta `dist-extension` deste projeto.
4. Recarregue o YouTube e clique em **Ver insights** no card de um vídeo da página inicial ou dos resultados de busca. O painel abre sem navegar para o vídeo. O botão também aparece em grades de vídeos de canais e próximo às ações de um vídeo já aberto.
5. Mantenha o painel aberto durante a análise. Depois, use **Abrir análise completa** para explorar o mapa semântico 2D.

Para usar a API integrada do Vite durante o desenvolvimento, mantenha `npm run dev` aberto e compile o pacote com:

```bash
VITE_API_BASE_URL=http://127.0.0.1:5173 npm run build:extension
```

A URL da API é uma configuração pública do build; nunca coloque chaves em variáveis `VITE_*`. O manifest limita as permissões de rede ao YouTube e ao host configurado. Para voltar ao servidor de produção local, compile novamente sem essa variável. Ao alterar código ou configuração, recompile e recarregue a extensão em `chrome://extensions`.

O site continua funcionando com `npm run dev` ou `npm start`. Deixe `VITE_API_BASE_URL` ausente no ambiente do site para usar a API da mesma origem.

### Comportamento e limites da extensão

- Chrome desktop 116 ou superior; outros navegadores ainda precisam de validação.
- Botão nos cards de vídeos da página inicial, busca e grades de canais, além das páginas `/watch`. Shorts, `/live/`, anúncios, playlists/mixes e mobile não fazem parte do primeiro corte.
- O painel usa o ID do card selecionado, mesmo quando a aba continua na home ou na busca. Ao mudar a URL da aba, uma seleção de outra página não é reutilizada silenciosamente.
- Navegar entre vídeos não dispara novas análises. Abrir os insights exige ação do usuário; resultados salvos são reutilizados, e **Atualizar análise** solicita uma nova análise.
- Histórico local (`v3`) de até seis vídeos em `chrome.storage.local`, compartilhado entre painel e analytics e acessível apenas às páginas da extensão. O histórico antigo do site não é importado nem apagado automaticamente.
- Ao fechar ou descarregar o painel, a análise pode ser interrompida. Uma nova tentativa deve ser solicitada; não há processamento persistente com a extensão fechada.
- Se a descrição estiver vazia, o modelo recebe essa informação e limita o resumo aos comentários. Sentimentos, clusters, contagens e evidências continuam baseados nos comentários.
- Uma falha ao salvar mantém o resultado visível e permite tentar salvar novamente sem outra chamada de análise.
- O pacote local não inclui autenticação ou publicação em loja. Antes de disponibilizar uma API pública, concluir controle de acesso, limites de uso, hospedagem HTTPS e documentação de privacidade.

## Limites atuais

- um vídeo por análise;
- até 1.000 comentários relevantes por mapa (paginados pela YouTube Data API v3);
- somente comentários públicos de nível principal;
- o tempo total depende da quantidade de comentários e das respostas das APIs externas (tipicamente alguns segundos).
