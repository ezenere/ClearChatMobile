// Subpáginas da árvore de Configurações (`@/settings/global/tree`): /settings/approvals/terminal,
// /settings/voice/call/barge… As telas próprias (personas, memory, providers…) são rotas estáticas e
// ganham desta.
import { useLocalSearchParams } from 'expo-router'
import { GLOBAL_TREE, useGlobalCtx } from '@/settings/global/tree'
import { TreePage } from '@/settings/tree/TreePage'
import { routePath } from '@/settings/tree/core'

export default function SettingsTreeRoute() {
  const { path } = useLocalSearchParams<{ path: string | string[] }>()
  return (
    <TreePage root={GLOBAL_TREE} ctx={useGlobalCtx()} path={routePath(path)} base="/settings" />
  )
}
