# Capy-007 🦫🕶️

> Agente secreto da comunidade. Missão: coletar repositórios bons e guardá-los na biblioteca antes que alguém os perca nos favoritos.

Capy-007 é a capivara de terno que cuida da biblioteca da comunidade no Discord. Por baixo dos óculos escuros, é um Cloudflare Worker (`cap-007`) com um banco D1 chamado `community-library`, e oferece `/add` para repositórios e `/link` para links úteis.

## Como acionar o agente

Mande `/add url:https://github.com/autor/repositorio` no servidor. Capy-007 investiga o repositório público, cria um fork em `llc-community` e entrega o link só para você, em mensagem privada. Missão cumprida, sem deixar rastro no canal.

Mande `/link url:https://exemplo.com` para acrescentar um link à lista mantida em [`llc-community/links`](https://github.com/llc-community/links/blob/main/links.md). O comando cria `links.md` se ainda não existir, acrescenta o endereço ao fim e grava um commit diretamente em `main`. Links HTTP e HTTPS são aceitos; links repetidos não são adicionados.

## Missões que ele recusa

Repositório inexistente, privado, arquivado ou vazio, link inválido e rajadas de mais de três pedidos por minuto. Capy-007 é calmo, mas não é bobo.

## Nos bastidores (para quem tem autorização)

O Worker valida a assinatura Ed25519 sobre o corpo original e aceita assinaturas com até cinco minutos de diferença em relação ao relógio do servidor. O D1 limita os envios a três por usuário em uma janela de um minuto e registra o ID de cada interação admitida para evitar reprocessamento. Uma reserva atômica cobre tanto o ID estável da origem quanto o nome de destino, inclusive em envios concorrentes. Capy-007 confirma a origem do fork e a disponibilidade do branch padrão antes de enviar o link.

## GitHub App

1. Crie um GitHub App nas configurações de `llc-community`. Em **Repository permissions**, selecione **Administration → Read and write** e **Contents → Read and write**. **Metadata → Read-only** é adicionado automaticamente. Desative o webhook do App se estiver habilitado.
2. Instale o App em `llc-community` com **All repositories**. Se as permissões foram alteradas depois da instalação, o administrador da organização precisa aprovar a alteração.
3. Copie o **App ID** na página do App. Copie o **Installation ID** na URL da página de configuração da instalação, acessível em **Settings → GitHub Apps → Configure** na organização.
4. Gere uma chave privada na página do App. Converta o PEM baixado para PKCS#8, formato usado pelo Web Crypto por meio do `jose`:

   ```sh
   umask 077
   openssl pkcs8 -topk8 -nocrypt -in /caminho/para/app.pem -out github-app.pkcs8.pem
   ```

O Worker verifica a organização, o acesso a todos os repositórios e as permissões antes de emitir o token da instalação. O endpoint de forks recebe `organization: "llc-community"`. O GitHub usa a organização da instalação para direcionar a operação. [Permissões e comportamento do endpoint de forks](https://docs.github.com/en/rest/repos/forks#create-a-fork)

## Discord Application

1. Crie uma aplicação no [Discord Developer Portal](https://discord.com/developers/applications). Em **General Information**, copie **Application ID** e **Public Key**.
2. Em **Installation**, habilite **Guild Install**, inclua os escopos `applications.commands` e `bot` no link de instalação e instale a aplicação no servidor. O agente dispensa permissões adicionais e intents privilegiadas.
3. Ative o **Developer Mode** no cliente Discord e copie o ID do servidor. Em **Bot**, gere o token usado pelo script de registro.
4. Depois do deploy, salve `https://<host-do-worker>/interactions` como **Interactions Endpoint URL**. O Discord envia um PING assinado para validar o endpoint.
5. Com `DISCORD_APPLICATION_ID`, `DISCORD_GUILD_ID` e `DISCORD_BOT_TOKEN` no ambiente ou no arquivo local `.env`, execute `npm run discord:register`. O script registra ou atualiza `/add` e `/link` no servidor configurado. [Registro de comandos por servidor](https://docs.discord.com/developers/interactions/application-commands#create-guild-application-command)

## Configuração e deploy

Use uma versão de Node.js aceita pelo `package.json` e Bun para instalar o lockfile existente. Execute `cf` com Node.js. A sintaxe abaixo corresponde ao `cf` 1.2.0 instalado pelo lockfile. [Configuração do Cloudflare CLI](https://developers.cloudflare.com/cf/projects/cloudflare-config/)

```sh
bun install --frozen-lockfile
npm install --global cf@1.2.0
cf auth login
cf d1 create --name community-library
```

Substitua o UUID de exemplo de `worker.env.DB` em `cloudflare.config.ts` pelo `uuid` retornado pelo D1. Em uma conta com vários projetos, confirme a conta ativa antes de aplicar a migração ou fazer deploy.

| Nome                     | Local                                 | Valor                                  |
| ------------------------ | ------------------------------------- | -------------------------------------- |
| `DB`                     | Binding D1                            | Banco `community-library`              |
| `DISCORD_PUBLIC_KEY`     | Secret do Worker                      | Chave pública hexadecimal da aplicação |
| `DISCORD_APPLICATION_ID` | Secret do Worker e ambiente do script | Application ID                         |
| `DISCORD_GUILD_ID`       | Secret do Worker e ambiente do script | ID do servidor permitido               |
| `GITHUB_APP_ID`          | Secret do Worker                      | ID numérico do App                     |
| `GITHUB_PRIVATE_KEY`     | Secret do Worker                      | PEM PKCS#8                             |
| `GITHUB_INSTALLATION_ID` | Secret do Worker                      | ID numérico da instalação              |
| `DISCORD_BOT_TOKEN`      | Ambiente do script                    | Token do bot para registrar `/add`     |

Copie `.env.example` para `.env.worker` e preencha os seis secrets do Worker. Use aspas duplas e `\n` entre linhas no valor do PEM. Mantenha o token do bot no ambiente do script ou em um arquivo `.env` separado. Ambos os arquivos locais são ignorados pelo Git.

```sh
cf d1 migrations apply <DATABASE_ID>
cf workers types
cf deploy --dry-run
cf deploy --secrets-file .env.worker
```

O `cf deploy` informa o host publicado. Se a conta ainda não tiver um subdomínio `workers.dev` configurado, configure-o antes de cadastrar a URL no Discord. [Migrações D1](https://developers.cloudflare.com/d1/reference/migrations/)

## Testes

```sh
npm test
npm run typecheck
npm run test:worker
```

`npm test` roda sem rede e cobre validação, assinatura real, GitHub simulado e a migração SQL com SQLite. `npm run test:worker` usa o runtime local da Cloudflare e precisa abrir uma porta de loopback. Para iniciar o Worker localmente, aplique a migração com `cf d1 migrations apply <DATABASE_ID> --local`, copie os seis secrets de teste para `.dev.vars` e rode `cf dev`.

Para um teste de ponta a ponta, configure o endpoint publicado em um servidor Discord de teste e use um repositório público descartável com pelo menos um commit e sem fork prévio na organização.

1. Envie `/add` com a URL. Verifique a confirmação no Discord e abra o link do fork. O branch padrão deve estar disponível.
2. Envie novamente a URL com outra capitalização ou a forma de clone HTTPS. O Capy-007 deve apontar para o fork existente. Use dois usuários para testar envios simultâneos de uma segunda origem.
3. Teste uma URL inválida, uma origem inexistente, uma origem arquivada e um repositório privado visível ao App. O GitHub pode retornar o mesmo código 404 para origens inexistentes e origens privadas que a instalação não pode ver. [Respostas 404 da API do GitHub](https://docs.github.com/en/rest/using-the-rest-api/troubleshooting-the-rest-api#404-not-found-for-an-existing-resource)
4. Faça quatro envios dentro de um minuto com a mesma conta. O quarto deve receber a mensagem de limite.
5. Confira o estado registrado no D1:

   ```sh
   cf d1 query <DATABASE_ID> --sql 'SELECT original_url, fork_url, fork_status FROM repositories ORDER BY submitted_at DESC LIMIT 10'
   ```

### Forks ainda em processamento

O GitHub responde com HTTP 202 quando aceita o pedido. O Worker consulta o destino até cinco vezes, dentro do orçamento de execução do Worker. Se o branch ainda estiver indisponível, use `/add` novamente com a mesma origem para verificar. Em caso de timeout ou erro ambíguo após o POST, a reserva continua em `processing` para evitar repetir uma criação que o GitHub pode ter aceitado. Depois de verificar no GitHub que a operação falhou e que não existe fork da origem em `llc-community`, a equipe pode alterar aquela linha de `processing` para `failed` pelo D1 para liberar uma nova tentativa. A busca secundária por forks renomeados consulta até 300 forks diretos da origem. [Operação assíncrona no GitHub](https://docs.github.com/en/rest/repos/forks#create-a-fork) · [Prazo do waitUntil](https://developers.cloudflare.com/workers/runtime-apis/context/#waituntil)
