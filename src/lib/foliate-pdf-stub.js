// PDFs are rendered by our own pdf.js viewer; foliate's adapter is never used.
export const makePDF = () => { throw new Error('PDF handled elsewhere') }
