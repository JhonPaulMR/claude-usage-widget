# Claude Usage Widget

Widget para Windows que mostra, em tempo real, quanto você já usou dos limites do Claude: a **sessão de 5 horas** e o **limite semanal**. Fica na borda direita da tela (modo clássico) ou, no **modo mascote**, anda sobre a barra de tarefas — agora com **filhos do Claude**, **animações por reação**, **Modo de Caça (e variante Contra-ataque)**, **avisos de conversas do Claude Code** e **renovação automática via OAuth direto**.

  <img width="177" height="400" alt="image" src="https://github.com/user-attachments/assets/19a2943c-7ed8-4f82-944b-27a2db5d14b0" />
  <img width="362" height="400" alt="image" src="https://github.com/user-attachments/assets/ae8e78c1-ae76-4951-a8ca-0551b6cf3935" />




## Requisitos
- Windows 10 ou 11
- Claude Code instalado e com login feito (o widget lê o login dele; não pede senha)

## Instalar
1. Baixe o instalador na aba [Releases](https://github.com/JhonPaulMR/claude-usage-widget/releases) (ou gere localmente com `npm install` e `npm run dist`).
2. Execute **`Claude Usage Widget Setup 0.3.0.exe`**. A instalação é automática e o widget abre sozinho.
3. Na primeira execução ele já fica configurado para **iniciar com o Windows**.

> O Windows pode mostrar o aviso "SmartScreen" porque o instalador não é assinado. Clique em *Mais informações* → *Executar assim mesmo*.

## De onde vêm os dados e renovação automática
O widget lê o login do Claude Code (`~/.claude/.credentials.json`) a cada consulta e pergunta à Anthropic o seu uso atual. Isso **não gasta cota**. O token nunca é gravado em log nem enviado a terceiros.

- **Renovação automática de token (v0.3.0):**
  1. **OAuth direto (Degrau 0):** tenta renovar silenciosamente via `refresh_token` sem abrir terminal e sem gastar cota (inclusive proativamente quando faltam menos de 5 minutos para vencer, ou em erros HTTP `401`/`403`).
  2. **Fallback CLI:** se o OAuth direto não bastar, usa `claude auth status` e, se permitido nas configurações, uma requisição mínima via Claude Code (sem travar quando há outro Claude Code aberto).
  3. Também há o botão **"Renovar token agora"** nas configurações.
- **Limite de consultas ou servidor fora:** o estado aparece no painel ("limitado", "servidor fora", "sem conexão") com a contagem para a próxima tentativa.
- O endpoint de uso não é documentado oficialmente e pode mudar. Se aparecer **"formato inesperado"**, o ajuste fica em `src/main/usageProvider.js`.

## Modo clássico

### Aba recolhida
Dois medidores na borda direita: **5H USAGE** e **WEEK USAGE**, com a porcentagem usada. A cor do anel indica o nível:

| Cor | Uso |
|---|---|
| Verde | abaixo de 60% |
| Âmbar | de 60% a 85% |
| Vermelho | acima de 85% (pulsa acima de 90%) |
| Cinza | sem conexão, sessão expirada ou erro (mostra o último valor) |

Nas configurações dá para escolher o que aparece na aba: sessão, semanal, contagem do reset, previsão e um gráfico pequeno.

### Interações
- **Passar o mouse:** o painel abre com os detalhes e recolhe ao tirar o mouse.
- **Clicar:** fixa o painel aberto (um ponto laranja aparece). Clique de novo para soltar.
- **Arrastar para cima ou para baixo:** muda a posição vertical, salva por monitor.
- **Botão direito:** abre o menu.
- **Atalho `Ctrl+Alt+U`:** oculta ou mostra o widget.

### Painel aberto
Para cada limite:
- porcentagem e barra de progresso;
- **tempo até o reset** (contagem ao vivo) e o horário do reset;
- **previsão em faixa**, por exemplo "acaba entre **14:20** e 15:10" ou "não deve acabar nesta sessão". A hora em destaque é a pessimista (ritmo dos últimos 20 minutos de uso); a outra é a otimista (média da janela). Depois de 7 dias de histórico, a pessimista também considera os seus horários de uso forte;
- **gráfico** do uso na janela atual, com uma linha pontilhada projetando a previsão;
- limites por modelo, quando o seu plano tiver.

## Modo mascote
Troque em **Configurações → Modo de exibição** ou no menu. As abas da borda somem e o mascote em pixel art passa a mostrar o estado do uso com animações fluidas de **andar, segurar e cair específicas para cada reação**:

![Poses do mascote](docs/mascote-poses.png)

| Emoção | Quando |
|---|---|
| Feliz | ritmo tranquilo |
| Cansado | semanal acima de 50% |
| Preocupado | a previsão pessimista acaba antes do reset |
| Confuso | sem dados (sem conexão, token expirado, limite de consultas longo) |
| Tonto | ao chacoalhar com o mouse e soltar (estrelas girando por 6s; `morto` é imune) |
| Morto | limite atingido; revive no reset |

### Interações e recursos do mascote
- **Passeio e física:** anda sobre a barra de tarefas, atravessa para os monitores marcados, cai com gravidade ao ser solto no ar e fica parado quando há aplicativo em tela cheia.
- **Pose exclusiva ao segurar:** animação própria enquanto é arrastado pelo mouse, mudando para a animação de queda ao soltar.
- **Chacoalhar com o mouse:** ao sacudir bastante o mascote durante o arraste e soltá-lo, ele fica **tonto com estrelas girando** por 6 segundos e depois volta à reação anterior (na reação `morto`, nada acontece).
- **Filhos do Claude (múltiplos mascotes):** adicione quantos filhos quiser nas configurações (com **limite automático de proteção de desempenho** calculado para o seu PC), com **cores aleatórias distintas**, **tamanho ajustável de 50% a 100%**, **física de colisão** para não ficarem um em cima do outro e reações individuais pelo botão direito.
- **Seguir o mouse em formação (`Ctrl+Alt+M`):** por padrão só o principal segue o mouse; clique com o **botão do scroll (meio)** em qualquer mascote (pai ou filho) para marcar/desmarcar quem vai até o mouse — vários mascotes correm juntos e param alinhados lado a lado sem se travar.
- **Barra de vida:** em cima do mascote, mostra o que resta da sessão (grossa) e da semana (fina, azul).
- **Balão de consumo e sons:** clicar em qualquer mascote abre o painel completo (com fechamento automático configurável, padrão **10s**) acompanhado de um som sutil. Alertas e avisos de conversa também emitem sons suaves próprios.
- **Recuperação automática pós-bloqueio:** ao bloquear a tela (`Win+L`), suspender ou sair da caçada, os mascotes se recuperam sozinhos e continuam 100% arrastáveis.

## Modo de Caça ao Claude (e variante Contra-ataque)
Ative ou desative a qualquer momento no modo mascote pelo atalho **`Ctrl+Alt+H`** (editável nas configurações) ou encerre com **`Esc`**.

![Modo de Caça ao Claude](docs/hunt-mode.png)

- **Overlay transparente em tela cheia (60 fps):** captura os cliques sem acertar os programas atrás, com efeitos sonoros próprios para cada arma e impacto.
- **4 armas animadas** (troque pela rodinha do mouse, teclas **`1`–`4`** ou barra superior):
  1. **Chicote** — estalo elástico em curva S com onda sônica e empurrão alto.
  2. **Pistola** — ferrolho com *blowback*, mira tática, clarão, fumaça, cápsula saltando e projétil rápido.
  3. **Faca** — lâmina curva metálica com corte em crescente rápido.
  4. **Martelo** — marreta pesada com rachaduras radiais, ondas de choque e atordoamento.
- **Vida configurável:** jogue sem perda de vida (caçada livre até desligar) ou com **vida definida por mascote** (10 a 500; ao nocautear todos a caçada encerra automaticamente e volta ao modo normal).
- **Variante Contra-ataque (Claude vs. Cursor):** ativável nas configurações! O Claude e cada filho recebem uma **arma aleatória** e passam a perseguir e atacar o seu cursor (que também pode ter vida infinita ou definida de 10 a 500).

## Avisos de conversas do Claude
Ative em **Configurações → Conversas do Claude**:
- Monitora automaticamente as sessões do Claude Code em `~/.claude/projects/` e faz o mascote avisar no balão quando o Claude termina de responder ou conclui tarefas/agentes.
- **Distribuição pai e filhos:** com 1 conversa ativa, apenas o Claude principal fala; com várias conversas em paralelo, os filhos assumem os avisos das conversas extras.
- **Balão clicável:** clicar na mensagem abre/foca a janela do **Claude Code** ou o **Claude Desktop** (definido nas configurações).
- **Hooks nativos opcionais:** botão em 1 clique nas configurações para instalar/remover hooks leves (`Stop`, `SubagentStop`, `Notification`) no `~/.claude/settings.json` para avisos instantâneos, sem sobrescrever seus hooks existentes.

## Configurações
Botão direito no widget, no mascote ou no ícone da bandeja → **Configurações**. Cada opção vale na hora.

![Janela de Configurações](docs/settings.png)

- **Atualização:** intervalo de 30 s, 1, 2 ou 5 min, diagnóstico e registro.
- **Modo de exibição:** clássico ou mascote; passeio/fixo, frequência, reação, atalho de chamar, quem segue o mouse, quantidade e tamanho dos filhos, tempo de fechamento do balão de consumo, barra de vida e notificações.
- **Modo de caça ao Claude:** atalho, botão iniciar/parar, vida definida dos mascotes, variante Contra-ataque e vida do cursor.
- **Conversas do Claude:** ligar/desligar falas, destino ao clicar (Claude Code ou Claude Desktop) e instalar/remover hooks nativos.
- **Gráficos, Modo compacto, Alertas, Token e consumo, Aparência e sistema.**

## Desinstalar
*Configurações do Windows → Aplicativos → Claude Usage Widget → Desinstalar.*

## Desenvolvimento
```bash
npm install
npm start             # abre com dados reais
npm run demo          # abre com dados simulados
npm run probe         # mostra a estrutura da resposta do endpoint de uso (sem imprimir o token)
npm test              # testes unitários (135 testes)
npm run mascot:sheet  # gera docs/mascote-poses.png
npm run dist          # gera o instalador em dist/
```

Opções de desenvolvimento do `electron .`: `--perf` (mede a animação), `--settings` (abre as configurações ao iniciar) e `--split-display[=40]` (divide a tela em dois monitores falsos; o número deixa o chão do segundo mais alto).

Estrutura: `src/main` (janelas, bandeja, consulta, renovação OAuth/CLI, histórico, previsão, mascotes, Modo de Caça, monitor de conversas e alertas), `src/renderer` (interfaces) e `src/shared` (cálculos, formatação, sprites e sons sintéticos Web Audio). Toda a comunicação de uso fica em `src/main/usageProvider.js`. As decisões e o histórico das etapas estão em [PLANO.md](PLANO.md).

## Limitações conhecidas
- O widget pode ficar escondido atrás de apps em tela cheia (jogos, vídeos).
- O endpoint de uso é não documentado. Confira os termos de uso da Anthropic antes de depender dele no dia a dia.
- O histórico fica na pasta de dados de cada PC; em outro PC a previsão começa do zero.
- O desenho do mascote segue o mascote do Claude Code e é para uso pessoal.
