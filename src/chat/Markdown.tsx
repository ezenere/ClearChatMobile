// Markdown das mensagens em componentes nativos (tokens do marked — ver markdownTokens.ts), no visual
// do `.md` do desktop (DESIGN.md §6): blocos de código de um tom só (sem borda) com linguagem, cópia e
// rolagem horizontal; tabelas roláveis com raio 12; listas, citações, títulos, código inline. Sem HTML
// cru e sem imagens remotas (vazariam o IP, como no site): imagem externa vira link;
// `clearchat-attachment://` vira o anexo (baixado e decifrado). Dentro de um passo (`inStep`), nada
// de moldura dentro de moldura: o código fica em `control` e a tabela perde o anel.
// Mensagens da chamada de voz (`voiceTags`/`dimFrom`): tags de voz em opacidade 0,65 e o trecho
// ainda não falado em 0,5, fora de código (`voiceText.ts`).
import { createContext, memo, useContext, type ReactNode } from 'react'
import { Linking, ScrollView, StyleSheet, Text, View, type TextStyle } from 'react-native'
import type { Token, Tokens } from 'marked'
import { attachmentFile } from '@/data/attachments'
// web, e-mail e os links de mapas das tools de localização (geo: no Android, maps: no iOS)
import { SAFE_LINK, webFallback } from '@/location/links'
import { alpha, font, makeStyles, radius, useTheme, type Colors } from '@/ui/theme'
import { InlineAttachmentImage } from './Attachments'
import { lexMarkdown, tableColumnChars, tokensText } from './markdownTokens'
import { CopyButton } from './ui'
import {
  segmentAlpha,
  takeDimMark,
  UNHEARD_ALPHA,
  voiceSegments,
  withAlpha,
  withDimMark,
  type VoiceTextState
} from './voiceText'

/** Estado da passada de uma mensagem da chamada (null = mensagem comum). */
type Voice = VoiceTextState | null

/** Cores e estilos do tema atual + onde o Markdown está (passados às funções auxiliares). */
interface Md {
  c: Colors
  st: MdStyles
  /** Tamanho base do texto (o código inline acompanha). */
  size: number
  /** Dentro de um passo: código em `control`, tabela sem anel. */
  step: boolean
}

/** Folha de texto: com voz, cortada em tags (0,65) e o "ainda não falado" (0,5). */
function leaf(text: string, key: string, color: string, voice: Voice): ReactNode {
  if (!voice) return text
  const segs = voiceSegments(text, voice)
  if (segs.length === 1 && segmentAlpha(segs[0]) === 1) return segs[0].text
  return segs.map((s, i) => {
    const a = segmentAlpha(s)
    return a === 1 ? (
      s.text
    ) : (
      <Text key={`${key}~${i}`} style={{ color: withAlpha(color, a) }}>
        {s.text}
      </Text>
    )
  })
}

/** Texto de código (sem tags): tira o marcador; esmaecido se já passou dele. */
function codeText(text: string, voice: Voice): { text: string; dim: boolean } {
  if (!voice) return { text, dim: false }
  const dim = voice.dim
  const t = takeDimMark(text)
  if (t.found) voice.dim = true
  return { text: t.text, dim }
}

/**
 * Quem trata os links deste markdown (o visualizador de arquivos: link relativo abre o arquivo);
 * true = tratado. Sem provedor = o padrão (só links seguros, no app do sistema).
 */
const LinkHandler = createContext<((href: string) => boolean) | null>(null)

function MdLink({
  href,
  style,
  children,
  suppressHighlighting
}: {
  href: string
  style: TextStyle
  children: ReactNode
  suppressHighlighting?: boolean
}) {
  const handler = useContext(LinkHandler)
  return (
    <Text
      style={style}
      onPress={() => {
        if (handler?.(href)) return
        openLink(href)
      }}
      suppressHighlighting={suppressHighlighting}
    >
      {children}
    </Text>
  )
}

