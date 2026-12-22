# Cube4Qwen

Um agente de programação enxuto para **modelos locais**, construído sobre o [Pi](https://pi.dev). Feito para o Qwen no llama.cpp, e funciona com qualquer servidor local compatível com a API da OpenAI.

[English](README.md)

Modelos locais pequenos rendem bem quando o agente em volta não atrapalha: prompt curto, cache estável, erros claros e proteções. O Cube4Qwen é esse agente.

## O que ele faz

- **Contexto fixo pequeno.** Cerca de 1,4 mil tokens antes da sua primeira mensagem (o padrão do Pi é cerca de 2,7 mil): prompt de sistema compacto e descrições de ferramentas mais curtas.
- **Instruções condensadas.** Seu `AGENTS.md` ou `CLAUDE.md` é condensado uma vez pelo seu próprio modelo, você revisa o resultado, e só a versão aprovada é enviada.
- **Pergunta antes de agir.** Edições, arquivos novos e comandos perguntam antes. Comandos de leitura e testes nunca perguntam. Downloads, instalações e qualquer coisa fora do projeto sempre perguntam. "Liberar todas as edições" e "liberar este tipo de comando" valem para a sessão.
- **`/undo` do pedido inteiro.** Antes de cada pedido, a pasta do projeto é guardada num repositório git separado (o seu `.git` nunca é tocado). O `/undo` desfaz tudo o que o último pedido mudou, inclusive mudanças feitas por comandos.
- **Modos.** Shift+Tab alterna entre normal, plan e as suas skills. O plan só lê e propõe, e depois oferece executar. Qualquer [Agent Skill](https://agentskills.io) pode ser um modo, carregado só quando você o escolhe. Já vêm junto: `translate` (com glossário do projeto), `slides` (um arquivo HTML) e `summarize`.
- **Amigo do cache.** Nada do começo da conversa é reescrito, então modelos híbridos como o Qwen mantêm o cache do prompt. Um aviso aparece quando um turno perde o cache.
- **Menos passos desperdiçados.** O modelo sabe quais comandos existem (`python3`, não `python`; ferramentas BSD no macOS). Edições que falham mostram o trecho mais parecido com os números das linhas. A terceira chamada idêntica seguida é interrompida.
- **Silencioso por padrão.** O raciocínio fica recolhido (Ctrl+T mostra). Nenhum acesso à rede na inicialização.

## Requisitos

- Node.js 22.19 ou mais novo
- git (para o `/undo`)
- Um servidor de modelos local com API compatível com a OpenAI: `llama-server` do llama.cpp, LM Studio ou Ollama

## Instalação

```bash
npm install -g cube4qwen
cube4qwen
```

Na primeira vez, ele pede o endereço do servidor e, se o servidor tiver, a chave de API (guardada em `~/.cube4qwen/auth.json`, legível só por você, ou lida de `CUBE4QWEN_API_KEY`). O `/setup` repete a configuração.

## Uso

Abra numa pasta de projeto e peça o que precisa.

| Tecla ou comando | O que faz |
|---|---|
| Shift+Tab | Próximo modo: normal, plan, skills |
| `/mode` | Escolher um modo numa lista |
| `/undo` | Desfazer tudo o que o último pedido mudou |
| `/permissions` | O que esta sessão libera; `reset` volta a perguntar |
| `/instructions` | Arquivos de instrução condensados; `redo` condensa de novo |
| `/cube4qwen` | Servidor, modelo, contexto e chave |
| `/thinking` | Nível de raciocínio, quando o modelo tem níveis |
| Ctrl+T | Mostrar ou esconder o raciocínio |

As skills são lidas de `.cube4qwen/skills`, `.agents/skills` e `.claude/skills`, no projeto e na sua pasta pessoal. Uma skill sua com o mesmo nome substitui a que vem junto.

## Variáveis de ambiente

| Variável | Efeito |
|---|---|
| `CUBE4QWEN_API_KEY` | Chave de API do servidor; vale mais que a chave guardada |
| `CUBE4QWEN_HOME` | Pasta de configuração (padrão `~/.cube4qwen`) |
| `CUBE4QWEN_AUTO_APPROVE=1` | Execuções não interativas podem editar e rodar comandos dentro do projeto |
| `CUBE4QWEN_ALL_CONTEXT=1` | Envia todos os arquivos de instrução que o Pi encontrar |
| `CUBE4QWEN_FULL_TOOLS=1` | Mantém as descrições completas das ferramentas do Pi |
| `CUBE4QWEN_NO_REPAIR=1` | Desliga os consertos de edição e escrita |
| `CUBE4QWEN_ALLOW_DOWNLOADS=1` | Deixa o Pi usar a rede na inicialização |
| `CUBE4QWEN_SKILLS=1` | Deixa o Pi anunciar as skills ao modelo por conta própria |
| `CUBE4QWEN_DUMP_REQUEST=<arquivo>` | Grava cada requisição num arquivo, para depuração |

## Desenvolvimento

```bash
npm install
npm test
npm run typecheck
npm start
```

## Licença

MIT. Construído sobre o [Pi](https://github.com/earendil-works/pi) (MIT).
