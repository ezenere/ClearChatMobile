// Instância do ambiente do host no aparelho (protocolo 1.28.0, §8.6 "Ambiente do host"): os quatro
// comandos saem pelo controle remoto, as listas de modelos de API que o próprio aparelho busca (host
// celular ou antigo) pelo `listModels`, e os nomes legíveis que o host mandou entram no cache de
// nomes. Só memória — nada em disco.
import { recordModelNames } from '@/agent/modelNames'
import { listModels } from '@/agent/providers'
import { hostStack } from '@/host/native'
import { isChatProvider, providerKind } from '@shared/providerKinds'
import { HostEnvService } from './hostEnv'
import { remote } from './native'

export const hostEnv = new HostEnvService({
  port: {
    host: (id) => remote.hostRef(id),
    hostEnv: (id) => remote.hostEnv(id),
    modelsList: (id, providerId, refresh) => remote.modelsList(id, providerId, refresh),
    fsDirs: (id, path) => remote.fsDirs(id, path),
    chatRoot: (id, path) => remote.chatRoot(id, path)
  },
  providers: () =>
    hostStack
      .providers()
      .filter(isChatProvider)
      .map((p) => ({ id: p.id, kind: providerKind(p) })),
  localModels: (providerId) => {
    const p = hostStack.providers().find((x) => x.id === providerId)
    return p ? listModels(p) : Promise.reject(new Error('Provedor não encontrado.'))
  },
  onModels: recordModelNames
})
