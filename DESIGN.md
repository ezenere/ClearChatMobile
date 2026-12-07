# DESIGN.md — design system do ClearChat Mobile

O mesmo design system do app desktop (`../ClearChatDesktop/DESIGN.md`), levado ao celular. Referência
visual: o OpenBot (openbot.run) — o app desktop e as regras do app mobile dele (superfícies agrupadas
neutras, sem uppercase, separadores recuados, ação neutra de alto contraste). **Divergências
intencionais** (as mesmas do desktop): o padrão é escuro + violeta (`#904fcc`), o texto sobre a cor do
tema é sempre branco e a resposta do assistente não tem balão. O design system é **só visual**: mudar
estilo nunca muda opções, textos, fluxos, `testID` ou nomes acessíveis.

## 1. Princípios

1. **Hierarquia por superfície, não por borda.** Moldura (`frame`) < folha (`bg`) < superfície
   (`surface`) < elevado (`elevated`). Bordas existem, mas quase somem (8% do texto).
2. **Uma folha arredondada sobre a moldura** (a cara do desktop no celular). A barra de status e o
   cabeçalho da tela ficam na moldura; o conteúdo vive numa folha (`bg`) com os cantos de cima
   arredondados (`radius.sheet` = 24) que começa logo abaixo do cabeçalho e vai até a borda de baixo
   da tela (o recuo inferior fica dentro da folha). Tela sem cabeçalho (entrar, desbloquear): a folha
   começa abaixo da barra de status.
3. **Controles em pílula, conteúdo em raio 12–16.** Botões de ícone, chips, busca, FAB e seletor de
   cor são pílulas; botões e campos têm raio 12; cards e grupos, 16; balões, 22; a folha e as folhas
   de baixo, 24. O pé da tela (composer, barra da chamada, botão principal) não tem raio: é uma faixa
   de ponta a ponta (§4 "Barra fixa embaixo").
4. **Ação neutra de alto contraste, cor do tema para estado.** Enviar e "Novo chat" (FAB) usam `action`
   (quase branco no escuro, quase preto no claro). A cor do tema (`accent`) marca seleção, switches
   ligados, links, o botão primário e os balões do usuário.
5. **Toque instantâneo, movimento nas entradas.** Pressionar troca o fundo na hora (`hover` /
   `active`); botões encolhem um pouco (escala .97). O que anima: folhas de baixo e diálogos (240 ms),
   toasts e conteúdo que entra.
6. **Sem uppercase, sem gradiente, sem sombra decorativa.** Rótulos de seção em caixa normal. Sombra
   só no que flutua (folha de baixo, diálogo, toast, FAB, menu). No claro, a separação vem da cor da
   superfície.
7. **Densidade de toque.** Alvos de 36 (pequeno) / 40–44 (ícone) / 48 (botão e campo) / 52+ (linha);
   texto de 12–17; espaçamento em múltiplos de 4.

## 2. Tokens

Fonte única da paleta: `@shared/appearance` (vendorado do desktop — os mesmos neutros, cores do tema e
regras de contraste). `src/ui/theme.ts` converte a paleta em cores do React Native (`nativeColors`; o
desktop usa `color-mix`, aqui os translúcidos viram `rgba`). **Nunca use cor crua num componente**
(`#hex`, `rgba()`, `'white'`): use um token. Exceções documentadas: mídia e identidade (prévia de cor
do seletor de tema, ícones de marca, câmera/QR).

### 2.1 Como usar

```tsx
import { makeStyles, radius, spacing, useTheme } from '@/ui/theme'

const useStyles = makeStyles((c) => ({
  row: { backgroundColor: c.surface, borderRadius: radius.lg, padding: spacing.lg },
  title: { color: c.fg, fontSize: 16 }
}))

export function Linha() {
  const styles = useStyles() //        estilos do tema atual (re-renderiza na troca)
  const { colors: c } = useTheme() //  cores soltas (ícones, props de cor)
  return <View style={styles.row}>…<Ionicons color={c.subtle} … /></View>
}
```

- Todo componente que desenha cor chama `useStyles()` e/ou `useTheme()`. Cor do tema **nunca** fica
  em constante de módulo (`const V = { bg: colors.accent }` no topo do arquivo não acompanha a troca):
  vira função das cores (`variants(c)`) chamada no render.