function openLink(href: string) {
  if (!SAFE_LINK.test(href)) return
  void Linking.openURL(href).catch(() => {
    // sem app de mapas para o geo:/maps: → o mesmo ponto no OpenStreetMap
    const web = webFallback(href)
    if (web) void Linking.openURL(web).catch(() => undefined)
  })
}

function inline(
  tokens: Token[] | undefined,
  k: string,
  md: Md,
  color: string = md.c.fg,
  voice: Voice = null
): ReactNode[] {
  if (!tokens) return []
  const { c, st } = md
  return tokens.map((t, i) => {
    const key = `${k}.${i}`
    switch (t.type) {
      case 'text': {
        const x = t as Tokens.Text
        return x.tokens ? (
          <Text key={key}>{inline(x.tokens, key, md, color, voice)}</Text>
        ) : (
          leaf(x.text, key, color, voice)
        )
      }
      case 'escape':
        return leaf((t as Tokens.Escape).text, key, color, voice)
      case 'strong':
        return (
          <Text key={key} style={st.strong}>
            {inline((t as Tokens.Strong).tokens, key, md, c.strong, voice)}
          </Text>
        )
      case 'em':
        return (
          <Text key={key} style={st.em}>
            {inline((t as Tokens.Em).tokens, key, md, color, voice)}
          </Text>
        )
      case 'del':
        return (
          <Text key={key} style={st.del}>
            {inline((t as Tokens.Del).tokens, key, md, color, voice)}
          </Text>
        )
      case 'codespan': {
        const x = codeText((t as Tokens.Codespan).text, voice)
        // RN não arredonda o fundo de um Text aninhado: o raio 4 do desktop fica só no fundo
        return (
          <Text
            key={key}
            style={[
              st.codespan,
              { fontSize: Math.round(md.size * 0.875) },
              x.dim && { color: withAlpha(c.codeInline, UNHEARD_ALPHA) }
            ]}
          >
            {` ${x.text} `}
          </Text>
        )
      }
      case 'br':
        return '\n'
      case 'link': {
        const l = t as Tokens.Link
        // o marcador do "ainda não falado" nunca vai para o endereço
        const href = voice ? takeDimMark(l.href) : { text: l.href, found: false }
        const body = inline(l.tokens, key, md, c.accentStrong, voice)
        if (href.found && voice) voice.dim = true
        return (
          <MdLink key={key} style={st.link} href={href.text} suppressHighlighting>
            {body}
          </MdLink>
        )
      }
      case 'image': {
        const im = t as Tokens.Image
        const label = `[imagem${im.text ? `: ${im.text}` : ''}]`
        if (attachmentFile(im.href))
          return (
            <Text key={key} style={st.subtle}>
              {label}
            </Text>
          )
        return (
          <MdLink key={key} style={st.link} href={im.href}>
            {label}
          </MdLink>
        )
      }
      case 'inlineMath': {
        const x = codeText((t as unknown as { text: string }).text, voice)
        return (
          <Text
            key={key}
            style={[st.math, x.dim && { color: withAlpha(c.codeInline, UNHEARD_ALPHA) }]}
          >
            {x.text}
          </Text>
        )
      }
      case 'html':
        return leaf((t as Tokens.HTML).text, key, color, voice)
      default:
        return leaf((t as { raw?: string }).raw ?? '', key, color, voice)
    }
  })
}

/** Bloco de código: um tom só (`surface` na folha, `control` num passo), raio 12, sem borda. */
function CodeBlock({
  text,
  lang,
  sel,
  inStep
}: {
  text: string
  lang?: string
  sel: boolean
  inStep: boolean
}) {
  const st = useStyles()
  return (
    <View style={[st.code, inStep && st.codeInStep]} testID="md-code">
      <View style={st.codeHead}>
        <Text style={st.codeLang}>{lang || 'texto'}</Text>
        <CopyButton text={text} testID="md-code-copy" />
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator contentContainerStyle={st.codeScroll}>
        <Text style={st.codeText} selectable={sel}>
          {text}
        </Text>
      </ScrollView>
    </View>
  )
}

