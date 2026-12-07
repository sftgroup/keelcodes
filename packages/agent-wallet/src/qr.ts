// ---------------------------------------------------------------------------
// 终端二维码（可选依赖）：安装失败时退化为纯文本 URI，不阻断 init
// ---------------------------------------------------------------------------
export async function printQr(text: string, out: (line: string) => void = console.log): Promise<void> {
  try {
    // 包名用变量传入：未安装时只影响运行期，不影响编译
    const spec = 'qrcode-terminal'
    const mod: any = await import(spec)
    const qr = mod?.default?.generate ? mod.default : mod
    await new Promise<void>((resolve) => {
      qr.generate(text, { small: true }, (s: string) => {
        out(s)
        resolve()
      })
    })
  } catch {
    out(text)
  }
}