- Função auxiliar que não é componente recebe as cores (`c: Colors`) ou os estilos por parâmetro.
- Lista virtualizada (`FlashList`/`FlatList`) passa `extraData` com `theme.version` (ou o próprio tema)
  para as células redesenharem na troca.
- `getTheme()` só em código imperativo fora do render (barra de status, sistema).

### 2.2 Cores (`Colors`)

| Token                                      | Papel                                         | Escuro (padrão)                   | Claro                             |
| ------------------------------------------ | --------------------------------------------- | --------------------------------- | --------------------------------- |
| `frame`                                    | barra de status e cabeçalho das telas         | `#0d0d0d`                         | `#e8e8eb`                         |
| `bg`                                       | folha: conversa, listas, formulários          | `#1a1a1a`                         | `#f5f5f6`                         |
| `surface`                                  | cards, grupos, composer, item ativo           | `#212121`                         | `#ffffff`                         |
| `control`                                  | campos                                        | `#232323`                         | `#ffffff`                         |
| `elevated`                                 | folhas de baixo, diálogos, menus, toasts      | `#242424`                         | `#ffffff`                         |
| `hover` / `active`                         | pressionado / selecionado (6% / 10% do texto) |                                   |                                   |
| `border` / `borderStrong`                  | 8% / 13% do texto                             |                                   |                                   |
| `fg`                                       | texto principal                               | `#ffffff`                         | `#141414`                         |
| `muted`                                    | texto secundário (rótulos, botão ghost)       | `#c6c6c6`                         |                                   |
| `subtle`                                   | descrições, ícones, placeholders              | `#979797`                         | `#6b6b70`                         |
| `faint`                                    | horas, chevrons, decoração                    | `#727272`                         |                                   |
| `accent`                                   | cor do tema (preenchimento)                   | `#904fcc`                         |                                   |
| `accentStrong`                             | cor do tema como texto/ícone legível          | `#b474f4`                         | `#7d3bb7`                         |
| `accentSoft` / `accentBorder`              | fundo suave / anel da cor do tema             |                                   |                                   |
| `accentHover`                              | preenchimento pressionado                     |                                   |                                   |
| `onAccent`                                 | texto/ícone sobre `accent`                    | `#ffffff`                         |                                   |
| `action` / `onAction`                      | ação neutra (enviar, FAB "novo")              | `#f0f0f0` / `#141414`             | `#1c1c1e` / `#ffffff`             |
| `bubble` / `onBubble`                      | balão do usuário (Sólido / Suave / Clássico)  | = `accent`                        |                                   |
| `success` / `warning` / `danger` (+`Soft`) | estado (texto e ícone) e fundo suave (12–15%) | `#31cf76` / `#ff9412` / `#ff6069` | `#187a41` / `#9c5200` / `#c0141d` |
| `info` / `infoSoft`                        | informativo = cor do tema                     |                                   |                                   |
| `overlay`                                  | véu atrás de diálogos e folhas de baixo       | preto 60%                         | `#141414` 28%                     |
| `codeBg` / `codeInline`                    | bloco de código na folha / código inline      | = `surface` / `fg`                |                                   |

Estado suave = `successSoft`, `warningSoft`, `dangerSoft`, `accentSoft`; `toneColors(c)` dá os três
(texto, fundo, anel) de um tom. Bordas e pressionados são translúcidos: funcionam sobre qualquer
superfície, inclusive dentro de balões coloridos.

### 2.3 Escalas (`spacing`, `radius`, `type`)

| Escala | Valores                                                                                                                                                                             |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Espaço | 4 `xs` · 8 `sm` · 12 `md` · 16 `lg` · 24 `xl` · 32 `xxl`                                                                                                                            |
| Raio   | 8 `sm` (linhas, chips quadrados) · 12 `md` (botões, campos, blocos) · 16 `lg` (cards, grupos, composer) · 22 `xl` (balões) · 24 `sheet` (folha, folhas de baixo, diálogos) · `pill` |
| Altura | 36 (botão sm, segmentado) · 40 (botão de ícone) · 48 (botão, campo, busca) · 52+ (linha de lista)                                                                                   |
| Texto  | 12 metadados · 13 rótulos e legendas · 14 descrições · 16 corpo, títulos de linha e mensagens · 17 título do cabeçalho · 22 título de página · 30 título grande                     |
| Peso   | 400 corpo e títulos de linha · 500 rótulos, nomes e botões · 600 títulos · 700 título grande                                                                                        |
| Ícone  | 16 em linha de texto · 18–20 em linhas e botões · 22 no cabeçalho · 24 no FAB (Ionicons, `-outline` em controles)                                                                   |