function Table({
  t,
  k,
  base,
  voice,
  md
}: {
  t: Tokens.Table
  k: string
  base: TextStyle
  voice: Voice
  md: Md
}) {
  const { c, st } = md
  const chars = tableColumnChars(
    t.header.map((h) => ({ text: tokensText(h.tokens) })),
    t.rows.map((r) => r.map((x) => ({ text: tokensText(x.tokens) })))
  )
  const widths = chars.map((n) => Math.max(72, Math.min(280, n * 8.6 + 28)))
  const lastCol = t.header.length - 1
  const lastRow = t.rows.length - 1
  const cell = (x: Tokens.TableCell, i: number, row: number, key: string) => {
    const header = row < 0
    return (
      <View
        key={key}
        style={[
          st.td,
          header && st.th,
          i === lastCol && st.tdLastCol,
          row === lastRow && st.tdLastRow,
          { width: widths[i] }
        ]}
      >
        <Text
          style={[
            base,
            st.tdText,
            header && st.thText,
            x.align === 'center' && { textAlign: 'center' },
            x.align === 'right' && { textAlign: 'right' }
          ]}
        >
          {inline(x.tokens, key, md, header ? c.muted : String(base.color ?? c.fg), voice)}
        </Text>
      </View>
    )
  }
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator style={st.tableWrap} testID="md-table">
      <View style={[st.table, md.step && st.tableInStep]}>
        <View style={st.tr}>{t.header.map((x, i) => cell(x, i, -1, `${k}.h${i}`))}</View>
        {t.rows.map((r, ri) => (
          <View key={`${k}.r${ri}`} style={st.tr}>
            {r.map((x, i) => cell(x, i, ri, `${k}.r${ri}.${i}`))}
          </View>
        ))}
      </View>
    </ScrollView>
  )
}

