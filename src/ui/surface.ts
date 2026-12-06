// Em que superfície o conteúdo está desenhado. Folhas de baixo e diálogos são `elevated`: um grupo
// (`Card`, grupos de Configurações) dentro deles usa `hover` em vez de `surface` — no claro `surface` e
// `elevated` são o mesmo branco, e no escuro `surface` fica mais escuro que a folha (DESIGN.md §5).
import { createContext, useContext } from 'react'

export type SurfaceKind = 'page' | 'sheet'

export const SurfaceContext = createContext<SurfaceKind>('page')

export const useSurface = (): SurfaceKind => useContext(SurfaceContext)
