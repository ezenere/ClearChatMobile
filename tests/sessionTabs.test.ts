// Abas de sessão (chat salvo e ao vivo — pedido do usuário 2026-12-08, = seletor do desktop): a
// principal primeiro, os subagentes do mais recente ao mais antigo pela atividade da subárvore, os
// parados há mais de 24 h atrás do chip "Mais antigos (N)" e a aba aberta nunca escondida.
import { describe, expect, it } from 'vitest'
import type { Session, StoredMessage } from '@shared/types'
import { sessionActivity, sessionTabs, type SessionTab } from '@/chat/sessionTabs'

const H = 3_600_000
const NOW = 1_800_000_000_000

const sess = (
  id: string,
  depth: number,
  createdAt: number,
  parent: string | null = depth ? 'main' : null,
  status: Session['status'] = 'done'
): Session =>
  ({
    id,
    chatId: 'c',
    parentSessionId: parent,
    parentToolCallId: parent ? `tc-${id}` : null,
    depth,
    model: 'm',
    title: id,
    task: null,
    status,
    createdAt,
    branchSel: {}
  }) as Session

const msg = (sessionId: string, seq: number, createdAt: number): StoredMessage => ({
  id: `${sessionId}-${seq}`,
  sessionId,
  seq,
  message: { role: 'user', content: 'x' },
  meta: {},
  createdAt
})

/** As abas como texto: ids na ordem, "+old(N)"/"-old(N)" no chip (aberto/fechado). */
const names = (tabs: SessionTab[]): string[] =>
  tabs.map((t) =>
    t.kind === 'old' ? `${t.open ? '-' : '+'}old(${t.count})` : `${t.session.id}${t.old ? '*' : ''}`
  )

const notBusy = (s: Session): boolean => s.status === 'running'

describe('sessionActivity', () => {
  it('a mensagem de maior seq de cada sessão (= lastActivity do desktop)', () => {
    const m = new Map<string, StoredMessage[]>([
      ['a', [msg('a', 1, 100), msg('a', 3, 300), msg('a', 2, 999)]],
      ['b', []]
    ])
    expect(sessionActivity(m)).toEqual({ a: 300 })
  })
})

describe('sessionTabs', () => {
  const main = sess('main', 0, NOW - 100 * H)

  it('principal primeiro; subagentes do mais recente ao mais antigo pela atividade', () => {
    const list = [
      main,
      sess('s1', 1, NOW - 10 * H),
      sess('s2', 1, NOW - 9 * H),
      sess('s3', 1, NOW - 8 * H)
    ]
    // s1 teve mensagem há 1 h (mais recente que a criação de s2/s3)
    const tabs = sessionTabs(list, { s1: NOW - H }, NOW, notBusy, 'main', null)
    expect(names(tabs)).toEqual(['main', 's1', 's3', 's2'])
  })

  it('a atividade de um filho conta para o pai; os filhos vêm logo depois do pai', () => {
    const list = [
      main,
      sess('a', 1, NOW - 10 * H),
      sess('b', 1, NOW - 5 * H),
      sess('a1', 2, NOW - 9 * H, 'a'),
      sess('a2', 2, NOW - 8 * H, 'a')
    ]
    const tabs = sessionTabs(list, { a1: NOW - H }, NOW, notBusy, 'main', null)
    expect(names(tabs)).toEqual(['main', 'a', 'a1', 'a2', 'b'])
  })

  it('parados há mais de 24 h ficam atrás do chip "Mais antigos (N)", fechado', () => {
    const list = [
      main,
      sess('novo', 1, NOW - 2 * H),
      sess('velho', 1, NOW - 50 * H),
      sess('velho2', 1, NOW - 60 * H),
      sess('velho-filho', 2, NOW - 49 * H, 'velho')
    ]
    const tabs = sessionTabs(list, {}, NOW, notBusy, 'main', null)
    expect(names(tabs)).toEqual(['main', 'novo', '+old(2)'])
    // aberto à mão: os antigos (com os filhos), na mesma ordem
    const open = sessionTabs(list, {}, NOW, notBusy, 'main', true)
    expect(names(open)).toEqual(['main', 'novo', '-old(2)', 'velho*', 'velho-filho*', 'velho2*'])
  })

  it('ocupado nunca é antigo (nem com a subárvore parada há dias)', () => {
    const list = [main, sess('roda', 1, NOW - 80 * H, 'main', 'running')]
    expect(names(sessionTabs(list, {}, NOW, notBusy, 'main', null))).toEqual(['main', 'roda'])
  })

  it('a aba aberta nunca fica escondida: o grupo abre sozinho; fechado à mão, ela fica depois do chip', () => {
    const list = [
      main,
      sess('novo', 1, NOW - 2 * H),
      sess('velho', 1, NOW - 50 * H),
      sess('velho-filho', 2, NOW - 49 * H, 'velho')
    ]
    expect(names(sessionTabs(list, {}, NOW, notBusy, 'velho-filho', null))).toEqual([
      'main',
      'novo',
      '-old(1)',
      'velho*',
      'velho-filho*'
    ])
    // fechado à mão: só a aberta (sem o resto da subárvore dela)
    expect(names(sessionTabs(list, {}, NOW, notBusy, 'velho-filho', false))).toEqual([
      'main',
      'novo',
      '+old(1)',
      'velho-filho*'
    ])
    expect(names(sessionTabs(list, {}, NOW, notBusy, 'velho', false))).toEqual([
      'main',
      'novo',
      '+old(1)',
      'velho*'
    ])
  })

  it('sem antigos não há chip; órfão (pai fora da lista) entra como 1º nível; nada some', () => {
    const list = [main, sess('orfao', 2, NOW - H, 'sumiu'), sess('s', 1, NOW - 2 * H)]
    const tabs = sessionTabs(list, {}, NOW, notBusy, 'main', null)
    expect(names(tabs)).toEqual(['main', 'orfao', 's'])
    expect(tabs.some((t) => t.kind === 'old')).toBe(false)
  })

  it('ciclo de pais não trava nem perde sessões', () => {
    const list = [main, sess('x', 2, NOW - H, 'y'), sess('y', 2, NOW - 2 * H, 'x')]
    const tabs = sessionTabs(list, {}, NOW, notBusy, 'main', null)
    expect(names(tabs).sort()).toEqual(['main', 'x', 'y'])
  })
})