/** `sel` = texto selecionável (desligado quando o toque longo abre as ações da mensagem). */
function blocks(
  tokens: Token[],
  k: string,
  base: TextStyle,
  md: Md,
  tight = false,
  sel = true,
  voice: Voice = null
): ReactNode[] {
  const { c, st } = md
  const out: ReactNode[] = []
  const color = String(base.color ?? c.fg)
  /** Bloco (código/fórmula/imagem) inteiro depois do ponto "ainda não falado". */
  const dimBlock = (node: ReactNode, key: string): ReactNode =>
    voice?.dim ? (
      <View key={key} style={{ opacity: UNHEARD_ALPHA }}>
        {node}
      </View>
    ) : (
      node
    )
  tokens.forEach((t, i) => {
    const key = `${k}.${i}`
    switch (t.type) {
      case 'space':
      case 'def':
        return
      case 'paragraph': {
        const p = t as Tokens.Paragraph
        // parágrafo só com uma imagem de anexo → imagem em bloco
        const only = p.tokens.filter((x) => !(x.type === 'text' && !(x as Tokens.Text).text.trim()))
        if (only.length === 1 && only[0].type === 'image') {
          const file = attachmentFile((only[0] as Tokens.Image).href)
          if (file) {
            out.push(
              dimBlock(
                <InlineAttachmentImage
                  key={key}
                  file={file}
                  name={(only[0] as Tokens.Image).text}
                />,
                key
              )
            )
            return
          }
        }
        out.push(
          <Text key={key} style={[base, !tight && st.p]} selectable={sel}>
            {inline(p.tokens, key, md, color, voice)}
          </Text>
        )
        return
      }
      case 'text': {
        const x = t as Tokens.Text
        out.push(
          <Text key={key} style={base} selectable={sel}>
            {x.tokens ? inline(x.tokens, key, md, color, voice) : leaf(x.text, key, color, voice)}
          </Text>
        )
        return
      }
      case 'heading': {
        const h = t as Tokens.Heading
        const size = h.depth === 1 ? 1.35 : h.depth === 2 ? 1.2 : h.depth === 3 ? 1.07 : 1
        const fs = (base.fontSize ?? 16) * size
        out.push(
          <Text
            key={key}
            style={[base, st.heading, { fontSize: fs, lineHeight: Math.round(fs * 1.35) }]}
            accessibilityRole="header"
          >
            {inline(h.tokens, key, md, color, voice)}
          </Text>
        )
        return
      }
      case 'code': {
        const x = t as Tokens.Code
        const dimmed = !!voice?.dim
        const code = codeText(x.text, voice)
        out.push(
          dimmed ? (
            <View key={key} style={{ opacity: UNHEARD_ALPHA }}>
              <CodeBlock
                text={code.text.replace(/\n$/, '')}
                lang={x.lang}
                sel={sel}
                inStep={md.step}
              />
            </View>
          ) : (
            <CodeBlock
              key={key}
              text={code.text.replace(/\n$/, '')}
              lang={x.lang}
              sel={sel}
              inStep={md.step}
            />
          )
        )
        return
      }
      case 'blockMath': {
        const dimmed = !!voice?.dim
        const math = codeText((t as unknown as { text: string }).text, voice)
        out.push(
          <View key={key} style={[st.mathBlock, dimmed && { opacity: UNHEARD_ALPHA }]}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <Text style={st.mathText} selectable={sel}>
                {math.text}
              </Text>
            </ScrollView>
          </View>
        )
        return
      }
      case 'blockquote':
        out.push(
          <View key={key} style={st.quote}>
            {blocks(
              (t as Tokens.Blockquote).tokens,
              key,
              { ...base, color: c.muted },
              md,
              false,
              sel,
              voice
            )}
          </View>
        )
        return
      case 'list': {
        const l = t as Tokens.List
        const start = typeof l.start === 'number' ? l.start : 1
        out.push(
          <View key={key} style={st.list}>
            {l.items.map((it, n) => (
              <View key={`${key}.${n}`} style={st.li}>
                <Text
                  style={[
                    base,
                    st.marker,
                    voice?.dim && { color: withAlpha(c.subtle, UNHEARD_ALPHA) }
                  ]}
                >
                  {it.task ? (it.checked ? '☑' : '☐') : l.ordered ? `${start + n}.` : '•'}
                </Text>
                <View style={st.liBody}>
                  {blocks(
                    it.tokens.filter((x) => x.type !== 'checkbox'),
                    `${key}.${n}`,
                    base,
                    md,
                    !l.loose,
                    sel,
                    voice
                  )}
                </View>
              </View>
            ))}
          </View>
        )
        return
      }
      case 'table':
        out.push(
          <Table key={key} t={t as Tokens.Table} k={key} base={base} voice={voice} md={md} />
        )
        return
      case 'hr':
        out.push(<View key={key} style={st.hr} />)
        return
      case 'html':
        out.push(
          <Text key={key} style={[base, st.p]}>
            {leaf((t as Tokens.HTML).text, key, color, voice)}
          </Text>
        )
        return
      default: {
        const raw = (t as { raw?: string }).raw
        if (raw?.trim())
          out.push(
            <Text key={key} style={[base, st.p]}>
              {leaf(raw, key, color, voice)}
            </Text>
          )
      }
    }
  })
  return out
}

/**
 * Markdown de uma mensagem. `size` ajusta a fonte base (16/24 nas mensagens; passos usam 14).
 * `inStep`: dentro de um passo (resumo da compactação, retorno de subagente) — código em `control`,
 * tabela sem anel. Mensagem da chamada de voz: `voiceTags` esmaece as tags de voz (0,65) e `dimFrom`
 * (offset em `text`) esmaece o trecho ainda não falado (0,5) — leitura ao vivo e o resto não ouvido
 * depois de um barge-in.
 */
