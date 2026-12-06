// Imagens importadas como módulo (Metro devolve o id do asset).
declare module '*.png' {
  const source: number
  export default source
}
