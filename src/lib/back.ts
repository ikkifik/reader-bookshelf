// Back button (Android) / browser Back: close the topmost open layer
// (menu, dialog, drawer, selection mode, the open book) instead of leaving
// the app. Android's webview exits the app when it can't go back, so while
// any layer is open we keep one extra history entry around ("armed").
//
// Usage (in an $effect): `if (open) return onBack(() => (open = false))`.
// The returned release function drops the layer; call it when the layer is
// closed from the UI.

const stack: (() => void)[] = []
let armed = false // our extra history entry exists
let unwinding = false // we called history.back() and wait for its popstate

function arm() {
  if (armed || unwinding) return
  history.pushState({ shelfLayer: true }, '')
  armed = true
}

addEventListener('popstate', () => {
  armed = false
  if (unwinding) {
    // our own history.back(): nothing to close
    unwinding = false
  } else {
    stack.pop()?.()
  }
  if (stack.length) arm()
})

export function onBack(close: () => void): () => void {
  const entry = () => close()
  stack.push(entry)
  arm()
  return () => {
    const i = stack.indexOf(entry)
    if (i < 0) return // already closed by Back
    stack.splice(i, 1)
    // Closed from the UI: drop our entry so the next Back isn't swallowed.
    if (!stack.length && armed && !unwinding) {
      unwinding = true
      history.back()
    }
  }
}
