// Copies pdf.js runtime assets (CMaps, standard fonts, wasm decoders) into public/.
import { cpSync, mkdirSync } from 'node:fs'
const src = 'node_modules/pdfjs-dist'
const dst = 'public/pdfjs'
mkdirSync(dst, { recursive: true })
for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  try { cpSync(`${src}/${dir}`, `${dst}/${dir}`, { recursive: true }) } catch {}
}
console.log('pdf.js assets copied to public/pdfjs')