export const Markdown = memo(function Markdown({
  text,
  italic,
  size = 16,
  color,
  selectable = true,
  voiceTags,
  dimFrom,
  onLink,
  inStep
}: {
  text: string
  italic?: boolean
  size?: number
  color?: string
  selectable?: boolean
  voiceTags?: boolean
  dimFrom?: number | null
  /** Clique num link (visualizador: relativo abre o arquivo); true = tratado. */
  onLink?: (href: string) => boolean
  inStep?: boolean
}) {
  const st = useStyles()
  const { colors: c } = useTheme()
  const base: TextStyle = {
    color: color ?? c.fg,
    fontSize: size,
    lineHeight: Math.round(size * 1.5),
    ...(italic ? { fontStyle: 'italic' } : {})
  }
  const md: Md = { c, st, size, step: !!inStep }
  const voiced = !!voiceTags || dimFrom != null
  const src = voiced ? withDimMark(text, dimFrom) : text
  // estado da passada (na ordem do texto): novo a cada render
  const voice: Voice = voiced ? { tags: !!voiceTags, dim: false } : null
  return (
    <LinkHandler.Provider value={onLink ?? null}>
      <View style={st.root}>
        {blocks(lexMarkdown(src), 'md', base, md, false, selectable, voice)}
      </View>
    </LinkHandler.Provider>
  )
})

const useStyles = makeStyles((c) => ({
  root: { gap: 0 },
  p: { marginVertical: 6 },
  strong: { fontWeight: '600', color: c.strong },
  em: { fontStyle: 'italic' },
  del: { textDecorationLine: 'line-through' },
  subtle: { color: c.subtle },
  link: {
    color: c.accentStrong,
    textDecorationLine: 'underline',
    textDecorationColor: alpha(c.accentStrong, 40)
  },
  // inline: fundo `hover`, sem borda, cor do texto
  codespan: {
    fontFamily: font.mono,
    color: c.codeInline,
    backgroundColor: c.hover
  },
  math: { fontFamily: font.mono, fontSize: 14, color: c.codeInline },
  heading: { fontWeight: '600', marginTop: 12, marginBottom: 4, color: c.fg },
  code: {
    marginVertical: 8,
    borderRadius: radius.md,
    backgroundColor: c.codeBg,
    overflow: 'hidden'
  },
  codeInStep: { backgroundColor: c.control },
  codeHead: {
    height: 36,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: 14,
    paddingRight: 4
  },
  codeLang: { color: c.subtle, fontSize: 12 },
  codeScroll: { paddingHorizontal: 14, paddingTop: 2, paddingBottom: 12 },
  codeText: { color: c.fg, fontFamily: font.mono, fontSize: 13, lineHeight: 20 },
  mathBlock: {
    marginVertical: 6,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: radius.md,
    backgroundColor: c.hover
  },
  mathText: { fontFamily: font.mono, fontSize: 14, color: c.codeInline },
  quote: {
    marginVertical: 6,
    paddingLeft: 12,
    borderLeftWidth: 2,
    borderLeftColor: c.borderStrong
  },
  list: { marginVertical: 4, gap: 4 },
  li: { flexDirection: 'row', gap: 8, paddingLeft: 4 },
  marker: { color: c.subtle, minWidth: 14 },
  liBody: { flex: 1 },
  tableWrap: { marginVertical: 8 },
  // fora do balão: anel `borderStrong`; dentro de um passo, só as linhas internas
  table: {
    borderWidth: 1,
    borderColor: c.borderStrong,
    borderRadius: radius.md,
    overflow: 'hidden'
  },
  tableInStep: { borderWidth: 0 },
  tr: { flexDirection: 'row' },
  td: {
    borderRightWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
    paddingHorizontal: 12,
    paddingVertical: 8
  },
  tdLastCol: { borderRightWidth: 0 },
  tdLastRow: { borderBottomWidth: 0 },
  th: { backgroundColor: c.hover },
  tdText: { fontSize: 14, lineHeight: 20 },
  thText: { fontWeight: '500', color: c.muted },
  hr: { height: StyleSheet.hairlineWidth, backgroundColor: c.border, marginVertical: 14 }
}))

type MdStyles = ReturnType<typeof useStyles>
