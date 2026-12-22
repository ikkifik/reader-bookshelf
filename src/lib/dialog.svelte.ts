// In-app replacement for alert/confirm/prompt (unreliable in native webviews).
export interface DialogField { key: string; label: string; value: string; placeholder?: string }
export interface DialogOptions {
  title: string
  message?: string
  fields?: DialogField[]
  okLabel?: string
  cancelLabel?: string | null
  danger?: boolean
}
interface Pending extends DialogOptions { resolve: (v: Record<string, string> | null) => void }

class DialogState {
  current = $state<Pending | null>(null)
  open(opts: DialogOptions) {
    return new Promise<Record<string, string> | null>((resolve) => {
      this.current?.resolve(null)
      this.current = { ...opts, resolve }
    })
  }
  close(result: Record<string, string> | null) {
    const c = this.current
    this.current = null
    c?.resolve(result)
  }
}
export const dialog = new DialogState()

export const confirmDialog = async (title: string, message: string, okLabel = 'OK', danger = false) =>
  (await dialog.open({ title, message, okLabel, danger })) !== null

export const promptDialog = async (title: string, label: string, value = '', okLabel = 'Save') =>
  (await dialog.open({ title, fields: [{ key: 'v', label, value }], okLabel }))?.v ?? null

export const alertDialog = (title: string, message: string) =>
  dialog.open({ title, message, cancelLabel: null }).then(() => {})
