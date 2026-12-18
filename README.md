# Pennora

App de finanças pessoais (PWA): despesas, receitas, orçamento e uma carteira de investimentos (ETFs, ações, cripto, obrigações) com cotações automáticas. Corre na Cloudflare (plano gratuito) e sincroniza entre o telemóvel e o PC.

## Funcionalidades

- Despesas e receitas por categoria, com resumo do mês e dos últimos 6 meses
- Orçamento mensal por categoria (Resumo → Orçamento do mês → Definir)
- Movimentos recorrentes: marca "Repetir todos os meses" e a app lança-os sozinha
- Investimentos com cotações automáticas em EUR, e "Registar nova compra" que recalcula o preço médio
- Modo privado (ícone do olho) para esconder os valores
- Funciona sem rede: as alterações ficam numa fila e são enviadas quando a ligação volta
- Login com password; a sessão dura um ano em cada dispositivo

## Como está feito

| Parte | Onde | O quê |
|---|---|---|
| App | `public/` | HTML, CSS e JS sem build. `db.js` guarda a cópia local (IndexedDB) e a fila; `sync.js` sincroniza |
| API | `functions/api/` | Cloudflare Pages Functions: `login`, `data`, `ops`, `replace`, `quotes`, `search` |
| Partilhado | `lib/` | Sessão (`auth.js`), regras dos dados (`store.js`), cotações do Yahoo (`quotes.js`) |
| Base de dados | `migrations/` | Cloudflare D1 (SQLite): uma tabela `items` com cada item em JSON |

Todas as rotas `/api/*` exigem sessão (`functions/api/_middleware.js`), exceto o login. A password é o segredo `APP_PASSWORD`; mudá-la termina todas as sessões.

As cotações vêm do endpoint público de gráficos do Yahoo Finance, com 5 minutos de cache. Não é uma API oficial: se deixar de responder, a troca de fonte faz-se só em `lib/quotes.js`. Os tickers seguem a convenção do Yahoo: `VWCE.DE` (Xetra), `IWDA.AS` (Amesterdão), `AAPL`, `BTC-EUR`.

## Correr no PC

```
npm install
npm run db:local
npm run dev
```

Abre http://localhost:8788. A password local está em `.dev.vars` (não vai para o servidor).

Se o Windows der `SQLITE_CANTOPEN`, o caminho da pasta é longo demais: acrescenta `-- --persist-to C:/tmp/carteira` a `npm run db:local` e a `npm run dev`.

## Publicar na Cloudflare

Uma vez:

```
npx wrangler login
npx wrangler d1 create carteira            # copia o database_id para wrangler.toml
npm run db:remote
npx wrangler pages project create carteira --production-branch main
npx wrangler pages secret put APP_PASSWORD --project-name carteira
```

Sempre que mudares algo:

```
npm run deploy
```

## Versão no Claude (antiga)

`online/` gera a página publicada no Claude (dados na conta Claude, preços à mão). Tem um botão **Copiar dados**: cola o resultado em **Colar cópia** na app da Cloudflare para trazer os dados. `npm run online` volta a gerá-la.
