# Castaway

A lean coding agent for **local models**, built on [Pi](https://pi.dev). Made for Qwen on llama.cpp, and works with any OpenAI-compatible local server.

**English** · [Português](#português)

Small local models run well when the agent around them stays out of the way: a short prompt, a stable cache, clear errors and guard rails. Castaway is that agent.

Before 0.0.3, Castaway was called Cube4Qwen. Settings in `~/.cube4qwen` are moved automatically on the first run, and `CUBE4QWEN_*` variables still work.

## What it does

- **Small fixed context.** About 1.4k tokens before your first message (Pi's default is about 2.7k): about 1.05k for a compact system prompt and shorter tool descriptions, plus 0.3k to 0.4k for the project profile and map. Measured on llama.cpp with Qwen4, on a small and a medium project. Your own instruction files come on top.
- **Condensed instructions.** Your `AGENTS.md` or `CLAUDE.md` (any letter case) is condensed once by your own model, you review the result, and only the approved version is sent.
- **Asks before acting.** Edits, new files and commands ask first. Read-only commands and test runs never ask. Downloads, installs, scripts shipped by a skill and anything outside the project always ask. "Allow all edits" and "allow this kind of command" last for the session, or for good in this project (kept in your settings folder, never in the project, so a downloaded repository cannot pre-approve itself).
- **Done only after checks.** When the model finishes a request in which it edited files, Castaway runs the project's own checks (type check, tests, lint, found in `package.json`, Python tests, `go.mod`, `Cargo.toml` or a `Makefile`). If one fails, the model gets the output and has to fix it or explain why. It asks before running them the first time.
- **Read before edit, enforced.** An edit or overwrite of a file the model has not read in this session, or that changed since it read it, is refused until it reads the file.
- **Long output, trimmed.** A long test or build run reaches the model as its first failures and the summary; the full output is saved to a file it can read when it needs more.
- **Knows the project.** The model is told the project's type and real commands (install, test, type check, run) and gets a short map of files and main symbols, computed once per session so the server's cache holds.
- **Keeps the model moving.** Reasoning that goes round in circles is stopped and the model is asked to decide. A tool call it wrote as text is run, and a reply that only announces an action ("now I'll run the tests") is sent back to be done.
- **`/undo` for a whole request.** Before each request the project folder is snapshotted in a separate git repository (your `.git` is never touched). `/undo` puts back everything the last request changed, including changes made by shell commands.
- **Modes.** Shift+Tab cycles normal, plan and your skills. Plan mode only reads and proposes, then offers to execute; the approved steps stay pinned above the input and are ticked as the model works, even if the conversation is compacted. Any [Agent Skill](https://agentskills.io) can be a mode, loaded only when you pick it. Bundled: `translate` (with a project glossary), `slides` (one HTML file), `summarize`, `spec` (interviews you before planning), `debug` (reproduce, isolate, one hypothesis at a time) and `review` (findings by severity).
- **Cache-friendly.** Nothing earlier in the conversation is rewritten, so hybrid models such as Qwen keep their prompt cache. A warning shows when a turn misses it.
- **Fewer wasted steps.** The model is told which commands exist (`python3`, not `python`; BSD tools on macOS). Failed edits show the closest text with line numbers. Tool calls with almost-valid arguments (a trailing comma, `file_path` instead of `path`) are repaired instead of bounced back. Edit and write results say what really changed, and an answer that claims a change that did not happen is flagged. A third identical tool call in a row is stopped.
- **Several servers.** Add more model servers with `/setup`, switch with `/server`, and let a mode use its own model (`/mode model`), such as a faster model for debugging. One session can plan on one server and carry the plan out on another: the conversation goes along, and the first request after each switch is read again from the start by the server that takes over. Castaway never moves to another server by itself: when the server in use does not answer, it asks what to do (with `-p` or RPC it stops with an error), and nothing is sent elsewhere. At startup only the active server and the ones your modes use are contacted; the others are contacted, and appear in `/model`, once you open `/server`.
- **Images.** On a server that takes them (llama.cpp with `--mmproj`), an image pasted with Ctrl+V or dragged into the terminal is sent as an image, not as a path, and shows in the input box as `[image 1]`; delete the marker and the image is not sent. Text inside an image is treated as content, not as instructions.
- **Speed at a glance.** The footer shows the last turn's writing speed (tok/s) and how long the server took to read the prompt.
- **Quiet by default.** Reasoning is collapsed (Ctrl+T shows it). No network access at startup.

## Tested with

| Machine | Server | Model | Speed |
|---|---|---|---|
| MacBook Pro M5 Pro, 48 GB | llama.cpp | Qwen4-35B-A3B UD-Q4_K_XL | about 58 tok/s |
| ASUS ROG Zephyrus G14 (RTX 4060, 8 GB) | llama.cpp | Qwen4-35B-A3B | about 47 tok/s |

Planning on one of these machines and carrying the plan out on the other was checked in one session, both with a 65,536-token context: about 50,000 tokens read while planning, an automatic compaction on the way, and two switches in each direction.

Ollama and LM Studio are supported from their documentation and checked with test servers only, not yet on a real one.

## Requirements

- Node.js 22.19 or newer
- git (for `/undo`)
- A local model server with an OpenAI-compatible API: llama.cpp `llama-server`, LM Studio or Ollama. It may run on another machine.
- On Windows (experimental): [Git for Windows](https://git-scm.com/download/win). Castaway runs in any terminal there (Windows Terminal, PowerShell, cmd), and the model's commands run in the Git Bash that comes with it, under the same permission rules. The automated tests pass on Windows; a full interactive session has not been checked yet. Pi's PowerShell tool stays off, and if you turn it on, every command through it asks.

## Install

```bash
npm install -g castaway-cli
castaway
```

The first run asks for the server address and, if the server has one, its API key (stored in `~/.castaway/auth.json`, readable only by you, or taken from `CASTAWAY_API_KEY`). `/setup` runs it again.

## Use

Start it in a project folder and ask for what you need.

| Key or command | What it does |
|---|---|
| Shift+Tab | Next mode: normal, plan, skills |
| `/mode` | Pick a mode from a list |
| `/undo` | Undo everything the last request changed |
| `/map` | Show the project map the model sees, and refresh it |
| `/checks` | Run the project's checks now; `off` and `on` stop and resume running them after edits |
| `/server` | Switch model servers, add one, or remove one (menu, or `remove <name>`) |
| `/plan` | The plan being executed; `clear` drops it |
| `/mode model` | Use the current model whenever this mode is picked; `model clear` stops it |
| `/permissions` | What is allowed; `reset` clears this session, `forget` clears this project's saved rules |
| `/instructions` | Condensed instruction files; `redo` condenses again |
| `/castaway` | Each server's model, context and key status |
| `/thinking` | Reasoning level; `off` really turns reasoning off on llama.cpp |
| `/exit` | Close Castaway (same as `/quit`) |
| Ctrl+T | Show or hide reasoning |

Skills are read from `.castaway/skills`, `.agents/skills` and `.claude/skills` in the project and in your home folder. A skill of yours with the same name replaces a bundled one, once you have approved it.

The first time you pick a skill that did not come with Castaway, it shows where the skill is from, the scripts in its folder and warning signs (instructions to run something, network use, installs, compiled programs), and asks before using it. It asks again whenever the skill's files change. Approvals are kept in your settings folder. Skills that come inside a project stay out of Shift+Tab until you review them with `/mode <name>`.

## Environment variables

| Variable | Effect |
|---|---|
| `CASTAWAY_API_KEY` | Server API key; wins over the stored key |
| `CASTAWAY_HOME` | Settings folder (default `~/.castaway`) |
| `CASTAWAY_AUTO_APPROVE=1` | Non-interactive runs may edit and run commands inside the project |
| `CASTAWAY_ALL_CONTEXT=1` | Send every instruction file Pi finds, not only the selected ones |
| `CASTAWAY_FULL_TOOLS=1` | Keep Pi's full tool descriptions |
| `CASTAWAY_NO_REPAIR=1` | Turn off edit, write and tool-call repairs |
| `CASTAWAY_NO_CHECKS=1` | Do not run the project's checks after edits |
| `CASTAWAY_NO_READ_FIRST=1` | Do not require a read before an edit |
| `CASTAWAY_NO_TRIM=1` | Send long command output to the model untrimmed |
| `CASTAWAY_NO_MID_SYSTEM=1` | Rewrite the first system message when a prompt section changes, instead of adding the update at the end |
| `CASTAWAY_NO_SAMPLING=1` | Do not send sampling values; the server's defaults apply |
| `CASTAWAY_NO_WATCHDOG=1` | Do not stop reasoning that repeats itself |
| `CASTAWAY_NO_IMAGE_ATTACH=1` | Leave image paths in a message as text instead of attaching the image |
| `CASTAWAY_NO_IMAGE_MARKERS=1` | Keep Pi's own input box: an image shows as its path until the message is sent |
| `CASTAWAY_NO_FOLLOW_THROUGH=1` | Do not ask the model to do what it announced and did not do |
| `CASTAWAY_NO_PLAN_SUGGESTION=1` | Do not suggest plan mode for large requests |
| `CASTAWAY_NO_PROFILE=1`, `CASTAWAY_NO_MAP=1` | Leave the project profile or the project map out of the prompt |
| `CASTAWAY_CHECK_TIMEOUT` | Time limit of each check command, in seconds (default 180) |
| `CASTAWAY_ALLOW_DOWNLOADS=1` | Let Pi use the network at startup |
| `CASTAWAY_SKILLS=1` | Let Pi advertise skills to the model on its own |
| `CASTAWAY_DUMP_REQUEST=<file>` | Write each request to a file, for debugging |

## Develop

```bash
npm install
npm test
npm run typecheck
npm start
```

## License

MIT. Built on [Pi](https://github.com/earendil-works/pi) (MIT).

---

## Português

Um agente de programação enxuto para **modelos locais**, construído sobre o [Pi](https://pi.dev). Feito para o Qwen no llama.cpp, e funciona com qualquer servidor local compatível com a API da OpenAI.

[English](#castaway) · **Português**

Modelos locais pequenos rendem bem quando o agente em volta não atrapalha: prompt curto, cache estável, erros claros e proteções. O Castaway é esse agente.

Antes da versão 0.0.3, o Castaway se chamava Cube4Qwen. As configurações em `~/.cube4qwen` são movidas sozinhas na primeira execução, e as variáveis `CUBE4QWEN_*` continuam valendo.

### O que ele faz

- **Contexto fixo pequeno.** Cerca de 1,4 mil tokens antes da sua primeira mensagem (o padrão do Pi é cerca de 2,7 mil): cerca de 1,05 mil do prompt de sistema compacto e das descrições de ferramentas mais curtas, mais 0,3 a 0,4 mil do perfil e do mapa do projeto. Medido no llama.cpp com o Qwen4, num projeto pequeno e num médio. Os seus arquivos de instrução entram por cima disso.
- **Instruções condensadas.** Seu `AGENTS.md` ou `CLAUDE.md` (com qualquer combinação de maiúsculas) é condensado uma vez pelo seu próprio modelo, você revisa o resultado, e só a versão aprovada é enviada.
- **Pergunta antes de agir.** Edições, arquivos novos e comandos perguntam antes. Comandos de leitura e testes nunca perguntam. Downloads, instalações, scripts que vêm com uma skill e qualquer coisa fora do projeto sempre perguntam. "Liberar todas as edições" e "liberar este tipo de comando" valem para a sessão, ou para sempre neste projeto (guardado na sua pasta de configuração, nunca no projeto, para que um repositório baixado não possa se pré-aprovar).
- **Pronto só depois dos checks.** Quando o modelo termina um pedido em que editou arquivos, o Castaway roda os checks do próprio projeto (verificação de tipos, testes, lint, achados em `package.json`, testes Python, `go.mod`, `Cargo.toml` ou `Makefile`). Se algum falha, o modelo recebe a saída e tem que corrigir ou explicar. Pergunta antes de rodar pela primeira vez.
- **Ler antes de editar, de verdade.** Editar ou sobrescrever um arquivo que o modelo não leu nesta sessão, ou que mudou desde a leitura, é recusado até ele ler o arquivo.
- **Saída longa, cortada.** Uma execução longa de testes ou build chega ao modelo como as primeiras falhas e o resumo; a saída completa fica num arquivo que ele pode ler se precisar.
- **Conhece o projeto.** O modelo recebe o tipo do projeto e os comandos reais (instalar, testar, verificar tipos, rodar) e um mapa curto de arquivos e símbolos principais, calculado uma vez por sessão para o cache do servidor se manter.
- **Mantém o modelo andando.** Raciocínio que anda em círculos é interrompido e o modelo é chamado a decidir. Uma chamada de ferramenta escrita como texto é executada, e uma resposta que só anuncia uma ação ("agora vou rodar os testes") volta para ser cumprida.
- **`/undo` do pedido inteiro.** Antes de cada pedido, a pasta do projeto é guardada num repositório git separado (o seu `.git` nunca é tocado). O `/undo` desfaz tudo o que o último pedido mudou, inclusive mudanças feitas por comandos.
- **Modos.** Shift+Tab alterna entre normal, plan e as suas skills. O plan só lê e propõe, e depois oferece executar; os passos aprovados ficam fixos acima do campo de texto e são marcados conforme o modelo avança, mesmo se a conversa for compactada. Qualquer [Agent Skill](https://agentskills.io) pode ser um modo, carregado só quando você o escolhe. Já vêm junto: `translate` (com glossário do projeto), `slides` (um arquivo HTML), `summarize`, `spec` (entrevista você antes de planejar), `debug` (reproduzir, isolar, uma hipótese por vez) e `review` (achados por severidade).
- **Amigo do cache.** Nada do começo da conversa é reescrito, então modelos híbridos como o Qwen mantêm o cache do prompt. Um aviso aparece quando um turno perde o cache.
- **Menos passos desperdiçados.** O modelo sabe quais comandos existem (`python3`, não `python`; ferramentas BSD no macOS). Edições que falham mostram o trecho mais parecido com os números das linhas. Chamadas de ferramenta com argumentos quase válidos (vírgula sobrando, `file_path` no lugar de `path`) são consertadas em vez de devolvidas. Os resultados de edição e escrita dizem o que mudou de fato, e uma resposta que afirma uma mudança que não aconteceu é sinalizada. A terceira chamada idêntica seguida é interrompida.
- **Vários servidores.** Adicione mais servidores de modelos com `/setup`, troque com `/server`, e deixe um modo usar o próprio modelo (`/mode model`), como um modelo mais rápido para depuração. Uma sessão pode planejar num servidor e executar o plano em outro: a conversa vai junto, e o primeiro pedido depois de cada troca é lido de novo, do início, pelo servidor que assume. O Castaway nunca troca de servidor sozinho: quando o servidor em uso não responde, ele pergunta o que fazer (com `-p` ou RPC, para com erro), e nada é enviado a outro lugar. Na partida só são consultados o servidor ativo e os que os seus modos usam; os demais são consultados, e aparecem no `/model`, quando você abre o `/server`.
- **Imagens.** Num servidor que as aceita (llama.cpp com `--mmproj`), uma imagem colada com Ctrl+V ou arrastada para o terminal é enviada como imagem, não como caminho, e aparece no campo de texto como `[image 1]`; apague a marca e a imagem não é enviada. Texto dentro de uma imagem é tratado como conteúdo, não como instrução.
- **Velocidade à vista.** O rodapé mostra a velocidade de escrita do último turno (tok/s) e quanto tempo o servidor levou para ler o prompt.
- **Silencioso por padrão.** O raciocínio fica recolhido (Ctrl+T mostra). Nenhum acesso à rede na inicialização.

### Testado com

| Máquina | Servidor | Modelo | Velocidade |
|---|---|---|---|
| MacBook Pro M5 Pro, 48 GB | llama.cpp | Qwen4-35B-A3B UD-Q4_K_XL | cerca de 58 tok/s |
| ASUS ROG Zephyrus G14 (RTX 4060, 8 GB) | llama.cpp | Qwen4-35B-A3B | cerca de 47 tok/s |

Planejar numa dessas máquinas e executar o plano na outra foi conferido numa sessão, as duas com contexto de 65.536 tokens: cerca de 50.000 tokens lidos no planejamento, uma compactação automática no caminho e duas trocas em cada direção.

Ollama e LM Studio são suportados a partir da documentação deles e conferidos só com servidores de teste, ainda não num servidor real.

### Requisitos

- Node.js 22.19 ou mais novo
- git (para o `/undo`)
- Um servidor de modelos local com API compatível com a OpenAI: `llama-server` do llama.cpp, LM Studio ou Ollama. Ele pode rodar em outra máquina.
- No Windows (experimental): [Git for Windows](https://git-scm.com/download/win). O Castaway roda em qualquer terminal (Windows Terminal, PowerShell, cmd), e os comandos do modelo rodam no Git Bash que vem com ele, com as mesmas regras de permissão. Os testes automatizados passam no Windows; uma sessão interativa completa ainda não foi conferida. A ferramenta PowerShell do Pi fica desligada e, se você a ligar, todo comando por ela pergunta.

### Instalação

```bash
npm install -g castaway-cli
castaway
```

Na primeira vez, ele pede o endereço do servidor e, se o servidor tiver, a chave de API (guardada em `~/.castaway/auth.json`, legível só por você, ou lida de `CASTAWAY_API_KEY`). O `/setup` repete a configuração.

### Uso

Abra numa pasta de projeto e peça o que precisa. As telas e mensagens do Castaway estão em inglês.

| Tecla ou comando | O que faz |
|---|---|
| Shift+Tab | Próximo modo: normal, plan, skills |
| `/mode` | Escolher um modo numa lista |
| `/undo` | Desfazer tudo o que o último pedido mudou |
| `/map` | Mostrar o mapa do projeto que o modelo vê, e atualizá-lo |
| `/checks` | Rodar os checks do projeto agora; `off` e `on` param e retomam a execução depois de edições |
| `/server` | Trocar de servidor de modelos, adicionar um, ou remover um (menu, ou `remove <nome>`) |
| `/plan` | O plano em execução; `clear` descarta |
| `/mode model` | Usar o modelo atual sempre que este modo for escolhido; `model clear` desfaz |
| `/permissions` | O que está liberado; `reset` limpa a sessão, `forget` apaga as regras salvas do projeto |
| `/instructions` | Arquivos de instrução condensados; `redo` condensa de novo |
| `/castaway` | Modelo, contexto e chave de cada servidor |
| `/thinking` | Nível de raciocínio; `off` desliga o raciocínio de verdade no llama.cpp |
| `/exit` | Fecha o Castaway (igual ao `/quit`) |
| Ctrl+T | Mostrar ou esconder o raciocínio |

As skills são lidas de `.castaway/skills`, `.agents/skills` e `.claude/skills`, no projeto e na sua pasta pessoal. Uma skill sua com o mesmo nome substitui a que vem junto, depois que você a aprova.

Na primeira vez que você escolhe uma skill que não veio com o Castaway, ele mostra de onde ela vem, os scripts da pasta e sinais de alerta (instruções para rodar algo, uso de rede, instalações, programas compilados), e pergunta antes de usar. Pergunta de novo sempre que os arquivos da skill mudam. As aprovações ficam na sua pasta de configuração. Skills que vêm dentro de um projeto ficam fora do Shift+Tab até você revisá-las com `/mode <nome>`.

### Variáveis de ambiente

| Variável | Efeito |
|---|---|
| `CASTAWAY_API_KEY` | Chave de API do servidor; vale mais que a chave guardada |
| `CASTAWAY_HOME` | Pasta de configuração (padrão `~/.castaway`) |
| `CASTAWAY_AUTO_APPROVE=1` | Execuções não interativas podem editar e rodar comandos dentro do projeto |
| `CASTAWAY_ALL_CONTEXT=1` | Envia todos os arquivos de instrução que o Pi encontrar, não só os selecionados |
| `CASTAWAY_FULL_TOOLS=1` | Mantém as descrições completas das ferramentas do Pi |
| `CASTAWAY_NO_REPAIR=1` | Desliga os consertos de edição, escrita e chamadas de ferramenta |
| `CASTAWAY_NO_CHECKS=1` | Não roda os checks do projeto depois de edições |
| `CASTAWAY_NO_READ_FIRST=1` | Não exige leitura antes de uma edição |
| `CASTAWAY_NO_TRIM=1` | Envia a saída longa de comandos ao modelo sem cortar |
| `CASTAWAY_NO_MID_SYSTEM=1` | Reescreve a primeira mensagem de sistema quando uma seção do prompt muda, em vez de acrescentar a atualização no fim |
| `CASTAWAY_NO_SAMPLING=1` | Não envia valores de amostragem; valem os padrões do servidor |
| `CASTAWAY_NO_WATCHDOG=1` | Não interrompe raciocínio que se repete |
| `CASTAWAY_NO_IMAGE_ATTACH=1` | Deixa caminhos de imagem na mensagem como texto, sem anexar a imagem |
| `CASTAWAY_NO_IMAGE_MARKERS=1` | Mantém o campo de texto do Pi: a imagem aparece como caminho até o envio |
| `CASTAWAY_NO_FOLLOW_THROUGH=1` | Não pede ao modelo que cumpra o que anunciou e não fez |
| `CASTAWAY_NO_PLAN_SUGGESTION=1` | Não sugere o modo plan para pedidos grandes |
| `CASTAWAY_NO_PROFILE=1`, `CASTAWAY_NO_MAP=1` | Deixa o perfil ou o mapa do projeto fora do prompt |
| `CASTAWAY_CHECK_TIMEOUT` | Tempo limite de cada comando de check, em segundos (padrão 180) |
| `CASTAWAY_ALLOW_DOWNLOADS=1` | Deixa o Pi usar a rede na inicialização |
| `CASTAWAY_SKILLS=1` | Deixa o Pi anunciar as skills ao modelo por conta própria |
| `CASTAWAY_DUMP_REQUEST=<arquivo>` | Grava cada requisição num arquivo, para depuração |

### Desenvolvimento

```bash
npm install
npm test
npm run typecheck
npm start
```

### Licença

MIT. Construído sobre o [Pi](https://github.com/earendil-works/pi) (MIT).