### 2.4 Movimento

| O quê                    | Como                                                  |
| ------------------------ | ----------------------------------------------------- |
| Pressionar               | fundo `hover`/`active` na hora; botões com escala .97 |
| Folha de baixo / diálogo | 240 ms, sobe e esmaece; véu `overlay` esmaece junto   |
| Toast                    | sobe 8 px com fade (240 ms)                           |
| Navegação                | a do stack (deslizar da direita; Novo chat de baixo)  |
| Troca de tema            | na hora (sem animação); a barra de status acompanha   |

Com "Reduzir movimento" do sistema, só fade.

## 3. Temas (Configurações → Aparência)

Mesmas escolhas do desktop, com os mesmos ids (`@shared/appearance`), **locais do aparelho** (não
sincronizam; kv `ui.appearance`, lido de forma síncrona — a primeira tela já sai na cor certa):

- **Tema**: Sistema · Claro · Escuro (Sistema segue o celular ao vivo). O app passa o esquema aos
  componentes nativos (`Appearance.setColorScheme`: diálogos, teclado, seletores).
- **Cor do tema**: 12 cores (Vermelho → Rosa, mais Grafite). Padrão Violeta.
- **Fundo tingido**: moldura, folha e superfícies com um toque do matiz (croma baixo).
- **Seus balões**: Sólido · Suave · Clássico.
- **Prévia**: miniatura da conversa (moldura, folha, balão, resposta, composer) no tema atual.

## 4. Shell

- **`Screen`** (`src/ui/Screen.tsx`): fundo `frame`; o `header` fica na moldura, abaixo da barra de
  status; o corpo é a folha (`bg`, cantos de cima `radius.sheet`, `overflow: hidden`). O conteúdo que
  rola encosta na folha; o recuo inferior (barra de gestos) fica dentro dela.
- **`ScreenHeader`**: 56 px na moldura. Voltar = botão de ícone 40 redondo (`chevron-back` 24, `fg`,
  pressionado `hover`). Título 17/600 `fg` centralizado (ou à esquerda com subtítulo 13 `subtle`).
  Ações à direita = botões de ícone 40 redondos, ícone 22 `fg` (secundário `subtle`).
- **Título grande** (lista de chats): 30/700 `fg` na moldura, à esquerda, com as ações à direita.
- **Barra de status**: ícones claros no escuro e escuros no claro (`StatusBar style` segue o
  esquema); a cor do sistema por trás (`expo-system-ui`) = `frame`.
- **Barra fixa embaixo** (`ui/BottomBar.tsx`): o próprio elemento é o pé da tela, de ponta a ponta,
  sem borda, sem cantos e sem margem, e a cor dele desce até a borda da tela (o recuo da barra de
  gestos fica dentro dele e some com o teclado — a barra encosta no teclado). Vale para o composer e a
  barra da chamada (§6) e para o botão principal (`BottomBarButton`, salvar / começar conversa): a
  faixa inteira é o botão, `accent` + texto 16/600 `onAccent`, 56 de altura acima do recuo,
  pressionado `accentHover`, desativado `accent` misturado à folha (sólido) com o texto a 60%. Com a
  ação secundária: as duas faixas lado a lado, a secundária `surface` + `fg` à esquerda.
- **FAB** (novo chat): 56 redondo, `action` + ícone `onAction` 24, sombra leve, 16 px das bordas.

## 5. Componentes

| Componente                              | Especificação                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Button`                                | raio 12, 500, sem borda, escala .97 ao pressionar; md 48 (16 px) / sm 36 (14 px, raio 10). primary `accent` + `onAccent` (pressionado `accentHover`); secondary `hover` + `fg` (pressionado `active`); ghost transparente + `muted` (pressionado `hover`); danger `dangerSoft` + `danger`; dangerGhost transparente + `danger`; warning `warningSoft` + `warning`. Desabilitado: opacidade .42.                                                                                     |
| `TextButton`                            | link: 15/500 `accentStrong` (muted/danger nos tons), sem fundo.                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `IconButton`                            | 40 redondo (sm 32), ícone 22 (sm 18) `fg` ou `subtle`, pressionado `hover`; `tone="danger"`.                                                                                                                                                                                                                                                                                                                                                                                        |
| `TextField`                             | rótulo 13/500 `muted`; caixa 48, raio 12, `control`, borda 1 `borderStrong`; foco = borda `subtle` (sem cor do tema); erro = borda `danger`; texto 16 `fg`; placeholder `faint`; ícone 18 `subtle`.                                                                                                                                                                                                                                                                                 |
| Busca (`SearchField`)                   | pílula de 44, `surface`, sem borda, lupa 18 `subtle`, texto 16.                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `Switch`                                | próprio (igual nas duas plataformas): trilho 46×28 pílula; desligado `active` + anel `borderStrong`, bolinha `fg`; ligado `accent`, bolinha `onAccent` (branca).                                                                                                                                                                                                                                                                                                                    |
| Segmentado                              | trilho `hover` raio 12 padding 3; item 34 raio 9, 14/500 `muted`; selecionado `active` + `fg` (claro: `surface` + sombra leve). Sem borda.                                                                                                                                                                                                                                                                                                                                          |
| `Chip`                                  | pílula de 24, fundo suave do tom (`hover`, `accentSoft`, `successSoft`…), 12/500, sem borda.                                                                                                                                                                                                                                                                                                                                                                                        |
| Grupo (`Card`, grupos de Configurações) | `surface`, raio 16, **sem borda**, `overflow: hidden`. Linhas ≥ 52 px, padding 12×16, título 16/400 `fg`, descrição 14 `subtle`, separador hairline `border` recuado (16, ou alinhado ao texto quando há ícone). Lista de N itens = um grupo com N linhas, nunca N cards. Dentro de folha de baixo ou diálogo (`elevated`) o grupo usa `hover` — automático pelo `SurfaceContext` (`src/ui/surface.ts`), que `Sheet` e `Dialog` fornecem; grupos próprios devem ler `useSurface()`. |
| Rótulo de seção                         | 13/500 `subtle`, caixa normal (sem uppercase), 4 px de recuo, 8 px até o grupo, 24 px entre seções.                                                                                                                                                                                                                                                                                                                                                                                 |
| Tile de ícone                           | 32 raio 8, fundo `hover`, ícone 18 `subtle` (neutro, não a cor do tema); perigo: `dangerSoft` + `danger`.                                                                                                                                                                                                                                                                                                                                                                           |
| `Banner` / alerta                       | raio 12, padding 12×14, fundo do tom (`toneColors(c)[tom].bg`), **sem borda**, ícone 18 na cor do tom, texto 14 `fg`.                                                                                                                                                                                                                                                                                                                                                               |
| Folha de baixo (`Sheet`)                | `elevated`, cantos de cima 24, puxador 36×5 `borderStrong`, título 17/600, véu `overlay`, sombra.                                                                                                                                                                                                                                                                                                                                                                                   |
| `Dialog`                                | `elevated`, raio 24, padding 24, título 18/600, texto 15 `muted`, ações em linha (gap 8).                                                                                                                                                                                                                                                                                                                                                                                           |
| `Toast`                                 | `elevated`, raio 16, sombra, 14 `fg`, ícone do tom; erro com anel `danger` 1 px.                                                                                                                                                                                                                                                                                                                                                                                                    |
| Spinner                                 | `ActivityIndicator` `subtle` (ou `accentStrong` em destaque) + 14 `muted`.                                                                                                                                                                                                                                                                                                                                                                                                          |
| Confirmação destrutiva                  | `Dialog` com "Cancelar" (secondary) + "Apagar" (danger), ou item `danger` em menu. Nunca bloco vermelho cheio.                                                                                                                                                                                                                                                                                                                                                                      |
| Selos e metadados                       | `Chip` (pílula); metadado sem estado = texto 12 `subtle` com " · ". Mono só no que o usuário copia.                                                                                                                                                                                                                                                                                                                                                                                 |

## 6. Chat

- **Mensagens**: corpo 16/24 na folha, padding lateral 16, 12 px entre mensagens.
- **Janela de mensagens** (= desktop, pedido do usuário 2026-12-07; `src/chat/useMessageWindow.ts`,
  passos em `src/chat/windowSteps.ts`, tamanhos de `src/vendor/renderer/messageWindow.ts`): a lista
  recebe só as últimas 40 linhas ao abrir; o resto entra 40 por vez **antes** de você chegar à ponta
  (folga de ~8 telas), sem pular. Subindo, passando de 120 linhas saem as de baixo; descendo de volta,
  entram as de baixo até o fim e, lá, preso ao fim, saem as de cima. Uma ponta por troca; montar acima
  só com o dedo na tela ou com a lista parada (no arremesso a correção de posição do FlashList se
  perde no Android). O trilho é calculado só sobre a janela.
- **Rolagem** (= desktop, pedido do usuário 2026-12-07; regras puras em `src/chat/follow.ts`, medida
  e rolagem em `useMessageWindow`, espaço em `src/chat/FollowSpacer.tsx`):
  - **Enviar**: a sua mensagem sobe até o **topo** da tela (rolagem animada nativa, ~250 ms) e um
    **espaço reservado** no fim (rodapé da lista) garante o lugar da resposta; ele é preso à
    MENSAGEM e encolhe conforme a resposta o ocupa (não conforme você rola). Mensagem alta (> meia
    tela): o fim dela fica no meio. Lendo lá atrás, a janela volta para a última página e a tela vai
    direto (sem animar). Depois de um envio a conversa fica alinhada no topo (não mais embaixo).
  - **Preso ao fim**, o conteúdo crescendo leva a tela pela regra do **último bloco** da resposta:
    tool, cartão, erro → segue o fim; **texto** (escrevendo ou pronto) → segue só até o começo dele
    chegar ao topo (margem 20) e para. Texto como 1ª coisa da resposta ao que você acabou de mandar:
    a referência é a sua mensagem (a tela não se mexe). Texto depois de uma tool é bloco novo. Nunca
    rola para cima sozinha.
  - **Só gesto seu solta ou prende**: arrastar solta na hora e acaba com a âncora do envio; voltar ao
    fim descendo (arrasto, ou o arremesso dele terminando no fim) prende. "No fim" = o fim do
    CONTEÚDO, sem o espaço reservado. "Ir para o fim" leva ao fim do conteúdo (e solta o espaço). Ao
    abrir, a tela fica no fim até a conversa crescer ou você mexer. O auto-scroll do FlashList fica
    desligado.
- **Balão do usuário**: à direita, raio 22, `bubble` + `onBubble`, padding 10×14, largura máx. 85%.
  Dentro do balão, links, código e metadados usam a cor do texto do balão.
- **Assistente**: **sem balão**, texto direto na folha, na largura toda.
- **Passos** (ferramentas, raciocínio, subagentes, memória, perguntas): cada chamada é um passo
  próprio, **sem caixa**: cabeçalho de 36 px (chevron 14 que gira, ícone 16 `subtle`, nome 14/500 `fg`,
  resumo 14 `subtle` — mono só no comando —, estado 12 à direita), pressionado `hover` raio 8. Corpo
  aberto com argumentos e saída em bloco `control` raio 12 **sem borda** (mono 12.5/18, altura máx.
  220, rola). Só o passo que **pede algo** (aprovação, pergunta) tem moldura: fundo `warningSoft` 8% +
  anel `warning` 30%, raio 16.
- **Trilho do agente** (= desktop, pedido do usuário 2026-12-06; as regras são as do desktop,
  vendoradas em `src/vendor/renderer/rail.ts`; `src/chat/rail.ts` faz o plano a partir das linhas da
  lista — `railPlanOf` → `rail` de cada linha —, e o desenho fica em `RailItem`/`CallFoot` do
  `MessageRow.tsx`). Cada resposta do agente é uma **chamada** ao modelo; as chamadas seguidas de um
  turno formam um **trecho** (mensagem sua, cartão, erro ou chamada sem tools fecham o trecho).
  - **Bolinha** de 7 **cheia** no raciocínio e nas tools; **toda chamada começa numa bolinha**: a que
    começa com o texto (sem raciocínio) ganha uma **vazada** nele — inclusive a resposta final
    (contorno 1,5 `faint`, miolo `bg`; centro a 24 do topo do bloco = o meio da 1ª linha). Só quando
    o trecho tem alguma tool. O resto do texto e as notas sem bolinha. No celular o present_file é um
    passo de tool comum (com bolinha).
  - **Linha** de 1 `borderStrong` da primeira à última bolinha do trecho: o texto entre elas fica com
    a linha ao lado; o resto da **resposta final**, depois da última bolinha, sem linha. A linha e o
    tracejado só descem da última tool quando já há algo abaixo dela (rodando, sem a próxima chamada
    ainda, a faixa com a hora aparece sem linha nem tracejado).
  - **Faixa entre chamadas** (`call-gap`, 6 em cima e embaixo): as informações da chamada de cima
    (modelo · tokens · cache · custo · tempo) e o Copiar aparecem ao **tocar na resposta**; a **hora
    sempre** à direita; tracejada (traço 3 `borderStrong` — a cor da linha —, espaço 3) quando a linha passa por ali. A última
    chamada do trecho tem o rodapé de sempre (`call-foot`). O passo aberto mostra só argumentos e
    resultado (cada um com o próprio Copiar); as outras opções ficam no toque longo.
  - **Coluna**: tudo na coluna do texto; a coluna do trilho (22) fica na margem esquerda das linhas da
    lista (`row`: 22 à esquerda, 16 à direita), com a bolinha e a linha no centro dela. Centro da
    bolinha a 18 do topo do bloco (o meio do cabeçalho de 36; no passo com moldura, 5 abaixo); 4 entre
    blocos com bolinha; o 1º bloco do trecho, sem linha chegando, respira 6.
  - **Cor da bolinha**: raciocínio `faint` (pensando: `accentStrong`), rodando `accentStrong`, ok
    `success`, erro/negada `danger`, pedindo algo `warning`. À direita do cabeçalho da tool não há ✓/✗
    nem estimativa de tokens — só o que está acontecendo ou pede algo (gerando, Smart-Approve,
    executando, aguardando aprovação/resposta, negada, interrompida). Numa chamada aprovada, **tocar
    na bolinha** (área de 22 × 28; anel `active` ao pressionar) abre/fecha os detalhes da aprovação no
    corpo do passo — o passo registra a ação no bloco pelo contexto `RailDot`. Sem chevron no passo
    (bolinha + ícone; o pressionado indica que abre); o corpo aberto perde a linha lateral própria.
- **Hora sempre; informações e opções ao tocar**: a hora (seus balões, as faixas entre chamadas e as
  respostas finais) fica sempre à direita; **tocar na resposta** mostra/esconde as informações (modelo ·
  tokens · cache · custo · tempo) e Copiar — o celular não tem hover. Uma mensagem por vez. Pressionar
  longo continua abrindo o menu de ações.
- **Separador de dia** e **marcadores de sistema** (chamada, compactação): centralizados, 13
  `subtle`, pílula `hover` opcional, sem linhas laterais.
- **Troca de modelo/provedor** (protocolo 1.21.0, = desktop): antes da 1ª resposta com outro modelo
  ou provedor, "⇄ Agora: **<modelo>** · <provedor>" no desenho do separador de dia (centralizado, 13
  `subtle`, o nome 500 `muted`, ícone 13), DENTRO da linha da resposta (nenhuma linha nova na lista);
  ele fecha o trecho do trilho — a linha não passa por cima dele.
- **Interrompida pelo usuário**: chip `hover` (ícone ✕ 12 + texto 12 `subtle`) depois do texto da
  resposta cortada; no marcador da parada antes do texto (§4.3.8) só o chip e o raciocínio — nunca o
  texto gravado — e sem Copiar/Editar nas ações.
- **Código**: nunca moldura dentro de moldura. Na folha: bloco `surface` raio 12 sem borda, cabeçalho
  (linguagem 12 `subtle` · Copiar) e corpo mono 13/20 que rola na horizontal. Dentro do balão: faixa de
  ponta a ponta um tom mais fundo, sem raio próprio. Inline: fundo `hover`, raio 4, sem borda.
- **Tabela**: raio 12, cabeçalho `hover` 500 `muted`, linhas internas `border`; fora do balão anel
  `borderStrong`.
- **Composer**: faixa `surface` de ponta a ponta que desce até a borda da tela (§4 "Barra fixa
  embaixo"), sem borda nem raio; campo 16/22; anexar, skills e microfone são só o ícone `subtle` (área
  de 40, sem pílula; pressionado `active` + `fg`); **Enviar** = pílula 36 `action` + seta `onAction`;
  desabilitado `hover` + `faint`. O ditado usa a mesma faixa. Fila e avisos ficam acima, na folha, em
  cards `surface` raio 16. Questionário/retry no lugar do composer: a folha volta a ter 8 px + o recuo.
- **Barra da chamada de voz** (`CallDock`, no lugar do composer): a mesma faixa `surface` de ponta a
  ponta até a borda da tela, com padding 16 × 12; botões em pílula de 44 (`hover`; desligar `danger`).
- **Pergunta do agente**: card `surface` raio 16 sem anel, título 16/600, opções como linhas (título
  16 + descrição 14 `subtle`) com rádio/caixa de 20, pressionado `hover`, marcada `accentSoft`.
- **Aprovações**: moldura de aviso; as quatro decisões continuam visíveis: "Sim" primary, "Sim +
  whitelist" e "Não" secondary, "Não + blacklist" dangerGhost.

## 7. Configurações

- Telas em árvore (`TreePage`): cabeçalho na moldura com o título; corpo na folha com padding 16.
- Busca "Procurar…" = `SearchField` (pílula 44 `surface`).
- Grupos (§5): linha de página com tile de ícone neutro, título 16/400, resumo 14 `subtle` (alterado:
  `accentStrong`), chevron 18 `faint`.
- Opções simples (switch, select, número) = linha de grupo com o controle à direita. Rótulo acima do
  campo só para texto longo (prompt, JSON, chave). Número que só vale com uma chave ("Compactar
  automaticamente em [ ] %"): campo e chave na mesma linha, o campo esmaecido (.42) e travado com a
  chave desligada; vazio mostra o padrão como dica.
- Listas de entidades (provedores, personas, coleções): um grupo com uma linha por item. **Adicionar**
  = `Button sm secondary` com `+`; nada de botão tracejado.
- Ajuda (?) = ícone 18 `faint` ao lado do título, abre folha.
- No máximo uma barra fixa embaixo (salvar).

## 8. Lista de chats

- Título grande "Chats" na moldura, com o selo do aparelho (`Chip`) e Configurações (botão de ícone).
- Na folha: busca em pílula, depois as linhas — ≥ 64 px, padding 12×16, título 16/500 `fg`, prévia 14
  `subtle` (2 linhas), hora 12 `faint` à direita, selos em `Chip`; pressionado `hover` raio 12; sem
  divisores. Estado vazio: tile 56 raio 16 `hover` com ícone 26 `subtle`, título 17/600, texto 15
  `muted`, botão primário.
- **Estado do chat** (`ui/StatusDot`, pedido do usuário 2026-12-07): uma bolinha antes da hora, sem
  texto — em execução = `success` com um halo pulsando (1,4 s; parado com "reduzir movimento"),
  pedindo algo (aprovação, pergunta, falha de conexão) = `warning` fixa, parado = nada. A mesma
  bolinha fica no subtítulo do chat aberto, antes do dispositivo: é o estado do CHAT, não o da
  conexão. Onde roda = só o ícone + o nome do dispositivo ("Este celular" quando é este); host
  reconectando/offline = nome esmaecido, sem texto. Chats ao vivo: grupo com ícone + nome do host
  ("Reconectando <host>" na queda) e o modelo pelo nome (+ provedor) na linha.

## 9. Ícone e abertura

O mesmo ícone do desktop (vidro fosco branco-menta sobre um feixe de prisma, a marca do balão em
branco com o traço recortado). `scripts/brand-svgs.py` gera os SVGs de `assets/brand/` (quadrado cheio
para iOS, fundo e frente do adaptativo do Android, abertura arredondada) e `scripts/make-icons.sh` os
PNGs. O `<Logo>` usa `assets/images/logo.png` (a arte arredondada). Abertura e fundo nativo = `frame`
escuro (`#0d0d0d`); notificação na cor do tema padrão. Mudou ícone, cores nativas ou
`userInterfaceStyle` (`automatic`, para o modo Sistema): precisa de `prebuild` + build nativo.

## 10. Checklist de uma tela nova

1. Só tokens (`useStyles`/`useTheme`); nada de cor crua nem cor em constante de módulo.
2. Funciona no claro e no escuro, e com o Amarelo e o Grafite.
3. Raios e alturas da escala; pílula só em controles.
4. Texto sobre preenchimento colorido = `onAccent` / `onBubble` / `onAction`.
5. Sem bordas em volta de botões, banners e grupos; separadores recuados.
6. Captura no emulador nos dois esquemas antes de dar por pronto.
